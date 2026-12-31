// Fachkatalog: BACKUP-DRILL-INTEGRITY-001
import { createHash } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { Readable } from 'node:stream';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { pgRestoreArgs } from '@taxtronik/db/pg-tools';

const h = vi.hoisted(() => ({
  send: vi.fn(),
  spawn: vi.fn(),
  abnahme: vi.fn(),
  ddl: vi.fn(),
  backup: vi.fn(),
  verify: vi.fn(),
  record: vi.fn(),
  notify: vi.fn(),
  tenants: [] as Array<{ id: string; createdAt: Date }>,
  disconnect: vi.fn(),
  adminDisconnect: vi.fn(),
  clientUrls: [] as string[],
  // S-01: Die Drill-Verbindung kommt aus der validierten ENV (Teil backupDrill).
  env: { DATABASE_URL: '', NODE_ENV: 'development', DATABASE_DRILL_URL: '' as string | undefined },
}));
vi.mock('bullmq', () => import('./mocks/bullmq'));
vi.mock('../../queues', () => ({ connection: {} }));
vi.mock('node:child_process', () => ({ spawn: h.spawn }));
vi.mock('@aws-sdk/client-s3', () => ({
  S3Client: class {
    send = h.send;
  },
  GetObjectCommand: class {
    constructor(readonly input: unknown) {}
  },
}));
vi.mock('@taxtronik/config', () => ({ env: h.env }));
vi.mock('../../prisma-owner', () => ({
  prismaOwner: {
    tenant: { findMany: async () => h.tenants },
    backupRecord: { findFirst: h.backup },
    // S-01: Die Owner-Verbindung darf keine Datenbanken anlegen.
    $executeRawUnsafe: () => {
      throw new Error('owner connection must not run drill DDL');
    },
  },
}));
vi.mock('@taxtronik/db/prisma-client', () => ({
  PrismaClient: class {
    tenant = { findUnique: async ({ where }: { where: { id: string } }) => where };
    $transaction = async (callback: (tx: object) => unknown) => callback({});
    $executeRawUnsafe = h.ddl;
    $disconnect: () => Promise<void>;
    constructor({ adapter }: { adapter: { url: string } }) {
      h.clientUrls.push(adapter.url);
      // Wegwerf-DB (Prüfung) vs. Wartungsverbindung für CREATE/DROP DATABASE.
      this.$disconnect = new URL(adapter.url).pathname.startsWith('/taxtronik_drill_')
        ? h.disconnect
        : h.adminDisconnect;
    }
  },
}));
vi.mock('@taxtronik/db/prisma-adapter', () => ({
  createPostgresAdapter: (url: string) => ({ url }),
}));
// Die Abnahme selbst belegt restore-security.test.ts gegen PostgreSQL.
vi.mock('@taxtronik/db/restore-security', () => ({ assertRestoreTargetSecurity: h.abnahme }));
vi.mock('@taxtronik/db/tenant-settings', () => ({ writeTenantSettingValue: vi.fn() }));
vi.mock('@taxtronik/db/notification', () => ({ resolveNotificationsTx: vi.fn() }));
vi.mock('@taxtronik/evidence', () => ({
  EvidenceService: class {
    record = h.record;
  },
  // Die Prüfung selbst belegt backup-drill-verify-db.test.ts gegen PostgreSQL.
  verifyChainInSegments: h.verify,
  LocalTimestampAdapter: class {},
  BACKUP_DRILL_RESULT_SETTING_KEY: 'backup_drill_result',
}));
// S-01: Ergebnis, Audit und Hinweise im SYSTEM-Kontext des Tenants (App-Rolle).
vi.mock('@taxtronik/db', () => ({
  withSystemContext: async (_tenant: string, fn: (tx: object) => unknown) =>
    fn({ staffUser: { findMany: async () => [{ id: 'admin-1' }] } }),
}));
vi.mock('../../notify', () => ({ notify: h.notify }));
vi.mock('../../tsa-port', () => ({ timestampPortFor: vi.fn() }));
vi.mock('../../logger', () => ({ log: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));

import { processors } from './mocks/bullmq';
import { drillRestoreList, PG_RESTORE_PROGRAM } from '../backup-drill';

const OWNER_URL =
  'postgresql://taxtronik_owner:owner-password@postgres:5432/taxtronik?schema=public';
const DRILL_URL =
  'postgresql://taxtronik_drill:drill-password@postgres:5432/postgres?schema=public';
const TOC = [
  ';',
  '; Archive created at 2026-10-06 18:44:17 CEST',
  '3201; 2615 2200 SCHEMA - app taxtronik',
  '3202; 826 614572 DEFAULT ACL public DEFAULT PRIVILEGES FOR TABLES taxtronik',
  '3203; 826 614573 DEFAULT ACL public DEFAULT PRIVILEGES FOR SEQUENCES taxtronik',
  '3204; 0 0 ACL public TABLE audit_log taxtronik',
].join('\n');

/** pg_restore-Attrappe: --list liefert die TOC, jeder Restore endet mit `exit`. */
function fakePgRestore(args: string[], exit = 0) {
  const child = Object.assign(new EventEmitter(), {
    stdout: new EventEmitter(),
    stderr: new EventEmitter(),
  });
  queueMicrotask(() => {
    if (args[0] === '--list') child.stdout.emit('data', Buffer.from(TOC));
    child.emit('close', args[0] === '--list' ? 0 : exit);
  });
  return child;
}

describe('BACKUP-DRILL-INTEGRITY-001: real job rejects altered S3 bytes before pg_restore', () => {
  const original = Buffer.from('trusted original dump');
  let directory: string;
  beforeEach(async () => {
    vi.clearAllMocks();
    h.clientUrls.length = 0;
    h.tenants = [{ id: 'tenant-1', createdAt: new Date('2020-01-01') }];
    h.env.DATABASE_URL = OWNER_URL;
    h.env.NODE_ENV = 'development';
    directory = await mkdtemp(join(tmpdir(), 'drill-job-test-'));
    vi.stubEnv('BACKUP_DRILL_TMP_DIR', directory);
    h.env.DATABASE_DRILL_URL = DRILL_URL;
    h.backup.mockResolvedValue({
      key: 'backup.dump',
      bucket: 'backups',
      finishedAt: new Date(),
      sha256: createHash('sha256').update(original).digest(),
      sizeBytes: BigInt(original.length),
    });
    h.send.mockImplementation(async () => ({ Body: Readable.from([original]) }));
    h.verify.mockResolvedValue({ ok: true, checked: 2 });
    h.abnahme.mockResolvedValue(undefined);
    h.ddl.mockResolvedValue(0);
    h.disconnect.mockResolvedValue(undefined);
    h.adminDisconnect.mockResolvedValue(undefined);
    h.record.mockResolvedValue(undefined);
    h.spawn.mockImplementation((_program: string, args: string[]) => fakePgRestore(args));
  });
  afterEach(async () => {
    vi.unstubAllEnvs();
    await rm(directory, { recursive: true, force: true });
  });

  it('checks the DB digest before any restore process or scratch database is created', async () => {
    const changed = Buffer.from(original);
    changed[0] = changed[0]! ^ 1;
    h.send.mockResolvedValue({ Body: Readable.from([changed]) });
    await expect(processors.get('backup-drill')!({ data: {} })).rejects.toThrow(
      /^backup-drill: 1 Eintrag fehlgeschlagen \(ohne Tenant: Restore fehlgeschlagen: /,
    );
    expect(h.spawn).not.toHaveBeenCalled();
    expect(h.ddl.mock.calls.some(([sql]) => String(sql).startsWith('CREATE DATABASE'))).toBe(false);
    expect(h.record).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ action: 'backup.drill.failed' }),
    );
    expect(await readdir(directory)).toEqual([]);
  });

  // Meldete der Drill hier Erfolg, fiele eine unbrauchbare Sicherung erst im Ernstfall auf.
  it('scheitert an der Abnahme des Restores und räumt die Wegwerf-DB ab', async () => {
    h.abnahme.mockRejectedValue(new Error('Portalrolle taxtronik_portal besitzt'));
    await expect(processors.get('backup-drill')!({ data: {} })).rejects.toThrow(
      /Restore fehlgeschlagen: Portalrolle taxtronik_portal besitzt/,
    );
    expect(h.spawn).toHaveBeenCalledTimes(2);
    const [ziel, , , optionen] = h.abnahme.mock.calls[0]!;
    expect(new URL(ziel as string).pathname).toMatch(/^\/taxtronik_drill_[0-9a-f]{24}$/);
    expect(new URL(ziel as string).username).toBe('taxtronik_drill');
    expect(optionen).toEqual({ drill: true });
    expect(h.verify).not.toHaveBeenCalled();
    expect(String(h.ddl.mock.calls.at(-1)![0])).toMatch(
      /^DROP DATABASE IF EXISTS taxtronik_drill_/,
    );
  });

  it('hands pg_restore the same verified local bytes, only then verifies and cleans the scratch database', async () => {
    let restoredPath = '';
    let restoredBytes: Buffer | undefined;
    let restoreList = '';
    h.spawn.mockImplementation((_program: string, args: string[]) => {
      if (args[0] === '--list') return fakePgRestore(args);
      restoredPath = args.at(-1)!;
      const child = Object.assign(new EventEmitter(), { stderr: new EventEmitter() });
      void Promise.all([
        readFile(restoredPath),
        readFile(args[0]!.slice('--use-list='.length), 'utf8'),
      ])
        .then(([bytes, list]) => {
          restoredBytes = bytes;
          restoreList = list;
          child.emit('close', 0);
        })
        .catch((error: unknown) => child.emit('error', error));
      return child;
    });
    const result = await processors.get('backup-drill')!({ data: {} });
    expect(result).toMatchObject({ ok: true });
    expect(restoredBytes).toEqual(original);
    expect(h.spawn).toHaveBeenCalledTimes(2);
    // Die TOC stammt aus derselben geprüften Datei; nur Default-ACLs der
    // Migrationsrolle entfallen, GRANT/REVOKE bleiben Teil des Drills.
    expect(h.spawn.mock.calls[0]![1]).toEqual(['--list', restoredPath]);
    expect(restoreList).toBe(drillRestoreList(TOC));
    expect(restoreList).not.toContain('DEFAULT ACL');
    expect(restoreList).toContain('ACL public TABLE audit_log taxtronik');
    // R-02: exakt die Flag-Liste des Produktiv-Restores (pgRestoreArgs, @taxtronik/db/pg-tools).
    const restoreArgs = h.spawn.mock.calls[1]![1] as string[];
    expect(restoreArgs[0]).toBe(`--use-list=${restoredPath}.list`);
    expect(restoreArgs.slice(1, 6)).toEqual([
      '--clean',
      '--if-exists',
      '--no-owner',
      '--single-transaction',
      '--exit-on-error',
    ]);
    const connection = restoreArgs.slice(6, -1);
    expect(restoreArgs.slice(1)).toEqual(pgRestoreArgs(connection, restoredPath));
    // S-01: Restore, Prüfung und CREATE/DROP DATABASE laufen unter der Drill-Rolle.
    expect(connection.slice(0, 6)).toEqual([
      '-h',
      'postgres',
      '-p',
      '5432',
      '-U',
      'taxtronik_drill',
    ]);
    expect(connection[7]).toMatch(/^taxtronik_drill_[0-9a-f]{24}$/);
    expect(h.spawn.mock.calls[1]![2]).toMatchObject({ env: { PGPASSWORD: 'drill-password' } });
    expect(h.clientUrls.length).toBeGreaterThan(0);
    for (const url of h.clientUrls) expect(new URL(url).username).toBe('taxtronik_drill');
    expect(h.send).toHaveBeenCalledTimes(1);
    expect(h.verify).toHaveBeenCalledTimes(1);
    // Niemand außer der Drill-Rolle öffnet die Wegwerf-DB, auch nicht kurz nach dem Anlegen.
    const [angelegt, entzogen, geoeffnet] = h.ddl.mock.calls.map(([sql]) => String(sql));
    const [, name] =
      /^CREATE DATABASE (taxtronik_drill_[0-9a-f]{24}) TEMPLATE template0 ALLOW_CONNECTIONS false$/.exec(
        angelegt!,
      )!;
    expect(entzogen).toBe(`REVOKE ALL ON DATABASE ${name} FROM PUBLIC`);
    expect(geoeffnet).toBe(`ALTER DATABASE ${name} ALLOW_CONNECTIONS true`);
    expect(h.ddl.mock.calls.at(-1)?.[0]).toContain('DROP DATABASE IF EXISTS taxtronik_drill_');
    expect(restoredPath.startsWith(directory)).toBe(true);
    expect(await readdir(directory)).toEqual([]);
  });

  it.each(['restore-audit', 'success-audit', 'disconnect'])(
    'drops the scratch database despite %s failure',
    async (stage) => {
      if (stage === 'restore-audit') {
        h.spawn.mockImplementationOnce(() => {
          const child = Object.assign(new EventEmitter(), { stderr: new EventEmitter() });
          queueMicrotask(() => child.emit('close', 1));
          return child;
        });
      }
      if (stage === 'disconnect')
        h.disconnect.mockRejectedValueOnce(new Error('disconnect failed'));
      else h.record.mockRejectedValueOnce(new Error('audit failed'));

      await expect(processors.get('backup-drill')!({ data: {} })).rejects.toThrow(
        /audit failed|disconnect failed/,
      );
      const create = h.ddl.mock.calls.find(([sql]) =>
        String(sql).startsWith('CREATE DATABASE'),
      )?.[0] as string;
      const [, , name] = create.split(' ');
      expect(name).toMatch(/^taxtronik_drill_[0-9a-f]{24}$/);
      expect(h.ddl).toHaveBeenLastCalledWith(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
      expect(await readdir(directory)).toEqual([]);
    },
  );

  it('S-01: fails closed in production without the drill role and never runs drill DDL', async () => {
    h.env.DATABASE_DRILL_URL = undefined;
    h.env.NODE_ENV = 'production';
    await expect(processors.get('backup-drill')!({ data: {} })).rejects.toThrow(
      'DATABASE_DRILL_URL fehlt',
    );
    expect(h.send).not.toHaveBeenCalled();
    expect(h.spawn).not.toHaveBeenCalled();
    expect(h.ddl).not.toHaveBeenCalled();
    expect(h.record).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        action: 'backup.drill.failed',
        after: expect.objectContaining({
          error: expect.stringContaining('DATABASE_DRILL_URL fehlt'),
        }),
      }),
    );
  });

  it('starts the fixed pg_restore program without a shell and ignores PG_RESTORE_PATH', async () => {
    vi.stubEnv('PG_RESTORE_PATH', '/tmp/x; touch /tmp/pwned');
    await expect(processors.get('backup-drill')!({ data: {} })).resolves.toMatchObject({
      ok: true,
    });
    expect(h.spawn).toHaveBeenCalledTimes(2);
    for (const [program, args, options] of h.spawn.mock.calls as [
      string,
      string[],
      { shell?: unknown },
    ][]) {
      expect(program).toBe(PG_RESTORE_PROGRAM);
      expect(options.shell).toBe(false);
      expect(isAbsolute(args.at(-1)!)).toBe(true);
    }
  });

  it('rejects a relative spool path before creating a scratch database or starting pg_restore', async () => {
    // Relatives BACKUP_DRILL_TMP_DIR mit führendem `-`: Als positionales
    // Argument läse pg_restore den Dateipfad sonst als Option.
    const cwd = process.cwd();
    process.chdir(directory);
    try {
      vi.stubEnv('BACKUP_DRILL_TMP_DIR', '-spool');
      await expect(processors.get('backup-drill')!({ data: {} })).rejects.toThrow('absoluter Pfad');
    } finally {
      process.chdir(cwd);
    }
    expect(h.spawn).not.toHaveBeenCalled();
    expect(h.ddl.mock.calls.some(([sql]) => String(sql).startsWith('CREATE DATABASE'))).toBe(false);
    expect(h.record).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        action: 'backup.drill.failed',
        after: expect.objectContaining({
          error: expect.stringContaining('absoluter Pfad'),
        }),
      }),
    );
    expect(await readdir(join(directory, '-spool'))).toEqual([]);
  });

  it('reports a missing S3 response body without creating a scratch database', async () => {
    h.send.mockResolvedValueOnce({});
    await expect(processors.get('backup-drill')!({ data: {} })).rejects.toThrow('Dump-Body');
    expect(h.spawn).not.toHaveBeenCalled();
    expect(h.record).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        after: expect.objectContaining({
          error: expect.stringContaining('keinen lesbaren Dump-Body'),
        }),
      }),
    );
  });

  describe('Fehler eines Laufs mit Wiederholung (BACKUP_RETRY: zwei Versuche)', () => {
    const attempt = (attemptsMade: number) =>
      processors.get('backup-drill')!({ data: {}, attemptsMade, opts: { attempts: 2 } });
    const failedAudits = () =>
      h.record.mock.calls.filter(([, entry]) => entry.action === 'backup.drill.failed').length;
    const hints = () =>
      h.notify.mock.calls.flatMap(([, entries]) =>
        (entries as Array<{ tenantId: string; resourceId: string; body: string }>).map(
          ({ tenantId, resourceId, body }) => ({ tenantId, resourceId, body }),
        ),
      );

    it('scheitert bei einem S3-Fehler, protokolliert jeden Versuch und mahnt erst nach dem letzten', async () => {
      h.send.mockRejectedValue(new Error('S3 timeout'));

      await expect(attempt(0)).rejects.toThrow('Restore fehlgeschlagen: S3 timeout');
      expect(failedAudits()).toBe(1);
      expect(h.notify).not.toHaveBeenCalled();

      await expect(attempt(1)).rejects.toThrow('Restore fehlgeschlagen: S3 timeout');
      expect(failedAudits()).toBe(2);
      expect(h.notify).toHaveBeenCalledOnce();
      expect(h.notify).toHaveBeenCalledWith(expect.anything(), [
        expect.objectContaining({
          tenantId: 'tenant-1',
          kind: 'SYSTEM_BACKUP_FAILED',
          body: 'Restore fehlgeschlagen: S3 timeout',
        }),
      ]);
    });

    it('meldet einen Kettenbruch sofort, auch wenn die Prüfung eines anderen Tenants abbricht', async () => {
      h.tenants.push({ id: 'tenant-2', createdAt: new Date('2020-01-01') });
      h.verify
        .mockRejectedValueOnce(new Error('connection terminated'))
        .mockResolvedValueOnce({ ok: false, checked: 1, firstBreak: { auditId: 7n } });

      await expect(attempt(0)).rejects.toThrow(
        'backup-drill: 1 von 2 Tenants fehlgeschlagen (tenant-1: connection terminated)',
      );

      expect(h.verify).toHaveBeenCalledTimes(2);
      expect(failedAudits()).toBe(2);
      // Der Abbruch bei tenant-1 wartet auf die Wiederholung, der Befund von tenant-2 nicht.
      expect(hints()).toEqual([
        { tenantId: 'tenant-2', resourceId: 'backup.dump', body: expect.stringContaining('7') },
      ]);

      // Scheitert die Wiederholung schon am Restore, bleibt der Befund stehen:
      // Der Abbruch hat einen eigenen Schlüssel und ersetzt ihn nicht.
      h.notify.mockClear();
      h.send.mockRejectedValue(new Error('S3 timeout'));
      await expect(attempt(1)).rejects.toThrow('Restore fehlgeschlagen: S3 timeout');
      expect(hints()).toEqual(
        ['tenant-1', 'tenant-2'].map((tenantId) => ({
          tenantId,
          resourceId: 'backup.dump#abbruch',
          body: 'Restore fehlgeschlagen: S3 timeout',
        })),
      );
    });

    it('meldet die abgebrochene Prüfung eines Tenants nach dem letzten Versuch', async () => {
      h.verify.mockRejectedValue(new Error('connection terminated'));

      await expect(attempt(0)).rejects.toThrow('connection terminated');
      expect(h.notify).not.toHaveBeenCalled();

      await expect(attempt(1)).rejects.toThrow('connection terminated');
      expect(hints()).toEqual([
        {
          tenantId: 'tenant-1',
          resourceId: 'backup.dump#abbruch',
          body: 'Drill-Verifikation fehlgeschlagen: connection terminated',
        },
      ]);
    });

    it('meldet ein fehlendes Backup sofort und wiederholt es nicht', async () => {
      h.backup.mockResolvedValue(null);

      await expect(attempt(0)).resolves.toEqual({ ok: false, tenants: 1 });

      expect(hints()).toEqual([
        {
          tenantId: 'tenant-1',
          resourceId: 'none',
          body: 'Kein erfolgreiches Backup vorhanden — Restore-Test nicht möglich.',
        },
      ]);
    });

    it('wiederholt einen echten Kettenbruch nicht, sondern mahnt sofort', async () => {
      h.verify.mockResolvedValue({ ok: false, checked: 1, firstBreak: { auditId: 7n } });

      await expect(attempt(0)).resolves.toEqual({ ok: false, tenants: 1 });

      expect(h.notify).toHaveBeenCalledOnce();
    });
  });
});
