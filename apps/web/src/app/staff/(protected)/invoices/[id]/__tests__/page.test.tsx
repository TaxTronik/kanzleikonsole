// Fachkatalog: INV-STORNO-REFERENCE-001
//
// Die Rechnungsdetailseite bietet „Stornieren“ nur für Originalrechnungen an.
// Ein Korrekturbeleg (gesetzte Originalreferenz) kann in der Anwendung nicht
// erneut storniert werden; mehrstufige Berichtigungen deckt die Regel nicht ab.
// Die Action weist den Aufruf zusätzlich selbst ab (invoice-actions.test.ts).

import type { InvoiceStatus } from '@prisma/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const fixture = vi.hoisted(() => ({
  requireStaffPage: vi.fn(),
  withTenantContext: vi.fn(),
  findUnique: vi.fn(),
}));

vi.mock('next/navigation', () => ({
  notFound: () => {
    throw new Error('notFound');
  },
  useRouter: () => ({ refresh: vi.fn() }),
}));
vi.mock('@/server/auth/staff-page', () => ({ requireStaffPage: fixture.requireStaffPage }));
vi.mock('@/server/settings/module-page', () => ({ requireModulePage: vi.fn(async () => ({})) }));
vi.mock('@taxtronik/db', () => ({ withTenantContext: fixture.withTenantContext }));
vi.mock('@/server/auth/rbac', () => ({
  canAccessClientTx: vi.fn(async () => true),
  hasStaffPermission: vi.fn(() => true),
}));
vi.mock('@/server/mail/delivery-status', () => ({ loadMailDeliveryTx: async () => new Map() }));
vi.mock('@/components/mail-delivery-status', () => ({ MailDeliveryStatusList: () => null }));
vi.mock('@/components/document-actions', () => ({ DocumentActions: () => null }));
// Die Server-Actions werden hier nicht ausgeführt; nur die Schaltflächen zählen.
vi.mock('../../actions', () => ({
  markPaidAction: vi.fn(),
  cancelInvoiceAction: vi.fn(),
  markSentAction: vi.fn(),
}));

import InvoiceDetailPage from '../page';

beforeEach(() => {
  vi.clearAllMocks();
  fixture.requireStaffPage.mockResolvedValue({
    user: { tenantId: 'tenant-test', staffId: 'staff-test' },
  });
  fixture.withTenantContext.mockImplementation(async (_ctx, run) =>
    run({
      invoice: { findUnique: fixture.findUnique },
      document: { findMany: async () => [] },
    }),
  );
});

async function renderInvoice(status: InvoiceStatus, stornoOfId: string | null) {
  const vorzeichen = stornoOfId ? -1 : 1;
  fixture.findUnique.mockResolvedValue({
    id: 'invoice-test',
    number: '2026-0002',
    clientId: 'client-test',
    client: { id: 'client-test', name: 'Testmandant' },
    subject: 'Beratung',
    issueDate: new Date('2026-12-01T00:00:00.000Z'),
    dueDate: new Date('2026-12-01T00:00:00.000Z'),
    status,
    format: 'XRECHNUNG',
    reverseCharge: false,
    netAmount: String(100 * vorzeichen),
    totalAmount: String(119 * vorzeichen),
    notes: null,
    documentId: null,
    document: null,
    positions: [],
    stornoOfId,
    stornoOf: stornoOfId ? { id: stornoOfId, number: '2026-0001' } : null,
    stornoBy: [],
  });
  return renderToStaticMarkup(
    await InvoiceDetailPage({ params: Promise.resolve({ id: 'invoice-test' }) }),
  );
}

describe('Rechnungsdetail — INV-STORNO-REFERENCE-001', () => {
  it('lässt den Entwurf eines Korrekturbelegs weiterhin abbrechen', async () => {
    const html = await renderInvoice('DRAFT', 'original-test');

    expect(html).toContain('Stornieren');
  });

  it.each(['SENT', 'OVERDUE', 'PAID'] as const)(
    'zeigt bei einem Korrekturbeleg im Status %s keine Schaltfläche „Stornieren“',
    async (status) => {
      const html = await renderInvoice(status, 'original-test');

      expect(html).toContain('Stornorechnung');
      expect(html).not.toContain('Stornieren');
    },
  );

  it.each(['SENT', 'OVERDUE', 'PAID', 'DRAFT'] as const)(
    'zeigt bei einer Originalrechnung im Status %s weiterhin „Stornieren“',
    async (status) => {
      const html = await renderInvoice(status, null);

      expect(html).not.toContain('Stornorechnung');
      expect(html).toContain('Stornieren');
    },
  );

  it('zeigt bei einer stornierten Originalrechnung keine Schaltfläche „Stornieren“', async () => {
    expect(await renderInvoice('CANCELLED', null)).not.toContain('Stornieren');
  });
});
