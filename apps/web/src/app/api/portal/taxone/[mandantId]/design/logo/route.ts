// =============================================================================
// Logo des Rechnungsdesigns (taxone im Portal, F6, ADR 0016)
// Fachkatalog: FIBU-PORTAL-001
//
// `portalLogoLesen` über fibuPortalRoute (portalAuth zuerst) und
// fibuRouteDatei. Die Adresse nennt den SHA-256 des Bildes (`?v=`); ein
// anderer Hash bekommt kein Bild (wie der Quellstand). Ausgabe als Bild in
// einer Sandbox, nosniff, no-store.
// =============================================================================

import type { NextRequest } from 'next/server';
import { ENDPUNKTE } from '@taxtronik/fibu-contract';
import { fibuPortalRoute, fibuRouteAntwort, fibuRouteDatei } from '@/server/fibu/route';
import { fibuDateiAntwort, leselimitAntwort } from '@/server/fibu/taxone/dateien';

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ mandantId: string }> },
) {
  const { mandantId } = await params;
  const route = await fibuPortalRoute(mandantId);
  if (!route.ok) return route.antwort;
  const gedrosselt = await leselimitAntwort(route);
  if (gedrosselt) return gedrosselt;
  const logo = await fibuRouteDatei(route, ENDPUNKTE.portalLogoLesen);
  if (!logo.ok) return logo.antwort;
  const gewuenscht = request.nextUrl.searchParams.get('v');
  if (gewuenscht !== null && gewuenscht !== logo.daten.kopf.sha256) {
    return fibuRouteAntwort('NICHT_GEFUNDEN');
  }
  return fibuDateiAntwort(logo.daten, { art: 'inline', sandbox: true });
}
