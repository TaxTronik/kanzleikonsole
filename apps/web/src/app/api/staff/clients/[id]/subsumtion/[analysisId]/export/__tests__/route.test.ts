// Fachkatalog: RISK-AI-SUGGESTION-001, ACCESS-CLIENT-MODE-001
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const h = vi.hoisted(() => ({
  staffAuth: vi.fn(),
  requireSubsumtionAccess: vi.fn(),
  canWriteClientTx: vi.fn(),
  withTenantContext: vi.fn(),
  checkStaffExportLimit: vi.fn(),
  readModules: vi.fn(),
  buildReportModel: vi.fn(),
  renderDocx: vi.fn(),
  renderPdf: vi.fn(),
  evidenceRecord: vi.fn(),
  tx: { riskAnalysis: { findUnique: vi.fn() } },
}));

vi.mock('@/server/auth/staff', () => ({ staffAuth: h.staffAuth }));
vi.mock('@/server/auth/staff-gate', () => ({
  requireSubsumtionAccess: h.requireSubsumtionAccess,
}));
vi.mock('@/server/auth/rbac', () => ({
  canWriteClientTx: h.canWriteClientTx,
  ForbiddenError: class ForbiddenError extends Error {},
  UnauthorizedError: class UnauthorizedError extends Error {},
}));
vi.mock('@taxtronik/db', () => ({ withTenantContext: h.withTenantContext }));
vi.mock('@/server/container', () => ({ evidenceService: { record: h.evidenceRecord } }));
vi.mock('@/server/rate-limit', () => ({
  getClientIp: () => '127.0.0.1',
  checkStaffExportLimit: h.checkStaffExportLimit,
}));
vi.mock('@/server/settings/modules', () => ({ readModules: h.readModules }));
vi.mock('@/server/risk/export/report-model', () => ({ buildReportModel: h.buildReportModel }));
vi.mock('@/server/risk/export/to-docx', () => ({ renderDocx: h.renderDocx }));
vi.mock('@/server/risk/export/to-pdf', () => ({ renderPdf: h.renderPdf }));
// Keep the real storage filename sanitizer and NextResponse/Headers implementation.
// No storage request is made; only the module's client configuration is synthetic.
vi.mock('@taxtronik/config', () => ({
  env: {
    NEXTAUTH_URL: 'https://local.test',
    S3_ENDPOINT: 'http://127.0.0.1:9000',
    S3_REGION: 'local',
    S3_ACCESS_KEY: 'synthetic',
    S3_SECRET_KEY: 'synthetic',
  },
}));

import { GET, POST } from '../route';
import { UnsupportedPdfTextError } from '@/server/documents/pdf-fonts';

const ANALYSIS_ID = '00000000-0000-4000-8000-0000000a0001';
const TITLE = 'Analyse 分析 Отчёт';
const BYTES = Buffer.from('synthetic rendered report');
const call = (format: string, extra = '') =>
  GET(
    new NextRequest(
      `https://local.test/api/staff/clients/client-1/subsumtion/${ANALYSIS_ID}/export?format=${format}${extra}`,
    ),
    {
      params: Promise.resolve({ id: 'client-1', analysisId: ANALYSIS_ID }),
    },
  );

const markingId = (index: number) =>
  `00000000-0000-4000-8000-${index.toString(16).padStart(12, '0')}`;
const post = (body: string, headers: Record<string, string> = { origin: 'https://local.test' }) =>
  POST(
    new NextRequest(
      `https://local.test/api/staff/clients/client-1/subsumtion/${ANALYSIS_ID}/export?format=docx`,
      { method: 'POST', body, headers },
    ),
    { params: Promise.resolve({ id: 'client-1', analysisId: ANALYSIS_ID }) },
  );

beforeEach(() => {
  vi.clearAllMocks();
  const session = { user: { tenantId: 'tenant-1', staffId: 'staff-1' } };
  h.staffAuth.mockResolvedValue(session);
  h.requireSubsumtionAccess.mockResolvedValue(session);
  h.canWriteClientTx.mockResolvedValue(true);
  h.withTenantContext.mockImplementation(async (_ctx: unknown, run: (tx: unknown) => unknown) =>
    run(h.tx),
  );
  h.checkStaffExportLimit.mockResolvedValue({ ok: true });
  h.readModules.mockResolvedValue({ risk: true });
  h.tx.riskAnalysis.findUnique.mockResolvedValue({ clientId: 'client-1', vertraulich: false });
  h.buildReportModel.mockResolvedValue({ title: TITLE });
  h.renderDocx.mockResolvedValue(BYTES);
  h.renderPdf.mockResolvedValue(BYTES);
  h.evidenceRecord.mockResolvedValue(undefined);
});

describe('authorized report export with international filenames', () => {
  it.each([
    ['docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'],
    ['pdf', 'application/pdf'],
  ])(
    'returns a real %s response with a safe fallback and the original UTF-8 filename',
    async (format, mimeType) => {
      const response = await call(format);

      expect(response.status).toBe(200);
      expect(Buffer.from(await response.arrayBuffer())).toEqual(BYTES);
      expect(response.headers.get('content-type')).toBe(mimeType);
      expect(response.headers.get('content-disposition')).toBe(
        `attachment; filename="Analyse __ _____.${format}"; filename*=UTF-8''${encodeURIComponent(`${TITLE}.${format}`)}`,
      );
      expect(response.headers.get('cache-control')).toBe('no-store');
      expect(h.requireSubsumtionAccess).toHaveBeenCalledExactlyOnceWith('client-1');
      expect(format === 'pdf' ? h.renderPdf : h.renderDocx).toHaveBeenCalledExactlyOnceWith({
        title: TITLE,
      });
      expect(format === 'pdf' ? h.renderDocx : h.renderPdf).not.toHaveBeenCalled();
      expect(h.evidenceRecord).toHaveBeenCalledExactlyOnceWith(
        h.tx,
        expect.objectContaining({
          action: 'subsumtion.report.export',
          resourceId: ANALYSIS_ID,
          after: { clientId: 'client-1', format, markings: null },
        }),
      );
    },
  );

  it('does not render or audit an analysis belonging to another client', async () => {
    h.tx.riskAnalysis.findUnique.mockResolvedValue({
      clientId: 'other-client',
      vertraulich: false,
    });
    expect((await call('docx')).status).toBe(404);
    expect(h.buildReportModel).not.toHaveBeenCalled();
    expect(h.renderDocx).not.toHaveBeenCalled();
    expect(h.evidenceRecord).not.toHaveBeenCalled();
  });

  it('does not split a supplementary Unicode letter at the filename length limit', async () => {
    const title = `${'A'.repeat(79)}𠮷remaining`;
    h.buildReportModel.mockResolvedValue({ title });
    const response = await call('docx');
    expect(response.status).toBe(200);
    expect(response.headers.get('content-disposition')).toBe(
      `attachment; filename="${'A'.repeat(79)}__.docx"; filename*=UTF-8''${encodeURIComponent(`${'A'.repeat(79)}𠮷.docx`)}`,
    );
  });

  it('reports characters outside the embedded PDF fonts as 422 without auditing', async () => {
    h.renderPdf.mockRejectedValue(new UnsupportedPdfTextError([0x1f600]));
    const response = await call('pdf');
    expect(response.status).toBe(422);
    expect(await response.json()).toEqual({
      error: 'unsupported_text',
      message: expect.stringContaining('U+1F600'),
    });
    expect(h.evidenceRecord).not.toHaveBeenCalled();

    h.renderPdf.mockRejectedValue(new Error('renderer defect'));
    await expect(call('pdf')).rejects.toThrow('renderer defect');
    expect(h.evidenceRecord).not.toHaveBeenCalled();
  });

  it('does not render or audit a confidential analysis without write access', async () => {
    h.tx.riskAnalysis.findUnique.mockResolvedValue({ clientId: 'client-1', vertraulich: true });
    h.canWriteClientTx.mockResolvedValue(false);
    expect((await call('pdf')).status).toBe(403);
    expect(h.canWriteClientTx).toHaveBeenCalledExactlyOnceWith(
      h.tx,
      { user: { tenantId: 'tenant-1', staffId: 'staff-1' } },
      'client-1',
    );
    expect(h.buildReportModel).not.toHaveBeenCalled();
    expect(h.renderPdf).not.toHaveBeenCalled();
    expect(h.evidenceRecord).not.toHaveBeenCalled();
  });
});

it('kennt eine Analyse mit ungültiger Kennung nicht und fragt die Datenbank nicht', async () => {
  const response = await GET(
    new NextRequest(
      'https://local.test/api/staff/clients/client-1/subsumtion/keine-kennung/export?format=pdf',
    ),
    { params: Promise.resolve({ id: 'client-1', analysisId: 'keine-kennung' }) },
  );
  expect(response.status).toBe(404);
  expect(h.tx.riskAnalysis.findUnique).not.toHaveBeenCalled();
});

describe('Teilauswahl der Markierungen', () => {
  it('exportiert mehr als 1000 gewählte Markierungen vollständig', async () => {
    const markingIds = Array.from({ length: 1200 }, (_, index) => markingId(index));
    const response = await post(JSON.stringify({ markingIds }));

    expect(response.status).toBe(200);
    expect(h.buildReportModel).toHaveBeenCalledExactlyOnceWith(expect.anything(), ANALYSIS_ID, {
      markingIds,
    });
    expect(h.evidenceRecord).toHaveBeenCalledExactlyOnceWith(
      h.tx,
      expect.objectContaining({
        after: { clientId: 'client-1', format: 'docx', markings: 1200 },
      }),
    );
  });

  it.each([
    ['kein JSON', 'x'],
    ['leere Auswahl', JSON.stringify({ markingIds: [] })],
    ['ungültige ID', JSON.stringify({ markingIds: ['abc'] })],
  ])('lehnt %s ab, statt den ganzen Bericht zu liefern', async (_name, body) => {
    const response = await post(body);
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({
      error: 'validation',
      message: expect.stringContaining('Auswahl'),
    });
    expect(h.buildReportModel).not.toHaveBeenCalled();
    expect(h.evidenceRecord).not.toHaveBeenCalled();
  });

  it('liefert einer vor dem Update geöffneten Seite nicht ungewollt alle Stellen', async () => {
    const response = await call('docx', `&marks=${markingId(1)}`);
    expect(response.status).toBe(400);
    expect((await response.json()).message).toMatch(/neu laden/);
    expect(h.buildReportModel).not.toHaveBeenCalled();
  });

  it('begrenzt den Anfragekörper', async () => {
    const response = await post('x'.repeat(1024 * 1024 + 1));
    expect(response.status).toBe(413);
    expect(h.buildReportModel).not.toHaveBeenCalled();
  });

  it('lehnt eine fremde Herkunft vor jeder Verarbeitung ab', async () => {
    const response = await post(JSON.stringify({ markingIds: [markingId(1)] }), {
      origin: 'https://fremd.test',
    });
    expect(response.status).toBe(403);
    expect(h.staffAuth).not.toHaveBeenCalled();
  });

  it('prüft die Vertraulichkeit auch bei einer Teilauswahl', async () => {
    h.tx.riskAnalysis.findUnique.mockResolvedValue({ clientId: 'client-1', vertraulich: true });
    h.canWriteClientTx.mockResolvedValue(false);
    expect((await post(JSON.stringify({ markingIds: [markingId(1)] }))).status).toBe(403);
    expect(h.buildReportModel).not.toHaveBeenCalled();
  });
});
