// @vitest-environment jsdom
// Kanzleikalender als Render-Test gegen eine nachgebildete Tenant-Tx (B-08,
// Welle 15) statt Quelltextprüfung der Seite: Monatsabfragen (P-20,
// Europe/Berlin-Grenzen, abgesagte Termine), entschiedene Terminanfragen mit
// Zustellstatus (C4) und der Ansichtsschalter zu /staff/tax-deadlines.
import { fireEvent, render as mount, screen, within } from '@testing-library/react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { berlinMonthBoundsUtc } from '@/lib/tax-calendar';
import { optionalClientAccessFilter } from '@/server/auth/client-access-filter';

const ACCESS = { vertraulich: false };
const STAFF_LIST = [{ id: 'staff-1', fullName: 'Erika Muster' }];

const h = vi.hoisted(() => ({
  modules: { taxNotices: true, appointments: true },
  loadDayGroups: vi.fn(),
  loadMail: vi.fn(),
  pills: [] as Array<Record<string, unknown>>,
  decided: [] as Array<Record<string, unknown>>,
  tx: {
    appointment: { findMany: vi.fn() },
    // Welle 15: Zustellstatus der Termin-Mails (Mail-Outbox); ohne Aufträge leer.
    mailOutbox: { findMany: vi.fn(async () => []) },
    appointmentRequest: { findMany: vi.fn() },
    staffUser: { findMany: vi.fn() },
    $queryRaw: vi.fn(),
  },
}));

vi.mock('@/server/auth/staff-page', () => ({
  requireStaffPage: vi.fn(async () => ({
    user: { tenantId: 'tenant-1', staffId: 'staff-1', roles: ['STAFF'] },
  })),
}));
vi.mock('@/server/settings/module-page', () => ({
  requireStaffModulePage: vi.fn(async () => h.modules),
}));
vi.mock('@/server/auth/rbac', () => ({ accessibleClientsWhereFor: vi.fn(async () => ACCESS) }));
vi.mock('@/server/tax-deadlines/day-groups', () => ({
  loadTaxDeadlineDayGroupsTx: h.loadDayGroups,
}));
vi.mock('@/server/mail/delivery-status', () => ({ loadMailDeliveryTx: h.loadMail }));
vi.mock('@taxtronik/db', () => ({
  withTenantContext: vi.fn(async (_ctx: unknown, fn: (tx: unknown) => unknown) => fn(h.tx)),
}));
vi.mock('../new-appointment-dialog', () => ({ NewAppointmentDialog: () => null }));
// Welle 15: Mailangebot je Termin und Statusliste der Termin-Mails gehören zu
// eigenen Tests (client-mail, appointment-mails); hier ohne Empfänger.
vi.mock('@/server/appointments/client-mail', () => ({
  loadAppointmentMailOptionsTx: vi.fn(async () => new Map()),
}));
vi.mock('../appointment-mails', () => ({ AppointmentMails: () => null }));
vi.mock('../request-decision', () => ({ RequestDecision: () => null }));
vi.mock('../appointment-pills', () => ({
  AppointmentPills: (props: Record<string, unknown>) => {
    h.pills.push(props);
    return null;
  },
}));
vi.mock('../decided-requests', () => ({
  DecidedRequests: (props: Record<string, unknown>) => {
    h.decided.push(props);
    return null;
  },
}));

import CalendarPage from '../page';

const NOW = new Date('2026-03-20T09:00:00.000Z');
const appointment = {
  id: 'appt-1',
  title: 'Jahresgespräch',
  status: 'CANCELLED',
  // 10.03. 00:30 Berlin (MEZ) liegt am Vortag in UTC.
  startsAt: new Date('2026-03-09T23:30:00.000Z'),
  endsAt: new Date('2026-03-10T00:30:00.000Z'),
  owner: { id: 'staff-1', fullName: 'Erika Muster' },
  client: { id: 'client-1', name: 'Muster GmbH' },
};
const decidedRequest = {
  id: 'request-1',
  subject: 'Rückfrage',
  status: 'ACCEPTED',
  decidedAt: new Date('2026-03-19T08:00:00.000Z'),
  client: { name: 'Muster GmbH' },
};
const mail = [{ purpose: 'appointment-confirmed', state: 'delivered' }];

async function render(month = '2026-03'): Promise<string> {
  return renderToStaticMarkup(
    await CalendarPage({ searchParams: Promise.resolve({ month }) as never }),
  );
}

/** Bedingungen der Seite ohne den umschließenden Mandantenfilter. */
const bedingungen = (where: Record<string, unknown>) =>
  (where.AND as Array<Record<string, unknown>>)[0]!;

function requestCall(status: unknown) {
  return h.tx.appointmentRequest.findMany.mock.calls
    .map(([args]) => args as { where: Record<string, unknown> })
    .find(({ where }) => JSON.stringify(bedingungen(where).status) === JSON.stringify(status));
}

beforeAll(() => {
  vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
});
afterAll(() => {
  vi.useRealTimers();
});
beforeEach(() => {
  vi.setSystemTime(NOW);
  vi.clearAllMocks();
  h.modules = { taxNotices: true, appointments: true };
  h.pills.length = 0;
  h.decided.length = 0;
  h.loadDayGroups.mockResolvedValue(new Map());
  h.loadMail.mockResolvedValue(new Map([['request-1', mail]]));
  h.tx.appointment.findMany.mockResolvedValue([appointment]);
  h.tx.appointmentRequest.findMany.mockImplementation(async ({ where }) =>
    bedingungen(where).status === 'PENDING' ? [] : [decidedRequest],
  );
  h.tx.staffUser.findMany.mockResolvedValue(STAFF_LIST);
  h.tx.$queryRaw.mockResolvedValue([]);
});

describe('Kalender-Steuertermine (P-20)', () => {
  it('aggregiert über den gemeinsamen Tageslader auf UTC-Kalendertagen, ohne eigene Steuertermin-Abfrage', async () => {
    // Die nachgebildete Tx hat kein taxDeadline: eine eigene Abfrage der Seite schlüge fehl.
    await render();
    expect(h.loadDayGroups).toHaveBeenCalledOnce();
    expect(h.loadDayGroups).toHaveBeenCalledWith(h.tx, {
      AND: [
        {
          dueDate: {
            gte: new Date(Date.UTC(2026, 2, 1)),
            lte: new Date(Date.UTC(2026, 2, 31, 23, 59, 59, 999)),
          },
        },
        { client: ACCESS },
      ],
    });
  });
});

describe('Kalender-Termine: Europe/Berlin-Monatsgrenzen', () => {
  it('zeigt offene Abwesenheiten in der Berliner Nacht am neuen Monatsersten', async () => {
    vi.setSystemTime(new Date('2026-03-31T22:30:00Z'));
    h.tx.$queryRaw.mockResolvedValue([
      {
        ...STAFF_LIST[0],
        startDate: new Date('2026-03-30T00:00:00Z'),
        endDate: null,
        vacation: false,
      },
    ]);
    const html = await render('2026-00');
    expect(html).toContain('April 2026');
    expect(html).toContain('Erika Muster abw.');
    expect(html).toMatch(/href="\/staff\/calendar"[^>]*>Heute</);
  });

  it.each([
    ['0001-01', 'Vorheriger Monat'],
    ['0099-02', null],
    ['9999-12', 'Nächster Monat'],
  ] as const)(
    'rendert den vierstelligen Monat %s mit seinen tatsächlichen Datenbankgrenzen',
    async (month, missingLink) => {
      const html = await render(month);
      const bounds = h.loadDayGroups.mock.calls[0]![1].AND[0].dueDate;
      expect(bounds.gte.toISOString()).toBe(`${month}-01T00:00:00.000Z`);
      if (missingLink) expect(html).not.toContain(`aria-label="${missingLink}"`);
    },
  );

  it('öffnet die zusätzlichen Abwesenheiten, Termine und Steuergruppen des Tages gemeinsam', async () => {
    const day = new Date('2026-03-10T00:00:00Z');
    h.tx.appointment.findMany.mockResolvedValue(
      Array.from({ length: 4 }, (_, i) => ({ ...appointment, id: `appt-${i}` })),
    );
    h.tx.$queryRaw.mockResolvedValue(
      ['Anna', 'Bert', 'Carla'].map((fullName) => ({
        fullName,
        startDate: day,
        endDate: day,
        vacation: false,
      })),
    );
    h.loadDayGroups.mockResolvedValue(
      new Map([
        [
          '2026-03-10',
          ['USTA_MONATLICH', 'LSTA_MONATLICH', 'EST_VZ', 'KST_VZ'].map((kind) => ({
            kind,
            period: '2026-Q1',
            total: 1,
            open: 1,
            overdue: false,
          })),
        ],
      ]),
    );
    mount(await CalendarPage({ searchParams: Promise.resolve({ month: '2026-03' }) }));
    const more = screen.getByRole('button', { name: '+3 weitere Einträge am 10.3.2026' });
    expect(screen.queryByText('Carla abw.')).toBeNull();
    fireEvent.click(more);
    const dialog = within(screen.getByRole('dialog', { name: 'Weitere Einträge am 10.3.2026' }));
    expect(dialog.getByText('Carla abw.')).toBeDefined();
    expect(dialog.getByRole('link').getAttribute('href')).toContain('kind=KST_VZ');
    expect(h.pills.at(-1)).toMatchObject({ offset: 3, staffOptions: STAFF_LIST });
  });

  it('wendet die halb-offenen Berlin-Grenzen auf die Terminabfrage an und lädt Absagen mit', async () => {
    await render();
    const { start, endExclusive } = berlinMonthBoundsUtc(2026, 2);
    const [args] = h.tx.appointment.findMany.mock.calls[0]!;
    expect(args.where).toEqual({
      startsAt: { lt: endExclusive },
      endsAt: { gte: start },
      ...optionalClientAccessFilter(ACCESS),
    });
    // Review-Befund C1: kein Statusfilter, abgesagte Termine bleiben sichtbar.
    expect(JSON.stringify(args.where)).not.toContain('CANCELLED');
  });

  it('zeigt Termine am Berlin-Tag als Pillen (höchstens drei je Tag) mit der Bearbeiterauswahl', async () => {
    await render();
    const withAppointment = h.pills.filter((props) => (props.appointments as unknown[]).length > 0);
    expect(withAppointment).toHaveLength(1);
    expect(withAppointment[0]).toMatchObject({
      appointments: [appointment],
      staffOptions: STAFF_LIST,
      limit: 3,
    });
    expect(h.pills.every((props) => props.limit === 3 && props.staffOptions === STAFF_LIST)).toBe(
      true,
    );
  });
});

describe('Entschiedene Terminanfragen (C4)', () => {
  it('lädt die Entscheidungen der letzten 14 Tage mit derselben Mandantensichtbarkeit', async () => {
    await render();
    const decided = requestCall({ in: ['ACCEPTED', 'REJECTED'] });
    expect(decided?.where).toEqual({
      AND: [
        {
          status: { in: ['ACCEPTED', 'REJECTED'] },
          decidedAt: { gte: new Date(NOW.getTime() - 14 * 86_400_000) },
        },
        { client: ACCESS },
      ],
    });
    expect(requestCall('PENDING')?.where).toEqual({
      AND: [{ status: 'PENDING' }, { client: ACCESS }],
    });
  });

  it('übernimmt den Zustellstatus der Terminmails je Anfrage', async () => {
    await render();
    expect(h.loadMail).toHaveBeenCalledWith(h.tx, {
      resourceType: 'appointment_request',
      resourceIds: ['request-1'],
    });
    expect(h.decided).toEqual([
      {
        days: 14,
        requests: [
          {
            id: 'request-1',
            subject: 'Rückfrage',
            clientName: 'Muster GmbH',
            status: 'ACCEPTED',
            decidedAt: decidedRequest.decidedAt,
            mail,
          },
        ],
      },
    ]);
  });
});

describe('Kalender-Ansichtsschalter', () => {
  it('steht im Kanzleikalender mit dem angezeigten Monat zur Verfügung', async () => {
    const html = await render('2026-04');
    expect(html).toContain('role="group" aria-label="Kalenderansicht"');
    expect(html).toMatch(/<span class="[^"]*" aria-current="page">Kanzleikalender<\/span>/);
    expect(html).toContain('href="/staff/tax-deadlines?month=2026-04"');
  });

  it('fehlt ohne Steuertermin-Modul', async () => {
    h.modules = { taxNotices: false, appointments: true };
    const html = await render();
    expect(html).not.toContain('aria-label="Kalenderansicht"');
    expect(h.loadDayGroups).not.toHaveBeenCalled();
  });
});
