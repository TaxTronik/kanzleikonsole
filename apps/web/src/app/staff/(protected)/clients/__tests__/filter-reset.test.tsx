// @vitest-environment jsdom
// Fachkatalog: ACCESS-SEARCH-SCOPE-001
// „Reset“ und gespeicherte Ansichten wechseln nur die Suchparameter; Next lässt
// die Seite dabei montiert. Auswahlfelder und Häkchen müssen trotzdem dem neuen
// Stand folgen, sonst schickt das nächste „Anwenden“ den alten Filter mit.
import { render } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  tx: {
    client: { findMany: vi.fn(async () => []), count: vi.fn(async () => 0) },
    ...Object.fromEntries(
      [
        'document',
        'clientContact',
        'gwgCheck',
        'gwgOnboardingInvite',
        'powerOfAttorney',
        'request',
      ].map((model) => [model, { groupBy: async () => [] }]),
    ),
  },
}));
vi.mock('@/server/auth/staff-page', () => ({
  requireStaffPage: async () => ({
    user: { tenantId: 'tenant-1', staffId: 'staff-1', roles: ['EMPLOYEE'] },
  }),
}));
vi.mock('@/server/auth/rbac', () => ({
  hasStaffPermission: () => false,
  accessibleClientsWhereFor: async () => ({}),
}));
vi.mock('@taxtronik/db', () => ({
  withTenantContext: async (_ctx: unknown, fn: (tx: typeof h.tx) => unknown) => fn(h.tx),
}));
vi.mock('@/server/request-creation-options', () => ({
  readRequestCreationOptionsTx: async () => ({ requestTemplates: [], requestFormTemplates: [] }),
}));
vi.mock('@/components/recent-clients', () => ({ RecentClients: () => null }));
vi.mock('@/components/saved-views', () => ({ SavedViews: () => null }));
vi.mock('@/components/quick-request-dialog', () => ({ QuickRequestDialog: () => null }));
vi.mock('@/app/staff/(protected)/clients/[id]/requests/actions', () => ({
  createQuickRequestAction: vi.fn(),
}));

import ClientsPage from '../page';

const seite = (params: Record<string, string>) =>
  ClientsPage({ searchParams: Promise.resolve(params) });

function gesendet(container: HTMLElement) {
  return Object.fromEntries(new FormData(container.querySelector('form')!));
}

const LEER = { q: '', status: '', kind: '', onboarding: '', sort: 'name', dir: 'asc' };

describe('Filter der Mandantenliste bei Wechsel der Suchparameter', () => {
  it('sendet nach „Reset“ keinen alten Filter mehr', async () => {
    const gefiltert = {
      q: 'Muster',
      status: 'active',
      kind: 'JURPERS',
      onboarding: 'open',
      sort: 'datev',
      dir: 'desc',
      mine: '1',
    };
    const { container, rerender } = render(await seite(gefiltert));
    expect(gesendet(container)).toEqual(gefiltert);

    rerender(await seite({}));
    expect(gesendet(container)).toEqual(LEER);

    rerender(await seite({ status: 'pending', mine: '1' }));
    expect(gesendet(container)).toEqual({ ...LEER, status: 'pending', mine: '1' });
  });
});
