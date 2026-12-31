// =============================================================================
// Restore prüft die Integrität fail-closed (Code-Sweep 2026-12-01, „Restore
// prüft die Integrität nicht, wenn kein Backup-Eintrag existiert").
//
// Vorher lieferte die BackupRecord-Abfrage bei fehlendem Eintrag UND bei jedem
// Abfragefehler null; der Restore warnte nur und spielte das Objekt ein, und
// --latest nahm das jüngste Objekt des Bucket-Listings. Geprüft wird der ganze
// CLI-Lauf (main) mit gemocktem S3, BackupRecord und pg_restore.
// =============================================================================

import { EventEmitter } from 'node:events';
import { createHash } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  s3Send: vi.fn(),
  findFirst: vi.fn(),
  spawn: vi.fn(),
  hold: vi.fn(),
  /** Ziel-DB: leer und ohne eigene Standardrechte, sofern ein Test nichts anderes setzt. */
  target: { hasUserObjects: false, present: false },
}));

vi.mock('@taxtronik/config', () => ({
  env: {
    S3_ENDPOINT: 'http://seaweedfs:8333',
    S3_REGION: 'us-east-1',
    S3_ACCESS_KEY: 'unit-test-access',
    S3_SECRET_KEY: 'unit-test-secret',
  },
}));

vi.mock('@aws-sdk/client-s3', () => {
  class Command {
    constructor(readonly input: Record<string, unknown>) {}
  }
  return {
    S3Client: class S3Client {
      send = h.s3Send;
    },
    ListObjectsV2Command: class ListObjectsV2Command extends Command {},
    GetObjectCommand: class GetObjectCommand extends Command {},
  };
});

vi.mock('node:child_process', () => ({ spawn: h.spawn }));

vi.mock('@taxtronik/db/prisma-client', () => ({
  PrismaClient: class PrismaClient {
    $queryRaw = vi.fn().mockImplementation(async () => [{ ...h.target }]);
    $disconnect = vi.fn().mockResolvedValue(undefined);
  },
}));

vi.mock('@taxtronik/db/prisma-adapter', () => ({ createPostgresAdapter: vi.fn() }));

vi.mock('@taxtronik/db/restore-security', () => ({
  applyCanonicalRoleSettings: vi.fn().mockResolvedValue([]),
  assertRestoreRolesPresent: vi.fn().mockResolvedValue(undefined),
  assertRestoreTargetSecurity: vi.fn().mockResolvedValue(undefined),
  settleRestoredRoles: vi.fn().mockResolvedValue(undefined),
}));

vi.mock('@taxtronik/db/owner-client', () => ({
  prismaOwner: { backupRecord: { findFirst: h.findFirst } },
}));

vi.mock('../restore-outgoing', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../restore-outgoing')>()),
  holdWaitingDispatches: h.hold,
}));

import {
  applyCanonicalRoleSettings,
  assertRestoreRolesPresent,
  assertRestoreTargetSecurity,
  settleRestoredRoles,
} from '@taxtronik/db/restore-security';
import { decideRestoreIntegrity, main, parseRestoreArgs } from '../restore';

const TARGET = ['--target-url', 'postgresql://db.example/restore', '--no-smoke-test'];

const DUMP = Buffer.from('PGDMP synthetic dump');
const DUMP_SHA = createHash('sha256').update(DUMP).digest('hex');
const OTHER_SHA = createHash('sha256').update('anderer dump').digest('hex');

interface BucketObject {
  key: string;
  modified: string;
  bytes?: Buffer;
}

/** Objekte im Backup-Bucket; Records: key → SHA-256 des erfolgreichen BackupRecord. */
function stage(objects: BucketObject[], records: Record<string, string> = {}): void {
  h.s3Send.mockImplementation(
    async (command: { constructor: { name: string }; input: { Key?: string } }) => {
      if (command.constructor.name === 'ListObjectsV2Command') {
        return {
          Contents: objects.map((o) => ({
            Key: o.key,
            Size: (o.bytes ?? DUMP).length,
            LastModified: new Date(o.modified),
          })),
          IsTruncated: false,
        };
      }
      const object = objects.find((o) => o.key === command.input.Key);
      if (!object) throw new Error(`NoSuchKey: ${command.input.Key}`);
      return { Body: Readable.from([object.bytes ?? DUMP]) };
    },
  );
  h.findFirst.mockImplementation(async ({ where }: { where: { key: string; status: string } }) => {
    expect(where.status).toBe('SUCCESS');
    const sha = records[where.key];
    return sha ? { sha256: Buffer.from(sha, 'hex') } : null;
  });
}

function fetchedKeys(): string[] {
  return h.s3Send.mock.calls
    .map(([command]) => command as { constructor: { name: string }; input: { Key?: string } })
    .filter((command) => command.constructor.name === 'GetObjectCommand')
    .map((command) => command.input.Key!);
}

async function runRestore(...args: string[]): Promise<void> {
  await main([...args, ...TARGET]);
}

let output = '';

beforeEach(() => {
  vi.clearAllMocks();
  output = '';
  vi.spyOn(process.stdout, 'write').mockImplementation((chunk) => {
    output += String(chunk);
    return true;
  });
  h.hold.mockResolvedValue({
    ...{ mails: 2, loginLinks: 0, signingCodes: 0 },
    ...{ autoRequests: 0, n8nDeliveries: 0, n8nEvents: 0 },
  });
  // pg_restore endet erfolgreich, sobald die Listener hängen.
  h.spawn.mockImplementation(() => {
    const child = Object.assign(new EventEmitter(), {
      stdout: new EventEmitter(),
      stderr: new EventEmitter(),
    });
    setImmediate(() => child.emit('exit', 0));
    return child;
  });
});

afterEach(() => {
  vi.restoreAllMocks();
});

const ONE = [{ key: 'pgdump/2026/12/01/a.dump', modified: '2026-12-01T03:00:00Z' }];
const KEY = ONE[0]!.key;

describe('restore --key: ohne verifizierbaren Hash kein pg_restore', () => {
  it('Objekt ohne BackupRecord → Abbruch, pg_restore wird nicht gestartet', async () => {
    stage(ONE);
    await expect(runRestore('--key', KEY)).rejects.toThrow(
      /Kein erfolgreicher BackupRecord mit Hash für pgdump\/2026\/12\/01\/a\.dump.*Restore abgebrochen/s,
    );
    expect(fetchedKeys()).toEqual([KEY]);
    expect(h.spawn).not.toHaveBeenCalled();
  });

  it('Abbruchmeldung nennt den vollen Hash des Objekts und beide Schalter', async () => {
    stage(ONE);
    await expect(runRestore('--key', KEY)).rejects.toThrow(
      new RegExp(`${DUMP_SHA}.*--expect-sha256 <hex>.*--allow-unverified`, 's'),
    );
  });

  it('Fehler der BackupRecord-Abfrage → Abbruch mit eigener Meldung, kein pg_restore', async () => {
    stage(ONE, { [KEY]: DUMP_SHA });
    h.findFirst.mockRejectedValue(new Error('connect ECONNREFUSED 127.0.0.1:5432\nstack'));
    const run = runRestore('--key', KEY);
    await expect(run).rejects.toThrow(
      /BackupRecord-Abfrage fehlgeschlagen \(connect ECONNREFUSED 127\.0\.0\.1:5432\)/,
    );
    await expect(run).rejects.not.toThrow(/Kein erfolgreicher BackupRecord/);
    expect(h.spawn).not.toHaveBeenCalled();
  });

  it('BackupRecord ohne gespeicherten Hash zählt als nicht verifizierbar', async () => {
    stage(ONE);
    h.findFirst.mockResolvedValue({ sha256: null });
    await expect(runRestore('--key', KEY)).rejects.toThrow(/Kein erfolgreicher BackupRecord/);
    expect(h.spawn).not.toHaveBeenCalled();
  });

  it('passender BackupRecord → Restore läuft (unverändert)', async () => {
    stage(ONE, { [KEY]: DUMP_SHA });
    await runRestore('--key', KEY);
    expect(h.spawn).toHaveBeenCalledOnce();
    expect(output).toContain('Hash gegen BackupRecord verifiziert');
  });

  it('gibt die Sichten des Portals nach der Einspielung und vor der Rechteprüfung zurück', async () => {
    stage(ONE, { [KEY]: DUMP_SHA });
    await runRestore('--key', KEY);
    const [zurueck] = vi.mocked(settleRestoredRoles).mock.invocationCallOrder;
    expect(zurueck).toBeGreaterThan(h.spawn.mock.invocationCallOrder[0]!);
    expect(zurueck).toBeLessThan(
      vi.mocked(assertRestoreTargetSecurity).mock.invocationCallOrder[0]!,
    );
  });

  it('hält wartenden Versand nach Einspielung und Rechteprüfung an und meldet ihn', async () => {
    stage(ONE, { [KEY]: DUMP_SHA });
    await runRestore('--key', KEY);
    expect(h.hold).toHaveBeenCalledOnce();
    const [held] = h.hold.mock.invocationCallOrder;
    expect(held).toBeGreaterThan(h.spawn.mock.invocationCallOrder[0]!);
    expect(held).toBeGreaterThan(
      vi.mocked(assertRestoreTargetSecurity).mock.invocationCallOrder[0]!,
    );
    expect(output).toContain('Wartender Versand angehalten (Mandanten-E-Mails: 2).');

    h.hold.mockRejectedValue(new Error('connection lost'));
    stage(ONE, { [KEY]: DUMP_SHA });
    await expect(runRestore('--key', KEY)).rejects.toThrow('connection lost');
    expect(output.match(/✓ Restore abgeschlossen/g)).toHaveLength(1);
  });

  it('abweichender BackupRecord → Abbruch, auch mit --allow-unverified', async () => {
    stage(ONE, { [KEY]: OTHER_SHA });
    await expect(runRestore('--key', KEY)).rejects.toThrow(/Hash-Mismatch: erwartet/);
    await expect(runRestore('--key', KEY, '--allow-unverified')).rejects.toThrow(
      /Hash-Mismatch: erwartet/,
    );
    expect(h.spawn).not.toHaveBeenCalled();
  });
});

describe('restore --check-source: Quelle prüfen, bevor Dienste stoppen', () => {
  const PRODUCTION = [
    '--production-target',
    '--confirm-production-restore',
    'RESTORE_TAXTRONIK_PRODUCTION_DATABASE',
    '--release-version',
    '1.2.3',
    '--confirm-overwrite',
    '--check-source',
  ];
  async function checkSource(...args: string[]): Promise<void> {
    await main([...args, ...PRODUCTION]);
  }

  it('liest den Dump vollständig, ohne das Ziel zu berühren', async () => {
    stage(ONE, { [KEY]: DUMP_SHA });
    await checkSource('--key', KEY);
    expect(h.spawn).toHaveBeenCalledOnce();
    expect(h.spawn.mock.calls[0]?.[1]).toEqual(['--file=/dev/null', expect.any(String)]);
    expect(assertRestoreRolesPresent).not.toHaveBeenCalled();
    expect(applyCanonicalRoleSettings).not.toHaveBeenCalled();
    expect(h.hold).not.toHaveBeenCalled();
    expect(output).toContain('nichts verändert');
  });

  it('scheitert bei fehlendem Objekt, fehlendem Eintrag und beschädigtem Archiv', async () => {
    stage(ONE);
    await expect(checkSource('--key', 'pgdump/falsch.dump')).rejects.toThrow('NoSuchKey');
    await expect(checkSource('--key', KEY)).rejects.toThrow(/Kein erfolgreicher BackupRecord/);
    expect(h.spawn).not.toHaveBeenCalled();
    stage(ONE, { [KEY]: DUMP_SHA });
    h.spawn.mockImplementation(() => {
      const child = Object.assign(new EventEmitter(), {
        stdout: new EventEmitter(),
        stderr: new EventEmitter(),
      });
      setImmediate(() => child.emit('exit', 1));
      return child;
    });
    await expect(checkSource('--key', KEY)).rejects.toThrow('pg_restore exit 1');
  });
});

describe('restore --key: ausdrückliche Freigabe des Betreibers', () => {
  it('--allow-unverified ohne BackupRecord → läuft und warnt mit vollem Hash', async () => {
    stage(ONE);
    await runRestore('--key', KEY, '--allow-unverified');
    expect(h.spawn).toHaveBeenCalledOnce();
    expect(output).toContain('UNGEPRÜFT eingespielt (--allow-unverified)');
    expect(output).toContain(DUMP_SHA);
  });

  it('--allow-unverified bei Abfragefehler (Datenbank verloren) → läuft', async () => {
    stage(ONE);
    h.findFirst.mockRejectedValue(new Error('relation "backup_record" does not exist'));
    await runRestore('--key', KEY, '--allow-unverified');
    expect(h.spawn).toHaveBeenCalledOnce();
    expect(output).toContain('BackupRecord-Abfrage fehlgeschlagen');
  });

  it('passendes --expect-sha256 ohne BackupRecord → läuft', async () => {
    stage(ONE);
    await runRestore('--key', KEY, '--expect-sha256', DUMP_SHA.toUpperCase());
    expect(h.spawn).toHaveBeenCalledOnce();
    expect(output).toContain('Hash gegen --expect-sha256 verifiziert');
  });

  it('passendes --expect-sha256 bei Abfragefehler (Datenbank verloren) → läuft', async () => {
    stage(ONE);
    h.findFirst.mockRejectedValue(new Error('connect ECONNREFUSED'));
    await runRestore('--key', KEY, '--expect-sha256', DUMP_SHA);
    expect(h.spawn).toHaveBeenCalledOnce();
  });

  it('falsches --expect-sha256 → Abbruch, kein pg_restore', async () => {
    stage(ONE);
    await expect(runRestore('--key', KEY, '--expect-sha256', OTHER_SHA)).rejects.toThrow(
      /Hash-Mismatch gegen --expect-sha256/,
    );
    expect(h.spawn).not.toHaveBeenCalled();
  });

  it('falsches --expect-sha256 → Abbruch, auch wenn der BackupRecord passt', async () => {
    stage(ONE, { [KEY]: DUMP_SHA });
    await expect(runRestore('--key', KEY, '--expect-sha256', OTHER_SHA)).rejects.toThrow(
      /Hash-Mismatch gegen --expect-sha256/,
    );
    expect(h.spawn).not.toHaveBeenCalled();
  });
});

describe('restore --latest: nur Objekte mit erfolgreichem BackupRecord', () => {
  const PLANTED = { key: 'pgdump/2026/12/02/planted.dump', modified: '2026-12-02T03:00:00Z' };
  const RECORDED = {
    key: 'pgdump/2026/12/01/recorded.dump',
    modified: '2026-12-01T03:00:00Z',
  };
  const OLDER = { key: 'pgdump/2026/11/30/older.dump', modified: '2026-11-30T03:00:00Z' };

  it('ignoriert das jüngere Objekt ohne Eintrag und nimmt das jüngste mit Eintrag', async () => {
    stage([OLDER, PLANTED, RECORDED], { [RECORDED.key]: DUMP_SHA, [OLDER.key]: DUMP_SHA });
    await runRestore('--latest');
    expect(fetchedKeys()).toEqual([RECORDED.key]);
    expect(h.spawn).toHaveBeenCalledOnce();
  });

  it('kein Objekt hat einen Eintrag → Abbruch ohne Download, auch mit --allow-unverified', async () => {
    stage([PLANTED, RECORDED]);
    await expect(runRestore('--latest')).rejects.toThrow(
      /Kein Objekt im Backup-Bucket hat einen erfolgreichen BackupRecord/,
    );
    await expect(runRestore('--latest', '--allow-unverified')).rejects.toThrow(
      /Kein Objekt im Backup-Bucket hat einen erfolgreichen BackupRecord/,
    );
    expect(fetchedKeys()).toEqual([]);
    expect(h.spawn).not.toHaveBeenCalled();
  });

  it('Abfragefehler → Abbruch mit eigener Meldung, ohne Download', async () => {
    stage([PLANTED, RECORDED], { [RECORDED.key]: DUMP_SHA });
    h.findFirst.mockRejectedValue(new Error('connect ECONNREFUSED'));
    await expect(runRestore('--latest')).rejects.toThrow(
      /BackupRecord-Abfrage fehlgeschlagen \(connect ECONNREFUSED\).*„--latest" kann kein Objekt/s,
    );
    expect(fetchedKeys()).toEqual([]);
    expect(h.spawn).not.toHaveBeenCalled();
  });

  it('Abfragefehler mit --allow-unverified → jüngstes Objekt des Listings', async () => {
    stage([RECORDED, PLANTED]);
    h.findFirst.mockRejectedValue(new Error('connect ECONNREFUSED'));
    await runRestore('--latest', '--allow-unverified');
    expect(fetchedKeys()).toEqual([PLANTED.key]);
    expect(h.spawn).toHaveBeenCalledOnce();
  });

  it('Abfragefehler mit --expect-sha256 → jüngstes Objekt nur bei passendem Hash', async () => {
    stage([RECORDED, { ...PLANTED, bytes: Buffer.from('untergeschoben') }]);
    h.findFirst.mockRejectedValue(new Error('connect ECONNREFUSED'));
    await expect(runRestore('--latest', '--expect-sha256', DUMP_SHA)).rejects.toThrow(
      /Hash-Mismatch gegen --expect-sha256/,
    );
    expect(h.spawn).not.toHaveBeenCalled();
  });
});

describe('restore --target-url auf die Produktivdatenbank', () => {
  const production = 'postgresql://taxtronik:geheim@localhost:5432/taxtronik?schema=public';

  async function restoreInto(targetUrl: string): Promise<void> {
    vi.stubEnv('DATABASE_URL', production);
    stage(ONE, { [KEY]: DUMP_SHA });
    const args = [
      '--key',
      KEY,
      '--target-url',
      targetUrl,
      '--confirm-overwrite',
      '--no-smoke-test',
    ];
    await main(args);
  }

  afterEach(() => {
    h.target.hasUserObjects = false;
    vi.unstubAllEnvs();
  });

  it('gefüllt: nur --production-target ersetzt sie, weil es die Dienste stoppt', async () => {
    h.target.hasUserObjects = true;
    await expect(restoreInto('postgres://taxtronik:geheim@127.0.0.1/taxtronik')).rejects.toThrow(
      /gefüllte Produktivdatenbank.*--production-target/s,
    );
    expect(h.spawn).not.toHaveBeenCalled();
  });

  it('leer, etwa auf einem neuen Server: läuft', async () => {
    await restoreInto(production);
    expect(h.spawn).toHaveBeenCalledTimes(1);
  });
});

describe('restore --file mit --expect-sha256', () => {
  it('prüft die lokale Datei gegen den übergebenen Hash', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'restore-integrity-'));
    try {
      const file = join(dir, 'local.dump');
      await writeFile(file, DUMP);
      await expect(runRestore('--file', file, '--expect-sha256', OTHER_SHA)).rejects.toThrow(
        /Hash-Mismatch gegen --expect-sha256/,
      );
      expect(h.spawn).not.toHaveBeenCalled();
      await runRestore('--file', file, '--expect-sha256', DUMP_SHA);
      expect(h.spawn).toHaveBeenCalledOnce();
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe('parseRestoreArgs: Integritäts-Optionen', () => {
  const base = ['--key', 'pgdump/a.dump', '--target-url', 'postgresql://db/test'];

  it('liest --expect-sha256 (klein geschrieben) und --allow-unverified', () => {
    expect(parseRestoreArgs([...base, '--expect-sha256', DUMP_SHA.toUpperCase()])).toMatchObject({
      expectSha256: DUMP_SHA,
    });
    expect(parseRestoreArgs([...base, '--allow-unverified'])).toMatchObject({
      allowUnverified: true,
    });
    expect(parseRestoreArgs(base).allowUnverified).toBeUndefined();
    expect(parseRestoreArgs(base).expectSha256).toBeUndefined();
  });

  it.each([
    [[...base, '--expect-sha256'], '--expect-sha256 erwartet'],
    [[...base, '--expect-sha256', 'abc123'], 'genau 64 Hex-Zeichen'],
    [[...base, '--expect-sha256', `${DUMP_SHA.slice(0, 63)}g`], 'genau 64 Hex-Zeichen'],
    [[...base, '--expect-sha256', DUMP_SHA, '--allow-unverified'], 'schließen sich aus'],
    [[...base, '--allow-unverified', '--allow-unverified'], 'Option doppelt angegeben'],
    [
      ['--file', 'a.dump', '--target-url', 'postgresql://db/test', '--allow-unverified'],
      'gilt nur für S3-Quellen',
    ],
    [['--list', '--allow-unverified'], '--list ist read-only'],
    [[...base, '--allow-unverifed'], 'Unbekannte Restore-Option'],
  ])('weist ungültige Kombination %# ab', (argv, message) => {
    expect(() => parseRestoreArgs(argv)).toThrow(message);
  });
});

describe('restore --list', () => {
  it('nennt jedes Backup mit Größe in deutscher Schreibweise, neueste zuerst', async () => {
    const objects = Array.from({ length: 53 }, (_, i) => ({
      key: `pgdump/${String(i).padStart(2, '0')}.dump`,
      modified: new Date(Date.UTC(2026, 10, 1 + i, 3)).toISOString(),
      bytes: Buffer.alloc(1_363_149),
    }));
    stage(objects);
    // Die Liste beendet den Prozess selbst.
    vi.spyOn(process, 'exit').mockImplementation((code) => {
      throw new Error(`exit ${code}`);
    });
    await expect(main(['--list'])).rejects.toThrow('exit 0');

    const lines = output.trimEnd().split('\n');
    expect(lines[0]).toBe('Verfügbare Backups (53, neueste zuerst):');
    expect(lines.slice(1).map((line) => line.split('  ').at(-1))).toEqual(
      objects.map((o) => o.key).reverse(),
    );
    expect(lines[1]).toBe('  2026-12-23T03:00:00.000Z  1,3 MB  pgdump/52.dump');
  });
});

describe('decideRestoreIntegrity', () => {
  it('unterscheidet fehlenden Eintrag und Abfragefehler in der Meldung', () => {
    const missing = decideRestoreIntegrity({
      key: 'k',
      actualSha: DUMP_SHA,
      record: { kind: 'missing' },
    });
    const failed = decideRestoreIntegrity({
      key: 'k',
      actualSha: DUMP_SHA,
      record: { kind: 'error', message: 'timeout' },
    });
    expect(missing).toMatchObject({ ok: false });
    expect(failed).toMatchObject({ ok: false });
    expect(JSON.stringify(missing)).toContain('Kein erfolgreicher BackupRecord');
    expect(JSON.stringify(failed)).toContain('BackupRecord-Abfrage fehlgeschlagen (timeout)');
  });
});
