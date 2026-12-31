// Fachkatalog: DOC-UPLOAD-JOURNAL-001, ACCESS-TENANT-RLS-001
//
// Speicherabsichten schreibt die App-Rolle im SYSTEM-Kontext der Kanzlei, in
// eigenen Transaktionen: Sie stehen vor dem PUT fest und überleben den Abbruch der
// Fachtransaktion. Ersetzt sind nur Object Store und Log.
import { createHash, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { anwendungAbgewiesen, dbAbgewiesen } from '@taxtronik/db/testing/db-fehler';
import { dbSuite } from '@taxtronik/db/testing/db-suite';
import type { PreparedBytesCommit } from '@taxtronik/storage';

const h = vi.hoisted(() => ({
  put: vi.fn(),
  log: { error: vi.fn(), warn: vi.fn(), info: vi.fn() },
}));
vi.mock('@/server/logger', () => ({ log: h.log }));
vi.mock('@taxtronik/storage', () => ({
  commitPreparedBytes: h.put,
  prepareBytesCommitWithTier: async ({
    fileData,
    tenantId,
  }: {
    fileData: Buffer;
    tenantId: string;
  }): Promise<PreparedBytesCommit> => ({
    tier: 'GWG',
    tenantId,
    targetBucket: 'gwg',
    targetKey: `tenants/${tenantId}/gwg/${randomUUID()}.pdf`,
    sha256: createHash('sha256').update(fileData).digest(),
    sizeBytes: BigInt(fileData.length),
    immutable: true,
    retentionUntil: new Date('2099-01-01T00:00:00Z'),
    detectedMime: 'application/pdf',
  }),
}));

import { withTenantContext, type TxClient } from '@taxtronik/db';
import { prismaOwner as owner } from '@taxtronik/db/owner-client';
import { runJournaledUpload } from '../journaled-upload';
import { compensateStorageCommit } from '../storage-compensation';
import { journalStorageIntents } from '../storage-intent';

const ROLLEN = [
  ['Mitarbeiter ohne Leitung', 'EMPLOYEE'],
  ['Leitung', 'ADMIN'],
] as const;

dbSuite('Upload-Journal in eigener Transaktion (PostgreSQL)', () => {
  let tenantId = '';
  const personen: Record<string, string> = {};
  const journal = (tenant = tenantId) =>
    owner.storageOrphan.findMany({ where: { tenantId: tenant }, orderBy: { createdAt: 'asc' } });
  const kanzlei = async () =>
    (
      await owner.tenant.create({
        data: { slug: `journal-${randomUUID()}`, name: 'Kanzlei Beispiel' },
      })
    ).id;
  const hochladen = (actorId: string, commitTx: (tx: TxClient) => Promise<string>) =>
    runJournaledUpload({
      context: { tenantId, actorId, actorType: 'STAFF' },
      source: 'probe.upload',
      check: async () => undefined,
      readBytes: async () => Buffer.from('%PDF-1.7 Probe'),
      storage: () => ({ tier: 'GWG' as const }),
      commitTx,
    });
  const hinweis = (tx: TxClient, actorId: string) =>
    tx.notification
      .create({
        data: { tenantId, staffId: actorId, kind: 'REQUEST_RESPONDED', title: 'Probe' },
        select: { id: true },
      })
      .then(({ id }) => id);

  beforeAll(async () => {
    tenantId = await kanzlei();
    for (const [name, role] of ROLLEN)
      personen[role] = (
        await owner.staffUser.create({
          data: {
            tenantId,
            email: `${randomUUID()}@example.test`,
            fullName: `Person ${name}`,
            passwordHash: 'x',
            roles: { create: { role } },
          },
        })
      ).id;
  });
  beforeEach(async () => {
    vi.clearAllMocks();
    await owner.storageOrphan.deleteMany({ where: { tenantId } });
    h.put.mockImplementation(async ({ prepared }: { prepared: PreparedBytesCommit }) => ({
      ...prepared,
      storageVersionId: `v-${randomUUID()}`,
    }));
  });
  afterAll(() => owner.$disconnect());

  it.each(ROLLEN)('%s: die Absicht überlebt den Abbruch der Fachtransaktion', async (_n, rolle) => {
    let imPut: unknown;
    let geschrieben = '';
    h.put.mockImplementationOnce(async ({ prepared }: { prepared: PreparedBytesCommit }) => {
      // Andere Verbindung: Die Absicht ist schon vor dem PUT festgeschrieben.
      imPut = (await journal()).map(({ intent, storageVersionId }) => ({
        intent,
        storageVersionId,
      }));
      return { ...prepared, storageVersionId: 'v-abbruch' };
    });

    await anwendungAbgewiesen(
      hochladen(personen[rolle]!, async (tx) => {
        geschrieben = await hinweis(tx, personen[rolle]!);
        throw new Error('Fachtransaktion abgebrochen');
      }),
      'Fachtransaktion abgebrochen',
    );

    expect(imPut).toEqual([{ intent: true, storageVersionId: '' }]);
    expect(await owner.notification.count({ where: { id: geschrieben } })).toBe(0);
    expect(await journal()).toMatchObject([
      {
        source: 'probe.upload',
        intent: true,
        cleanedAt: null,
        storageVersionId: 'v-abbruch',
        failure: 'Fachtransaktion abgebrochen',
      },
    ]);
    expect(h.log.error).not.toHaveBeenCalled();
  });

  it('ein gescheiterter PUT bleibt als offene Absicht mit Grund stehen', async () => {
    h.put.mockRejectedValueOnce(new Error('Object Store nicht erreichbar'));
    await anwendungAbgewiesen(
      hochladen(personen['EMPLOYEE']!, (tx) => hinweis(tx, personen['EMPLOYEE']!)),
      'Object Store nicht erreichbar',
    );
    expect(await journal()).toMatchObject([
      { intent: true, storageVersionId: '', failure: 'Object Store nicht erreichbar' },
    ]);
  });

  it('ohne Journal kein PUT: eine unbekannte Kanzlei schreibt nichts', async () => {
    const fremd = randomUUID();
    await dbAbgewiesen(
      journalStorageIntents({
        tenantId: fremd,
        intents: [
          {
            source: 'probe.upload',
            prepared: {
              tier: 'GWG',
              tenantId: fremd,
              targetBucket: 'gwg',
              targetKey: `tenants/${fremd}/gwg/x.pdf`,
              sha256: Buffer.alloc(32),
              sizeBytes: 1n,
              immutable: true,
              retentionUntil: new Date('2099-01-01T00:00:00Z'),
            } as PreparedBytesCommit,
          },
        ],
      }),
      { prismaCode: 'P2003' },
    );
    expect(h.put).not.toHaveBeenCalled();
    expect(await journal(fremd)).toEqual([]);
  });

  it('die Kompensation merkt ein Objekt in seiner Kanzlei vor, auch nach einem Abbruch', async () => {
    const andere = await kanzlei();
    const commit = {
      targetBucket: 'general',
      targetKey: `tenants/${tenantId}/none/${randomUUID()}.pdf`,
      storageVersionId: 'v-1',
      sha256: Buffer.alloc(32, 7),
      sizeBytes: 3n,
      immutable: false,
      retentionUntil: null,
      detectedMime: 'application/pdf',
    };
    const eingabe = { tenantId, source: 'probe.staging', commit, cause: new Error('verworfen') };
    await expect(
      withTenantContext(
        { tenantId, actorId: personen['EMPLOYEE']!, actorType: 'STAFF' },
        async () => {
          throw new Error('Abbruch');
        },
      ).catch(() => compensateStorageCommit(eingabe)),
    ).resolves.toBe('JOURNALED');
    // Ein zweiter Vermerk desselben Objekts legt keine zweite Zeile an.
    await expect(compensateStorageCommit(eingabe)).resolves.toBe('JOURNALED');
    expect(await journal()).toMatchObject([
      { source: 'probe.staging', storageVersionId: 'v-1', cleanedAt: null },
    ]);
    expect(await journal(andere)).toEqual([]);
  });
});
