// Review-Befund C1: Ein von der Kanzlei abgesagter Termin verschwindet aus den
// bestätigten Terminen des Portals, und die zugehörige Anfrage steht nicht mehr
// als „Bestätigt" da. Eine verschobene Anfrage nennt die aktuelle Startzeit.
// Fachkatalog: APPT-CLIENT-VISIBILITY-001, APPT-BERLIN-WALLCLOCK-001

import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  tx: {
    appointment: { findMany: vi.fn() },
    appointmentRequest: { findMany: vi.fn(), count: vi.fn() },
    clientContact: { findUnique: vi.fn() },
    $executeRaw: vi.fn(),
  },
}));

vi.mock('next/navigation', () => ({ redirect: vi.fn() }));
vi.mock('@/server/auth/portal', () => ({
  portalAuth: async () => ({
    user: { tenantId: 'tenant-1', contactId: 'contact-1', clientId: 'client-1' },
  }),
}));
vi.mock('@/server/settings/portal-module-page', () => ({ requirePortalModulePage: vi.fn() }));
vi.mock('@/server/settings/portal-features', () => ({
  readPortalFeatures: async () => ({ appointmentRequests: false }),
}));
vi.mock('@taxtronik/db', () => ({
  withTenantContext: async (_ctx: unknown, run: (tx: unknown) => unknown) => run(h.tx),
}));
vi.mock('@taxtronik/config', () => ({ portalBaseUrl: 'https://portal.example.test' }));
vi.mock('@/server/ical/feed', () => ({ signIcalToken: () => 'signed' }));
vi.mock('@/server/portal/staff', () => ({
  portalStaffOptionsTx: async () => [],
  portalStaffNamesTx: async () => new Map([['staff-1', 'Person Beispiel']]),
}));
vi.mock('../request-form', () => ({ AppointmentRequestForm: () => null }));
vi.mock('../cancel-request-button', () => ({ CancelRequestButton: () => null }));
vi.mock('../ical-subscribe', () => ({ IcalSubscribe: () => null }));

import { underPortalLayout } from '@/__tests__/portal-layout';
import PortalAppointmentsPage from '../page';

function request(overrides: Record<string, unknown>) {
  return {
    id: 'request-1',
    subject: 'Jahresgespräch',
    status: 'ACCEPTED',
    createdAt: new Date('2026-10-01T08:00:00.000Z'),
    proposedSlots: [{ startsAt: '2026-10-20T10:00', endsAt: '2026-10-20T11:00' }],
    acceptedSlot: { startsAt: '2026-10-20T10:00', endsAt: '2026-10-20T11:00' },
    rejectionReason: null,
    preferredStaff: null,
    decidedBy: null,
    acceptedAppointment: null,
    ...overrides,
  };
}

/** Die Seite lädt offene und entschiedene Anfragen getrennt, offene zuerst. */
function anfragen(rows: ReturnType<typeof request>[]) {
  const teil = ({ where }: { where: { status: unknown } }) =>
    rows.filter((row) => (row.status === 'PENDING') === (where.status === 'PENDING'));
  h.tx.appointmentRequest.count.mockImplementation(async (args) => teil(args).length);
  h.tx.appointmentRequest.findMany.mockImplementation(async (args) => teil(args));
}

beforeEach(() => {
  vi.clearAllMocks();
  h.tx.appointment.findMany.mockResolvedValue([]);
  h.tx.clientContact.findUnique.mockResolvedValue({ icalTokenVersion: 1 });
});

describe('Portal-Termine', () => {
  it('zeigt Wunschzeiten auch bei UTC-Serverzeit nach Berliner Uhr an', async () => {
    vi.stubEnv('TZ', 'UTC');
    try {
      anfragen([request({ status: 'PENDING' })]);
      const html = renderToStaticMarkup(
        await underPortalLayout(PortalAppointmentsPage({ searchParams: Promise.resolve({}) })),
      );
      expect(html).toContain('20.10.2026, 10:00 – 20.10.2026, 11:00');
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('lädt nur nicht abgesagte Termine und liest den Stand der angenommenen Termine', async () => {
    anfragen([]);

    await PortalAppointmentsPage({ searchParams: Promise.resolve({}) });

    expect(h.tx.appointment.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          clientId: 'client-1',
          kind: 'CLIENT_MEETING',
          status: { not: 'CANCELLED' },
        }),
      }),
    );
    // Interne Notizen werden gar nicht erst geladen.
    const query = h.tx.appointment.findMany.mock.calls[0]![0];
    expect(query).not.toHaveProperty('include');
    expect(Object.keys(query.select).sort()).toEqual([
      'endsAt',
      'id',
      'location',
      'ownerStaffId',
      'startsAt',
      'title',
    ]);
    expect(h.tx.appointmentRequest.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        select: expect.objectContaining({
          acceptedAppointment: { select: { status: true, startsAt: true } },
        }),
      }),
    );
  });

  it('gibt interne Notizen eines Termins nie aus', async () => {
    anfragen([]);
    h.tx.appointment.findMany.mockResolvedValue([
      {
        id: 'appointment-1',
        title: 'Jahresgespräch',
        startsAt: new Date('2099-10-20T08:00:00Z'),
        endsAt: new Date('2099-10-20T09:00:00Z'),
        location: 'Büro',
        notes: 'Honorarrückstand ansprechen',
        ownerStaffId: 'staff-1',
      },
    ]);

    const html = renderToStaticMarkup(
      await underPortalLayout(PortalAppointmentsPage({ searchParams: Promise.resolve({}) })),
    );

    expect(html).toContain('Jahresgespräch');
    expect(html).toContain('Büro');
    expect(html).not.toContain('Honorarrückstand');
  });

  it('nennt für eine Anfrage, deren Termin nicht mehr sichtbar ist, keine Bestätigungszeit', async () => {
    anfragen([request({ acceptedAppointmentId: 'appointment-1', acceptedAppointment: null })]);

    const html = renderToStaticMarkup(
      await underPortalLayout(PortalAppointmentsPage({ searchParams: Promise.resolve({}) })),
    );

    expect(html).not.toContain('Bestätigt für');
    expect(html).toContain('Termin nicht mehr aktuell');
  });

  it('zeigt die Anfrage eines abgesagten Termins als „Termin abgesagt" ohne Bestätigungszeit', async () => {
    anfragen([
      request({
        acceptedAppointment: { status: 'CANCELLED', startsAt: new Date('2026-10-20T08:00:00Z') },
      }),
    ]);

    const html = renderToStaticMarkup(
      await underPortalLayout(PortalAppointmentsPage({ searchParams: Promise.resolve({}) })),
    );

    expect(html).toContain('Termin abgesagt');
    expect(html).not.toContain('Bestätigt für');
    expect(html).not.toMatch(/badge-green[^>]*>.*Bestätigt/);
  });

  it('nennt nach einer Verschiebung die aktuelle Startzeit des Termins', async () => {
    anfragen([
      request({
        // 21.10.2026 14:30 Berlin (CEST) statt des bestätigten Wunschtermins 20.10. 10:00
        acceptedAppointment: { status: 'CONFIRMED', startsAt: new Date('2026-10-21T12:30:00Z') },
      }),
    ]);

    const html = renderToStaticMarkup(
      await underPortalLayout(PortalAppointmentsPage({ searchParams: Promise.resolve({}) })),
    );

    expect(html).toContain('Bestätigt für: 21.10.2026, 14:30');
    expect(html).not.toContain('Termin abgesagt');
  });
});
