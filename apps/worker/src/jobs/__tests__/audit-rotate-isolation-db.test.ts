// Fachkatalog: AUDIT-ARCHIVE-001
//
// Eine Kanzlei mit gebrochener Kette hält die Archivierung der übrigen nicht
// auf, und ihr Rückstand löst trotz des gescheiterten Laufs den Alarm aus.
// Echte Kette, Segmentprüfung, Rückstandsmessung und Hinweise gegen PostgreSQL;
// Object Store und Redis liegen im Speicher, eine TSA ist nicht erreichbar.
// Nur mit WORKER_DB_TEST=1 bzw. DB_TESTS=1.

import { randomBytes } from 'node:crypto';
import { Readable } from 'node:stream';
import { GetObjectCommand, HeadObjectCommand, PutObjectCommand } from '@aws-sdk/client-s3';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  assertLoopbackDatabases,
  createStaffFixture,
  createTenantFixture,
  type Owner,
} from '../../__tests__/app-role-db';

const enabled = process.env['WORKER_DB_TEST'] === '1' || process.env['DB_TESTS'] === '1';
if (!enabled && process.env['CI'] === 'true') {
  throw new Error(
    'WORKER_DB_TEST=1 oder DB_TESTS=1 fehlt: in CI wird keine DB-Suite übersprungen.',
  );
}
if (enabled) assertLoopbackDatabases('WORKER_DB_TEST');

const h = vi.hoisted(() => {
  const redis = new Map<string, string>();
  return {
    tenants: [] as string[],
    objects: new Map<string, Buffer>(),
    connection: {
      get: async (key: string) => redis.get(key) ?? null,
      set: async (key: string, value: string) => {
        redis.set(key, value);
        return 'OK';
      },
      del: async (key: string) => (redis.delete(key) ? 1 : 0),
    },
  };
});

vi.mock('bullmq', () => import('./mocks/bullmq'));
vi.mock('../../queues', () => ({ connection: h.connection }));
vi.mock('../../mailer', () => ({ sendOpsMail: vi.fn(async () => true) }));
vi.mock('../../logger', () => ({
  log: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));
vi.mock('../../tsa-port', () => ({
  resolveTsa: async () => ({ url: null, port: { mode: 'self' } }),
}));
vi.mock('@taxtronik/storage', () => ({
  gobdRetentionUntil: () => new Date('2099-12-31T23:59:59.000Z'),
  s3: {
    send: async (command: unknown) => {
      if (command instanceof PutObjectCommand) {
        h.objects.set(command.input.Key!, command.input.Body as Buffer);
        return {};
      }
      const { Key } = (command as GetObjectCommand | HeadObjectCommand).input;
      const bytes = h.objects.get(Key!);
      if (!bytes) throw Object.assign(new Error('NotFound'), { name: 'NotFound' });
      return command instanceof GetObjectCommand
        ? { Body: Readable.from([bytes]), ContentLength: bytes.length }
        : {};
    },
  },
}));
// Die Tenant-Listen des Jobs, begrenzt auf die Tenants dieser Suite.
vi.mock('@taxtronik/db', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@taxtronik/db')>();
  const { guardOwnerClient } = await import('../../__tests__/app-role-db');
  const real = actual.prismaOwner;
  return {
    ...actual,
    prismaOwner: guardOwnerClient(
      real,
      [
        'tenant.findMany',
        'notification.findMany',
        ...['aggregate', 'findMany', 'count', 'findFirst'].map((name) => `auditLog.${name}`),
        ...['findFirst', 'findMany', 'create', 'count'].map((name) => `auditArchive.${name}`),
      ],
      {
        'tenant.findMany': (async () => h.tenants.map((id) => ({ id }))) as never,
        'notification.findMany': (async (args: { where: object }) =>
          real.notification.findMany({
            ...args,
            where: { ...args.where, tenantId: { in: h.tenants } },
          })) as never,
      },
    ),
  };
});

import { anwendungAbgewiesen } from '@taxtronik/db/testing/db-fehler';
import { auditFixturesEntfernen } from '@taxtronik/db/testing/audit-aufraeumen';
import { EvidenceService, LocalTimestampAdapter } from '@taxtronik/evidence';
import { processors } from './mocks/bullmq';
import '../audit-rotate';

/** 90 Tage Mindestalter, danach mehr als die 7 Tage der Alarmschwelle überfällig. */
const OVERDUE_MS = 100 * 24 * 60 * 60 * 1000;

(enabled ? describe : describe.skip)('audit-rotate: gebrochene Kette einer Kanzlei', () => {
  let owner: Owner;
  let broken = '';
  let intact = '';

  const archived = (tenantId: string) =>
    owner.auditArchive.findMany({ where: { tenantId }, select: { entryCount: true } });
  const alarms = () =>
    owner.notification.findMany({
      where: { tenantId: { in: h.tenants }, kind: 'SYSTEM_AUDIT_ARCHIVE_BACKLOG' },
      select: { tenantId: true, readAt: true },
    });
  /** Ein Versuch des Wochenlaufs (DAILY_RETRY: drei Versuche). */
  async function attempt(attemptsMade: number): Promise<unknown> {
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + OVERDUE_MS });
    try {
      return await processors.get('audit-rotate')!({
        data: {},
        attemptsMade,
        opts: { attempts: 3 },
      });
    } finally {
      vi.useRealTimers();
    }
  }

  beforeAll(async () => {
    owner = (await vi.importActual<typeof import('@taxtronik/db')>('@taxtronik/db')).prismaOwner;
    broken = await createTenantFixture(owner, 'rotate-broken');
    intact = await createTenantFixture(owner, 'rotate-intact');
    // Die gebrochene Kette kommt zuerst.
    h.tenants.push(broken, intact);
    const evidence = new EvidenceService(new LocalTimestampAdapter());
    for (const tenantId of h.tenants) {
      await createStaffFixture(owner, tenantId, { name: 'rotate-admin', role: 'ADMIN' });
      for (let i = 0; i < 3; i++) {
        await owner.$transaction((tx) =>
          evidence.record(tx, {
            tenantId,
            actorType: 'SYSTEM',
            actorId: null,
            action: 'test.rotate',
            resourceType: 'test',
          }),
        );
      }
    }
    await owner.auditLog.create({
      data: {
        tenantId: broken,
        actorType: 'SYSTEM',
        action: 'test.rotate',
        resourceType: 'test',
        prevHash: new Uint8Array(randomBytes(32)),
        thisHash: new Uint8Array(randomBytes(32)),
      },
    });
  });

  afterAll(async () => {
    if (owner) await auditFixturesEntfernen(h.tenants);
  });

  it('archiviert die folgende Kanzlei und meldet den Rückstand nach dem letzten Versuch', async () => {
    const failure = `audit-rotate: 1 von 2 Tenants fehlgeschlagen (${broken}: AUDIT_ARCHIVE_CHAIN_INVALID`;

    await anwendungAbgewiesen(attempt(0), failure);
    expect(await archived(intact)).toEqual([{ entryCount: 3 }]);
    expect(await archived(broken)).toEqual([]);
    expect(await alarms()).toEqual([]);

    await anwendungAbgewiesen(attempt(2), failure);
    expect(await archived(intact)).toEqual([{ entryCount: 3 }]);
    expect(await alarms()).toEqual([{ tenantId: broken, readAt: null }]);
  });
});
