// @vitest-environment jsdom
// Fachkatalog: YEAR-END-CAMPAIGN-001
// Das Jahr der Kampagne ist mit dem Berliner Kalenderjahr vorbelegt.
import { render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

vi.mock('@taxtronik/db', () => ({
  withTenantContext: async (_ctx: unknown, run: (tx: unknown) => unknown) => run({}),
}));
vi.mock('@/server/auth/staff-page', () => ({
  requireStaffPage: async () => ({ user: { tenantId: 'tenant', staffId: 'staff' } }),
}));
vi.mock('@/server/settings/module-page', () => ({ requireStaffModulePage: vi.fn() }));
vi.mock('@/server/workflows/year-end-overview', () => ({
  CAMPAIGNS_PER_PAGE: 20,
  ENTRIES_PER_PAGE: 50,
  loadYearEndOverviewTx: async () => ({
    campaigns: [],
    templates: [],
    page: 1,
    campaignCount: 0,
  }),
}));
vi.mock('@/server/workflows/year-end-rollout', () => ({ YEAR_END_ROLLOUT_MAX_CLIENTS: 500 }));
vi.mock('@/components/ui/client-multi-picker', () => ({ ClientMultiPicker: () => null }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock('../actions', () => ({
  createCampaignAction: vi.fn(),
  rolloutCampaignAction: vi.fn(),
  returnCampaignSubmissionAction: vi.fn(),
}));

import YearEndPage from '../page';

const zeitzone = process.env['TZ'];
beforeEach(() => {
  // Ein Server in UTC; die Vorgabe darf nicht von seiner Zeitzone abhängen.
  process.env['TZ'] = 'UTC';
  vi.useFakeTimers({ toFake: ['Date'] });
});
afterEach(() => {
  vi.useRealTimers();
  if (zeitzone === undefined) delete process.env['TZ'];
  else process.env['TZ'] = zeitzone;
});

it.each([
  ['2026-12-31T22:59:59Z', '2026'],
  ['2026-12-31T23:00:00Z', '2027'],
])('belegt das Jahr um %s mit %s vor', async (jetzt, jahr) => {
  vi.setSystemTime(new Date(jetzt));
  render(await YearEndPage({ searchParams: Promise.resolve({}) }));
  expect(screen.getByLabelText<HTMLInputElement>('Jahr').value).toBe(jahr);
});
