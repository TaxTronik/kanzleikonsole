// Fachkatalog: REQ-LIFECYCLE-001
// Anforderung mit Formular: Die Seite sagt vor der Antwort, dass erst das
// abgesendete Formular die Anforderung beantwortet.
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  tx: {
    $queryRaw: vi.fn(async () => [{ managed: false }]),
    request: { findFirst: vi.fn() },
  },
  forms: true,
}));
vi.mock('next/navigation', () => ({ redirect: vi.fn(), notFound: vi.fn() }));
vi.mock('@/server/auth/portal', () => ({
  portalAuth: async () => ({
    user: { tenantId: 'tenant-1', contactId: 'contact-1', clientId: 'client-1' },
  }),
}));
vi.mock('@/server/auth/portal-profiles', () => ({ findPortalProfilesForContact: vi.fn() }));
vi.mock('@/server/settings/instanz-name', () => ({ readInstanzName: async () => 'Kanzlei' }));
vi.mock('@/server/settings/modules', () => ({ readModules: async () => ({ forms: h.forms }) }));
vi.mock('@taxtronik/db', () => ({
  withTenantContext: async (_ctx: unknown, run: (tx: unknown) => unknown) => run(h.tx),
}));
vi.mock('../response-form', () => ({ PortalResponseForm: () => null }));
vi.mock('../auto-profile-switch', () => ({ AutoProfileSwitch: () => null }));

import { underPortalLayout } from '@/__tests__/portal-layout';
import PortalRequestDetailPage from '../page';

const ID = '11111111-1111-4111-8111-111111111111';
const HINT = 'Die Anforderung bleibt offen, bis Sie das Formular abgesendet haben.';

const page = async () =>
  renderToStaticMarkup(
    await underPortalLayout(PortalRequestDetailPage({ params: Promise.resolve({ id: ID }) })),
  );

const request = (formSubmission: object | null) => ({
  id: ID,
  title: 'Jahresabschluss',
  description: 'Bitte ausfüllen.',
  status: 'OPEN',
  dueAt: null,
  responses: [],
  formSubmission,
});

it('verlangt kein Formular, das sich ohne das Modul nicht öffnen lässt', async () => {
  h.tx.request.findFirst.mockResolvedValue(
    request({ id: ID, name: 'Fragebogen', status: 'PENDING', submittedAt: null }),
  );
  h.forms = false;
  try {
    expect(await page()).not.toMatch(/Formular|Fragebogen|\/portal\/forms/);
  } finally {
    h.forms = true;
  }
});

it.each([
  ['PENDING', null, true],
  ['DRAFT', null, true],
  // Zur Korrektur zurückgegeben (YEAR-END-CAMPAIGN-001)
  ['DRAFT', new Date('2026-10-05T08:00:00.000Z'), true],
  ['SUBMITTED', new Date('2026-10-05T08:00:00.000Z'), false],
  [null, null, false],
] as const)('Formular %s: Hinweis zum offenen Formular', async (status, submittedAt, expected) => {
  h.tx.request.findFirst.mockResolvedValue(
    request(status ? { id: ID, name: 'Fragebogen', status, submittedAt } : null),
  );
  const html = await page();
  expect(html.includes(HINT)).toBe(expected);
  expect(html.includes('Formular öffnen')).toBe(expected);
});
