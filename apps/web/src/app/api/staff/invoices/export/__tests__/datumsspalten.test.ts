// CSV-Export: Rechnungs- und Fälligkeitsdatum sind Kalendertage ohne Uhrzeit.
// Prisma liefert @db.Date als 00:00 Uhr UTC; mit Uhrzeit stünde dort je nach
// Jahreszeit 01:00 oder 02:00 Uhr. Versand und Zahlung bleiben Zeitpunkte. Das
// Fristenkontrollbuch nennt für erledigte Fristen den Berliner Kalendertag.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({ invoices: vi.fn(), requests: vi.fn(), fristen: vi.fn() }));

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
    run({
      invoice: { findMany: m.invoices },
      request: { findMany: m.requests },
      requestResponse: { groupBy: async () => [] },
    }),
}));
vi.mock('@/server/auth/rbac', () => ({ accessibleClientsWhereFor: async () => ({}) }));
vi.mock('@/server/container', () => ({ evidenceService: { record: vi.fn() } }));
vi.mock('@/server/fristen/kontrollbuch', () => ({ loadKontrollbuch: m.fristen }));

import { NextRequest } from 'next/server';
import { GET } from '../route';
import { GET as GET_FRISTEN } from '../../../fristen/export/route';
import { GET as GET_REQUESTS } from '../../../requests/export/route';

/** Datenzeile als Zuordnung Spaltenkopf → Zelle. */
async function zeile(response: Response): Promise<Record<string, string>> {
  const [kopf, werte] = (await response.text()).replace('\uFEFF', '').split('\r\n');
  const zellen = werte!.split(';');
  return Object.fromEntries(kopf!.split(';').map((name, index) => [name, zellen[index]!]));
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  // In der Kanzlei bereits der 2. September.
  vi.setSystemTime(new Date('2026-09-01T22:30:00.000Z'));
});
afterEach(() => vi.useRealTimers());

const RECHNUNG = {
  number: '2026-0001',
  issueDate: new Date('2026-07-01T00:00:00.000Z'),
  dueDate: new Date('2026-07-31T00:00:00.000Z'),
  stornoOfId: null,
  status: 'SENT',
  format: 'ZUGFERD',
  client: { name: 'Max Beispiel GmbH', datevNo: null },
  subject: 'Beratung',
  netAmount: '100',
  vatRate: '19',
  vatAmount: '19',
  totalAmount: '119',
  sentAt: new Date('2026-07-01T10:15:30.000Z'),
  paidAt: null,
};

describe('CSV-Export: Kalendertage', () => {
  it.each([
    ['Sommerzeit', '2026-07-01', '2026-07-31', '01.07.2026', '31.07.2026'],
    ['Winterzeit', '2026-01-05', '2026-12-31', '05.01.2026', '31.12.2026'],
    ['Umstellungstage', '2026-03-29', '2026-10-25', '29.03.2026', '25.10.2026'],
  ])('Rechnungen: %s ohne Uhrzeit', async (_fall, datum, faellig, datumText, faelligText) => {
    m.invoices.mockResolvedValue([
      {
        ...RECHNUNG,
        issueDate: new Date(`${datum}T00:00:00.000Z`),
        dueDate: new Date(`${faellig}T00:00:00.000Z`),
      },
    ]);
    const response = await GET(new NextRequest('http://localhost/api/staff/invoices/export'));
    expect(response.headers.get('Content-Disposition')).toContain('rechnungen-2026-09-02');
    const { Datum, Fällig, Versendet } = await zeile(response);
    expect([Datum, Fällig]).toEqual([datumText, faelligText]);
    expect(Versendet).toContain('12:15:30');
  });

  it('Rechnungen: ein Korrekturbeleg hat keine Fälligkeit (INV-STORNO-REFERENCE-001)', async () => {
    m.invoices.mockResolvedValue([{ ...RECHNUNG, stornoOfId: 'rechnung-1', totalAmount: '-119' }]);
    const { Datum, Fällig, Brutto } = await zeile(
      await GET(new NextRequest('http://localhost/api/staff/invoices/export')),
    );
    expect([Datum, Fällig, Brutto]).toEqual(['01.07.2026', '', '-119']);
  });

  it('Anforderungen: Fälligkeit ohne Uhrzeit', async () => {
    m.requests.mockResolvedValue([
      {
        createdAt: new Date('2026-07-01T10:15:30.000Z'),
        client: { name: 'Max Beispiel GmbH', datevNo: null },
        title: 'Unterlagen',
        status: 'OPEN',
        priority: 'NORMAL',
        dueAt: new Date('2026-07-10T00:00:00.000Z'),
        closedAt: null,
      },
    ]);
    const response = await GET_REQUESTS(
      new NextRequest('http://localhost/api/staff/requests/export'),
    );
    expect(response.headers.get('Content-Disposition')).toContain('anforderungen-2026-09-02');
    const { Erstellt, Fällig } = await zeile(response);
    expect(Fällig).toBe('10.07.2026');
    expect(Erstellt).toContain('12:15:30');
  });

  it('Fristenkontrollbuch: kurz nach Mitternacht erledigt zählt für den neuen Tag', async () => {
    m.fristen.mockResolvedValue([
      {
        quelle: 'ANFORDERUNG',
        titel: 'Unterlagen',
        clientName: 'Max Beispiel GmbH',
        faelligAm: new Date('2026-07-10T00:00:00.000Z'),
        kontrollzustand: 'CLOSED_FULFILLED',
        // 00:30 Uhr in der Kanzlei.
        erledigtAm: new Date('2026-07-01T22:30:00.000Z'),
      },
    ]);
    const response = await GET_FRISTEN(
      new NextRequest('http://localhost/api/staff/fristen/export'),
    );
    const { 'Faellig am': faellig, 'Erledigt am': erledigt } = await zeile(response);
    expect([faellig, erledigt]).toEqual(['2026-07-10', '2026-07-02']);
  });
});
