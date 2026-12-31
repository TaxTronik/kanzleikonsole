// Fachkatalog: DOC-PORTAL-SHARING-001, ACCESS-STAFF-PERMISSION-001, PAYROLL-INTAKE-001,
// CLIENT-ASSISTANCE-001, DSGVO-CONTACT-EXPORT-001
// =============================================================================
// Gestörter Objektspeicher beim Download: Jeder Weg antwortet mit 503 und einer
// verständlichen Meldung statt mit einem ungefangenen Fehler. S3 ist am
// Storage-Client gemockt; Route, Leseweg und Prüfung laufen echt.
// =============================================================================
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const m = vi.hoisted(() => ({
  send: vi.fn(),
  logError: vi.fn(),
  documentFindFirst: vi.fn(),
  documentFindMany: vi.fn(),
  record: vi.fn(),
}));

vi.mock('@taxtronik/storage/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@taxtronik/storage/client')>()),
  s3: { send: m.send },
}));
vi.mock('@taxtronik/db', () => ({
  withTenantContext: (_ctx: unknown, fn: (tx: unknown) => unknown) =>
    fn({
      document: { findFirst: m.documentFindFirst, findMany: m.documentFindMany },
      powerOfAttorney: { findFirst: async () => null },
      $queryRaw: async () => [{ vollmacht: false }],
      dsgvoRequest: {
        findFirst: async () => ({ id: ID, subjectName: 'Anna Muster', resultSha256: SHA }),
      },
      dsgvoExport: {
        findFirst: async () => ({ ...VERSION, id: ID, sha256: SHA }),
      },
    }),
}));
vi.mock('@/server/logger', () => ({ log: { error: m.logError, warn: vi.fn() } }));
vi.mock('@/server/container', () => ({ evidenceService: { record: m.record } }));
vi.mock('@/server/auth/staff', () => ({
  staffAuth: async () => ({ user: { tenantId: 'tenant-1', staffId: 'staff-1' } }),
}));
vi.mock('@/server/actions/staff-action', () => ({
  staffActionGuard: async () => ({ ok: true, ctx: { tenantId: 'tenant-1' }, staffId: 'staff-1' }),
}));
vi.mock('@/server/auth/portal', () => ({
  portalAuth: async () => ({
    user: { tenantId: 'tenant-1', contactId: 'contact-1', clientId: 'client-1' },
  }),
}));
vi.mock('@/server/auth/rbac', () => ({
  canAccessClientTx: async () => true,
  accessibleClientsWhereFor: async () => ({}),
  optionalClientAccessFilter: () => ({}),
}));
vi.mock('@/server/rate-limit', () => ({
  checkPortalReadLimit: async () => ({ ok: true }),
  checkStaffExportLimit: async () => ({ ok: true }),
  checkRateLimit: async () => ({ ok: true }),
  getClientIp: () => '127.0.0.1',
}));
// Wege zur Identität; hier zählt nur der Leseweg.
vi.mock('@/server/payroll/service', () => ({
  payrollTx: vi.fn(),
  payrollGuard: async () => ({ ctx: { actorId: 'contact-1' } }),
}));
vi.mock('@/server/payroll/capability', () => ({
  requireGuestHash: vi.fn(),
  guestRead: vi.fn(),
  withPayrollCapability: vi.fn(),
}));
vi.mock('@/server/documents/resumable-upload', () => ({
  persistResumableDocumentUpload: vi.fn(),
  ResumableDocumentUploadError: class extends Error {},
}));
vi.mock('@/server/client-assistance/service', () => ({
  assistanceAccess: vi.fn(),
  assistanceDocumentWhere: vi.fn(),
}));

import { GET as portalDownload } from '@/app/api/portal/documents/[id]/download/route';
import { GET as staffDownload } from '@/app/api/staff/documents/[id]/download/route';
import { GET as dsgvoExport } from '@/app/api/staff/admin/dsgvo/[id]/export/route';
import { GET as bulkDownload } from '@/app/api/staff/documents/download/route';
import { payrollTx } from '@/server/payroll/service';
import { payrollDownload } from '@/server/payroll/download';
import { readAssistanceBytes } from '@/server/client-assistance/outputs';

const ID = '11111111-1111-4111-8111-111111111111';
const MESSAGE = 'Die Datei ist derzeit nicht abrufbar. Bitte versuchen Sie es später erneut.';
const SHA = new Uint8Array(32).fill(7);
const VERSION = {
  versionNo: 1,
  storageBucket: 'general',
  storageKey: 'tenants/tenant-1/none/dokument',
  storageVersionId: null,
  mimeType: 'application/pdf',
  sha256: SHA,
  sizeBytes: 5n,
  scanStatus: 'CLEAN',
  scanCompletedAt: new Date('2026-01-01T00:00:00Z'),
};
const DOCUMENT = {
  id: ID,
  title: 'BWA Mai',
  mimeType: 'application/pdf',
  classification: 'NONE',
  clientId: 'client-1',
  folderId: null,
  versions: [VERSION],
};
const PAYROLL_ROW = {
  id: ID,
  tenantId: 'tenant-1',
  intakeId: ID,
  audience: 'EMPLOYER',
  revision: 1,
  filename: 'lohn.pdf',
  mimeType: 'application/pdf',
  status: 'COMPLETE',
  storageBucket: 'general',
  storageKey: 'lohn',
  storageVersionId: null,
  sha256: 'ab'.repeat(32),
  sizeBytes: 5n,
};

beforeEach(() => {
  vi.clearAllMocks();
  m.documentFindFirst.mockResolvedValue(DOCUMENT);
  m.documentFindMany.mockResolvedValue([DOCUMENT]);
  m.record.mockResolvedValue({});
  m.send.mockRejectedValue(new Error('connect ECONNREFUSED 10.0.0.1:8333'));
  vi.mocked(payrollTx).mockResolvedValue(PAYROLL_ROW);
});

const context = { params: Promise.resolve({ id: ID }) };

describe('Dokument-Download bei gestörtem Objektspeicher', () => {
  it.each([
    [
      'Portal',
      () => portalDownload(new NextRequest(`http://k.test/api/portal/documents/${ID}`), context),
    ],
    [
      'Kanzlei',
      () => staffDownload(new NextRequest(`http://k.test/api/staff/documents/${ID}`), context),
    ],
    [
      'Kanzlei, Auswahl mit einer Datei',
      () => bulkDownload(new NextRequest(`http://k.test/api/staff/documents/download?ids=${ID}`)),
    ],
  ])('%s: 503 mit Meldung, Ursache nur im Log', async (_name, call) => {
    const response = await call();

    expect(response.status).toBe(503);
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    expect(response.headers.get('content-disposition')).toBeNull();
    await expect(response.json()).resolves.toEqual({
      error: 'storage_unavailable',
      message: MESSAGE,
    });
    expect(m.logError).toHaveBeenCalledWith(
      expect.objectContaining({ err: 'connect ECONNREFUSED 10.0.0.1:8333' }),
      'Objektspeicher: Datei nicht lesbar',
    );
  });

  it('trennt eine abweichende Datei (502) von der Störung (503)', async () => {
    m.send.mockResolvedValue({ Body: 'nicht gelesen', ContentLength: 9 });

    const response = await staffDownload(
      new NextRequest(`http://k.test/api/staff/documents/${ID}`),
      context,
    );

    expect(response.status).toBe(502);
    await expect(response.json()).resolves.toMatchObject({ error: 'storage_integrity' });
  });
});

describe('Weitere Wege bei gestörtem Objektspeicher', () => {
  it('Lohnanlage: 503 mit Meldung statt „nicht gefunden“', async () => {
    const response = await payrollDownload('portal', ID, ID);

    expect(response.status).toBe(503);
    await expect(response.json()).resolves.toEqual({ error: MESSAGE });
  });

  it('DSGVO-Auskunft: 503 mit Meldung statt „nicht geprüft“', async () => {
    const response = await dsgvoExport(new NextRequest('http://k.test/export'), context);

    expect(response.status).toBe(503);
    await expect(response.json()).resolves.toEqual({ error: MESSAGE });
  });

  it('Assistenz-Ausgabe: verständlicher Fehler, Ursache nur im Log', async () => {
    await expect(readAssistanceBytes(VERSION)).rejects.toMatchObject({
      name: 'StorageUnavailableError',
      message: MESSAGE,
    });
    expect(m.logError).toHaveBeenCalledOnce();
  });
});
