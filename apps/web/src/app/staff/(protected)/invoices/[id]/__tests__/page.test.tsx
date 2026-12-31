// Fachkatalog: INV-STORNO-REFERENCE-001, STBVV-CALCULATION-001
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
  seller: { vatId: 'DE123456789', taxNumber: null as string | null },
}));

vi.mock('next/navigation', () => ({
  notFound: () => {
    throw new Error('notFound');
  },
  useRouter: () => ({ refresh: vi.fn() }),
}));
vi.mock('@/server/auth/staff-page', () => ({ requireStaffPage: fixture.requireStaffPage }));
vi.mock('@/server/settings/module-page', () => ({
  requireStaffModulePage: vi.fn(async () => ({})),
}));
vi.mock('@taxtronik/db', () => ({ withTenantContext: fixture.withTenantContext }));
vi.mock('@/server/settings/tenant-settings', () => ({
  readSellerInfoTx: async () => fixture.seller,
}));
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
  fixture.seller = { vatId: 'DE123456789', taxNumber: null };
  fixture.requireStaffPage.mockResolvedValue({
    user: { tenantId: 'tenant-test', staffId: 'staff-test' },
  });
  fixture.withTenantContext.mockImplementation(async (_ctx, run) =>
    run({
      invoice: { findUnique: fixture.findUnique },
      document: { findMany: async () => [] },
      client: {
        findUnique: async () => ({
          name: 'Testmandant',
          invoiceEmail: 'rechnung@example.test',
          contacts: [],
        }),
      },
    }),
  );
});

interface Abweichung {
  originalPaidAt?: Date;
  paidAt?: Date;
  stornoBy?: Array<{ id: string; number: string; status: InvoiceStatus }>;
  quoteId?: string;
  notes?: string;
  format?: 'XRECHNUNG' | 'ZUGFERD' | 'PDF';
  invoiceEmail?: string | null;
}

async function renderInvoice(
  status: InvoiceStatus,
  stornoOfId: string | null,
  abweichung: Abweichung = {},
) {
  const vorzeichen = stornoOfId ? -1 : 1;
  fixture.findUnique.mockResolvedValue({
    id: '00000000-0000-4000-8000-000000000001',
    number: '2026-0002',
    clientId: 'client-test',
    client: {
      id: 'client-test',
      name: 'Testmandant',
      invoiceEmail:
        abweichung.invoiceEmail === undefined ? 'rechnung@example.test' : abweichung.invoiceEmail,
    },
    subject: 'Beratung',
    issueDate: new Date('2026-12-01T00:00:00.000Z'),
    dueDate: new Date('2026-12-01T00:00:00.000Z'),
    status,
    format: abweichung.format ?? 'XRECHNUNG',
    reverseCharge: false,
    netAmount: String(100 * vorzeichen),
    totalAmount: String(119 * vorzeichen),
    notes: abweichung.notes ?? null,
    paidAt: abweichung.paidAt ?? null,
    servicePeriodStart: new Date('2026-11-01T00:00:00.000Z'),
    servicePeriodEnd: new Date('2026-11-30T00:00:00.000Z'),
    stbvvQuoteExports: abweichung.quoteId ? [{ quoteId: abweichung.quoteId }] : [],
    documentId: null,
    document: null,
    positions: [],
    stornoOfId,
    stornoOf: stornoOfId
      ? { id: stornoOfId, number: '2026-0001', paidAt: abweichung.originalPaidAt ?? null }
      : null,
    stornoBy: abweichung.stornoBy ?? [],
  });
  return renderToStaticMarkup(
    await InvoiceDetailPage({
      params: Promise.resolve({ id: '00000000-0000-4000-8000-000000000001' }),
    }),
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

  it('nennt nur einen geltenden Korrekturbeleg, keinen abgebrochenen Entwurf', async () => {
    const abgebrochen = { id: 'a', number: '2026-0003', status: 'CANCELLED' as const };
    const html = await renderInvoice('SENT', null, { stornoBy: [abgebrochen] });
    expect(html).not.toContain('Storniert durch');
    const neu = { id: 'n', number: '2026-0004', status: 'SENT' as const };
    const storniert = await renderInvoice('CANCELLED', null, { stornoBy: [abgebrochen, neu] });
    expect(storniert).toContain('Storniert durch');
    expect(storniert).toContain('2026-0004');
    expect(storniert).not.toContain('2026-0003');
  });

  it('weist bei bezahltem Original auf die Rückzahlung hin', async () => {
    const hinweis = 'Das Original war bereits bezahlt.';
    const bezahlt = new Date('2026-12-02T10:00:00.000Z');
    expect(await renderInvoice('SENT', 'original-test', { originalPaidAt: bezahlt })).toContain(
      hinweis,
    );
    expect(await renderInvoice('CANCELLED', null, { paidAt: bezahlt })).toContain(hinweis);
    expect(await renderInvoice('SENT', 'original-test')).not.toContain(hinweis);
    expect(await renderInvoice('PAID', null, { paidAt: bezahlt })).not.toContain(hinweis);
  });

  it('weist nicht mehr auf die Rückzahlung hin, wenn der Korrekturbeleg bezahlt ist', async () => {
    const hinweis = 'Das Original war bereits bezahlt.';
    const bezahlt = new Date('2026-12-02T10:00:00.000Z');
    expect(await renderInvoice('PAID', 'original-test', { originalPaidAt: bezahlt })).not.toContain(
      hinweis,
    );
    const stornoBy = [{ id: 'n', number: '2026-0004', status: 'PAID' as const }];
    expect(await renderInvoice('CANCELLED', null, { paidAt: bezahlt, stornoBy })).not.toContain(
      hinweis,
    );
  });

  it('nennt für einen Korrekturbeleg keine Fälligkeit', async () => {
    const faellig = async (stornoOfId: string | null) =>
      />Fällig<\/p><p[^>]*>([^<]*)</.exec(await renderInvoice('SENT', stornoOfId))?.[1];
    expect(await faellig(null)).toBe('1.12.2026');
    expect(await faellig('original-test')).toBe('—');
  });
});

describe('Rechnungsdetail — Angaben vor dem Versand', () => {
  it('nennt Leistungszeitraum und gedruckte Hinweise', async () => {
    const html = await renderInvoice('DRAFT', null, { notes: 'Bitte Rechnungsnummer angeben.' });
    expect(html).toContain('Leistungszeitraum');
    expect(html).toContain('1.11.2026 – 30.11.2026');
    expect(html).toContain('Hinweise auf der Rechnung');
  });

  it('nennt am Entwurf Angaben, ohne die ein Prüfprogramm die E-Rechnung abweist', async () => {
    const ohneAdresse = 'Rechnungs-E-Mail des Mandanten';
    const ohneUstId = 'USt-IdNr. der Kanzlei';
    const vollstaendig = await renderInvoice('DRAFT', null);
    expect(vollstaendig).not.toContain(ohneAdresse);
    expect(vollstaendig).not.toContain(ohneUstId);

    expect(await renderInvoice('DRAFT', null, { invoiceEmail: null })).toContain(ohneAdresse);
    expect(await renderInvoice('SENT', null, { invoiceEmail: null })).not.toContain(ohneAdresse);
    expect(
      await renderInvoice('DRAFT', null, { invoiceEmail: null, format: 'ZUGFERD' }),
    ).not.toContain(ohneAdresse);

    fixture.seller = { vatId: '', taxNumber: '12/345/67890' };
    expect(await renderInvoice('DRAFT', null)).toContain(ohneUstId);
    expect(await renderInvoice('DRAFT', null, { format: 'ZUGFERD' })).toContain(ohneUstId);
    expect(await renderInvoice('DRAFT', null, { format: 'PDF' })).not.toContain(ohneUstId);
  });

  it('zeigt den Prüfvermerk der StBVV-Übernahme nur am Entwurf', async () => {
    const vermerk = 'Voraussetzungen, Vorschüsse und Angemessenheit prüfen';
    const entwurf = await renderInvoice('DRAFT', null, { quoteId: 'kalkulation-1' });
    expect(entwurf).toContain(vermerk);
    expect(entwurf).toContain('/staff/clients/client-test/stbvv');
    expect(await renderInvoice('SENT', null, { quoteId: 'kalkulation-1' })).not.toContain(vermerk);
    expect(await renderInvoice('DRAFT', null)).not.toContain(vermerk);
  });
});
