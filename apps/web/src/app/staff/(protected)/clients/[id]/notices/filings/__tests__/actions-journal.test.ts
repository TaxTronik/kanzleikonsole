// Fachkatalog: DOC-UPLOAD-JOURNAL-001
// Fachkatalog: DOC-OBJECT-LOCK-001
// Review-Finding K-06: Erklaerungs-PDF (GoBD, Object Lock) wird journal-first
// abgelegt; Vorab- und Nachpruefung teilen dieselbe Validierung.
import { beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => {
  class ActionError extends Error {}
  return {
    ActionError,
    withTenantContext: vi.fn(),
    assertClientAccessTx: vi.fn(),
    evidenceRecord: vi.fn(),
    log: { error: vi.fn(), warn: vi.fn(), info: vi.fn() },
  };
});

vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('@taxtronik/db', () => ({ withTenantContext: m.withTenantContext }));
vi.mock('@taxtronik/storage', async () => {
  const { storageJournal } = await import('@/server/documents/__tests__/storage-journal-fake');
  return {
    prepareBytesCommitWithTier: storageJournal.prepare,
    commitPreparedBytes: storageJournal.commit,
  };
});
vi.mock('@taxtronik/db/tenant-context', async () => {
  const { storageJournal } = await import('@/server/documents/__tests__/storage-journal-fake');
  return storageJournal.tenantContext;
});
vi.mock('@/server/db/prisma-bytes', () => ({ prismaBytes: (value: Uint8Array) => value }));
vi.mock('@/server/container', () => ({ evidenceService: { record: m.evidenceRecord } }));
vi.mock('@/server/logger', () => ({ log: m.log }));
vi.mock('@/server/auth/rbac', () => ({
  assertClientAccessTx: m.assertClientAccessTx,
  toActionError: (error: unknown) => ({
    ok: false,
    error: error instanceof m.ActionError ? error.message : 'Interner Fehler.',
  }),
}));
vi.mock('@/server/actions/staff-action', async () => {
  const staffActionGuard = async () => ({
    ok: true as const,
    tenantId: 'tenant-1',
    staffId: 'staff-1',
    session: { user: { tenantId: 'tenant-1', staffId: 'staff-1' } },
    ctx: { tenantId: 'tenant-1', actorId: 'staff-1', actorType: 'STAFF' },
  });
  const { createActionRunner } = await vi.importActual<
    typeof import('@/server/actions/action-runner')
  >('@/server/actions/action-runner');
  return {
    ActionError: m.ActionError,
    staffActionGuard,
    // K-02: echter mehrphasiger Ablauf über dem Gate-Mock.
    staffAction: createActionRunner(staffActionGuard),
    withStaffModule: () => vi.fn(),
  };
});

import { saveTaxFilingAction } from '../actions';
import { MAX_UPLOAD_BYTES_BY_KIND } from '@/lib/upload-limits.mjs';
import {
  processCrash,
  storageJournal,
  waitForEvent,
} from '@/server/documents/__tests__/storage-journal-fake';

const CLIENT_ID = '11111111-1111-4111-8111-111111111111';

function input() {
  return {
    filingId: null,
    clientId: CLIENT_ID,
    kind: 'EST' as const,
    period: '2025',
    filingDate: '2026-05-31',
    expectedAssessed: null,
    expectedPrepaid: null,
    expectedRefund: 1200,
    expectedPay: null,
    clientNote: null,
    internalNote: null,
  };
}

/** F-09: Berechnungs-PDF binär als File in FormData. */
function pdfUpload(
  bytes: Uint8Array<ArrayBuffer> = new Uint8Array(Buffer.from('%PDF-1.7 Erklaerung')),
) {
  const upload = new FormData();
  upload.set('pdf', new File([bytes], 'est-2025.pdf', { type: 'application/pdf' }));
  return upload;
}

function tx(existingFiling: { id: string } | null = null) {
  return {
    $executeRaw: storageJournal.executeRaw,
    client: { findFirst: vi.fn().mockResolvedValue({ allowActive: true }) },
    taxFiling: {
      findUnique: vi.fn().mockResolvedValue(existingFiling),
      create: vi.fn().mockResolvedValue({ id: 'filing-1' }),
      update: vi.fn(),
    },
    document: { create: vi.fn().mockResolvedValue({ id: 'doc-1' }) },
    documentVersion: { create: vi.fn().mockResolvedValue({ id: 'version-1' }) },
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  storageJournal.reset();
  m.assertClientAccessTx.mockResolvedValue(undefined);
});

describe('saveTaxFilingAction — Erklaerungs-PDF journal-first', () => {
  it('lehnt einen unmöglichen Abgabetag vor Speicherung und PDF-Journal ab', async () => {
    const data = { ...input(), filingDate: '2026-02-29' };
    await expect(saveTaxFilingAction(data, pdfUpload())).resolves.toEqual({
      ok: false,
      error: 'Bitte ein gültiges Abgabedatum angeben.',
    });
    expect(m.withTenantContext).not.toHaveBeenCalled();
    expect(storageJournal.events).toEqual([]);
  });

  it('lehnt einen belegten Zeitraum vor Scan, Journal und Object-Lock-Write ab', async () => {
    const existing = tx({ id: 'filing-0' });
    m.withTenantContext.mockImplementation(async (_ctx: unknown, fn: (value: unknown) => unknown) =>
      fn(existing),
    );

    await expect(saveTaxFilingAction(input(), pdfUpload())).resolves.toEqual({
      ok: false,
      error: 'Es gibt bereits eine Erklärung für diesen Zeitraum.',
    });
    expect(storageJournal.events).toEqual([]);
    expect(existing.document.create).not.toHaveBeenCalled();
  });

  it('legt Dokument, Version und Erklaerung an und schliesst die GoBD-Absicht ab', async () => {
    const commitTx = tx();
    m.withTenantContext.mockImplementation(async (_ctx: unknown, fn: (value: unknown) => unknown) =>
      fn(commitTx),
    );

    await expect(saveTaxFilingAction(input(), pdfUpload())).resolves.toEqual({
      ok: true,
      id: 'filing-1',
    });
    expect(commitTx.documentVersion.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        storageKey: storageJournal.objects[0]!.key,
        storageVersionId: storageJournal.objects[0]!.versionId,
        immutable: true,
      }),
    });
    expect(commitTx.taxFiling.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ documentId: 'doc-1', clientId: CLIENT_ID }),
    });
    expect(storageJournal.rows).toEqual([
      expect.objectContaining({
        source: 'staff.tax_filing.pdf',
        immutable: true,
        resolution: 'REFERENCED',
      }),
    ]);
  });

  it('speichert ohne PDF ohne jedes Speicherjournal', async () => {
    m.withTenantContext.mockImplementation(async (_ctx: unknown, fn: (value: unknown) => unknown) =>
      fn(tx()),
    );

    await expect(saveTaxFilingAction(input(), null)).resolves.toEqual({ ok: true, id: 'filing-1' });
    expect(storageJournal.events).toEqual([]);
  });

  // F-09: binärer FormData-Upload bis exakt zur Grenze; ein Byte mehr scheitert
  // vor Scan, Journal und Object-Lock-Write.
  it('F-09: nimmt eine PDF genau an der Grenze an und lehnt ein Byte mehr ab', async () => {
    m.withTenantContext.mockImplementation(async (_ctx: unknown, fn: (value: unknown) => unknown) =>
      fn(tx()),
    );
    const limit = MAX_UPLOAD_BYTES_BY_KIND.taxFilingPdf;
    const pdfOfSize = (size: number) => {
      const bytes = new Uint8Array(size);
      bytes.set(Buffer.from('%PDF-1.7'));
      return pdfUpload(bytes);
    };

    await expect(saveTaxFilingAction(input(), pdfOfSize(limit + 1))).resolves.toEqual({
      ok: false,
      error: 'PDF zu groß (max. 10 MB).',
    });
    expect(storageJournal.events).toEqual([]);

    await expect(saveTaxFilingAction(input(), pdfOfSize(limit))).resolves.toEqual({
      ok: true,
      id: 'filing-1',
    });
    expect(storageJournal.objects).toEqual([expect.objectContaining({ sizeBytes: BigInt(limit) })]);
  });

  // K-06: Prozessabbruch zwischen Object-Write und DB-Commit (Fachbeleg-Familie).
  it('hinterlaesst nach einem Abbruch zwischen PUT und DB-Commit eine aufloesbare Speicherabsicht', async () => {
    m.withTenantContext
      .mockImplementationOnce(async (_ctx: unknown, fn: (value: unknown) => unknown) => fn(tx()))
      .mockImplementationOnce(() => processCrash());

    void saveTaxFilingAction(input(), pdfUpload());
    await waitForEvent('put:');

    const [intent] = storageJournal.openIntents();
    expect(intent).toMatchObject({
      tenantId: 'tenant-1',
      source: 'staff.tax_filing.pdf',
      immutable: true,
      retentionUntil: storageJournal.objects[0]!.retainUntil,
      storageVersionId: '',
    });
    // Object Lock: der Worker loescht erst nach dem gespeicherten Retention-Ende.
    expect(storageJournal.workerContract(intent!)).toEqual({
      selectable: true,
      tenantPrefix: true,
      objectVersions: 1,
      retentionGated: true,
    });
  });
});

// Vollprüfung 2026-12-21 (H10): Beträge kommen als Text in deutscher
// Schreibweise; Unlesbares ist ein Fehler und kein leeres Feld.
describe('saveTaxFilingAction — Beträge', () => {
  it('liest alle vier Beträge wie das Eingabefeld', async () => {
    const commitTx = tx();
    m.withTenantContext.mockImplementation(async (_ctx: unknown, fn: (value: unknown) => unknown) =>
      fn(commitTx),
    );
    await expect(
      saveTaxFilingAction({
        ...input(),
        expectedAssessed: '1.500',
        expectedPrepaid: '2.500,00',
        expectedRefund: '12,50',
        expectedPay: '',
      }),
    ).resolves.toEqual({ ok: true, id: 'filing-1' });
    expect(commitTx.taxFiling.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        expectedAssessed: 1500,
        expectedPrepaid: 2500,
        expectedRefund: 12.5,
        expectedPay: null,
      }),
    });
  });

  it.each(['1,234.56', 'viel', '12,345'])('weist „%s“ mit Feldnamen ab', async (text) => {
    await expect(
      saveTaxFilingAction({ ...input(), expectedPrepaid: text }, pdfUpload()),
    ).resolves.toEqual({ ok: false, error: expect.stringMatching(/^Bisherige VZ/) });
    expect(m.withTenantContext).not.toHaveBeenCalled();
    expect(storageJournal.events).toEqual([]);
  });
});
