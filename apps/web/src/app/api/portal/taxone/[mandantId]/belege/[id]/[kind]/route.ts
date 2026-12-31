// =============================================================================
// Belegdateien der Mandantin (taxone im Portal, F6, ADR 0016)
// Fachkatalog: FIBU-PORTAL-001; im Dienst FIBU-INVOICE-OUT-001
//
// `pdf` und `xml` (`portalBelegdateiLesen`), `xrechnung` (`portalXRechnungLesen`)
// und `nachweis` (`portalLeistungsnachweisLesen`, entsteht bei jedem Abruf neu)
// aus fibu über fibuPortalRoute (portalAuth zuerst, Modul `fibu`, Dienst, Akteur;
// Mandant nur aus der Sitzung) und fibuRouteDatei. Hat die Konsole eine
// Belegdatei schon abgeholt, liegt sie in fibu nicht mehr (404); dann liefert
// die Dokumentauslieferung der Konsole das abgeholte Dokument
// (server/fibu/taxone/dateien.ts). PDF zur Ansicht, XML als Download in einer
// Sandbox; Kopfzeilen nosniff und no-store. Quellstand: 76ca3380,
// api/portal/taxone/belege/[id]/[kind]/route.ts.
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
  fibuRouteDatei,
} from '@/server/fibu/portal-route';
import {
  abgeholteBelegdatei,
  fibuDateiAntwort,
  konsoleDokument,
  konsoleDokumentAntwort,
  leselimitAntwort,
} from '@/server/fibu/taxone/dateien';

const ARTEN = ['pdf', 'xml', 'xrechnung', 'nachweis'] as const;
type Art = (typeof ARTEN)[number];

function istArt(wert: string): wert is Art {
  return (ARTEN as readonly string[]).includes(wert);
}

function ausFibu(route: FibuPortalRoute, belegId: string, art: Exclude<Art, 'nachweis'>) {
  const params = { belegId };
  return art === 'xrechnung'
    ? fibuRouteDatei(route, ENDPUNKTE.portalXRechnungLesen, { params })
    : fibuRouteDatei(route, ENDPUNKTE.portalBelegdateiLesen, { params, query: { kind: art } });
}

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ mandantId: string; id: string; kind: string }> },
) {
  const { mandantId, id, kind } = await params;
  const route = await fibuPortalRoute(mandantId);
  return mitDateiCsp(
    await lesbarerFehler(
      request,
      route.ok ? await belegdatei(request, route, id, kind) : route.antwort,
    ),
  );
}

async function belegdatei(
  request: NextRequest,
  route: FibuPortalRoute,
  id: string,
  kind: string,
): Promise<Response> {
  const gedrosselt = await leselimitAntwort(route);
  if (gedrosselt) return gedrosselt;
  if (!isUuid(id) || !istArt(kind)) return fibuRouteAntwort('NICHT_GEFUNDEN');
  const belegId = id.toLowerCase();
  if (kind === 'nachweis') {
    const nachweis = await fibuRouteDatei(route, ENDPUNKTE.portalLeistungsnachweisLesen, {
      params: { belegId },
    });
    if (!nachweis.ok) return nachweis.antwort;
    return fibuDateiAntwort(nachweis.daten, { art: 'inline', typ: 'application/pdf' });
  }
  const datei = await ausFibu(route, belegId, kind);
  if (datei.ok) {
    return fibuDateiAntwort(
      datei.daten,
      kind === 'pdf' ? { art: 'inline' } : { art: 'attachment', sandbox: true },
    );
  }
  if (datei.antwort.status !== 404) return datei.antwort;
  const dokumentId = await abgeholteBelegdatei(route, belegId, kind);
  if (dokumentId === null) return datei.antwort;
  const dokument = await konsoleDokument(route, request, dokumentId);
  if (!dokument) return fibuRouteAntwort('NICHT_GEFUNDEN');
  return konsoleDokumentAntwort(dokument, kind === 'pdf' ? 'inline' : 'attachment');
}
