// @vitest-environment jsdom
import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

// Fachkatalog: BWA-PROJECTION-001
const f = vi.hoisted(() => ({
  features: { bwaView: true, bwaPlanning: true },
  createdByType: 'CLIENT_CONTACT',
  gelesen: vi.fn(),
}));

vi.mock('next/navigation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/navigation')>()),
  redirect: (ziel: string) => {
    throw new Error(`REDIRECT ${ziel}`);
  },
  notFound: () => {
    throw new Error('NOT_FOUND');
  },
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
}));
vi.mock('@/server/auth/portal', () => ({
  portalAuth: async () => ({
    user: { tenantId: 'tenant', contactId: 'kontakt', clientId: 'mandant' },
  }),
}));
vi.mock('@/server/settings/portal-module-page', () => ({
  requirePortalModulePage: vi.fn(async () => ({})),
}));
vi.mock('@/server/settings/instanz-name', () => ({
  readInstanzName: async () => 'Muster Steuerberatung',
}));
vi.mock('@/server/settings/portal-features', () => ({
  readPortalFeatures: async () => f.features,
}));
vi.mock('../actions', () => ({
  createPlanAction: vi.fn(),
  updatePlanAction: vi.fn(),
  deletePlanAction: vi.fn(),
}));
vi.mock('@taxtronik/db', () => ({
  withTenantContext: async (_ctx: unknown, run: (tx: unknown) => unknown) =>
    run({
      bwaPeriod: { findMany: async () => [] },
      bwaPlan: {
        findFirst: async (args: unknown) => {
          f.gelesen(args);
          return {
            id: PLAN,
            name: 'Planung 2027',
            year: 2027,
            status: 'FINAL',
            notes: 'Annahmen aus dem Gespräch',
            createdByType: f.createdByType,
            basePeriod: null,
            lines: [
              { axis: 'REVENUE', amount: 1000, note: 'zwei neue Aufträge' },
              { axis: 'PERSONNEL', amount: 400, note: null },
            ],
          };
        },
      },
    }),
}));

import { underPortalLayout } from '@/__tests__/portal-layout';
import NewPlanPage from '../new/page';
import PortalPlanDetailPage from '../[id]/page';

const PLAN = '00000000-0000-4000-8000-000000000001';
const seite = (id = PLAN) =>
  underPortalLayout(PortalPlanDetailPage({ params: Promise.resolve({ id }) }));

function nurLesend(): void {
  expect(screen.queryByRole('button', { name: /Speichern/ })).toBeNull();
  expect(screen.queryByRole('button', { name: /löschen/ })).toBeNull();
  expect(screen.queryByRole('textbox')).toBeNull();
  expect(screen.getByText('zwei neue Aufträge')).toBeTruthy();
  expect(screen.getByText('Annahmen aus dem Gespräch')).toBeTruthy();
}

beforeEach(() => {
  vi.clearAllMocks();
  f.features = { bwaView: true, bwaPlanning: true };
  f.createdByType = 'CLIENT_CONTACT';
});

describe('Planung im Portal', () => {
  it('öffnet die eigene Planung zum Bearbeiten', async () => {
    render(await seite());
    expect(screen.getByRole('button', { name: 'Speichern' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Planung löschen' })).toBeTruthy();
  });

  it('zeigt eine Planung der Kanzlei nur lesend', async () => {
    f.createdByType = 'STAFF';
    render(await seite());
    nurLesend();
    // E21: Das Portal nennt die Instanz beim Namen.
    expect(
      screen.getByText('Muster Steuerberatung hat diese Planung erstellt. Sie können sie ansehen.'),
    ).toBeTruthy();
  });

  it('zeigt die eigene Planung nur lesend, wenn die Planung abgeschaltet ist', async () => {
    f.features = { bwaView: true, bwaPlanning: false };
    render(await seite());
    nurLesend();
  });

  it('ist ohne freigegebene Auswertungen nicht erreichbar', async () => {
    f.features = { bwaView: false, bwaPlanning: true };
    await expect(seite()).rejects.toThrow('REDIRECT /portal/dashboard');
    await expect(NewPlanPage()).rejects.toThrow('REDIRECT /portal/bwa');
    expect(f.gelesen).not.toHaveBeenCalled();
  });

  it('beantwortet eine ungültige Kennung mit „nicht gefunden“', async () => {
    await expect(seite('kein-plan')).rejects.toThrow('NOT_FOUND');
    expect(f.gelesen).not.toHaveBeenCalled();
  });
});
