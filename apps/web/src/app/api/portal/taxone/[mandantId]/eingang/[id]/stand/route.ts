// =============================================================================
// Lesestand eines Eingangs (taxone im Portal, F6, ADR 0016)
// Fachkatalog: FIBU-PORTAL-001
//
// `portalEingangLesestandLesen` über fibuPortalRoute (portalAuth zuerst) und
// fibuRouteLesen; Antwort `{ reading }` wie @taxone/ui `paths.inboundStatus`
// es erwartet. Ohne Lesedienst (TX1-KI-003) meldet fibu jeden Beleg als
// fertig gelesen.
// =============================================================================

import { NextResponse, type NextRequest } from 'next/server';
import { ENDPUNKTE } from '@taxtronik/fibu-contract';
import { mitDateiCsp } from '@/lib/datei-csp';
import { isUuid } from '@/lib/uuid';
import {
  FIBU_ROUTE_KOPF,
  fibuRouteAntwort,
  fibuRouteLesen,
  fibuPortalRoute,
  type FibuPortalRoute,
} from '@/server/fibu/portal-route';
import { leselimitAntwort } from '@/server/fibu/taxone/dateien';

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ mandantId: string; id: string }> },
) {
  const { mandantId, id } = await params;
  const route = await fibuPortalRoute(mandantId);
  return mitDateiCsp(route.ok ? await lesestand(route, id) : route.antwort);
}

async function lesestand(route: FibuPortalRoute, id: string): Promise<Response> {
  const gedrosselt = await leselimitAntwort(route);
  if (gedrosselt) return gedrosselt;
  if (!isUuid(id)) return fibuRouteAntwort('NICHT_GEFUNDEN');
  const stand = await fibuRouteLesen(route, ENDPUNKTE.portalEingangLesestandLesen, {
    params: { eingangId: id.toLowerCase() },
  });
  if (!stand.ok) return stand.antwort;
  return NextResponse.json({ reading: stand.daten.reading }, { headers: FIBU_ROUTE_KOPF });
}
