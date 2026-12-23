// =============================================================================
// Restore-Runner — Spiegelpartner zu runner.ts
//
// Holt einen pg_dump aus dem Object-Store und spielt ihn via pg_restore in die
// konfigurierte DB ein. Optional: List-Mode (was wäre verfügbar?) und
// Smoke-Test nach Restore.
//
// Aufruf:
//   pnpm tsx apps/web/src/server/backup/restore.ts --list
//   pnpm tsx apps/web/src/server/backup/restore.ts --key <s3-key> --target-url postgres://...
//   pnpm tsx apps/web/src/server/backup/restore.ts --latest --target-url postgres://...
//   pnpm tsx apps/web/src/server/backup/restore.ts --file <pfad>   (lokale Dump-Datei,
//     z. B. aus `runner --out-file`; KEINE S3-/BackupRecord-Hash-Verifikation)
//
// Integrität der S3-Quelle (--key/--latest), fail-closed:
//   Der SHA-256 des geladenen Objekts muss zu einem erfolgreichen BackupRecord
//   passen. Fehlt der Eintrag oder ist er nicht lesbar (z. B. nach Verlust der
//   Datenbank), bricht der Restore ab, außer der Betreiber übergibt
//     --expect-sha256 <64 Hex>   erwarteter Hash aus eigener Aufzeichnung
//                                (Off-Site-Manifest); wird geprüft, auch bei --file
//     --allow-unverified         ausdrückliche Freigabe ohne jede Hash-Prüfung
//   --latest wählt nur Objekte mit erfolgreichem BackupRecord; ist die Abfrage
//   nicht möglich, verlangt es einen der beiden Schalter.
//
// Sicherheits-Voraussetzungen:
//   - Mutierende Aufrufe verlangen explizit --target-url oder --production-target.
//     Es gibt keinen stillen DATABASE_URL-Fallback.
//   - --production-target wird nur vom quieszierten Operator-Wrapper akzeptiert.
//   - --production-target verlangt immer --confirm-overwrite, jedes andere Ziel
//     dann, wenn es nicht leer ist
//   - Eine gefüllte oder mit Standardrechten vorbereitete Ziel-DB (neuer Server)
//     wird ersetzt, nicht überschrieben: Der Dump kommt in eine neue Datenbank
//     und erst nach bestandener Abnahme an deren Stelle
//     (packages/db/src/restore-target.ts). Der bisherige Stand bleibt als
//     gesperrte Datenbank `<name>_vor_restore_<zeit>` erhalten.
//   - pg_restore muss im PATH sein
//   - Die Ziel-Verbindung braucht das Recht auf ALTER ROLE (Migrationsrolle/
//     Superuser): Die Rolleneinstellungen der Ziel-DB setzt die CLI selbst
//     (Welle 15, CANONICAL_ROLE_SETTINGS), weil pg_dump sie nicht enthält.
//     Für das Ersetzen zusätzlich CREATE DATABASE und Zugriff auf die
//     Wartungsdatenbank `postgres`.
// =============================================================================

import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { PassThrough } from 'node:stream';
import { pathToFileURL } from 'node:url';
import { GetObjectCommand, ListObjectsV2Command, S3Client } from '@aws-sdk/client-s3';
import { S3_BACKUP_TIMEOUTS } from '@taxtronik/storage/s3-timeouts';
import type { Readable } from 'node:stream';
import { PrismaClient } from '@taxtronik/db/prisma-client';
import { env } from '@taxtronik/config';
import { createPostgresAdapter } from '@taxtronik/db/prisma-adapter';
import { pgConnArgs, pgRestoreArgs } from '@taxtronik/db/pg-tools';
import { fmtBytes } from '@/lib/fmt';
import { prismaOwner } from '@/server/db/prisma-owner';
import {
  applyCanonicalRoleSettings,
  assertRestoreRolesPresent,
  assertRestoreTargetSecurity,
} from '@taxtronik/db/restore-security';
import { isSameDatabase, replaceDatabase } from '@taxtronik/db/restore-target';
import { heldDispatchesReport, holdWaitingDispatches } from './restore-outgoing';

const BACKUP_BUCKET = process.env['S3_BUCKET_BACKUPS'] ?? 'backups';

export const PRODUCTION_RESTORE_CONFIRMATION = 'RESTORE_TAXTRONIK_PRODUCTION_DATABASE';

export interface CliArgs {
  list: boolean;
  latest: boolean;
  key?: string;
  file?: string;
  targetUrl?: string;
  productionTarget: boolean;
  productionConfirmation?: string;
  releaseVersion?: string;
  confirmOverwrite: boolean;
  smokeTest: boolean;
  /** Vom Betreiber übergebener erwarteter SHA-256 des Dumps (64 Hex, klein). */
  expectSha256?: string;
  /** Ausdrückliche Freigabe: S3-Objekt ohne verifizierbaren Hash einspielen. */
  allowUnverified?: boolean;
  /** Nur Quelle laden und prüfen, kein Ziel berühren (Operator-Wrapper vor dem Dienststopp). */
  checkSource?: boolean;
}

function requiredOptionValue(argv: string[], index: number, option: string): string {
  const value = argv[index + 1];
  if (!value || value.startsWith('--')) {
    throw new Error(`${option} erwartet genau einen nicht-leeren Wert.`);
  }
  return value;
}

function assertPostgresTargetUrl(value: string): void {
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    throw new Error('--target-url ist keine gueltige URL.');
  }
  if (parsed.protocol !== 'postgres:' && parsed.protocol !== 'postgresql:') {
    throw new Error('--target-url muss mit postgres:// oder postgresql:// beginnen.');
  }
}

function explicitTargetUrl(value: string): string {
  const url = value === 'env:RESTORE_TARGET_URL' ? process.env['RESTORE_TARGET_URL'] : value;
  if (!url) throw new Error('RESTORE_TARGET_URL fehlt für die explizite Zieloption.');
  assertPostgresTargetUrl(url);
  return url;
}

/**
 * Optionen zur Prüfung der Quelle (--expect-sha256, --allow-unverified,
 * --check-source); jede andere Option ist unbekannt. Liefert die Zahl der
 * zusätzlich verbrauchten Argumente.
 */
function parseSourceCheckOption(
  argv: string[],
  index: number,
  out: CliArgs,
  claim: (option: string) => void,
): number {
  const a = argv[index];
  if (a === '--expect-sha256') {
    claim(a);
    const value = requiredOptionValue(argv, index, a).toLowerCase();
    if (!/^[0-9a-f]{64}$/.test(value)) {
      throw new Error('--expect-sha256 erwartet einen SHA-256-Wert aus genau 64 Hex-Zeichen.');
    }
    out.expectSha256 = value;
    return 1;
  }
  if (a === '--allow-unverified') {
    claim(a);
    out.allowUnverified = true;
    return 0;
  }
  if (a === '--check-source') {
    claim(a);
    out.checkSource = true;
    return 0;
  }
  throw new Error(`Unbekannte Restore-Option: ${a ?? '<leer>'}`);
}

function assertIntegrityOptions(out: CliArgs): void {
  if (out.expectSha256 && out.allowUnverified) {
    throw new Error(
      '--expect-sha256 und --allow-unverified schließen sich aus: entweder prüfen oder ausdrücklich ungeprüft freigeben.',
    );
  }
  if (out.allowUnverified && out.file) {
    throw new Error(
      '--allow-unverified gilt nur für S3-Quellen (--latest, --key); eine --file-Quelle wird nie gegen einen BackupRecord geprüft.',
    );
  }
}

function assertProductionOptions(out: CliArgs): void {
  if (out.productionTarget) {
    if (out.productionConfirmation !== PRODUCTION_RESTORE_CONFIRMATION) {
      throw new Error(
        '--production-target erfordert die exakte Bestaetigung ' +
          `--confirm-production-restore ${PRODUCTION_RESTORE_CONFIRMATION}.`,
      );
    }
    if (!out.releaseVersion || !/^\d+\.\d+\.\d+$/.test(out.releaseVersion)) {
      throw new Error(
        '--production-target erfordert --release-version X.Y.Z passend zum wiederhergestellten Backup.',
      );
    }
    if (!out.confirmOverwrite) {
      throw new Error(
        '--production-target ersetzt die Produktivdatenbank und erfordert --confirm-overwrite.',
      );
    }
  } else if (out.productionConfirmation !== undefined) {
    throw new Error(
      '--confirm-production-restore ist nur zusammen mit --production-target erlaubt.',
    );
  } else if (out.releaseVersion !== undefined) {
    throw new Error('--release-version ist nur zusammen mit --production-target erlaubt.');
  }
}

/**
 * Strikter, side-effect-freier Parser. Der Operator-Wrapper validiert dieselben
 * Invarianten vor jedem Containerstart/-stop; diese zweite Schicht schuetzt
 * direkte CLI-Aufrufe und verhindert, dass unbekannte Optionen still ignoriert
 * werden.
 */
export function parseRestoreArgs(argv: string[]): CliArgs {
  const out: CliArgs = {
    list: false,
    latest: false,
    productionTarget: false,
    confirmOverwrite: false,
    smokeTest: true,
  };
  const seen = new Set<string>();
  const claim = (option: string): void => {
    if (seen.has(option)) throw new Error(`Option doppelt angegeben: ${option}`);
    seen.add(option);
  };

  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--list') {
      claim(a);
      out.list = true;
    } else if (a === '--latest') {
      claim(a);
      out.latest = true;
    } else if (a === '--key') {
      claim(a);
      out.key = requiredOptionValue(argv, i, a);
      i++;
    } else if (a === '--file') {
      claim(a);
      out.file = requiredOptionValue(argv, i, a);
      i++;
    } else if (a === '--target-url') {
      claim(a);
      out.targetUrl = explicitTargetUrl(requiredOptionValue(argv, i, a));
      i++;
    } else if (a === '--production-target') {
      claim(a);
      out.productionTarget = true;
    } else if (a === '--confirm-production-restore') {
      claim(a);
      out.productionConfirmation = requiredOptionValue(argv, i, a);
      i++;
    } else if (a === '--release-version') {
      claim(a);
      out.releaseVersion = requiredOptionValue(argv, i, a);
      i++;
    } else if (a === '--confirm-overwrite') {
      claim(a);
      out.confirmOverwrite = true;
    } else if (a === '--no-smoke-test') {
      claim(a);
      out.smokeTest = false;
    } else {
      i += parseSourceCheckOption(argv, i, out, claim);
    }
  }

  if (out.list) {
    if (seen.size !== 1) {
      throw new Error(
        '--list ist read-only und darf nicht mit weiteren Optionen kombiniert werden.',
      );
    }
    return out;
  }

  const sourceCount = Number(out.latest) + Number(Boolean(out.key)) + Number(Boolean(out.file));
  if (sourceCount !== 1) {
    throw new Error('Genau eine Quelle ist Pflicht: --latest, --key <s3-key> oder --file <pfad>.');
  }
  assertIntegrityOptions(out);

  const targetCount = Number(Boolean(out.targetUrl)) + Number(out.productionTarget);
  if (targetCount !== 1) {
    throw new Error(
      'Genau ein Ziel ist Pflicht: --target-url <postgres-url> oder --production-target.',
    );
  }

  assertProductionOptions(out);

  return out;
}

/**
 * Lokale Dump-Datei (--file): SHA-256 + Größe berechnen für Transparenz.
 * KEINE Verifikation gegen einen BackupRecord (es gibt keinen — die Quelle
 * ist eine Datei, kein S3-Objekt). Spiegelt fetchToTempFile, ohne Download.
 */
async function hashLocalFile(filePath: string): Promise<{ sha: string; size: number }> {
  const hash = createHash('sha256');
  let size = 0;
  const tap = new PassThrough();
  tap.on('data', (c: Buffer) => {
    hash.update(c);
    size += c.length;
  });
  await pipeline(createReadStream(filePath), tap);
  return { sha: hash.digest('hex'), size };
}

function s3Client(): S3Client {
  return new S3Client({
    endpoint: env.S3_ENDPOINT,
    region: env.S3_REGION,
    credentials: { accessKeyId: env.S3_ACCESS_KEY, secretAccessKey: env.S3_SECRET_KEY },
    forcePathStyle: true,
    requestHandler: S3_BACKUP_TIMEOUTS,
  });
}

async function listBackups(): Promise<Array<{ key: string; size: number; modified: Date }>> {
  const s3 = s3Client();
  const out: Array<{ key: string; size: number; modified: Date }> = [];
  let token: string | undefined;
  do {
    const r = await s3.send(
      new ListObjectsV2Command({
        Bucket: BACKUP_BUCKET,
        Prefix: 'pgdump/',
        ContinuationToken: token,
      }),
    );
    for (const obj of r.Contents ?? []) {
      if (obj.Key && obj.Size != null && obj.LastModified) {
        out.push({ key: obj.Key, size: obj.Size, modified: obj.LastModified });
      }
    }
    token = r.IsTruncated ? r.NextContinuationToken : undefined;
  } while (token);
  return out.sort((a, b) => b.modified.getTime() - a.modified.getTime());
}

async function fetchToTempFile(key: string) {
  const s3 = s3Client();
  const r = await s3.send(new GetObjectCommand({ Bucket: BACKUP_BUCKET, Key: key }));
  return spoolRestoreFile(r.Body as Readable);
}

export async function spoolRestoreFile(body: Readable, parent = tmpdir()) {
  // P-6: nicht den ganzen Dump in den RAM laden (OOM bei großen Backups).
  // Private random directory + exclusive creation prevent following an existing
  // path/symlink. Interrupted downloads must also remove sensitive partial dumps.
  let directory: string | undefined;
  try {
    directory = await mkdtemp(join(parent, 'taxtronik-restore-'));
    const path = join(directory, 'restore.dump');
    const hash = createHash('sha256');
    let size = 0;
    const tap = new PassThrough();
    tap.on('data', (c: Buffer) => {
      hash.update(c);
      size += c.length;
    });
    await pipeline(body, tap, createWriteStream(path, { flags: 'wx', mode: 0o600 }));
    const ownedDirectory = directory;
    return {
      path,
      sha: hash.digest('hex'),
      size,
      cleanup: () => rm(ownedDirectory, { recursive: true, force: true }),
    };
  } catch (error) {
    if (directory) await rm(directory, { recursive: true, force: true });
    throw error;
  } finally {
    body.destroy();
  }
}

/** Ergebnis der BackupRecord-Abfrage: „kein Eintrag" ist kein Abfragefehler. */
export type BackupRecordLookup =
  { kind: 'found'; sha: string } | { kind: 'missing' } | { kind: 'error'; message: string };

/**
 * P-6: Hash-Verifikation gegen den in der DB hinterlegten BackupRecord.sha256.
 * Wer Schreibzugriff auf den S3-Bucket hat, könnte sonst das Dump-Objekt
 * unbemerkt austauschen — Restore würde das Tampering nicht bemerken.
 * `missing`: kein erfolgreicher Eintrag mit Hash (Backup vor Hash-Aufzeichnung
 * oder fremdes Objekt). `error`: die Abfrage selbst scheiterte (Datenbank
 * verloren oder nicht erreichbar). Beides ist kein verifizierter Hash; der
 * Aufrufer bricht ab, solange der Betreiber nichts ausdrücklich freigibt.
 */
async function lookupBackupRecordSha(key: string): Promise<BackupRecordLookup> {
  try {
    const rec = await prismaOwner.backupRecord.findFirst({
      where: { key, status: 'SUCCESS' },
      orderBy: { finishedAt: 'desc' },
      select: { sha256: true },
    });
    if (!rec?.sha256) return { kind: 'missing' };
    return { kind: 'found', sha: Buffer.from(rec.sha256).toString('hex') };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { kind: 'error', message: (message.trim().split('\n')[0] ?? '').slice(0, 300) };
  }
}

export type RestoreIntegrityDecision = { ok: true; note: string } | { ok: false; message: string };

const INTEGRITY_OVERRIDE_HINT =
  'Erwarteten Hash aus der eigenen Aufzeichnung (Off-Site-Manifest) mit --expect-sha256 <hex> übergeben ' +
  'oder das Objekt mit --allow-unverified ausdrücklich ungeprüft freigeben.';

/**
 * Fail-closed-Entscheidung über den geladenen Dump. Ein lesbarer BackupRecord
 * wird immer geprüft; --expect-sha256 und --allow-unverified ersetzen nur einen
 * fehlenden oder nicht lesbaren Eintrag, nie einen abweichenden.
 */
export function decideRestoreIntegrity(input: {
  key: string;
  actualSha: string;
  record: BackupRecordLookup;
  expectSha256?: string;
  allowUnverified?: boolean;
}): RestoreIntegrityDecision {
  const { key, actualSha, record } = input;
  if (input.expectSha256 && input.expectSha256 !== actualSha) {
    return {
      ok: false,
      message:
        `Hash-Mismatch gegen --expect-sha256: erwartet ${input.expectSha256}, gelesen ${actualSha}. ` +
        'Das Objekt ist nicht der erwartete Dump. Restore abgebrochen.',
    };
  }
  if (record.kind === 'found') {
    if (record.sha !== actualSha) {
      return {
        ok: false,
        message:
          `Hash-Mismatch: erwartet ${record.sha.slice(0, 16)}…, gelesen ${actualSha.slice(0, 16)}…. ` +
          'Backup wurde nach Erstellung verändert (Tampering oder Storage-Defekt). Restore abgebrochen.',
      };
    }
    return { ok: true, note: 'Hash gegen BackupRecord verifiziert ✓' };
  }
  const reason =
    record.kind === 'error'
      ? `BackupRecord-Abfrage fehlgeschlagen (${record.message})`
      : `Kein erfolgreicher BackupRecord mit Hash für ${key}`;
  if (input.expectSha256) {
    return { ok: true, note: `Hash gegen --expect-sha256 verifiziert ✓ (${reason}).` };
  }
  if (input.allowUnverified) {
    return {
      ok: true,
      note: `WARNUNG: ${reason}. Dump wird UNGEPRÜFT eingespielt (--allow-unverified), sha256=${actualSha}.`,
    };
  }
  return {
    ok: false,
    message:
      `${reason} — der Hash des Objekts ist nicht verifizierbar. Restore abgebrochen, Ziel-DB unverändert. ` +
      `sha256 des geladenen Objekts: ${actualSha}. ${INTEGRITY_OVERRIDE_HINT}`,
  };
}

/**
 * --latest: jüngstes Objekt mit erfolgreichem BackupRecord. Ein Objekt, das nur
 * im Bucket-Listing steht, wird nicht gewählt. Ist die Abfrage nicht möglich,
 * gilt das jüngste Objekt des Listings nur mit ausdrücklichem Schalter.
 */
async function selectLatestBackupKey(args: CliArgs): Promise<string> {
  const backups = await listBackups();
  if (backups.length === 0) {
    throw new Error('Kein Backup vorhanden — kann nicht „--latest" wiederherstellen.');
  }
  for (const backup of backups) {
    const record = await lookupBackupRecordSha(backup.key);
    if (record.kind === 'found') return backup.key;
    if (record.kind === 'error') {
      if (!args.expectSha256 && !args.allowUnverified) {
        throw new Error(
          `BackupRecord-Abfrage fehlgeschlagen (${record.message}) — „--latest" kann kein Objekt mit erfolgreichem Eintrag bestimmen. ` +
            `Restore abgebrochen. ${INTEGRITY_OVERRIDE_HINT}`,
        );
      }
      process.stdout.write(
        `  WARNUNG: BackupRecord-Abfrage fehlgeschlagen (${record.message}) — „--latest" nimmt das jüngste Objekt des Bucket-Listings.\n`,
      );
      return backups[0]!.key;
    }
  }
  throw new Error(
    'Kein Objekt im Backup-Bucket hat einen erfolgreichen BackupRecord — „--latest" wählt kein Objekt ohne Eintrag. ' +
      'Objekt mit --key <s3-key> und --expect-sha256 <hex> oder --allow-unverified ausdrücklich benennen.',
  );
}

/** S3-Quelle (--key/--latest): laden und vor jeder Verwendung fail-closed prüfen. */
async function fetchVerifiedBackup(
  args: CliArgs,
): Promise<{ path: string; cleanup: () => Promise<void> }> {
  const key = args.key ?? (await selectLatestBackupKey(args));

  process.stdout.write(`Lade Backup ${key} aus dem Object-Store …\n`);
  const dl = await fetchToTempFile(key);
  process.stdout.write(`  ${fmtBytes(dl.size)}, sha256=${dl.sha.slice(0, 16)}…\n`);

  // P-6: Tampering-Schutz. BackupRecord enthält den am Schreibzeitpunkt
  // berechneten Hash; weicht der heruntergeladene davon ab, hat jemand
  // das Object im Bucket ersetzt → abort. Ohne verifizierbaren Hash ebenfalls
  // abort, solange der Betreiber nichts ausdrücklich freigibt.
  const decision = decideRestoreIntegrity({
    key,
    actualSha: dl.sha,
    record: await lookupBackupRecordSha(key),
    expectSha256: args.expectSha256,
    allowUnverified: args.allowUnverified,
  });
  if (!decision.ok) {
    try {
      await dl.cleanup();
    } catch {
      console.warn('[restore] Temp-Datei konnte nicht gelöscht werden:', dl.path);
    }
    throw new Error(decision.message);
  }
  process.stdout.write(`  ${decision.note}\n`);
  return { path: dl.path, cleanup: dl.cleanup };
}

interface DumpSource {
  /** Pfad der Dump-Datei, die pg_restore liest. */
  path: string;
  /** Nur für Temp-Downloads: Die --file-Quelle gehört dem Aufrufer und bleibt erhalten. */
  cleanup?: () => Promise<void>;
}

/** Lokale Datei (--file) oder S3-Objekt (--key/--latest), jeweils mit Hash-Prüfung. */
async function obtainDump(args: CliArgs): Promise<DumpSource> {
  if (!args.file) return fetchVerifiedBackup(args);
  // P-6-Hinweis: Im Datei-Modus entfällt die Hash-Verifikation gegen den
  // BackupRecord — die Quelle ist eine Datei, kein S3-Objekt mit DB-Referenz.
  // Wir berechnen den lokalen SHA trotzdem und geben ihn für die manuelle
  // Nachverfolgung (Air-Gapped-Transfer) aus.
  process.stdout.write(`Lokale Dump-Datei: ${args.file}\n`);
  const { sha, size } = await hashLocalFile(args.file);
  process.stdout.write(`  ${fmtBytes(size)}, sha256=${sha.slice(0, 16)}…\n`);
  if (args.expectSha256 && args.expectSha256 !== sha) {
    throw new Error(
      `Hash-Mismatch gegen --expect-sha256: erwartet ${args.expectSha256}, gelesen ${sha}. ` +
        'Die Datei ist nicht der erwartete Dump. Restore abgebrochen.',
    );
  }
  process.stdout.write(
    args.expectSha256
      ? `  Hash gegen --expect-sha256 verifiziert ✓\n`
      : `  HINWEIS: Datei-Quelle → keine Hash-Verifikation gegen BackupRecord (DB-Referenz entfällt).\n`,
  );
  return { path: args.file };
}

async function releaseDump(source: DumpSource): Promise<void> {
  try {
    await source.cleanup?.();
  } catch {
    console.warn('[restore] Temp-Datei konnte nicht gelöscht werden:', source.path);
  }
}

interface TargetProbe {
  $queryRaw<T>(query: TemplateStringsArray): Promise<T>;
  $disconnect(): Promise<void>;
}

type TargetProbeFactory = (targetUrl: string) => TargetProbe;

export async function targetIsEmpty(
  targetUrl: string,
  probeFactory: TargetProbeFactory = (url) =>
    new PrismaClient({ adapter: createPostgresAdapter(url) }) as unknown as TargetProbe,
): Promise<boolean> {
  const probe = probeFactory(targetUrl);
  try {
    // Nicht nur Prisma betrachten: Auch eine fremd/vorher manuell angelegte
    // Tabelle, View oder Sequenz macht `pg_restore --clean` destruktiv. Eigene
    // Schemas und Funktionen zählen ebenso: Reste davon können Objekte des Dumps
    // festhalten. Ausnahmen sind Systemschemas, TOAST-Interna und Funktionen aus
    // Extensions (postgres-init.sh legt drei an).
    const rows = await probe.$queryRaw<{ hasUserObjects: boolean }[]>`
      SELECT EXISTS (
        SELECT 1
          FROM pg_catalog.pg_class AS c
          JOIN pg_catalog.pg_namespace AS n ON n.oid = c.relnamespace
         WHERE n.nspname NOT IN ('pg_catalog', 'information_schema')
           AND n.nspname NOT LIKE 'pg_toast%'
           AND c.relkind IN ('r', 'p', 'v', 'm', 'S', 'f')
      ) OR EXISTS (
        SELECT 1 FROM pg_catalog.pg_namespace AS n
         WHERE n.nspname NOT IN ('pg_catalog', 'information_schema', 'public')
           AND n.nspname NOT LIKE 'pg\\_%'
      ) OR EXISTS (
        SELECT 1
          FROM pg_catalog.pg_proc AS p
          JOIN pg_catalog.pg_namespace AS n ON n.oid = p.pronamespace
         WHERE n.nspname = 'public'
           AND NOT EXISTS (
             SELECT 1 FROM pg_catalog.pg_depend AS d
              WHERE d.classid = 'pg_catalog.pg_proc'::regclass
                AND d.objid = p.oid AND d.deptype = 'e'
           )
      ) AS "hasUserObjects"
    `;
    if (typeof rows[0]?.hasUserObjects !== 'boolean') {
      throw new Error('Ziel-DB-Leerheitspruefung lieferte kein gueltiges Ergebnis.');
    }
    return !rows[0].hasUserObjects;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(`Ziel-DB-Leerheitspruefung fehlgeschlagen: ${message}`, { cause: error });
  } finally {
    await probe.$disconnect();
  }
}

async function runPgRestore(filePath: string, targetUrl: string): Promise<void> {
  // P-2: Passwort via PGPASSWORD, nicht via --dbname=postgresql://user:pw@…
  const connArgs = pgConnArgs(targetUrl);
  // P-9: --single-transaction → ganz oder gar nicht. Fehler in einer Tabelle
  // rollt den gesamten Restore zurück, statt einen halb-konsistenten Zustand
  // zu hinterlassen. Bei Compliance-Software die einzig richtige Strategie.
  // R-02: dieselbe Flag-Liste wie der Restore-Drill des Workers (pgRestoreArgs).
  await runPgRestoreProcess(pgRestoreArgs(connArgs.args, filePath), connArgs.env);
}

async function runPgRestoreProcess(
  args: string[],
  env: Record<string, string> = {},
): Promise<void> {
  const path = process.env['PG_RESTORE_PATH'] ?? 'pg_restore';
  const child = spawn(path, args, {
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, ...env },
  });
  let stderr = '';
  child.stderr.on('data', (c: Buffer) => {
    stderr += c.toString('utf8');
  });
  child.stdout.on('data', () => {
    /* swallow */
  });
  // 'error' abfangen: bei Startfehlern (ENOENT etc.) feuert 'exit' nie —
  // ohne Listener wäre das eine uncaught exception plus ein ewig hängendes await.
  const code: number = await new Promise((res, rej) => {
    child.on('exit', (c) => res(c ?? -1));
    child.on('error', (err) =>
      rej(new Error(`pg_restore konnte nicht gestartet werden: ${err.message}`)),
    );
  });
  if (code !== 0) {
    throw new Error(`pg_restore exit ${code}: ${stderr.slice(0, 2000)}`);
  }
}

async function smokeTest(targetUrl: string): Promise<void> {
  const probe = new PrismaClient({ adapter: createPostgresAdapter(targetUrl) });
  try {
    const tenants = await probe.tenant.count();
    const audits = await probe.auditLog.count();
    process.stdout.write(
      `  Smoke-Test: ${tenants} Tenants, ${audits} Audit-Einträge erreichbar.\n`,
    );
    // Hash-Chain stichprobenartig prüfen — letzten Eintrag pro Tenant
    if (tenants > 0 && audits > 0) {
      const sample = await probe.auditLog.findFirst({
        orderBy: { id: 'desc' },
        select: { id: true, prevHash: true, thisHash: true },
      });
      if (sample) {
        process.stdout.write(
          `  Letzter Audit-Eintrag #${String(sample.id)} mit Hash ${Buffer.from(sample.thisHash).toString('hex').slice(0, 16)}…\n`,
        );
      }
    }
  } finally {
    await probe.$disconnect();
  }
}

/**
 * Welle 15: setzt die kanonischen Rolleneinstellungen der Ziel-DB
 * (CANONICAL_ROLE_SETTINGS), die pg_dump nicht enthält, und meldet das Ergebnis.
 */
async function applyRoleSettingsBeforeRestore(targetUrl: string): Promise<void> {
  const applied = await applyCanonicalRoleSettings(
    targetUrl,
    (url) => new PrismaClient({ adapter: createPostgresAdapter(url) }),
  );
  process.stdout.write(
    applied.length > 0
      ? `  Rolleneinstellungen gesetzt: ${applied.join(', ')}\n`
      : `  Rolleneinstellungen bereits kanonisch.\n`,
  );
}

/**
 * Hält an, was zum Sicherungszeitpunkt auf seinen Versand wartete
 * (restore-outgoing.ts). Läuft vor der Freigabe der Datenbank, damit kein Worker
 * es vorher aufgreift; scheitert der Schritt, gilt der Restore als gescheitert.
 */
async function holdOutgoing(targetUrl: string): Promise<void> {
  const db = new PrismaClient({ adapter: createPostgresAdapter(targetUrl) });
  try {
    process.stdout.write(heldDispatchesReport(await holdWaitingDispatches(db)));
  } finally {
    await db.$disconnect();
  }
}

/**
 * Spielt den Dump in eine leere Datenbank ein und nimmt sie ab. `consequence`
 * beschreibt den Zustand nach einer gescheiterten Abnahme.
 */
async function restoreIntoEmpty(
  path: string,
  targetUrl: string,
  options: { smokeTest: boolean; consequence?: string },
): Promise<void> {
  // Welle 15: Rolleneinstellungen (pg_db_role_setting, z. B. lock_timeout der
  // App-Rolle) sind nicht Teil des Dumps. Erst nach allen Vorprüfungen und
  // vor pg_restore setzen: Fehlt das Recht dazu, bleiben die Daten unberührt.
  await applyRoleSettingsBeforeRestore(targetUrl);
  process.stdout.write(`Spiele in DB ein …\n`);
  await runPgRestore(path, targetUrl);
  await assertRestoreTargetSecurity(
    targetUrl,
    (url) => new PrismaClient({ adapter: createPostgresAdapter(url) }),
    options.consequence,
  );
  await holdOutgoing(targetUrl);
  if (options.smokeTest) await smokeTest(targetUrl);
}

/**
 * Standardrechte (ALTER DEFAULT PRIVILEGES) der Ziel-DB gelten für jede Tabelle,
 * die pg_restore anlegt; der Dump nimmt sie nicht zurück, und die Abnahme lehnt
 * die zu weiten Rechte ab. infra/scripts/postgres-init.sh setzt sie auf jedem
 * neuen Server, also genau im Fall des Totalverlusts.
 */
async function targetHasDefaultPrivileges(targetUrl: string): Promise<boolean> {
  const probe = new PrismaClient({ adapter: createPostgresAdapter(targetUrl) });
  try {
    const rows = await probe.$queryRaw<{ present: boolean }[]>`
      SELECT EXISTS (SELECT 1 FROM pg_catalog.pg_default_acl) AS "present"
    `;
    return rows[0]?.present !== false;
  } finally {
    await probe.$disconnect();
  }
}

/** Unberührte Ziel-DB: direkt einspielen. Sonst: neue Datenbank, dann Austausch. */
async function restoreIntoTarget(path: string, targetUrl: string, args: CliArgs): Promise<void> {
  const empty = await targetIsEmpty(targetUrl);
  if (empty && !(await targetHasDefaultPrivileges(targetUrl))) {
    await restoreIntoEmpty(path, targetUrl, args);
    return;
  }
  if (!empty && !args.confirmOverwrite) {
    throw new Error(
      'ZIEL-DB IST NICHT LEER. Der Restore ersetzt sie durch den Stand des Dumps. ' +
        'Bitte erneut mit --confirm-overwrite aufrufen, wenn das gewollt ist.',
    );
  }
  // Nur --production-target stoppt App, Worker und n8n und sperrt den Start bis
  // zum passenden Release. Sonst tauschte der Restore ihnen die Datenbank aus.
  const productionUrl = process.env['DATABASE_URL'];
  if (!empty && args.targetUrl && productionUrl && isSameDatabase(args.targetUrl, productionUrl)) {
    throw new Error(
      'Das Ziel ist die gefüllte Produktivdatenbank (DATABASE_URL). ' +
        'Sie wird nur mit --production-target ersetzt; nichts verändert.',
    );
  }
  // Der Austausch verlangt, dass niemand mit der Ziel-DB verbunden ist.
  await prismaOwner.$disconnect();
  process.stdout.write(
    `Ziel-DB ${empty ? 'hat eigene Standardrechte' : 'ist gefüllt'}: ` +
      'Der Dump wird in eine neue Datenbank eingespielt und erst nach der Abnahme übernommen.\n',
  );
  const retained = await replaceDatabase({
    targetUrl,
    createAdmin: (url) => new PrismaClient({ adapter: createPostgresAdapter(url) }),
    fill: (url) =>
      restoreIntoEmpty(path, url, {
        smokeTest: args.smokeTest,
        consequence: 'Der eingespielte Stand wird nicht übernommen.',
      }),
    log: (message) => process.stdout.write(`  ${message}\n`),
  });
  process.stdout.write(
    `  Bisheriger Stand: Datenbank ${retained} (Verbindungen gesperrt, belegt Speicherplatz).\n` +
      `  Nach der fachlichen Abnahme löschen: DROP DATABASE "${retained}";\n`,
  );
}

async function printBackupList(): Promise<void> {
  const backups = await listBackups();
  if (backups.length === 0) {
    process.stdout.write(`Keine Backups in Bucket „${BACKUP_BUCKET}" gefunden.\n`);
    return;
  }
  process.stdout.write(`Verfügbare Backups (${backups.length}, neueste zuerst):\n`);
  for (const b of backups) {
    process.stdout.write(`  ${b.modified.toISOString()}  ${fmtBytes(b.size)}  ${b.key}\n`);
  }
}

export async function main() {
  const args = parseRestoreArgs(process.argv.slice(2));

  if (args.list) {
    await printBackupList();
    process.exit(0);
  }

  if (args.checkSource) {
    const source = await obtainDump(args);
    try {
      // Ausgabe nach /dev/null statt --list: liest auch alle Daten, nicht nur das
      // Inhaltsverzeichnis, und findet damit abgeschnittene Archive.
      await runPgRestoreProcess(['--file=/dev/null', source.path]);
    } finally {
      await releaseDump(source);
    }
    process.stdout.write('✓ Restore-Quelle vollständig lesbar; nichts verändert.\n');
    return;
  }

  if (args.productionTarget && process.env['TAXTRONIK_PRODUCTION_RESTORE_QUIESCED'] !== '1') {
    throw new Error(
      '--production-target darf nur über `./taxtronik restore` nach verifiziertem Stop von App, Worker und n8n ausgeführt werden.',
    );
  }

  const targetUrl = args.targetUrl ?? process.env['DATABASE_URL'];
  if (!targetUrl) {
    throw new Error('DATABASE_URL fehlt für das explizit gewählte --production-target.');
  }

  // ACLs/REVOKEs sind Teil des Backups: taxtronik_app und (S-01) taxtronik_owner
  // muessen vor pg_restore mit sicheren Attributen existieren (B6).
  await assertRestoreRolesPresent(
    targetUrl,
    (url) => new PrismaClient({ adapter: createPostgresAdapter(url) }),
  );

  const source = await obtainDump(args);
  try {
    await restoreIntoTarget(source.path, targetUrl, args);
  } finally {
    await releaseDump(source);
  }
  process.stdout.write(
    `✓ Restore abgeschlossen; Rollenrechte, Rolleneinstellungen und RLS geprüft.\n`,
  );

  if (args.productionTarget) {
    process.stdout.write(
      '\nPRODUKTIONS-RESTORE ABGESCHLOSSEN — App, Worker und n8n bleiben absichtlich gestoppt.\n' +
        '  1. Audit-Chain, RLS/Rollen und Migrationsstand prüfen.\n' +
        '  2. Den zum Backup passenden signierten Release-Vertrag aktivieren.\n' +
        '  3. Erst danach Dienste starten und Login-/Modul-Smoke durchführen.\n' +
        '  4. Oben gemeldeten angehaltenen Versand prüfen und bewusst freigeben.\n',
    );
  } else {
    process.stdout.write(
      '\nNächste Schritte für das isolierte Ziel:\n' +
        '  1. pnpm verify:chain    (Hash-Chain + Archive prüfen)\n' +
        '  2. RLS/Rollen und Migrationsstand gegen den vorgesehenen Release prüfen.\n' +
        '  3. Manuell anmelden + Smoke-Test der wichtigsten Module\n' +
        '  4. Oben gemeldeten angehaltenen Versand prüfen und bewusst freigeben.\n',
    );
  }
}

const invokedAsCli =
  process.argv[1] !== undefined && import.meta.url === pathToFileURL(resolve(process.argv[1])).href;

if (invokedAsCli) {
  main()
    // Sonst wartet der Prozess noch auf das Leerlauf-Limit des Verbindungspools.
    .then(() => prismaOwner.$disconnect())
    .catch((err) => {
      process.stderr.write(`Restore fehlgeschlagen: ${(err as Error).message}\n`);
      process.exit(1);
    });
}
