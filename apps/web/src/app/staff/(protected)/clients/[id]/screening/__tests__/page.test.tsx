// @vitest-environment jsdom
// Fachkatalog: GWG-SCREENING-001
//
// Die Prüfläufe nennen Namen und Bezeichnungen statt interner Kennungen.
import { render } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

const PERSON = '11111111-1111-4111-8111-111111111111';
const EHEMALIG = '22222222-2222-4222-8222-222222222222';

const m = vi.hoisted(() => ({ runs: vi.fn(), staff: vi.fn() }));
vi.mock('next/navigation', () => ({ notFound: vi.fn(), unstable_rethrow: vi.fn() }));
vi.mock('@taxtronik/db', () => ({
  withTenantContext: async (_ctx: unknown, run: (tx: unknown) => unknown) =>
    run({
      client: { findUnique: async () => ({ name: 'Max Beispiel GmbH' }) },
      sanctionsSourceState: { findUnique: async () => null },
      screeningRun: { count: async () => 2, findMany: m.runs },
      staffUser: { findMany: m.staff },
    }),
}));
vi.mock('@/server/auth/client-page-access', () => ({
  requireClientPageAccess: async () => ({ user: { tenantId: 'kanzlei', staffId: PERSON } }),
}));
vi.mock('@/server/auth/rbac', () => ({ assertClientAccessTx: vi.fn() }));
vi.mock('@/server/settings/module-page', () => ({ requireStaffModulePage: async () => ({}) }));
vi.mock('@/server/gwg/screening-gate', () => ({ latestScreeningContextTx: async () => null }));
vi.mock('../actions', () => ({
  recordPepResearchAction: vi.fn(),
  reviewScreeningAction: vi.fn(),
  runEuScreeningAction: vi.fn(),
}));

import ScreeningPage from '../page';

const createdAt = new Date('2026-12-21T09:00:00Z');
const beurteilung = (outcome: string, createdBy: string) => ({
  id: `${outcome}-${createdBy}`,
  outcome,
  note: 'Recherche dokumentiert.',
  sources: [],
  createdBy,
  createdAt,
});

describe('Prüfläufe eines Mandats', () => {
  it('nennt Bearbeiter mit Namen und das Ergebnis in Worten', async () => {
    m.staff.mockResolvedValue([{ id: PERSON, fullName: 'Anna Muster' }]);
    m.runs.mockResolvedValue([
      {
        id: 'lauf-1',
        kind: 'EU',
        createdAt,
        createdBy: PERSON,
        previousRunId: null,
        snapshot: null,
        subject: { name: 'Max Beispiel' },
        result: {},
        reviews: [beurteilung('FALSE_POSITIVE', PERSON), beurteilung('CONFIRMED', EHEMALIG)],
      },
      {
        id: 'lauf-2',
        kind: 'EU',
        createdAt,
        createdBy: null,
        previousRunId: 'lauf-1',
        snapshot: null,
        subject: { name: 'Max Beispiel' },
        result: {},
        reviews: [],
      },
    ]);
    const { container } = render(
      await ScreeningPage({
        params: Promise.resolve({ id: 'mandant' }),
        searchParams: Promise.resolve({}),
      }),
    );
    const text = container.textContent ?? '';
    expect(text).toContain('Bearbeitung: Anna Muster · Quellversion');
    expect(text).toContain('Bearbeitung: System · Quellversion');
    expect(text).toContain('Namensähnlichkeit geklärt: andere Person');
    expect(text).toContain('Übereinstimmung bestätigt – weitere Maßnahmen prüfen');
    expect(text).toContain('unbekannte Person');
    expect(text).not.toContain(PERSON);
    expect(text).not.toContain(EHEMALIG);
    expect(text).not.toMatch(/FALSE_POSITIVE|CONFIRMED/);
    expect(m.staff).toHaveBeenCalledWith({
      where: { id: { in: [PERSON, EHEMALIG] } },
      select: { id: true, fullName: true },
    });
  });
});
