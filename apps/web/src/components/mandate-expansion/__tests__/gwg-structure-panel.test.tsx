// @vitest-environment jsdom
// Fachkatalog: GWG-BENEFICIAL-OWNERS-001
import { render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import type { StaffSession } from '@/server/auth/staff';

// 15. Juli 2026, 00:30 Uhr in Berlin; in UTC noch der 14. Juli.
const pruefung = { id: 'pruefung', status: 'DRAFT', createdAt: new Date('2026-07-14T22:30:00Z') };
const struktur = { id: 'v1', revision: 1, contentHash: 'hash', input: { nodes: [], edges: [] } };

vi.mock('@taxtronik/db', () => ({
  withTenantContext: async () => ({
    history: [
      {
        binding: {
          id: 'bindung',
          gwgCheckId: 'pruefung',
          revision: 1,
          note: 'Übernommen',
          createdAt: pruefung.createdAt,
          createdBy: 'staff-1',
          structureHash: 'hash',
          check: pruefung,
        },
        version: struktur,
      },
    ],
    check: pruefung,
    current: struktur,
    gesperrt: false,
  }),
}));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock('@/server/settings/modules', () => ({
  readModules: async () => ({ mandateStructure: true }),
}));
vi.mock('@/server/mandate-expansion/service', () => ({
  loadStructureTx: vi.fn(),
  STRUKTUR_ANONYMISIERT: '',
}));
vi.mock('@/server/mandate-expansion/gwg-structure', () => ({ loadGwgStructureHistoryTx: vi.fn() }));

import { GwgStructurePanel } from '../gwg-structure-panel';

it('nennt die Prüfung mit dem Berliner Kalendertag ihrer Anlage', async () => {
  render(
    await GwgStructurePanel({
      session: { user: { tenantId: 'tenant-1', staffId: 'staff-1' } } as StaffSession,
      clientId: 'client-1',
      bindAction: vi.fn(),
    }),
  );
  expect(screen.getByText(/offene Prüfung vom 2026-07-15 übernehmen/)).toBeTruthy();
  expect(screen.getByText(/^Prüfung 2026-07-15 \(DRAFT\)/)).toBeTruthy();
});
