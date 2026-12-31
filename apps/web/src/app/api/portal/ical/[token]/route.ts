// =============================================================================
// GET /api/portal/ical/[token]
//
// Read-only ICS-Kalender-Feed für einen Mandanten-Kontakt. Token-gated
// (HMAC, siehe server/ical/feed.ts) — KEINE Session, damit Kalender-Apps
// abonnieren können. Liefert Steuertermine (Fristen) und die Mandantentermine des
// Mandanten, nie interne oder private Termine oder Notizen
// (Fachkatalog: APPT-CLIENT-VISIBILITY-001).
//
// Die Signatur sortiert nur Unsinn aus. Ob die Adresse gilt, entscheidet die Datenbank: Sie
// kennt den Hash der Adresse, die sie dem Kontakt in seiner Sitzung gezeigt hat, und gibt
// dazu nur Termine und Fristen heraus (ACCESS-TENANT-RLS-001, app.portal_calendar).
// =============================================================================

import { type NextRequest } from 'next/server';
import type { TaxScheduleKind } from '@prisma/client';
import { SCHEDULE_LABELS } from '@taxtronik/tax';
import { withEmptyContext } from '@taxtronik/db/tenant-context';
import { instanzNameAusQuellen } from '@taxtronik/db/instanz-name';
import { verifyIcalToken, buildIcs, type IcalEvent } from '@/server/ical/feed';

/** Zeile aus app.portal_calendar; Zeitpunkte als ISO-Text aus jsonb. */
interface CalendarFeed {
  clientName: string;
  tenantName: string;
  branding: unknown;
  deadlines: { id: string; kind: TaxScheduleKind; period: string; dueDate: string }[];
  appointments: {
    id: string;
    title: string;
    location: string | null;
    startsAt: string;
    endsAt: string;
  }[];
}

const notFound = () => new Response('Not Found', { status: 404 });

export async function GET(_req: NextRequest, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const contactId = verifyIcalToken(token);
  if (!contactId) {
    return notFound();
  }

  // Eine widerrufene Adresse, ein geschlossener Zugang, ein unbekannter Kontakt und
  // abgeschaltete Module sehen gleich aus (Audit 2026-06 Befund 3): kein Orakel, ob es
  // einen Kontakt gibt.
  const lookback = new Date();
  lookback.setDate(lookback.getDate() - 90);
  const [feed] = await withEmptyContext(
    (tx) => tx.$queryRaw<CalendarFeed[]>`
      SELECT client_name AS "clientName", tenant_name AS "tenantName", branding, deadlines,
             appointments
        FROM app.portal_calendar(
          ${contactId}::uuid, ${token}, ${lookback.toISOString().slice(0, 10)}::date
        )`,
  );
  if (!feed) {
    return notFound();
  }
  const { deadlines, appointments } = feed;
  const instanzName = instanzNameAusQuellen(feed);

  const events: IcalEvent[] = [];
  for (const d of deadlines) {
    events.push({
      uid: `dl-${d.id}`,
      start: new Date(d.dueDate),
      allDay: true,
      summary: `Frist: ${SCHEDULE_LABELS[d.kind] ?? d.kind} (${d.period})`,
      description: `Steuertermin von ${instanzName}.`,
    });
  }
  for (const a of appointments) {
    events.push({
      uid: `appt-${a.id}`,
      start: new Date(a.startsAt),
      end: new Date(a.endsAt),
      allDay: false,
      summary: a.title,
      description: a.location ? `Ort: ${a.location}` : null,
    });
  }

  const ics = buildIcs(`${feed.clientName} — Termine & Fristen`, events);

  return new Response(ics, {
    status: 200,
    headers: {
      'content-type': 'text/calendar; charset=utf-8',
      'content-disposition': 'inline; filename="taxtronik-fristen.ics"',
      // Kalender-Apps pollen periodisch; kurzes Caching reicht.
      'cache-control': 'private, max-age=3600',
    },
  });
}
