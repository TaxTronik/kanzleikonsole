// Fachkatalog: DSGVO-CONTACT-EXPORT-001
//
// Geht die Bestätigung des abschließenden COMMIT verloren, ist der Auftrag in
// der Datenbank fertig, der Worker sieht aber einen Fehler. Das Paketobjekt
// darf dann nicht gelöscht werden: Der Antrag ist an seinen Hash gebunden, der
// Download fände es sonst nicht mehr. Gegen PostgreSQL (App-Rolle), der Object
// Store ist eine Attrappe. Nur mit WORKER_DB_TEST=1 bzw. DB_TESTS=1.

import { createHash, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  assertAppRoleConnection,
  assertLoopbackDatabases,
  createClientFixture,
  createStaffFixture,
  createTenantFixture,
  deleteTenantFixtures,
} from '../../__tests__/app-role-db';

const enabled = process.env['WORKER_DB_TEST'] === '1' || process.env['DB_TESTS'] === '1';
if (!enabled && process.env['CI'] === 'true') {
  throw new Error(
    'WORKER_DB_TEST=1 oder DB_TESTS=1 fehlt: in CI wird keine DB-Suite übersprungen.',
  );
}
if (enabled) assertLoopbackDatabases('WORKER_DB_TEST');

vi.mock('bullmq', () => import('./mocks/bullmq'));
vi.mock('../../queues', () => ({ connection: {} }));
vi.mock('../../logger', () => ({
  log: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

import { prisma, prismaOwner } from '@taxtronik/db';
import { anwendungAbgewiesen } from '@taxtronik/db/testing/db-fehler';
import { dsgvoExportDeps, processDsgvoExport, type DsgvoExportDeps } from '../dsgvo-export';

/** Transaktionen des Laufs: Übernahme, Paketaufbau, Zielvermerk, Abschluss, Fehlerstatus. */
const FINISH = 4;
const FAIL = 5;

(enabled ? describe : describe.skip)('dsgvo-export: Verbindungsabbruch am Abschluss', () => {
  let tenantId = '';
  let staffId = '';
  let contactId = '';
  let requestId = '';
  let exportId = '';
  const objects = new Set<string>();

  /**
   * Echte Transaktionen, Objekte im Speicher. `lost` bricht die Verbindung in
   * der n-ten Transaktion ab: nach dem COMMIT oder bevor sie beginnt.
   */
  function deps(lost: Record<number, 'nach-commit' | 'vor-beginn'>): DsgvoExportDeps {
    const real = dsgvoExportDeps();
    let transaction = 0;
    return {
      ...real,
      async inSystemContext(tenant, fn, options) {
        const failure = lost[++transaction];
        if (failure === 'vor-beginn') throw new Error('Connection terminated unexpectedly');
        const value = await real.inSystemContext(tenant, fn, options);
        if (failure === 'nach-commit') throw new Error('Connection terminated unexpectedly');
        return value;
      },
      prepare: async ({ fileData }) => ({
        tier: 'NONE',
        tenantId,
        targetBucket: 'general',
        targetKey: `tenants/${tenantId}/none/${randomUUID()}.bin`,
        sha256: createHash('sha256').update(fileData).digest(),
        sizeBytes: BigInt(fileData.length),
        immutable: false,
        retentionUntil: null,
        detectedMime: null,
      }),
      commit: async ({ prepared }) => {
        objects.add(prepared.targetKey);
        return { ...prepared, storageVersionId: null };
      },
      deleteStored: async ({ key }) => {
        objects.delete(key);
      },
    };
  }
  const run = (lost: Record<number, 'nach-commit' | 'vor-beginn'>) =>
    processDsgvoExport({ tenantId, exportId }, deps(lost));
  const order = (id = exportId) => prismaOwner.dsgvoExport.findUniqueOrThrow({ where: { id } });
  const request = async () => {
    exportId = (
      await prismaOwner.dsgvoExport.create({
        data: { tenantId, requestId, contactId, requestedBy: staffId },
        select: { id: true },
      })
    ).id;
  };

  beforeAll(async () => {
    expect(await assertAppRoleConnection(prisma)).toBe('taxtronik_app');
    tenantId = await createTenantFixture(prismaOwner, 'dsgvo-export');
    staffId = await createStaffFixture(prismaOwner, tenantId, { name: 'dsgvo', role: 'ADMIN' });
    const clientId = await createClientFixture(prismaOwner, tenantId, 'dsgvo');
    contactId = (
      await prismaOwner.clientContact.create({
        data: { tenantId, clientId, email: 'anna@example.test', fullName: 'Anna Muster' },
        select: { id: true },
      })
    ).id;
  });

  beforeEach(async () => {
    objects.clear();
    requestId = (
      await prismaOwner.dsgvoRequest.create({
        data: {
          tenantId,
          type: 'ACCESS',
          subjectType: 'CLIENT_CONTACT',
          subjectRefId: contactId,
          subjectEmail: 'anna@example.test',
          subjectName: 'Anna Muster',
          description: 'Auskunft',
          receivedAt: new Date('2026-12-01'),
          createdByStaff: staffId,
        },
        select: { id: true },
      })
    ).id;
    await request();
  });

  afterAll(async () => {
    if (enabled) await deleteTenantFixtures(prismaOwner, [tenantId]);
  });

  it('behält das Paket, wenn nur die Bestätigung des Abschlusses verloren geht', async () => {
    await expect(run({ [FINISH]: 'nach-commit' })).resolves.toBe('DONE');

    const done = await order();
    expect(done).toMatchObject({ status: 'DONE', objectDeletedAt: null, error: null });
    expect([...objects]).toEqual([done.storageKey]);
  });

  it('räumt danach das überholte Paket desselben Antrags wie sonst ab', async () => {
    await expect(run({})).resolves.toBe('DONE');
    const old = await order();
    await request();

    await expect(run({ [FINISH]: 'nach-commit' })).resolves.toBe('DONE');

    expect((await order(old.id)).objectDeletedAt).not.toBeNull();
    expect([...objects]).toEqual([(await order()).storageKey]);
  });

  it('löscht das Paket, wenn der Abschluss nicht gespeichert wurde', async () => {
    await expect(run({ [FINISH]: 'vor-beginn' })).resolves.toBe('FAILED');

    expect(await order()).toMatchObject({ status: 'FAILED' });
    expect(objects.size).toBe(0);
  });

  it('löscht nichts, solange der Stand des Auftrags unbekannt ist', async () => {
    await anwendungAbgewiesen(
      run({ [FINISH]: 'nach-commit', [FAIL]: 'vor-beginn' }),
      'Connection terminated unexpectedly',
    );

    const done = await order();
    expect(done.status).toBe('DONE');
    expect([...objects]).toEqual([done.storageKey]);
  });
});
