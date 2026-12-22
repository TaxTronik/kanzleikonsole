// =============================================================================
// Beispielrechnung im gespeicherten Design (taxone im Portal, F6, ADR 0016)
// Fachkatalog: FIBU-PORTAL-001
//
// `portalDesignvorschauLesen` (PDF mit erfundenem Kunden, ohne Nummer aus dem
// Nummernkreis; nirgends abgelegt) über fibuPortalRoute (portalAuth zuerst)
// und fibuRouteDatei; zur Ansicht, nosniff, no-store.
// =============================================================================

import { ENDPUNKTE } from '@taxtronik/fibu-contract';
import { fibuPortalRoute, fibuRouteDatei } from '@/server/fibu/route';
import { fibuDateiAntwort, leselimitAntwort } from '@/server/fibu/taxone/dateien';

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ mandantId: string }> },
) {
  const { mandantId } = await params;
  const route = await fibuPortalRoute(mandantId);
  if (!route.ok) return route.antwort;
  const gedrosselt = await leselimitAntwort(route);
  if (gedrosselt) return gedrosselt;
  const pdf = await fibuRouteDatei(route, ENDPUNKTE.portalDesignvorschauLesen);
  if (!pdf.ok) return pdf.antwort;
  return fibuDateiAntwort(pdf.daten, { art: 'inline', typ: 'application/pdf' });
}
