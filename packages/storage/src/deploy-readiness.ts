// =============================================================================
// Deploy-Readiness-Check (Konfiguration, nicht nur Erreichbarkeit).
//
// `/api/health` (smoke_health im Deploy) prüft nur, OB Postgres/Redis/S3/ClamAV
// ERREICHBAR sind. Diese Prüfung geht eine Ebene tiefer und fängt genau die
// prod-spezifischen KONFIGURATIONS-Fehler, die sonst erst beim Kunden auffallen
// (z. B. der GwG-Upload, der nach einem Deploy still nicht mehr ging):
//
//   1. Alle S3-Buckets existieren (gobd, gwg, general, staff-private, eingang, backups);
//      was Fassungen braucht, ist versioniert: Sonst zerstörte ein Überschreiben die Datei.
//      Ausnahme: `general` nach dem Rollback auf einen Stand ohne `staff-private`.
//   2. Object-Lock folgt exakt der fachlichen Policy: gobd COMPLIANCE/10 Jahre,
//      gwg GOVERNANCE/5 Jahre mit kontrolliertem Bypass nur im bestätigten
//      Vernichtungsworkflow. Jede Abweichung ist ein Retention-Fehler.
//   3. ClamAV akzeptiert Uploads in App-Größe: ein Scan über MAX_UPLOAD_BYTES
//      muss durchlaufen (clamd `StreamMaxLength` >= Cap, N-6) — sonst scheitern
//      Browser-Uploads am konfigurierten 25-MiB-Limit als SCAN_ERROR.
//   4. ClamAV hat Signaturen geladen: der EICAR-Testvirus MUSS als INFECTED
//      erkannt werden — ohne Signaturen liefe jeder Scan „clean" und echte
//      Malware landete im GwG-/GoBD-Store.
//      Beenden, Neuladen und Abfragen lehnt clamd ab: Er kennt keine Anmeldung, und
//      auch das Portal erreicht ihn (infra/clamav/clamd.conf).
//   5. Echter Storage-Roundtrip (put → get → delete) im `general`-Bucket —
//      beweist Schreiben/Lesen/Löschen mit den konfigurierten Credentials. Ein
//      abgelehntes Löschen ist ein Fehler: Das Löschrecht fehlt dann auch im
//      Betrieb, und das Testobjekt bleibt liegen.
//   6. Kanzlei und Worker erreichen mit ihren eigenen Zugängen genau ihre
//      Buckets. Das Portal darf einzelne Dateien lesen und im Eingang ablegen,
//      aber keinen Bucket auflisten. Läuft SeaweedFS noch mit alter
//      Rechtevorlage, fällt es hier auf. Die volle Rechtematrix prüft die CI
//      (scripts/s3-zugaenge.ts).
//
// Read-only bei den geschützten Buckets: Es wird NIE in gobd/gwg geschrieben,
// weil Testobjekte dort eine langfristige Retention erhielten. Der kontrollierte
// GwG-Bypass gehört ausschließlich in den Vernichtungsworkflow; der Roundtrip
// nutzt den lock-freien `general`-Bucket.
// =============================================================================

import { randomUUID } from 'node:crypto';
import {
  GetBucketVersioningCommand,
  GetObjectCommand,
  HeadBucketCommand,
  GetObjectLockConfigurationCommand,
  PutObjectCommand,
} from '@aws-sdk/client-s3';
import { askClamAv } from './clamav-ping';
import { createS3Client, EINGANG_BUCKET, s3 } from './client';
import { storageConfig } from './config';
import { fetchObjectBytes, deleteObject, scanBytes, MAX_UPLOAD_BYTES } from './service';
import { evaluateObjectLockConfiguration, type RequiredLockMode } from './object-lock-policy';

/** Standard-EICAR-Testsignatur — von jeder AV-Engine mit Signaturen erkannt. */
const EICAR = 'X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*';

export type CheckStatus = 'ok' | 'warn' | 'fail';

export interface ReadinessCheck {
  name: string;
  status: CheckStatus;
  detail: string;
  durationMs: number;
}

export interface ReadinessReport {
  /** false, sobald mindestens eine Prüfung `fail` ist (WARN kippt es nicht). */
  ok: boolean;
  checks: ReadinessCheck[];
}

export interface ReadinessOptions {
  /**
   * Payload-Größe für den ClamAV-Größen-Scan. Default MAX_UPLOAD_BYTES (25 MiB)
   * — das beweist, dass clamd Uploads in voller App-Größe akzeptiert. In Tests
   * kleiner setzbar (schneller), sollte in CI/Prod aber beim Default bleiben.
   */
  clamavScanBytes?: number;
  /**
   * Nur im Rollback auf einen Stand, der `staff-private` nicht kennt: Er löscht in `general` ohne
   * Angabe der Fassung. Der Rollback setzt die Versionierung dort deshalb aus
   * (scripts/ops/werkzeug.sh), und genau das wird dann verlangt.
   */
  generalAusgesetzt?: boolean;
}

/** Bucket-Name des Backup-Stores (nicht in @taxtronik/config; Ops-verwaltet). */
function backupsBucket(): string {
  return process.env['S3_BUCKET_BACKUPS'] ?? 'backups';
}

async function timed(
  name: string,
  fn: () => Promise<Omit<ReadinessCheck, 'name' | 'durationMs'>>,
): Promise<ReadinessCheck> {
  const start = Date.now();
  try {
    const r = await fn();
    return { name, durationMs: Date.now() - start, ...r };
  } catch (e) {
    return {
      name,
      durationMs: Date.now() - start,
      status: 'fail',
      detail: (e as Error).message,
    };
  }
}

async function checkBucketExists(bucket: string): Promise<ReadinessCheck> {
  return timed(`bucket:${bucket}`, async () => {
    try {
      await s3.send(new HeadBucketCommand({ Bucket: bucket }));
      return { status: 'ok' as const, detail: 'existiert' };
    } catch (e) {
      return {
        status: 'fail' as const,
        detail: `Bucket fehlt oder nicht erreichbar (${(e as Error).name}: ${(e as Error).message}) — init-storage.sh ausführen bzw. S3-Credentials/Endpoint prüfen.`,
      };
    }
  });
}

async function checkVersioning(bucket: string, ausgesetzt = false): Promise<ReadinessCheck> {
  return timed(`versionierung:${bucket}`, async () => {
    const { Status } = await s3.send(new GetBucketVersioningCommand({ Bucket: bucket }));
    if (ausgesetzt) {
      return Status === 'Suspended'
        ? { status: 'ok', detail: 'für den älteren Stand ausgesetzt' }
        : {
            status: 'fail',
            detail: 'Nicht ausgesetzt: Was der ältere Stand löscht, bliebe im Speicher liegen.',
          };
    }
    return Status === 'Enabled'
      ? { status: 'ok', detail: 'eingeschaltet' }
      : {
          status: 'fail',
          detail:
            'Nicht versioniert: Überschreiben zerstörte die Datei. (./taxtronik --infra up -d --force-recreate seaweedfs-init)',
        };
  });
}

const errorText = (e: unknown): string =>
  e instanceof Error ? `${e.name}: ${e.message}` : String(e);

interface Zugang {
  /** Endung des Zugangsnamens, zugleich Name der Prüfung. */
  name: 'web' | 'portal' | 'worker';
  schluessel: string;
  erlaubt: string[];
  gesperrt: string[];
  /** Weitere Probe mit diesem Zugang; Meldung oder null. */
  probe?: (client: ReturnType<typeof createS3Client>) => Promise<string | null>;
}

const httpStatus = (e: unknown) =>
  (e as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode;

/** Meldung, wenn HeadBucket anders ausgeht als vorgesehen; sonst null. */
async function zugangProblem(
  client: ReturnType<typeof createS3Client>,
  bucket: string,
  erlaubt: boolean,
): Promise<string | null> {
  try {
    await client.send(new HeadBucketCommand({ Bucket: bucket }));
    return erlaubt ? null : `${bucket} ist erreichbar, muss aber gesperrt sein.`;
  } catch (e) {
    if (!erlaubt && httpStatus(e) === 403) return null;
    return `${bucket} nicht prüfbar oder abgewiesen (${errorText(e)}).`;
  }
}

/** Schlüssel, unter dem nie eine Datei liegt; der Bereich entspricht der Schutzstufe. */
const probenSchluessel = (bereich: string) => `tenants/bereitschaft/${bereich}/${randomUUID()}.bin`;

/** Lesen erlaubt heißt hier: Die fehlende Datei wird als fehlend gemeldet, nicht verweigert. */
async function leseProblem(
  client: ReturnType<typeof createS3Client>,
  bucket: string,
  bereich: string,
): Promise<string | null> {
  try {
    await client.send(new GetObjectCommand({ Bucket: bucket, Key: probenSchluessel(bereich) }));
    return `${bucket} liefert eine Datei, die es nicht gibt.`;
  } catch (e) {
    return httpStatus(e) === 404 ? null : `Lesen in ${bucket} abgewiesen (${errorText(e)}).`;
  }
}

/** Das Portal liest einzelne Dateien und legt nur im Eingang ab; aufräumen darf es nicht. */
async function portalProblem(client: ReturnType<typeof createS3Client>): Promise<string | null> {
  const config = storageConfig();
  const problems = await Promise.all([
    leseProblem(client, config.S3_BUCKET_GOBD, 'gobd'),
    leseProblem(client, config.S3_BUCKET_GWG, 'gwg'),
    leseProblem(client, config.S3_BUCKET_GENERAL, 'none'),
  ]);
  const Key = probenSchluessel('none');
  try {
    await client.send(new PutObjectCommand({ Bucket: EINGANG_BUCKET, Key, Body: 'Probe' }));
    problems.push(await deleteProblem(EINGANG_BUCKET, Key));
  } catch (e) {
    problems.push(`Ablegen in ${EINGANG_BUCKET} abgewiesen (${errorText(e)}).`);
  }
  return problems.filter((problem) => problem !== null).join(' ') || null;
}

/** Rechte eines Dienstes mit dessen eigenen Zugangsdaten; Kanzleidateien schreibt sie nicht. */
async function checkZugang(zugang: Zugang): Promise<ReadinessCheck> {
  return timed(`s3-zugang:${zugang.name}`, async () => {
    const secretAccessKey = process.env[zugang.schluessel];
    if (!secretAccessKey) {
      return { status: 'fail', detail: `${zugang.schluessel} fehlt (./taxtronik doctor --fix).` };
    }
    const client = createS3Client({
      accessKeyId: `${storageConfig().S3_ACCESS_KEY}-${zugang.name}`,
      secretAccessKey,
    });
    const problems = (
      await Promise.all([
        ...zugang.erlaubt.map((bucket) => zugangProblem(client, bucket, true)),
        ...zugang.gesperrt.map((bucket) => zugangProblem(client, bucket, false)),
        zugang.probe?.(client) ?? null,
      ])
    ).filter((problem) => problem !== null);
    return problems.length > 0
      ? {
          status: 'fail',
          detail: `${problems.join(' ')} Läuft SeaweedFS mit der aktuellen Rechtevorlage? (./taxtronik --infra up -d --force-recreate seaweedfs)`,
        }
      : {
          status: 'ok',
          detail: [
            zugang.probe
              ? 'liest Dateien, legt nur im Eingang ab'
              : `erreicht ${zugang.erlaubt.length} Buckets`,
            ...(zugang.gesperrt.length > 0 ? [`abgewiesen an ${zugang.gesperrt.join(', ')}`] : []),
          ].join(', '),
        };
  });
}

async function checkObjectLock(
  bucket: string,
  expected: { mode: RequiredLockMode; years: number },
): Promise<ReadinessCheck> {
  return timed(`object-lock:${bucket}`, async () => {
    try {
      const res = await s3.send(new GetObjectLockConfigurationCommand({ Bucket: bucket }));
      const evaluation = evaluateObjectLockConfiguration(res.ObjectLockConfiguration, expected);
      return {
        status: evaluation.ok ? ('ok' as const) : ('fail' as const),
        detail: evaluation.detail,
      };
    } catch (e) {
      // Ein nicht verifizierbarer Modus darf das Deployment nicht grün
      // verlassen: COMPLIANCE statt GOVERNANCE würde die fristgerechte
      // GwG-Vernichtung technisch blockieren.
      return {
        status: 'fail' as const,
        detail: `Object-Lock-Konfiguration nicht verifizierbar (${(e as Error).message}).`,
      };
    }
  });
}

async function checkClamavSize(sizeBytes: number): Promise<ReadinessCheck> {
  return timed('clamav:size', async () => {
    // All-Zero-Payload in App-Upload-Größe. clamd bricht bei Überschreitung von
    // StreamMaxLength mit ERROR ab → beweist, dass die Deploy-Konfig >= Cap ist.
    const payload = Buffer.alloc(sizeBytes);
    const result = await scanBytes(payload);
    const mib = Math.round(sizeBytes / (1024 * 1024));
    if (result === 'CLEAN') {
      return { status: 'ok', detail: `${mib} MiB akzeptiert (StreamMaxLength >= Upload-Cap)` };
    }
    if (result === 'ERROR') {
      return {
        status: 'fail',
        detail: `Scan über ${mib} MiB fehlgeschlagen — clamd StreamMaxLength < ${mib} MiB? (clamd.conf: StreamMaxLength >= ${mib}M setzen).`,
      };
    }
    // INFECTED bei Nullbytes wäre absurd → als Fehler behandeln.
    return { status: 'fail', detail: `Unerwartetes Scan-Ergebnis: ${result}` };
  });
}

async function checkClamavEicar(): Promise<ReadinessCheck> {
  return timed('clamav:eicar', async () => {
    const result = await scanBytes(Buffer.from(EICAR, 'ascii'));
    if (result === 'INFECTED') {
      return { status: 'ok', detail: 'EICAR erkannt — Signaturen geladen' };
    }
    if (result === 'CLEAN') {
      return {
        status: 'fail',
        detail:
          'EICAR NICHT erkannt — ClamAV hat keine Signaturen geladen (freshclam?). Jeder Scan liefe „clean", Malware käme durch.',
      };
    }
    return { status: 'fail', detail: `EICAR-Scan fehlgeschlagen: ${result}` };
  });
}

/** STATS steht für alle drei gesperrten Kommandos; SHUTDOWN träfe bei alter Konfiguration den Scanner. */
async function checkClamavCommands(): Promise<ReadinessCheck> {
  return timed('clamav:kommandos', async () => {
    const { CLAMAV_HOST, CLAMAV_PORT } = storageConfig();
    const reply = await askClamAv(CLAMAV_HOST, CLAMAV_PORT, 'STATS', 5_000);
    return reply === 'COMMAND UNAVAILABLE'
      ? { status: 'ok', detail: 'STATS abgelehnt' }
      : {
          status: 'fail',
          detail:
            'clamd nimmt Betriebskommandos an. Läuft er mit infra/clamav/clamd.conf? (./taxtronik --infra up -d --force-recreate clamav)',
        };
  });
}

/** Meldung, wenn das Testobjekt nicht mit denselben Bytes zurückkommt; sonst null. */
async function readBackProblem(bucket: string, key: string, payload: Buffer) {
  try {
    const read = await fetchObjectBytes(bucket, key);
    return read.equals(payload) ? null : 'Gelesene Bytes weichen von den geschriebenen ab.';
  } catch (e) {
    return `Lesen fehlgeschlagen (${errorText(e)}).`;
  }
}

/** Meldung, wenn das Testobjekt nicht gelöscht werden konnte; sonst null. */
async function deleteProblem(bucket: string, key: string) {
  try {
    await deleteObject(bucket, key);
    return null;
  } catch (e) {
    return `Löschen fehlgeschlagen (${errorText(e)}) — Löschrecht der S3-Zugangsdaten prüfen. Das Testobjekt ${bucket}/${key} liegt noch im Speicher.`;
  }
}

async function checkStorageRoundtrip(): Promise<ReadinessCheck> {
  return timed('storage:roundtrip', async () => {
    const bucket = storageConfig().S3_BUCKET_GENERAL;
    const key = `_deploy-readiness/${randomUUID()}.bin`;
    const payload = Buffer.from(`deploy-readiness ${new Date().toISOString()}`, 'utf8');
    // Bewusst der lock-FREIE general-Bucket: ein Testobjekt in gobd/gwg wäre
    // jahrelang unlöschbar. Direkter PUT ohne Object-Lock.
    await s3.send(
      new PutObjectCommand({
        Bucket: bucket,
        Key: key,
        Body: payload,
        ContentLength: payload.length,
        ContentType: 'application/octet-stream',
      }),
    );
    // Gelöscht wird auch nach einem Lesefehler; gemeldet wird beides.
    const problems = [
      await readBackProblem(bucket, key, payload),
      await deleteProblem(bucket, key),
    ].filter((problem) => problem !== null);
    return problems.length > 0
      ? { status: 'fail', detail: problems.join(' ') }
      : { status: 'ok', detail: `put→get→delete ok (${bucket})` };
  });
}

/**
 * Führt alle Readiness-Prüfungen aus. `ok` ist false, sobald eine Prüfung
 * `fail` ist. Reihenfolge: erst die günstigen Read-Checks (Buckets, Lock,
 * Roundtrip, EICAR), zuletzt der teure Größen-Scan.
 */
export async function checkDeployReadiness(opts: ReadinessOptions = {}): Promise<ReadinessReport> {
  const config = storageConfig();
  const ablage = [
    config.S3_BUCKET_GOBD,
    config.S3_BUCKET_GWG,
    config.S3_BUCKET_GENERAL,
    config.S3_BUCKET_STAFF_PRIVATE,
  ];
  const appBuckets = [...ablage, EINGANG_BUCKET, backupsBucket()];

  const checks: ReadinessCheck[] = [];
  for (const b of appBuckets) checks.push(await checkBucketExists(b));
  checks.push(await checkObjectLock(config.S3_BUCKET_GOBD, { mode: 'COMPLIANCE', years: 10 }));
  checks.push(await checkObjectLock(config.S3_BUCKET_GWG, { mode: 'GOVERNANCE', years: 5 }));
  checks.push(await checkVersioning(config.S3_BUCKET_GENERAL, opts.generalAusgesetzt));
  for (const b of [config.S3_BUCKET_STAFF_PRIVATE, EINGANG_BUCKET]) {
    checks.push(await checkVersioning(b));
  }
  checks.push(
    await checkZugang({
      name: 'web',
      schluessel: 'S3_SECRET_KEY_WEB',
      erlaubt: ablage,
      gesperrt: [EINGANG_BUCKET, backupsBucket()],
    }),
  );
  checks.push(
    await checkZugang({
      name: 'portal',
      schluessel: 'S3_SECRET_KEY_PORTAL',
      erlaubt: [],
      // HeadBucket verlangt das Recht zum Auflisten; das Portal hat es nirgends.
      gesperrt: appBuckets,
      probe: portalProblem,
    }),
  );
  checks.push(
    await checkZugang({
      name: 'worker',
      schluessel: 'S3_SECRET_KEY_WORKER',
      erlaubt: appBuckets,
      gesperrt: [],
    }),
  );
  checks.push(await checkStorageRoundtrip());
  checks.push(await checkClamavCommands());
  checks.push(await checkClamavEicar());
  checks.push(await checkClamavSize(opts.clamavScanBytes ?? MAX_UPLOAD_BYTES));

  return { ok: checks.every((c) => c.status !== 'fail'), checks };
}
