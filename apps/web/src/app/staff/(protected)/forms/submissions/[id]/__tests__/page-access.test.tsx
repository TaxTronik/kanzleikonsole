// Fachkatalog: ACCESS-CLIENT-MODE-001
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  canAccessClientTx: vi.fn(),
  findUnique: vi.fn(),
  loadMailDeliveryTx: vi.fn(),
}));

const SESSION = { user: { tenantId: 'kanzlei', staffId: 'mitarbeiter', roles: ['EMPLOYEE'] } };

vi.mock('@/server/auth/staff-page', () => ({ requireStaffPage: async () => SESSION }));
vi.mock('@/server/settings/module-page', () => ({ requireModulePage: async () => ({}) }));
vi.mock('@/server/auth/rbac', () => ({ canAccessClientTx: h.canAccessClientTx }));
vi.mock('@taxtronik/db', () => ({
  withTenantContext: (_ctx: unknown, run: (tx: unknown) => unknown) =>
    run({ formSubmission: { findUnique: h.findUnique } }),
}));
vi.mock('@/server/mail/delivery-status', () => ({ loadMailDeliveryTx: h.loadMailDeliveryTx }));
vi.mock('next/navigation', () => ({
  notFound: () => {
    throw new Error('notFound');
  },
}));
vi.mock('../review-form', () => ({ ReviewForm: () => null }));
vi.mock('@/components/form-revision-history', () => ({ FormRevisionHistory: () => null }));
vi.mock('@/components/mail-delivery-status', () => ({ MailDeliveryStatusList: () => null }));

import SubmissionDetailPage from '../page';

const SUBMISSION_ID = '11111111-1111-4111-8111-111111111111';
const CLIENT_ID = '22222222-2222-4222-8222-222222222222';

const submission = {
  id: SUBMISSION_ID,
  clientId: CLIENT_ID,
  name: 'Steuerunterlagen Geheim',
  status: 'SUBMITTED',
  createdAt: new Date('2026-11-02T09:00:00Z'),
  submittedAt: new Date('2026-11-03T09:00:00Z'),
  updatedAt: new Date('2026-11-03T09:00:00Z'),
  reviewNotes: null,
  schemaSnapshot: null,
  answers: { konto: 'DE00 vertrauliche Antwort' },
  revisions: [],
  client: { id: CLIENT_ID, name: 'Vertraulich GmbH' },
  template: {
    fields: [{ id: 'feld', key: 'konto', label: 'Bankverbindung', type: 'TEXT', options: null }],
  },
};

const page = () => SubmissionDetailPage({ params: Promise.resolve({ id: SUBMISSION_ID }) });

describe('/staff/forms/submissions/[id] — Mandanten-Zugriff', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    h.findUnique.mockResolvedValue(submission);
    h.loadMailDeliveryTx.mockResolvedValue(new Map());
  });

  it('behandelt die Einreichung eines gesperrten Mandanten wie nicht gefunden', async () => {
    h.canAccessClientTx.mockResolvedValue(false);

    await expect(page()).rejects.toThrow('notFound');

    expect(h.canAccessClientTx).toHaveBeenCalledWith(expect.anything(), SESSION, CLIENT_ID);
    // Auch Nebenabfragen zum gesperrten Vorgang (Zustellstatus) unterbleiben.
    expect(h.loadMailDeliveryTx).not.toHaveBeenCalled();
  });

  it('zeigt die Einreichung bei bestehendem Mandanten-Zugriff', async () => {
    h.canAccessClientTx.mockResolvedValue(true);

    const html = renderToStaticMarkup(await page());

    expect(html).toContain('Vertraulich GmbH');
    expect(html).toContain('DE00 vertrauliche Antwort');
  });

  // Vollprüfung 2026-12-21 (H10): „1.234“ las sich hier wie eintausendzweihundert.
  it('zeigt Zahlen in deutscher Schreibweise', async () => {
    h.canAccessClientTx.mockResolvedValue(true);
    h.findUnique.mockResolvedValue({
      ...submission,
      answers: { zahl: 1.234, betrag: 1234.5 },
      template: {
        fields: [
          { id: 'zahl', key: 'zahl', label: 'Fläche', type: 'NUMBER', options: null },
          { id: 'betrag', key: 'betrag', label: 'Miete', type: 'MONEY', options: null },
        ],
      },
    });

    const html = renderToStaticMarkup(await page());

    expect(html).toContain('>1,234<');
    expect(html).toContain('>1.234,50\u00a0€<');
  });
});
