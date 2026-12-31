// Exportdateien tragen den Berliner Kalendertag im Namen. Zwischen 0 und 1 Uhr
// (Sommerzeit 2 Uhr) liegt der UTC-Tag noch einen Tag zurück.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

vi.mock('@/server/auth/staff', () => ({
  staffAuth: async () => ({
    user: { tenantId: 'tenant-1', staffId: 'staff-1', name: 'Anna Muster', roles: ['ADMIN'] },
  }),
}));
vi.mock('@/server/auth/rbac', () => ({
  isStaffAdmin: () => true,
  accessibleClientsWhereFor: async () => ({}),
  canAccessClientTx: async () => true,
}));
vi.mock('@/server/rate-limit', () => ({
  checkStaffExportLimit: async () => ({ ok: true }),
  getClientIp: () => null,
}));
vi.mock('@taxtronik/db', () => ({
  withSystemContext: async () => [{ hidden: 0 }],
  withTenantContext: async (_ctx: unknown, run: (tx: unknown) => unknown) =>
    run({
      $queryRaw: async () => [{ bytes: 0 }],
      auditLog: { findMany: async () => [] },
      client: {
        findMany: async () => [],
        findFirst: async () => ({ id: 'client-1', name: 'Max Beispiel GmbH', datevNo: '12345' }),
      },
      document: { findMany: async () => [], groupBy: async () => [] },
      invoice: { groupBy: async () => [] },
      request: { groupBy: async () => [] },
    }),
}));
vi.mock('@/server/container', () => ({ evidenceService: { record: vi.fn() } }));
vi.mock('@taxtronik/storage', () => ({
  MAX_UPLOAD_BYTES: 1024,
  bytesResponseBody: (bytes: Uint8Array) => bytes,
  streamVerifiedObject: vi.fn(),
  fetchVerifiedObjectBytes: vi.fn(),
}));
vi.mock('@/server/gwg/control-list', () => ({
  GwgControlListTooLargeError: class extends Error {},
  loadGwgControlListTx: async () => ({ rows: [] }),
}));
vi.mock('@/server/compliance/verfahrensdoku', () => ({
  collectVerfahrensdokuData: async () => ({ counts: {} }),
  buildVerfahrensdoku: () => '# Verfahrensdokumentation',
}));

import { dsgvoExportFilename } from '@/server/dsgvo/export-download';
import { GET as AUDIT } from '../admin/audit/export/route';
import { GET as VERFAHRENSDOKU } from '../admin/verfahrensdoku/route';
import { GET as MANDANTEN } from '../clients/export/route';
import { GET as DATEV_BELEGE } from '../clients/[id]/datev-belege-export/route';
import { GET as GWG } from '../gwg/export/route';

const CLIENT_ID = '11111111-1111-4111-8111-111111111111';
const anfrage = (pfad: string) => new NextRequest(`http://localhost/api/staff/${pfad}`);

beforeEach(() => {
  // 15. Juli 2026, 00:30 Uhr in Berlin.
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-07-14T22:30:00.000Z') });
});
afterEach(() => vi.useRealTimers());

describe('Dateinamen der Exporte', () => {
  it.each<[string, () => Promise<Response>, string]>([
    ['Audit-Log', () => AUDIT(anfrage('admin/audit/export')), 'audit-2026-07-15.csv'],
    ['Verfahrensdokumentation', VERFAHRENSDOKU, 'verfahrensdokumentation-2026-07-15.md'],
    ['Mandantenliste', () => MANDANTEN(anfrage('clients/export')), 'mandanten-2026-07-15.csv'],
    [
      'DATEV-Belege',
      () =>
        DATEV_BELEGE(anfrage(`clients/${CLIENT_ID}/datev-belege-export`), {
          params: Promise.resolve({ id: CLIENT_ID }),
        }),
      'datev-belege_12345_2026-07-15.zip',
    ],
    ['GwG-Kontrollliste', () => GWG(anfrage('gwg/export')), 'gwg-kontrollliste-2026-07-15.xlsx'],
  ])('%s nennt den Berliner Kalendertag', async (_name, exportieren, dateiname) => {
    const response = await exportieren();
    await response.arrayBuffer();
    expect(response.status).toBe(200);
    expect(response.headers.get('Content-Disposition')).toContain(`filename="${dateiname}"`);
  });

  it('DSGVO-Auskunft nennt den Berliner Kalendertag der Erstellung', () => {
    expect(dsgvoExportFilename('Anna Muster', new Date())).toBe(
      'dsgvo-auskunft-Anna-Muster-2026-07-15.json',
    );
  });
});
