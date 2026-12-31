// =============================================================================
// Bezahlte Buchungen eines Jahres als Tabelle (taxone im Portal, F6, ADR 0016)
// Fachkatalog: FIBU-PORTAL-001
//
// `portalKontenexportLesen?jahr` (Zeilen und Zeitraum aus dem Kern) über
// fibuPortalRoute (portalAuth zuerst) und fibuRouteLesen; die CSV baut die
// Konsole mit `ledgerCsv` des Kerns (wie fibu es vorsieht, lesen.ts). Eine
// Übergabeliste, keine Buchhaltung. Ohne gültiges Jahr 404 (die Oberfläche
// nennt es immer, `paths.accountsExport(year)`).
// =============================================================================

import type { NextRequest } from 'next/server';
import { ledgerCsv } from '@taxone/core/client';
import { ENDPUNKTE } from '@taxtronik/fibu-contract';
import { lesbarerFehler } from '@/server/fibu/fehlerseite';
import {
  fibuPortalRoute,
  type FibuPortalRoute,
  fibuRouteAntwort,
  fibuRouteLesen,
} from '@/server/fibu/portal-route';
import { csvAntwort, leselimitAntwort } from '@/server/fibu/taxone/dateien';
import { alsSicht } from '@/server/fibu/taxone/sichten';

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ mandantId: string }> },
) {
  const { mandantId } = await params;
  const route = await fibuPortalRoute(mandantId);
  const jahr = request.nextUrl.searchParams.get('jahr');
  return lesbarerFehler(request, route.ok ? await kontenexport(route, jahr) : route.antwort);
}

async function kontenexport(route: FibuPortalRoute, jahr: string | null): Promise<Response> {
  const gedrosselt = await leselimitAntwort(route);
  if (gedrosselt) return gedrosselt;
  if (jahr === null || !/^\d{4}$/.test(jahr)) return fibuRouteAntwort('NICHT_GEFUNDEN');
  const gelesen = await fibuRouteLesen(route, ENDPUNKTE.portalKontenexportLesen, {
    query: { jahr },
  });
  if (!gelesen.ok) return gelesen.antwort;
  const { period, rows } = alsSicht('portalKontenexportLesen', gelesen.daten);
  return csvAntwort(
    ledgerCsv(rows),
    `buchungen-${period.label.replace(/[^0-9A-Za-z-]/g, '-')}.csv`,
  );
}
