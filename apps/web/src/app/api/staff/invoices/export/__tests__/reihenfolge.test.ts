// CSV-Export der Rechnungen: Über der Zeilengrenze entscheidet die Sortierung, welche
// Rechnungen fehlen. Viele tragen dasselbe Datum; ohne eindeutigen letzten Schlüssel
// liefern zwei Exporte desselben Bestands verschiedene Zeilen.
import { expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({ invoices: vi.fn(async (_args: { orderBy: unknown }) => []) }));

vi.mock('@/server/auth/staff', () => ({
  staffAuth: async () => ({ user: { tenantId: 'tenant-1', staffId: 'staff-1' } }),
}));
vi.mock('@/server/settings/modules', () => ({
  readModules: async () => ({ invoiceMode: 'FULL' }),
  isModeModuleEnabled: () => true,
}));
vi.mock('@/server/rate-limit', () => ({
  checkStaffExportLimit: async () => ({ ok: true }),
  getClientIp: () => null,
}));
vi.mock('@taxtronik/db', () => ({
  withTenantContext: async (_ctx: unknown, run: (tx: unknown) => unknown) =>
    run({ invoice: { findMany: m.invoices } }),
}));
vi.mock('@/server/auth/rbac', () => ({ accessibleClientsWhereFor: async () => ({}) }));
vi.mock('@/server/container', () => ({ evidenceService: { record: vi.fn() } }));

import { NextRequest } from 'next/server';
import { GET } from '../route';

it('sortiert Rechnungen desselben Tages eindeutig', async () => {
  await GET(new NextRequest('http://localhost:3000/api/staff/invoices/export'));

  const { orderBy } = m.invoices.mock.calls[0]![0];
  const letzter = [orderBy].flat().at(-1) as Record<string, unknown>;
  expect(Object.keys(letzter)).toEqual(['id']);
});
