// Fachkatalog: CLIENT-MANDATE-LIFECYCLE-001, ACCESS-TENANT-RLS-001,
// APPT-CLIENT-VISIBILITY-001.
// The database decides which subscriptions are open and what they contain
// (route-db.test.ts); here: what the route makes of it.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { NextRequest } from 'next/server';

const m = vi.hoisted(() => ({
  verifyIcalToken: vi.fn(),
  buildIcs: vi.fn(),
  feed: vi.fn(),
  withEmptyContext: vi.fn(async (fn: (value: unknown) => unknown) =>
    fn({
      $queryRaw: async (parts: TemplateStringsArray, ...values: unknown[]) =>
        m.feed(parts.join('?').replace(/\s+/g, ' ').trim(), ...values),
    }),
  ),
}));

vi.mock('@/server/ical/feed', () => ({
  verifyIcalToken: m.verifyIcalToken,
  buildIcs: m.buildIcs,
}));
vi.mock('@taxtronik/db/tenant-context', () => ({ withEmptyContext: m.withEmptyContext }));
vi.mock('@taxtronik/tax', () => ({ SCHEDULE_LABELS: {} }));

import { GET } from '../route';

const FEED = {
  clientName: 'Muster GmbH',
  tenantName: 'Muster Steuerberatung',
  branding: null,
  deadlines: [],
  appointments: [],
};

beforeEach(() => {
  vi.clearAllMocks();
  m.verifyIcalToken.mockReturnValue('contact-1');
  m.feed.mockReturnValue([FEED]);
  m.buildIcs.mockReturnValue('BEGIN:VCALENDAR\r\nEND:VCALENDAR\r\n');
});

const callRoute = (): Promise<Response> =>
  GET({} as NextRequest, { params: Promise.resolve({ token: 'signed-token' }) });

describe('portal iCal lifecycle gate', () => {
  it('does not ask the database for an unsigned token', async () => {
    m.verifyIcalToken.mockReturnValue(null);
    expect((await callRoute()).status).toBe(404);
    expect(m.withEmptyContext).not.toHaveBeenCalled();
  });

  it('returns 404 when the database names no feed', async () => {
    m.feed.mockReturnValue([]);
    expect((await callRoute()).status).toBe(404);
    expect(m.buildIcs).not.toHaveBeenCalled();
  });

  it('asks once, for contact and address together', async () => {
    const response = await callRoute();

    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toContain('text/calendar');
    expect(m.feed).toHaveBeenCalledExactlyOnceWith(
      expect.stringContaining('app.portal_calendar('),
      'contact-1',
      'signed-token',
      expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
    );
  });

  // Fachkatalog: TENANT-DISPLAY-NAME-001
  it('names the instance instead of „Ihre Kanzlei“ in deadline descriptions (E21)', async () => {
    m.feed.mockReturnValue([
      {
        ...FEED,
        deadlines: [{ id: 'deadline-1', kind: 'UST_VA', period: '2026-11', dueDate: '2026-12-10' }],
        appointments: [
          {
            id: 'appointment-1',
            title: 'Jahresgespräch',
            startsAt: '2026-10-20T08:00:00+00:00',
            endsAt: '2026-10-20T09:00:00+00:00',
            location: null,
          },
        ],
      },
    ]);

    expect((await callRoute()).status).toBe(200);

    expect(m.buildIcs).toHaveBeenCalledWith('Muster GmbH — Termine & Fristen', [
      expect.objectContaining({
        uid: 'dl-deadline-1',
        start: new Date('2026-12-10T00:00:00Z'),
        description: 'Steuertermin von Muster Steuerberatung.',
      }),
      expect.objectContaining({
        uid: 'appt-appointment-1',
        summary: 'Jahresgespräch',
        start: new Date('2026-10-20T08:00:00Z'),
        description: null,
      }),
    ]);
  });
});
