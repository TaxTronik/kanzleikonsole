// =============================================================================
// Datei eines Eingangs, unverändert wie empfangen (taxone im Portal, F6,
// ADR 0016 Punkt 4)
// Fachkatalog: FIBU-PORTAL-001
//
// Die Bytes hat nur die Konsole (Upload der Mandantin, Ablage mit Scan und
// Object Lock). fibu kennt zur Datei Name und SHA-256 (`portalEingangLesen`,
// `invoice.files`); über fibuPortalRoute (portalAuth zuerst) und
// fibuRouteLesen prüft fibu dabei, dass die Mandantin den Eingang sehen darf.
// Ausgeliefert wird das Dokument der Mandantin mit genau diesen Bytes über die
// Dokumentauslieferung der Konsole (Vorschau-Regeln: nur sichere Typen
// inline, Text in einer Sandbox; `?download` als Download).
// `portalEingangsdateiLesen` nutzt die Route nicht: fibu hat die Bytes eines
// Eingangs nie (Lücke im Vertrag, Bericht F6).
// =============================================================================

import type { NextRequest } from 'next/server';
import { ENDPUNKTE } from '@taxtronik/fibu-contract';
import { isUuid } from '@/lib/uuid';
import { mitDateiCsp } from '@/lib/datei-csp';
import { lesbarerFehler } from '@/server/fibu/fehlerseite';
import {
  fibuPortalRoute,
  type FibuPortalRoute,
  fibuRouteAntwort,
  fibuRouteLesen,
} from '@/server/fibu/portal-route';
import {
  eingangsdokument,
  konsoleDokument,
  konsoleDokumentAntwort,
  leselimitAntwort,
} from '@/server/fibu/taxone/dateien';
import { alsSicht } from '@/server/fibu/taxone/sichten';

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ mandantId: string; id: string; fileId: string }> },
) {
  const { mandantId, id, fileId } = await params;
  const route = await fibuPortalRoute(mandantId);
  return mitDateiCsp(
    await lesbarerFehler(
      request,
      route.ok ? await eingangsdatei(request, route, id, fileId) : route.antwort,
    ),
  );
}

async function eingangsdatei(
  request: NextRequest,
  route: FibuPortalRoute,
  id: string,
  fileId: string,
): Promise<Response> {
  const gedrosselt = await leselimitAntwort(route);
  if (gedrosselt) return gedrosselt;
  if (!isUuid(id) || !isUuid(fileId)) return fibuRouteAntwort('NICHT_GEFUNDEN');
  const eingang = await fibuRouteLesen(route, ENDPUNKTE.portalEingangLesen, {
    params: { eingangId: id.toLowerCase() },
  });
  if (!eingang.ok) return eingang.antwort;
  const datei = alsSicht('portalEingangLesen', eingang.daten).invoice.files.find(
    (f) => f.id.toLowerCase() === fileId.toLowerCase(),
  );
  if (!datei) return fibuRouteAntwort('NICHT_GEFUNDEN');
  const sha256 = datei.sha256.toLowerCase();
  const dokumentId = await eingangsdokument(route, sha256);
  const dokument = dokumentId ? await konsoleDokument(route, request, dokumentId, sha256) : null;
  if (!dokument) return fibuRouteAntwort('NICHT_GEFUNDEN');
  const download = request.nextUrl.searchParams.has('download');
  return konsoleDokumentAntwort(dokument, download ? 'attachment' : 'inline');
}
