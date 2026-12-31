// =============================================================================
// backup-drill-Worker — beweisbarer Restore-Test (Art. 32 Abs. 1 lit. d DSGVO,
// GoBD: „regelmäßige Überprüfung der Wirksamkeit der Maßnahmen").
//
// Monatlich: das letzte ERFOLGREICHE Backup aus dem Object-Store wird in eine
// Wegwerf-DB (`taxtronik_drill_<zufall>`) eingespielt (pg_restore mit exakt den Flags
// des Produktiv-Restores, restore.ts) und dort pro Tenant die Audit-Hash-Chain
// verifiziert. Damit ist nicht nur „Backup existiert", sondern „Backup ist
// wiederherstellbar UND inhaltlich intakt" nachgewiesen — verankert als
// Audit-Event (backup.drill.*) in der Hash-Chain der PRODUKTIV-DB.
//
// Ergebnis pro Tenant: tenant_setting `backup_drill_result` (Admin-Seite liest
// nur dieses Ergebnis). Fehlschlag → Notification an ADMIN/PARTNER
// (SYSTEM_BACKUP_FAILED, dedupliziert via upsertNotification). Ließ sich das
// Backup nicht einspielen oder prüfen, scheitert der Job und wird wiederholt;
// die Notification folgt dann erst nach dem letzten Versuch (DrillRun).
//
// Technik:
//   - pg_restore kommt aus dem Worker-Image (postgresql18-client, Dockerfile.
//     worker) — Client-Major MUSS >= Server-Major sein.
//   - Der Dump wird in eine private lokale Datei auf dem Backup-Volume
//     gestreamt und VOR pg_restore gegen BackupRecord.sha256/sizeBytes geprüft.
//     Dumps enthalten ausführbares SQL; eine Prüfung nach Restore wäre zu spät.
//     /tmp bleibt ein 64-MB-tmpfs, der Spool liegt unter BACKUP_DRILL_TMP_DIR.
//   - S-01: Die Owner-Verbindung (DATABASE_URL) ist kein Superuser und hat
//     bewusst kein CREATEDB. CREATE/DROP DATABASE, pg_restore und die Prüfung
//     der Wegwerf-DB laufen unter der eigenen Drill-Rolle (DATABASE_DRILL_URL,
//     taxtronik_drill: CREATEDB + BYPASSRLS, keine Rechte in der Produktiv-DB;
//     $executeRawUnsafe nur mit statischen Statements — kein User-Input).
//   - Default-ACLs (`ALTER DEFAULT PRIVILEGES FOR ROLE <Migrationsrolle>`) darf
//     nur diese Rolle selbst setzen; sie betreffen nur künftig angelegte
//     Objekte der Wegwerf-DB. Der Drill lässt genau diese TOC-Einträge aus
//     (pg_restore --list/--use-list) und spielt alle übrigen, inklusive
//     GRANT/REVOKE, mit den Flags des Produktiv-Restores ein. Eigene Einträge
//     der Dienstrollen entfernt auch der Produktiv-Restore (settleRestoredRoles).
//   - Rolleneinstellungen (pg_db_role_setting, z. B. lock_timeout der App-Rolle)
//     setzt und prüft der Drill bewusst nicht (Welle 15): Sie sind nicht Teil
//     des Dumps, die Drill-Rolle hat kein CREATEROLE und darf Einstellungen
//     anderer Rollen nicht ändern, und die Wegwerf-DB nutzt nie die App-Rolle.
//     DROP DATABASE entfernt ihre Einstellungen mit. Setzen und prüfen
//     übernimmt die Restore-CLI (CANONICAL_ROLE_SETTINGS, restore-security.ts).
//     Alles übrige nimmt der Drill ab wie sie (assertRestoreTargetSecurity).
// =============================================================================

import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { isAbsolute } from 'node:path';
import type { Readable } from 'node:stream';
import { GetObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { S3_BACKUP_TIMEOUTS } from '@taxtronik/storage/s3-timeouts';
import { createWorker } from '../worker-factory';
import { JOB_QUEUES } from '@taxtronik/config/job-queues';
import { resolveNotificationsTx } from '@taxtronik/db/notification';
import { PrismaClient } from '@taxtronik/db/prisma-client';
import { writeTenantSettingValue } from '@taxtronik/db/tenant-settings';
import { env } from '../env';
import { createPostgresAdapter } from '@taxtronik/db/prisma-adapter';
import { assertRestoreTargetSecurity } from '@taxtronik/db/restore-security';
import {
  EvidenceService,
  LocalTimestampAdapter,
  BACKUP_DRILL_RESULT_SETTING_KEY,
  verifyChainInSegments,
  type PersistedDrillResult,
  type VerificationResult,
} from '@taxtronik/evidence';
import { requiresExternalTsa } from '@taxtronik/evidence/tsa-policy';
import { withSystemContext } from '@taxtronik/db';
import { connection, type ChecksJob } from '../queues';
import { prismaOwner } from '../prisma-owner';
import { pgConnArgs, pgRestoreArgs } from '../pg-conn';
import { notify } from '../notify';
import { log } from '../logger';
import { timestampPortFor } from '../tsa-port';
import { errorMessage, isFinalAttempt, TenantRun } from '../tenant-run';
import { withVerifiedDrillFile } from './backup-drill-file';

// Je Abschnitt der Kettenprüfung eine Transaktion (verifyChainInSegments); das
// großzügige Limit entspricht audit-verify-check (P-1).
const VERIFY_TX_OPTIONS = { timeout: 120_000, maxWait: 5_000 } as const;

const s3 = new S3Client({
  endpoint: env.S3_ENDPOINT,
  region: env.S3_REGION,
  credentials: { accessKeyId: env.S3_ACCESS_KEY, secretAccessKey: env.S3_SECRET_KEY },
  forcePathStyle: true,
  requestHandler: S3_BACKUP_TIMEOUTS,
});

// Der Restore-Drill muss dieselbe externe TSA-Policy wie der tägliche
// Produktiv-Check verwenden. Andernfalls könnte ein wiederhergestelltes Backup
// trotz Self-Timestamps oder mit dem falschen Tenant-Anbieter grün werden.
const requireExternalTsa = requiresExternalTsa(env.NODE_ENV, process.env['EVIDENCE_REQUIRE_TSA']);

// record() selbst erzeugt keinen Zeitstempel; der Adapter wird ausschließlich
// vom separaten Verify-Pfad verwendet. So hängt das Persistieren eines
// fehlgeschlagenen Drills nicht von einem weiteren TSA-Netzaufruf ab.
const auditRecorder = new EvidenceService(new LocalTimestampAdapter());

/** Tenant-spezifischer Produktionsadapter; exportiert als schmaler Regressionstest-Seam. */
export async function restoreEvidenceServiceFor(tenantId: string): Promise<EvidenceService> {
  // F-12: reine Prüfung der wiederhergestellten Kette — in Produktion ohne Netz.
  return new EvidenceService(await timestampPortFor(tenantId, 'verify'));
}

/** Vollprüfung der wiederhergestellten Kette ab Genesis (exportiert für den DB-Test). */
export async function verifyRestoredChain(
  client: Pick<InstanceType<typeof PrismaClient>, '$transaction'>,
  evidenceService: EvidenceService,
  tenantId: string,
  txOptions: { timeout: number; maxWait: number } = VERIFY_TX_OPTIONS,
): Promise<VerificationResult> {
  return verifyChainInSegments(
    evidenceService,
    (work) => client.$transaction(work, txOptions),
    tenantId,
    { requireExternalTsa },
  );
}

/** Befund zu einem Tenant in der wiederhergestellten DB; wirft, wenn sie sich nicht prüfen lässt. */
async function verifyRestoredTenant(
  restored: InstanceType<typeof PrismaClient>,
  tenant: { id: string; createdAt: Date },
  backupFinishedAt: Date | null,
): Promise<Pick<PersistedDrillResult, 'ok' | 'auditChecked' | 'error'>> {
  const inDrill = await restored.tenant.findUnique({
    where: { id: tenant.id },
    select: { id: true },
  });
  if (!inDrill) {
    return { ...missingTenantResult(tenant.createdAt, backupFinishedAt), auditChecked: 0 };
  }
  const evidenceService = await restoreEvidenceServiceFor(tenant.id);
  const r = await verifyRestoredChain(restored, evidenceService, tenant.id);
  return {
    ok: r.ok,
    auditChecked: r.checked,
    error: r.ok
      ? null
      : `Audit-Hash-Chain auf der wiederhergestellten DB gebrochen${r.firstBreak ? ` (ab Audit-ID ${r.firstBreak.auditId})` : ''}`,
  };
}

/** Gleiche Verbindung, anderer DB-Name (Query — z. B. ?schema= — bleibt erhalten). */
export function withDbName(url: string, db: string): string {
  const u = new URL(url);
  u.pathname = `/${db}`;
  return u.toString();
}

/**
 * Entscheidet das Drill-Ergebnis für einen Tenant, der im Backup FEHLT:
 * jünger als das Backup → erwartbar (ok), älter → das Backup ist lückenhaft.
 * Exportiert für den Unit-Test.
 */
export function missingTenantResult(
  tenantCreatedAt: Date,
  backupFinishedAt: Date | null,
): { ok: boolean; error: string | null } {
  if (backupFinishedAt && tenantCreatedAt > backupFinishedAt) {
    return { ok: true, error: null }; // Tenant ist neuer als das Backup — beim nächsten Drill dabei.
  }
  return { ok: false, error: 'Tenant fehlt im wiederhergestellten Backup (Backup lückenhaft?)' };
}

/**
 * S-01: Verbindung der Drill-Rolle (Wartungs-DB) aus der validierten ENV
 * (DATABASE_DRILL_URL, Teil `backupDrill` des Worker-Profils). Ohne sie fallen
 * nur Dev/Test auf DATABASE_URL zurück; in Produktion verlangt schon das
 * Worker-Profil die Drill-Verbindung, und der Drill scheitert ohne sie mit
 * klarer Meldung statt mit der Owner-Rolle ohne CREATEDB.
 */
export function drillDatabaseUrl(source: {
  NODE_ENV?: string;
  DATABASE_URL: string;
  DATABASE_DRILL_URL?: string;
}): string {
  const drillUrl = source.DATABASE_DRILL_URL;
  if (drillUrl) return drillUrl;
  if (source.NODE_ENV === 'production') {
    throw new Error(
      'DATABASE_DRILL_URL fehlt: Der Restore-Drill braucht die Drill-Rolle taxtronik_drill.',
    );
  }
  return source.DATABASE_URL;
}

/**
 * TOC-Liste für den Drill-Restore ohne DEFAULT-ACL-Einträge (siehe Kopf).
 * Exportiert für den Unit-Test.
 */
export function drillRestoreList(toc: string): string {
  return toc
    .split(/\r?\n/)
    .filter((line) => !/^\d+; \d+ \d+ DEFAULT ACL /.test(line))
    .join('\n');
}

/** CREATE/DROP DATABASE dürfen nicht in einem Transaktionsblock laufen. */
async function onDrillServer(drillUrl: string, ...statements: string[]): Promise<void> {
  const admin = new PrismaClient({ adapter: createPostgresAdapter(drillUrl) });
  try {
    for (const statement of statements) await admin.$executeRawUnsafe(statement);
  } finally {
    await admin
      .$disconnect()
      .catch((e: unknown) =>
        log.warn({ err: (e as Error).message }, 'backup-drill: drill connection close failed'),
      );
  }
}

/**
 * An template0 kann niemand angemeldet sein; eine Sitzung an der üblichen Vorlage hielte das
 * Anlegen auf. Die Wegwerf-DB öffnet erst, wenn nur noch die Drill-Rolle hineinkommt: Fremde
 * Sitzungen darf diese nicht beenden, das Löschen scheiterte daran.
 */
export async function recreateDrillDb(drillUrl: string, database: string): Promise<void> {
  await onDrillServer(
    drillUrl,
    `CREATE DATABASE ${database} TEMPLATE template0 ALLOW_CONNECTIONS false`,
    `REVOKE ALL ON DATABASE ${database} FROM PUBLIC`,
    `ALTER DATABASE ${database} ALLOW_CONNECTIONS true`,
  );
}

export async function dropDrillDb(drillUrl: string, database: string): Promise<void> {
  await onDrillServer(drillUrl, `DROP DATABASE IF EXISTS ${database} WITH (FORCE)`).catch(
    (e: unknown) => log.warn({ err: (e as Error).message }, 'backup-drill: drop drill db failed'),
  );
}

/** BACKUP-DRILL-INTEGRITY-001: verify an exclusive local copy before invoking pg_restore. */
async function restoreIntoDrill(
  drillUrl: string,
  bucket: string,
  key: string,
  expectedSha: Uint8Array | null,
  expectedSize: bigint | null,
  database: string,
): Promise<void> {
  const res = await s3.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
  if (!res.Body) throw new Error('Backup-Objekt enthält keinen lesbaren Dump-Body.');
  await withVerifiedDrillFile({
    body: res.Body as Readable,
    expectedSha,
    expectedSize,
    restore: async (path) => {
      // Die Datei ist das einzige positionale pg_restore-Argument. Ein
      // relativer Pfad (relatives BACKUP_DRILL_TMP_DIR) könnte mit `-` beginnen
      // und würde dann als Option gelesen. Geprüft vor der Wegwerf-DB.
      if (!isAbsolute(path)) {
        throw new Error('Restore-Drill-Datei muss ein absoluter Pfad sein.');
      }
      await recreateDrillDb(drillUrl, database);
      await restoreVerifiedFile(drillUrl, path, database);
      // Dieselbe Abnahme wie ./taxtronik restore: Was dort abbräche, ist auch hier kein Erfolg.
      await assertRestoreTargetSecurity(
        withDbName(drillUrl, database),
        (url) => new PrismaClient({ adapter: createPostgresAdapter(url) }),
        'Diese Sicherung ließe sich nicht wiederherstellen.',
        { drill: true },
      );
    },
  });
}

async function restoreVerifiedFile(
  drillUrl: string,
  path: string,
  database: string,
): Promise<void> {
  const conn = pgConnArgs(withDbName(drillUrl, database));
  // Liste und Restore lesen dieselbe, bereits gegen den BackupRecord geprüfte
  // Datei; die Liste liegt im selben privaten Laufordner (wird mit entfernt).
  const toc = await runPgRestore(['--list', path], process.env, true);
  const listPath = `${path}.list`;
  await writeFile(listPath, drillRestoreList(toc), { flag: 'wx', mode: 0o600 });
  await runPgRestore(
    // R-02: dieselbe Flag-Liste wie der Produktiv-Restore (pgRestoreArgs aus
    // @taxtronik/db/pg-tools), angewendet auf die bereits vollständig gegen den
    // BackupRecord geprüfte Datei. ACLs/REVOKEs gehoeren zum wiederhergestellten
    // Sicherheitszustand. Die clusterweiten Rollen taxtronik_app, taxtronik_owner
    // und taxtronik_portal existieren in der Produktivinstanz und muessen deshalb
    // auch im Drill-Ziel die archivierten Grants erhalten.
    [`--use-list=${listPath}`, ...pgRestoreArgs(conn.args, path)],
    { ...process.env, ...conn.env },
    false,
  );
}

/**
 * Fester Programmname aus dem Worker-Image (postgresql18-client, siehe Kopf),
 * aufgelöst über PATH. Anders als die Restore-CLI (restore.ts) liest der Drill
 * kein PG_RESTORE_PATH: Keine Worker-Konfiguration setzt es, und so bestimmt
 * keine Laufzeitvariable, welches Programm startet.
 */
export const PG_RESTORE_PROGRAM = 'pg_restore';

async function runPgRestore(
  args: string[],
  childEnv: NodeJS.ProcessEnv,
  captureStdout: boolean,
): Promise<string> {
  // Ohne Shell: Argumente gehen unverändert als argv an pg_restore, Shell-
  // Metazeichen in Pfaden oder Verbindungswerten haben keine Wirkung.
  const child = spawn(PG_RESTORE_PROGRAM, args, {
    shell: false,
    stdio: ['ignore', captureStdout ? 'pipe' : 'ignore', 'pipe'],
    env: childEnv,
  });
  let stdout = '';
  child.stdout?.on('data', (c: Buffer) => {
    stdout += c.toString('utf8');
  });
  let stderr = '';
  child.stderr?.on('data', (c: Buffer) => {
    if (stderr.length < 1500) stderr += c.toString('utf8').slice(0, 1500 - stderr.length);
  });
  // Spawn-Fehler (ENOENT: pg_restore nicht im PATH)
  // emittiert 'error' — ohne Listener würde das unbehandelte Event den GESAMTEN
  // Worker-Prozess töten (uncaughtException → process.exit(1) in index.ts).
  // Gleiches Muster wie in backup-run.ts für pg_dump.
  const spawnState: { error: Error | null } = { error: null };
  const exit = new Promise<number>((resolve) => {
    child.on('close', (code) => resolve(code ?? -1));
    child.on('error', (e) => {
      spawnState.error = e;
      resolve(-1);
    });
  });

  const code = await exit;
  if (spawnState.error) {
    throw new Error(`pg_restore konnte nicht gestartet werden: ${spawnState.error.message}`);
  }
  if (code !== 0) throw new Error(`pg_restore exit ${code}: ${stderr.slice(0, 1500)}`);
  return stdout;
}

/**
 * Ergebnis persistieren + in der Produktiv-Chain verankern.
 * S-01: über die App-Rolle im SYSTEM-Kontext des Tenants (withSystemContext).
 */
async function persistTenantResult(tenantId: string, result: PersistedDrillResult): Promise<void> {
  await withSystemContext(tenantId, async (tx) => {
    await writeTenantSettingValue(tx, {
      tenantId,
      key: BACKUP_DRILL_RESULT_SETTING_KEY,
      value: result,
    });
    // GoBD-/DSGVO-Beweiswert: der Drill ist erst „durchgeführt", wenn er in
    // der (produktiven) Audit-Hash-Chain steht — Erfolg UND Fehlschlag.
    await auditRecorder.record(tx, {
      tenantId,
      actorType: 'SYSTEM',
      actorId: null,
      action: result.ok ? 'backup.drill.completed' : 'backup.drill.failed',
      resourceType: 'backup',
      resourceId: result.backupKey,
      after: { ...result },
    });
    if (result.ok) {
      await resolveNotificationsTx(tx, {
        tenantId,
        tenantWide: true,
        kinds: ['SYSTEM_BACKUP_FAILED'],
      });
    }
  });
}

async function notifyTenantAdmins(
  tenantId: string,
  result: PersistedDrillResult,
  aborted: boolean,
): Promise<void> {
  // Eigener Schlüssel für Abbrüche: Ein ungelesener Befund zum selben Backup
  // würde sonst durch den Abbruch der Wiederholung ersetzt (Dedupe in notify).
  const backup = result.backupKey ?? 'none';
  await withSystemContext(tenantId, async (tx) => {
    const admins = await tx.staffUser.findMany({
      where: { tenantId, active: true, roles: { some: { role: { in: ['ADMIN', 'PARTNER'] } } } },
      select: { id: true },
    });
    await notify(
      tx,
      admins.map((a) => ({
        tenantId,
        staffId: a.id,
        kind: 'SYSTEM_BACKUP_FAILED' as const,
        title: '⚠ Restore-Test fehlgeschlagen',
        body: result.error ?? 'Der monatliche Backup-Wiederherstellungstest ist fehlgeschlagen.',
        href: '/staff/admin',
        resourceType: 'backup_drill',
        resourceId: aborted ? `${backup}#abbruch` : backup,
      })),
    );
  });
}

/**
 * Ergebnisse eines Versuchs. Jeder Versuch steht mit Ergebnis und Audit-Eintrag
 * fest. Ein nicht durchführbarer Restore oder eine abgebrochene Prüfung lässt
 * den Job am Ende scheitern (BACKUP_RETRY wiederholt ihn); die Admins werden
 * dann erst nach dem letzten Versuch gemahnt. Ein Befund am Backup selbst
 * (Kettenbruch, fehlender Tenant, kein Backup) ist endgültig: Er wird sofort
 * gemeldet, auch wenn der Lauf bei einem anderen Tenant abbricht, und löst
 * keine Wiederholung aus.
 */
class DrillRun {
  private ok = true;
  readonly run = new TenantRun('backup-drill');

  constructor(private readonly finalAttempt: boolean) {}

  /** Endgültiges Ergebnis der Prüfung eines Tenants. */
  async settle(tenantId: string, result: PersistedDrillResult): Promise<void> {
    await this.save(tenantId, result);
    if (!result.ok) await this.notify(tenantId, result, false);
  }

  /** Kein Ergebnis, weil Restore oder Prüfung abbrach. */
  async abort(tenantId: string, result: PersistedDrillResult): Promise<void> {
    await this.save(tenantId, result);
    if (this.finalAttempt) await this.notify(tenantId, result, true);
  }

  finish(tenants: number): { ok: boolean; tenants: number } {
    this.run.throwIfFailed();
    return { ok: this.ok, tenants };
  }

  private async save(tenantId: string, result: PersistedDrillResult): Promise<void> {
    if (!result.ok) this.ok = false;
    await this.run.step({ tenantId }, () => persistTenantResult(tenantId, result));
  }

  private async notify(
    tenantId: string,
    result: PersistedDrillResult,
    aborted: boolean,
  ): Promise<void> {
    await this.run.step(
      { tenantId },
      () => notifyTenantAdmins(tenantId, result, aborted),
      'Hinweis nicht gespeichert',
    );
  }
}

async function runDrill(finalAttempt: boolean): Promise<{ ok: boolean; tenants: number }> {
  const drill = new DrillRun(finalAttempt);
  // Per-run names prevent a retry/second worker from dropping another active
  // drill. Only this internally generated ASCII identifier reaches DDL.
  const database = `taxtronik_drill_${randomBytes(12).toString('hex')}`;
  const checkedAt = new Date().toISOString();
  // S-01: Restore-Drill als Betriebswartung: Tenant-Liste und die
  // installationsweite Backup-Historie liest der Owner-Client.
  const tenants = await prismaOwner.tenant.findMany({ select: { id: true, createdAt: true } });

  const latest = await prismaOwner.backupRecord.findFirst({
    where: { status: 'SUCCESS', key: { not: null }, bucket: { not: null } },
    orderBy: { finishedAt: 'desc' },
  });
  if (!latest?.key || !latest.bucket) {
    const result: PersistedDrillResult = {
      checkedAt,
      ok: false,
      backupKey: null,
      backupFinishedAt: null,
      auditChecked: 0,
      error: 'Kein erfolgreiches Backup vorhanden — Restore-Test nicht möglich.',
    };
    for (const t of tenants) await drill.settle(t.id, result);
    return drill.finish(tenants.length);
  }

  const base = {
    backupKey: latest.key,
    backupFinishedAt: latest.finishedAt?.toISOString() ?? null,
  };

  let drillPrisma: InstanceType<typeof PrismaClient> | undefined;
  let drillUrl: string | undefined;
  try {
    try {
      drillUrl = drillDatabaseUrl(env);
      await restoreIntoDrill(
        drillUrl,
        latest.bucket,
        latest.key,
        latest.sha256 ?? null,
        latest.sizeBytes ?? null,
        database,
      );
    } catch (err) {
      const result: PersistedDrillResult = {
        checkedAt,
        ...base,
        ok: false,
        auditChecked: 0,
        error: `Restore fehlgeschlagen: ${errorMessage(err)}`,
      };
      drill.run.record(
        { tenantId: null },
        new Error(result.error!, { cause: err }),
        'kein Restore',
      );
      for (const t of tenants) await drill.abort(t.id, result);
      return drill.finish(tenants.length);
    }

    // Verifikation auf der WIEDERHERGESTELLTEN DB (eigener Prisma-Client der
    // Drill-Rolle: Owner aller wiederhergestellten Objekte, BYPASSRLS).
    drillPrisma = new PrismaClient({
      adapter: createPostgresAdapter(withDbName(drillUrl, database)),
    });
    const restored = drillPrisma;
    const createdAt = new Map(tenants.map((t) => [t.id, t.createdAt]));
    await drill.run.forEachTenant([...createdAt.keys()], async (tenantId) => {
      let result: PersistedDrillResult;
      try {
        result = {
          checkedAt,
          ...base,
          ...(await verifyRestoredTenant(
            restored,
            { id: tenantId, createdAt: createdAt.get(tenantId)! },
            latest.finishedAt,
          )),
        };
      } catch (err) {
        await drill.abort(tenantId, {
          checkedAt,
          ...base,
          ok: false,
          auditChecked: 0,
          error: `Drill-Verifikation fehlgeschlagen: ${errorMessage(err)}`,
        });
        throw err;
      }
      await drill.settle(tenantId, result);
    });
    return drill.finish(tenants.length);
  } finally {
    // Result/audit writes and disconnect can fail independently of restore.
    // Neither may bypass cleanup of this run's private scratch database.
    try {
      await drillPrisma?.$disconnect();
    } finally {
      // Ohne Drill-URL wurde keine Wegwerf-DB angelegt.
      if (drillUrl) await dropDrillDb(drillUrl, database);
    }
  }
}

export const backupDrillWorker = createWorker<ChecksJob>(
  JOB_QUEUES.backupDrill.name,
  async (job) => {
    const r = await runDrill(isFinalAttempt(job));
    log.info(r, 'backup-drill: done');
    return r;
  },
  { connection, concurrency: 1 },
);
