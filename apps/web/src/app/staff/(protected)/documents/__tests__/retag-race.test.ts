// Fachkatalog: DOC-VERSION-IMMUTABILITY-001
// Fachkatalog: DOC-UPLOAD-JOURNAL-001
// Fachkatalog: FIBU-NACHWEIS-001
// Umklassifizierung eines Dokuments über den Bulk-Kern der Action
// retagDocumentsAction (server/documents/retag.ts).
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { StoredObjectError } from '@taxtronik/storage/errors';

const m = vi.hoisted(() => {
  return {
    withTenantContext: vi.fn(),
    fetchVerifiedObjectBytes: vi.fn(),
    prepare: vi.fn(),
    deleteObject: vi.fn(),
    deleteObjectVersion: vi.fn(),
    extendLock: vi.fn(),
    evidenceRecord: vi.fn(),
    assertClientAccessTx: vi.fn(),
    revalidatePath: vi.fn(),
    logError: vi.fn(),
    /** RT3B-K-01: offene Verknüpfung des Tax-CMS (nachweis-bindung-db.test.ts belegt die echte Prüfung). */
    gebunden: vi.fn(),
    /** FIBU-NACHWEIS-001: offene Bindung an fibu (DB-Prüfung: sperre-db.test.ts). */
    fibuGebunden: vi.fn(),
    txInitial: {
      document: { findFirst: vi.fn() },
      documentType: { findFirst: vi.fn() },
    },
    txCommit: {
      $queryRaw: vi.fn(),
      $executeRaw: vi.fn(),
      documentType: { findFirst: vi.fn() },
      documentVersion: { findMany: vi.fn(), create: vi.fn(), update: vi.fn() },
      document: { update: vi.fn(), updateMany: vi.fn() },
    },
  };
});

vi.mock('next/cache', () => ({ revalidatePath: m.revalidatePath }));
vi.mock('@taxtronik/db', () => ({ withTenantContext: m.withTenantContext }));
vi.mock('@taxtronik/storage', async () => {
  const { storageJournal } = await import('@/server/documents/__tests__/storage-journal-fake');
  return {
    UploadRejectedError: (await import('@taxtronik/storage/errors')).UploadRejectedError,
    fetchVerifiedObjectBytes: m.fetchVerifiedObjectBytes,
    prepareBytesCommitWithTier: m.prepare,
    commitPreparedBytes: storageJournal.commit,
    deleteObject: m.deleteObject,
    deleteObjectVersion: m.deleteObjectVersion,
    extendObjectLockRetention: m.extendLock,
    ObjectLockExtensionError: (
      await vi.importActual<typeof import('@taxtronik/storage')>('@taxtronik/storage')
    ).ObjectLockExtensionError,
    getBucketForTier: (tier: string) =>
      (({ NONE: 'general', GWG: 'gwg', GOBD: 'gobd' }) as Record<string, string>)[tier],
    classificationToTier: (classification: string) => {
      if (classification.startsWith('GOBD_')) return 'GOBD';
      if (classification === 'GWG_EVIDENCE') return 'GWG';
      return 'NONE';
    },
    gobdRetentionYears: vi.fn(() => 8),
  };
});
vi.mock('@taxtronik/db/tenant-context', async () => {
  const { storageJournal } = await import('@/server/documents/__tests__/storage-journal-fake');
  return storageJournal.tenantContext;
});
vi.mock('@/server/container', () => ({ evidenceService: { record: m.evidenceRecord } }));
vi.mock('@/server/db/prisma-bytes', () => ({ prismaBytes: (value: unknown) => value }));
vi.mock('@/server/storage/document-type', () => ({
  carrierClassification: (_tier: string, classification: string) => classification,
}));
vi.mock('@/server/storage/retag-policy', () => ({
  documentRetagDecision: vi.fn(() => 'RESTORE_WITH_LOCK'),
}));
vi.mock('@/server/auth/rbac', async () => ({
  // F-03: echtes Fehler-Mapping statt Nachbau (toActionError, Fehlerklassen).
  ...(await import('@/server/actions/to-action-error')),
  assertClientAccessTx: m.assertClientAccessTx,
}));
vi.mock('@/server/actions/staff-action', async () => ({
  ActionError: (await import('@/server/actions/action-error')).ActionError,
}));
vi.mock('@/server/logger', () => ({ log: { error: m.logError, warn: vi.fn() } }));
vi.mock('@/server/tcms/durchfuehrung/sperre', async (original) => ({
  ...(await original<Record<string, unknown>>()),
  istNachweisDokumentTx: m.gebunden,
}));
vi.mock('@/server/fibu/sperre', async (original) => ({
  ...(await original<Record<string, unknown>>()),
  istFibuGebundenTx: m.fibuGebunden,
}));

import type { StaffCtx } from '@/server/actions/staff-action';
import { retagEinzeln } from '@/server/documents/__tests__/retag-einzeln';
import { storageJournal } from '@/server/documents/__tests__/storage-journal-fake';

const DOCUMENT_ID = '11111111-1111-4111-8111-111111111111';
const VERSION_ID = '22222222-2222-4222-8222-222222222222';
const CREATED_AT = new Date('2026-01-10T00:00:00.000Z');
const STAFF = {
  tenantId: 'tenant-1',
  staffId: 'staff-1',
  session: {},
  ctx: { tenantId: 'tenant-1', actorId: 'staff-1', actorType: 'STAFF' },
} as unknown as StaffCtx;
const SOURCE_SHA256 = new Uint8Array(32).fill(7);
const SOURCE_SIZE = 14n;
const SCAN_COMPLETED_AT = new Date('2026-09-01T08:00:00.000Z');

function initialDocument(immutable: boolean) {
  return {
    classification: immutable ? 'GWG_EVIDENCE' : 'GENERAL',
    documentTypeId: null,
    clientId: null,
    createdAt: CREATED_AT,
    mimeType: 'application/pdf',
    documentType: null,
    versions: [
      {
        id: VERSION_ID,
        versionNo: 1,
        storageBucket: immutable ? 'gwg' : 'general',
        storageKey: 'old-key',
        storageVersionId: immutable ? 'old-version-id' : null,
        sha256: SOURCE_SHA256,
        sizeBytes: SOURCE_SIZE,
        immutable,
        scanStatus: 'CLEAN',
        scanCompletedAt: SCAN_COMPLETED_AT,
        mimeType: 'image/tiff',
      },
    ],
  };
}

function matchingLatest(immutable: boolean) {
  return {
    id: VERSION_ID,
    versionNo: 1,
    storageBucket: immutable ? 'gwg' : 'general',
    storageKey: 'old-key',
    storageVersionId: immutable ? 'old-version-id' : null,
    immutable,
    scanStatus: 'CLEAN',
    scanCompletedAt: SCAN_COMPLETED_AT,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  storageJournal.reset();
  m.prepare.mockImplementation(storageJournal.prepare);
  m.txCommit.$executeRaw.mockImplementation(storageJournal.executeRaw);
  let txCall = 0;
  m.withTenantContext.mockImplementation(async (_ctx: unknown, fn: (tx: unknown) => unknown) => {
    txCall += 1;
    // Ziel auflösen, Stand laden; danach Vorprüfung und Commit.
    return fn(txCall <= 2 ? m.txInitial : m.txCommit);
  });
  m.txInitial.documentType.findFirst.mockResolvedValue(null);
  m.txCommit.$queryRaw.mockResolvedValue([
    {
      id: DOCUMENT_ID,
      clientId: null,
      classification: 'GWG_EVIDENCE',
      documentTypeId: null,
    },
  ]);
  m.fetchVerifiedObjectBytes.mockResolvedValue(Buffer.from('document bytes'));
  m.txCommit.documentVersion.create.mockResolvedValue({ id: 'new-db-version' });
  m.txCommit.document.update.mockResolvedValue({});
  m.txCommit.document.updateMany.mockResolvedValue({ count: 1 });
  m.evidenceRecord.mockResolvedValue({});
  m.gebunden.mockResolvedValue(false);
  m.fibuGebunden.mockResolvedValue(false);
});

describe('retagDocuments concurrency and immutable history', () => {
  it('RT3B-K-01: im Tax-CMS gebunden – kein Re-Store mit neuer Version, keine Bytes gelesen', async () => {
    m.txInitial.document.findFirst.mockResolvedValue(initialDocument(true));
    m.txCommit.documentVersion.findMany.mockResolvedValue([matchingLatest(true)]);
    m.gebunden.mockResolvedValue(true);

    const result = await retagEinzeln(STAFF, DOCUMENT_ID, { classification: 'GOBD_INVOICE' });

    expect(result).toEqual({
      ok: false,
      error: (await import('@/server/tcms/durchfuehrung/sperre'))
        .TCMS_NACHWEIS_UMKLASSIFIZIERUNGSSPERRE,
    });
    expect(m.gebunden).toHaveBeenCalledWith(m.txCommit, DOCUMENT_ID);
    expect(m.fetchVerifiedObjectBytes).not.toHaveBeenCalled();
    expect(m.prepare).not.toHaveBeenCalled();
    expect(m.txCommit.documentVersion.create).not.toHaveBeenCalled();
    expect(m.txCommit.document.update).not.toHaveBeenCalled();
  });

  it('FIBU-NACHWEIS-001: in fibu gebunden – kein Re-Store mit neuer Version, keine Bytes gelesen', async () => {
    m.txInitial.document.findFirst.mockResolvedValue(initialDocument(true));
    m.txCommit.documentVersion.findMany.mockResolvedValue([matchingLatest(true)]);
    m.fibuGebunden.mockResolvedValue(true);

    const result = await retagEinzeln(STAFF, DOCUMENT_ID, { classification: 'GOBD_INVOICE' });

    expect(result).toEqual({
      ok: false,
      error: (await import('@/server/fibu/sperre')).FIBU_UMKLASSIFIZIERUNGSSPERRE,
    });
    expect(m.fibuGebunden).toHaveBeenCalledWith(m.txCommit, DOCUMENT_ID);
    expect(m.fetchVerifiedObjectBytes).not.toHaveBeenCalled();
    expect(m.prepare).not.toHaveBeenCalled();
    expect(m.txCommit.documentVersion.create).not.toHaveBeenCalled();
    expect(m.txCommit.document.update).not.toHaveBeenCalled();
  });

  it('FIBU-NACHWEIS-001: Re-Store ohne neue Version (gleiche Bytes, eigene Zeile) bleibt erlaubt', async () => {
    m.txInitial.document.findFirst.mockResolvedValue(initialDocument(false));
    m.txCommit.$queryRaw.mockResolvedValue([
      { id: DOCUMENT_ID, clientId: null, classification: 'GENERAL', documentTypeId: null },
    ]);
    m.txCommit.documentVersion.findMany.mockResolvedValue([matchingLatest(false)]);
    m.fibuGebunden.mockResolvedValue(true);

    const result = await retagEinzeln(STAFF, DOCUMENT_ID, { classification: 'GOBD_INVOICE' });

    expect(result).toEqual({ ok: true, changed: true, clientId: null });
    // Weder Wechsel in einen ausgeschlossenen Rahmen noch neue Version: keine Prüfung nötig.
    expect(m.fibuGebunden).not.toHaveBeenCalled();
    expect(m.txCommit.documentVersion.create).not.toHaveBeenCalled();
    expect(m.txCommit.documentVersion.update).toHaveBeenCalledTimes(1);
  });

  it('DOC-UPLOAD-JOURNAL-001: kopiert keine Fassung ohne abgeschlossene Virenprüfung', async () => {
    const document = initialDocument(true);
    m.txInitial.document.findFirst.mockResolvedValue({
      ...document,
      versions: document.versions.map((version) => ({ ...version, scanCompletedAt: null })),
    });

    await expect(
      retagEinzeln(STAFF, DOCUMENT_ID, { classification: 'GOBD_INVOICE' }),
    ).resolves.toMatchObject({
      ok: false,
      error: expect.stringContaining('noch nicht abgeschlossen'),
    });
    expect(m.txCommit.documentVersion.create).not.toHaveBeenCalled();
  });

  it('aborts on latest-version drift before any DB mutation or object write', async () => {
    m.txInitial.document.findFirst.mockResolvedValue(initialDocument(true));
    m.txCommit.documentVersion.findMany.mockResolvedValue([
      matchingLatest(true),
      {
        ...matchingLatest(true),
        id: '33333333-3333-4333-8333-333333333333',
        versionNo: 2,
        storageKey: 'concurrent-key',
        storageVersionId: 'concurrent-version-id',
      },
    ]);

    const result = await retagEinzeln(STAFF, DOCUMENT_ID, { classification: 'GOBD_INVOICE' });

    expect(result).toEqual({
      ok: false,
      error: 'Neue Dokumentversion während der Umklassifizierung erkannt. Bitte erneut versuchen.',
    });
    expect(m.txCommit.$queryRaw).toHaveBeenCalledTimes(1);
    expect(m.txCommit.documentVersion.create).not.toHaveBeenCalled();
    expect(m.txCommit.documentVersion.update).not.toHaveBeenCalled();
    expect(m.txCommit.document.update).not.toHaveBeenCalled();
    expect(m.evidenceRecord).not.toHaveBeenCalled();
    expect(m.deleteObject).not.toHaveBeenCalled();
    expect(m.deleteObjectVersion).not.toHaveBeenCalled();
    // K-06: Die gemeinsame Vorpruefung erkennt die Drift vor Scan, Journal und
    // Object-Write; es entsteht kein (unter Object Lock unloeschbares) Objekt.
    expect(m.fetchVerifiedObjectBytes).not.toHaveBeenCalled();
    expect(storageJournal.events).toEqual([]);
  });

  it('keeps the journaled intent open when the version drifts after the object write', async () => {
    m.txInitial.document.findFirst.mockResolvedValue(initialDocument(true));
    m.txCommit.documentVersion.findMany.mockResolvedValueOnce([matchingLatest(true)]);
    m.txCommit.documentVersion.findMany.mockResolvedValueOnce([
      matchingLatest(true),
      {
        ...matchingLatest(true),
        id: '33333333-3333-4333-8333-333333333333',
        versionNo: 2,
      },
    ]);

    const result = await retagEinzeln(STAFF, DOCUMENT_ID, { classification: 'GOBD_INVOICE' });

    expect(result).toEqual({
      ok: false,
      error: 'Neue Dokumentversion während der Umklassifizierung erkannt. Bitte erneut versuchen.',
    });
    expect(m.txCommit.documentVersion.create).not.toHaveBeenCalled();
    expect(storageJournal.openIntents()).toEqual([
      expect.objectContaining({
        tenantId: 'tenant-1',
        source: 'staff.document.retag',
        storageKey: storageJournal.objects[0]!.key,
        storageVersionId: storageJournal.objects[0]!.versionId,
        immutable: true,
      }),
    ]);
  });

  it('appends a protected version instead of updating an immutable old version', async () => {
    m.txInitial.document.findFirst.mockResolvedValue(initialDocument(true));
    m.txCommit.documentVersion.findMany.mockResolvedValue([matchingLatest(true)]);

    const result = await retagEinzeln(STAFF, DOCUMENT_ID, { classification: 'GOBD_INVOICE' });

    expect(result).toEqual({ ok: true, changed: true, clientId: null });
    expect(m.txCommit.documentVersion.update).not.toHaveBeenCalled();
    const stored = storageJournal.objects[0]!;
    expect(m.prepare).toHaveBeenCalledWith(
      expect.objectContaining({
        tier: 'GOBD',
        classification: 'GOBD_INVOICE',
        retentionYears: 8,
        retentionAnchor: CREATED_AT,
      }),
    );
    expect(m.txCommit.documentVersion.create).toHaveBeenCalledWith({
      data: {
        documentId: DOCUMENT_ID,
        versionNo: 2,
        storageBucket: stored.bucket,
        storageKey: stored.key,
        storageVersionId: stored.versionId,
        immutable: true,
        sha256: stored.sha256,
        sizeBytes: 14n,
        scanStatus: 'CLEAN',
        scanCompletedAt: expect.any(Date),
        // M65: die Kopie behält den Dateityp der Quellfassung.
        mimeType: 'image/tiff',
        createdById: 'staff-1',
      },
    });
    expect(storageJournal.rows).toEqual([
      expect.objectContaining({ source: 'staff.document.retag', resolution: 'REFERENCED' }),
    ]);
    expect(m.txCommit.document.update).toHaveBeenCalledTimes(1);
    expect(m.evidenceRecord).toHaveBeenCalledTimes(1);
    expect(m.deleteObject).not.toHaveBeenCalled();
    expect(m.deleteObjectVersion).not.toHaveBeenCalled();
  });

  // R-05: Der Re-Store kopiert nur Bytes, die Größe und SHA-256 der gebundenen
  // Quellfassung entsprechen.
  it('liest die Quellbytes über den geprüften Leseweg der gebundenen Fassung', async () => {
    m.txInitial.document.findFirst.mockResolvedValue(initialDocument(true));
    m.txCommit.documentVersion.findMany.mockResolvedValue([matchingLatest(true)]);

    await expect(
      retagEinzeln(STAFF, DOCUMENT_ID, { classification: 'GOBD_INVOICE' }),
    ).resolves.toEqual({ ok: true, changed: true, clientId: null });

    expect(m.fetchVerifiedObjectBytes).toHaveBeenCalledExactlyOnceWith(
      { bucket: 'gwg', key: 'old-key', versionId: 'old-version-id' },
      { sizeBytes: SOURCE_SIZE, sha256: SOURCE_SHA256 },
    );
  });

  it.each([
    [
      'abweichenden Quellbytes',
      new StoredObjectError('HASH_MISMATCH', 'SHA-256 weicht von der Fassung ab.'),
      'Dateiintegrität konnte nicht bestätigt werden.',
    ],
    [
      'gestörtem Speicher',
      new Error('connect ECONNREFUSED'),
      'Die Datei ist derzeit nicht abrufbar. Bitte versuchen Sie es später erneut.',
    ],
  ])('bricht bei %s vor Scan, Journal und Object-Write ab', async (_fall, fehler, error) => {
    m.txInitial.document.findFirst.mockResolvedValue(initialDocument(true));
    m.txCommit.documentVersion.findMany.mockResolvedValue([matchingLatest(true)]);
    m.fetchVerifiedObjectBytes.mockRejectedValueOnce(fehler);

    const result = await retagEinzeln(STAFF, DOCUMENT_ID, { classification: 'GOBD_INVOICE' });

    // Zentrales Fehler-Mapping (F-03) nach Fehlerklasse, nicht nach Meldungstext.
    expect(result).toEqual({ ok: false, error });
    expect(storageJournal.events).toEqual([]);
    expect(m.txCommit.documentVersion.create).not.toHaveBeenCalled();
    expect(m.txCommit.document.update).not.toHaveBeenCalled();
    expect(m.evidenceRecord).not.toHaveBeenCalled();
  });
});
