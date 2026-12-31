// =============================================================================
// Deploy-Readiness-Check (Konfiguration, nicht nur Erreichbarkeit).
//
// `/api/health` (smoke_health im Deploy) prüft nur, OB Postgres/Redis/S3/ClamAV
// ERREICHBAR sind. Diese Prüfung geht eine Ebene tiefer und fängt genau die
// prod-spezifischen KONFIGURATIONS-Fehler, die sonst erst beim Kunden auffallen
// (z. B. der GwG-Upload, der nach einem Deploy still nicht mehr ging):
//
//   1. Alle S3-Buckets existieren (gobd, gwg, general, staff-private, backups).
//   2. Object-Lock folgt exakt der fachlichen Policy: gobd COMPLIANCE/10 Jahre,
//      gwg GOVERNANCE/5 Jahre mit kontrolliertem Bypass nur im bestätigten
//      Vernichtungsworkflow. Jede Abweichung ist ein Retention-Fehler.
//   3. ClamAV akzeptiert Uploads in App-Größe: ein Scan über MAX_UPLOAD_BYTES
//      muss durchlaufen (clamd `StreamMaxLength` >= Cap, N-6) — sonst scheitern
//      Browser-Uploads am konfigurierten 25-MiB-Limit als SCAN_ERROR.
//   4. ClamAV hat Signaturen geladen: der EICAR-Testvirus MUSS als INFECTED
//      erkannt werden — ohne Signaturen liefe jeder Scan „clean" und echte
//      Malware landete im GwG-/GoBD-Store.
//   5. Echter Storage-Roundtrip (put → get → delete) im `general`-Bucket —
//      beweist Schreiben/Lesen/Löschen mit den konfigurierten Credentials. Ein
//      abgelehntes Löschen ist ein Fehler: Das Löschrecht fehlt dann auch im
//      Betrieb, und das Testobjekt bleibt liegen.
//   6. Webdienst und Worker erreichen mit ihren eigenen Zugängen genau ihre
//      Buckets; der Webdienst wird am Bucket der Sicherungen abgewiesen. Läuft
//      SeaweedFS noch mit alter Rechtevorlage, fällt es hier auf. Die volle
//      Rechtematrix prüft die CI (scripts/s3-zugaenge.ts).
//
// Read-only bei den geschützten Buckets: Es wird NIE in gobd/gwg geschrieben,
// weil Testobjekte dort eine langfristige Retention erhielten. Der kontrollierte
// GwG-Bypass gehört ausschließlich in den Vernichtungsworkflow; der Roundtrip
// nutzt den lock-freien `general`-Bucket.
// =============================================================================

import { randomUUID } from 'node:crypto';
import {
  HeadBucketCommand,
  GetObjectLockConfigurationCommand,
  PutObjectCommand,
} from '@aws-sdk/client-s3';
import { createS3Client, s3 } from './client';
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

const errorText = (e: unknown): string =>
  e instanceof Error ? `${e.name}: ${e.message}` : String(e);

interface Zugang {
  /** Endung des Zugangsnamens, zugleich Name der Prüfung. */
  name: 'web' | 'worker';
  schluessel: string;
  erlaubt: string[];
  gesperrt: string[];
}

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
    const status = (e as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode;
    if (!erlaubt && status === 403) return null;
    return `${bucket} nicht prüfbar oder abgewiesen (${errorText(e)}).`;
  }
}

/** Rechte eines Dienstes mit dessen eigenen Zugangsdaten; schreibt nichts. */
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
      ])
    ).filter((problem) => problem !== null);
    return problems.length > 0
      ? {
          status: 'fail',
          detail: `${problems.join(' ')} Läuft SeaweedFS mit der aktuellen Rechtevorlage? (./taxtronik --infra up -d --force-recreate seaweedfs)`,
        }
      : {
          status: 'ok',
          detail: `erreicht ${zugang.erlaubt.length} Buckets${zugang.gesperrt.length > 0 ? `, abgewiesen an ${zugang.gesperrt.join(', ')}` : ''}`,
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
  const appBuckets = [...ablage, backupsBucket()];

  const checks: ReadinessCheck[] = [];
  for (const b of appBuckets) checks.push(await checkBucketExists(b));
  checks.push(await checkObjectLock(config.S3_BUCKET_GOBD, { mode: 'COMPLIANCE', years: 10 }));
  checks.push(await checkObjectLock(config.S3_BUCKET_GWG, { mode: 'GOVERNANCE', years: 5 }));
  checks.push(
    await checkZugang({
      name: 'web',
      schluessel: 'S3_SECRET_KEY_WEB',
      erlaubt: ablage,
      gesperrt: [backupsBucket()],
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
  checks.push(await checkClamavEicar());
  checks.push(await checkClamavSize(opts.clamavScanBytes ?? MAX_UPLOAD_BYTES));

  return { ok: checks.every((c) => c.status !== 'fail'), checks };
}
