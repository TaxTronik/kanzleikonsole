// Fachkatalog: ACCESS-CLIENT-MODE-001, RISK-ARCHIVE-SNAPSHOT-001, DOC-UPLOAD-JOURNAL-001
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NextRequest, NextResponse } from 'next/server';

const m = vi.hoisted(() => ({
  staffAuth: vi.fn(),
  canAccessClientTx: vi.fn(),
  canWriteClientTx: vi.fn(),
  lockRiskAnalysisTx: vi.fn(),
  withTenantContext: vi.fn(),
  prepare: vi.fn(),
  createDocumentWithVersion: vi.fn(),
  evidenceRecord: vi.fn(),
  emitN8nEvent: vi.fn(),
  log: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() },
}));

vi.mock('@taxtronik/config', () => ({
  env: { NEXTAUTH_URL: 'http://localhost:3000' },
}));
vi.mock('@/server/auth/staff', () => ({ staffAuth: m.staffAuth }));
vi.mock('@/server/auth/rbac', () => ({
  canAccessClientTx: m.canAccessClientTx,
  canWriteClientTx: m.canWriteClientTx,
  assertClientAccessTx: vi.fn(),
  ForbiddenError: class extends Error {},
}));
vi.mock('@taxtronik/db', () => ({
  withTenantContext: m.withTenantContext,
  DEFAULT_BOOLEAN_TENANT_MODULES: {},
  parseBooleanTenantModules: () => ({}),
}));
vi.mock('@taxtronik/db/risk-analysis', () => ({ lockRiskAnalysisTx: m.lockRiskAnalysisTx }));
vi.mock('@taxtronik/storage', async () => {
  const { storageJournal } = await import('@/server/documents/__tests__/storage-journal-fake');
  return {
    MAX_UPLOAD_BYTES: 10 * 1024 * 1024,
    classificationToTier: () => 'NONE',
    isGobdClassification: () => false,
    prepareBytesCommitWithTier: m.prepare,
    commitPreparedBytes: storageJournal.commit,
  };
});
vi.mock('@taxtronik/db/tenant-context', async () => {
  const { storageJournal } = await import('@/server/documents/__tests__/storage-journal-fake');
  return storageJournal.tenantContext;
});
vi.mock('@/server/db/prisma-bytes', () => ({ prismaBytes: (value: Uint8Array) => value }));
vi.mock('@/server/documents/upload-helpers', () => ({
  parseMultipartUpload: async (req: NextRequest) => {
    const form = await req.formData();
    return { ok: true, form, file: form.get('file') };
  },
  storageCommitErrorResponse: (e: unknown) =>
    NextResponse.json({ error: (e as Error).message }, { status: 500 }),
  createDocumentWithVersion: m.createDocumentWithVersion,
}));
vi.mock('@/server/storage/document-type', () => ({
  carrierClassification: (_tier: string, classificationKey: string | null) =>
    classificationKey ?? 'GENERAL',
}));
vi.mock('@/server/container', () => ({ evidenceService: { record: m.evidenceRecord } }));
vi.mock('@/server/n8n/emit', () => ({ emitN8nEvent: m.emitN8nEvent }));
vi.mock('@/server/rate-limit', () => ({ getClientIp: () => '127.0.0.1' }));
vi.mock('@/server/logger', () => ({ log: m.log }));

import { POST } from '../route';
import { storageJournal } from '@/server/documents/__tests__/storage-journal-fake';

const SESSION = { user: { tenantId: 'tenant-1', staffId: 'staff-1', roles: ['EMPLOYEE'] } };

const CLIENT_ID = '11111111-1111-4111-8111-111111111111';
const LOCKED_CLIENT_ID = '55555555-5555-4555-8555-555555555555';
const DOCUMENT_TYPE_ID = '22222222-2222-4222-8222-222222222222';
const ANALYSIS_ID = '66666666-6666-4666-8666-666666666666';

function makeRequest(clientId: string | null = CLIENT_ID) {
  const fd = new FormData();
  fd.set('file', new Blob(['notiz'], { type: 'text/plain' }), 'notiz.txt');
  fd.set('title', 'Notiz');
  fd.set('documentTypeId', DOCUMENT_TYPE_ID);
  if (clientId) fd.set('clientId', clientId);
  fd.set('analysisId', ANALYSIS_ID);

  return new NextRequest('http://localhost:3000/api/staff/documents/commit', {
    method: 'POST',
    headers: { origin: 'http://localhost:3000' },
    body: fd,
  });
}

/** Tenant-Tx: Analyse gehört zu `analysisClientId` (null = im Tenant nicht vorhanden). */
function uploadTx(analysisClientId: string | null) {
  return {
    $executeRaw: storageJournal.executeRaw,
    documentType: {
      findFirst: vi.fn().mockResolvedValue({
        id: DOCUMENT_TYPE_ID,
        tier: 'NONE',
        classificationKey: 'GENERAL',
        retentionYears: null,
      }),
    },
    client: { findFirst: vi.fn().mockResolvedValue({ id: CLIENT_ID, allowActive: true }) },
    riskAnalysis: {
      findFirst: vi
        .fn()
        .mockResolvedValue(
          analysisClientId ? { id: ANALYSIS_ID, clientId: analysisClientId } : null,
        ),
    },
    riskMarking: { findMany: vi.fn().mockResolvedValue([]) },
  };
}

function runWith(tx: unknown) {
  m.withTenantContext.mockImplementation(async (_ctx: unknown, fn: (tx: unknown) => unknown) =>
    fn(tx),
  );
}

const lockedRow = (over: Record<string, unknown> = {}) => ({
  id: ANALYSIS_ID,
  clientId: CLIENT_ID,
  sourceText: '',
  archivedAt: null,
  vertraulich: false,
  ...over,
});

function expectNothingStored() {
  expect(m.createDocumentWithVersion).not.toHaveBeenCalled();
  expect(m.evidenceRecord).not.toHaveBeenCalled();
  expect(storageJournal.events).toEqual([]);
}

beforeEach(() => {
  vi.clearAllMocks();
  storageJournal.reset();
  m.prepare.mockImplementation(storageJournal.prepare);
  m.staffAuth.mockResolvedValue(SESSION);
  // Vertraulich-/RESTRICTED-Ventil: nur der eigene Mandant ist zugänglich.
  m.canAccessClientTx.mockImplementation(
    async (_tx: unknown, _session: unknown, clientId: string) => clientId === CLIENT_ID,
  );
  m.canWriteClientTx.mockResolvedValue(true);
  m.lockRiskAnalysisTx.mockResolvedValue(lockedRow());
  m.createDocumentWithVersion.mockResolvedValue({
    document: { id: '33333333-3333-4333-8333-333333333333' },
  });
  m.evidenceRecord.mockResolvedValue(undefined);
});

describe('POST /api/staff/documents/commit - analysisId', () => {
  it('hängt kein Dokument an die Analyse eines gesperrten Mandanten (wie nicht gefunden)', async () => {
    runWith(uploadTx(LOCKED_CLIENT_ID));

    const res = await POST(makeRequest());

    expect(res.status).toBe(400);
    await expect(res.json()).resolves.toEqual({
      error: 'ANALYSIS_NOT_FOUND: Sachverhalt nicht gefunden.',
    });
    expect(m.canAccessClientTx).toHaveBeenCalledWith(expect.anything(), SESSION, LOCKED_CLIENT_ID);
    // Unbefugte nehmen keine Sperre auf der fremden Analyse.
    expect(m.lockRiskAnalysisTx).not.toHaveBeenCalled();
    expectNothingStored();
  });

  it.each([
    ['anderer zugänglicher Mandant', CLIENT_ID, LOCKED_CLIENT_ID],
    ['kanzlei-internes Dokument', null, CLIENT_ID],
  ])(
    'lehnt eine Analyse mit abweichendem Mandanten ab: %s',
    async (_name, clientId, analysisClientId) => {
      m.canAccessClientTx.mockResolvedValue(true);
      runWith(uploadTx(analysisClientId));

      const res = await POST(makeRequest(clientId));

      expect(res.status).toBe(400);
      await expect(res.json()).resolves.toEqual({
        error: 'ANALYSIS_CLIENT_MISMATCH: Sachverhalt gehört zu einem anderen Mandanten.',
      });
      expectNothingStored();
    },
  );

  it('lehnt die Ablage an einer archivierten Analyse vor dem Store-Write ab', async () => {
    m.lockRiskAnalysisTx.mockResolvedValue(lockedRow({ archivedAt: new Date() }));
    runWith(uploadTx(CLIENT_ID));

    const res = await POST(makeRequest());

    expect(res.status).toBe(400);
    await expect(res.json()).resolves.toEqual({
      error: 'ANALYSIS_ARCHIVED: Diese Subsumtion ist archiviert (schreibgeschützt).',
    });
    expectNothingStored();
  });

  it('bindet kein Dokument, wenn die Analyse während des Uploads archiviert wird', async () => {
    m.lockRiskAnalysisTx
      .mockResolvedValueOnce(lockedRow())
      .mockResolvedValue(lockedRow({ archivedAt: new Date() }));
    runWith(uploadTx(CLIENT_ID));

    const res = await POST(makeRequest());

    expect(res.status).toBe(409);
    expect(m.createDocumentWithVersion).not.toHaveBeenCalled();
    // Die Speicherabsicht bleibt für den Cleanup-Worker offen.
    expect(storageJournal.openIntents()).toHaveLength(1);
  });

  it('verlangt das Schreibrecht der Analyse-Schreibpfade', async () => {
    m.canWriteClientTx.mockResolvedValue(false);
    runWith(uploadTx(CLIENT_ID));

    const res = await POST(makeRequest());

    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(/^ANALYSIS_FORBIDDEN: /);
    expectNothingStored();
  });

  it('legt das Dokument bei Zugriff, offenem Stand und Schreibrecht im Aktenregal ab', async () => {
    runWith(uploadTx(CLIENT_ID));

    const res = await POST(makeRequest());

    expect(res.status).toBe(200);
    expect(m.createDocumentWithVersion).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        documentData: expect.objectContaining({ clientId: CLIENT_ID, analysisId: ANALYSIS_ID }),
      }),
    );
  });
});
