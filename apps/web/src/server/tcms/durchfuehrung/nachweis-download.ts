import 'server-only';

// =============================================================================
// Abruf eines Nachweises einer Kontrolldurchführung (TCMS Stufe 3, Bereich C;
// Fachkatalog TCMS-NACHWEIS-001). Aufruf nur aus dem Route Handler
// app/api/staff/clients/[id]/tcms/nachweise/[nachweisId]/route.ts NACH
// tcmsMandantRoute(id) (Sitzung, Mandantenzugriff, Modul, Akteur).
//
//   1. Verweis über `nachweisLesen` (Dienst entscheidet, ob die Person den
//      Nachweis sehen darf; Mandant aus der geprüften Route).
//   2. Auslieferung über `tcmsVerweisAusliefern` (server/tcms/abruf): Dokument
//      dieses Mandanten mit den Rechten der kanzleikonsole, neueste Version
//      sauber, SHA-256 und Größe gleich dem Verweis – sonst keine Bytes und
//      kein Abrufnachweis.
// =============================================================================

import { NextResponse, type NextRequest } from 'next/server';
import { ENDPUNKTE, NachweisIdSchema } from '@taxtronik/tcms-contract';
import { tcmsVerweisAusliefern } from '@/server/tcms/abruf/auslieferung';
import {
  TCMS_ROUTE_KOPF,
  tcmsRouteAntwort,
  tcmsRouteLesen,
  type TcmsMandantRoute,
} from '@/server/tcms/route';

/** Feste Antworten des Abrufs (zusätzlich zu denen aus `tcmsRouteAntwort`). */
export const NACHWEIS_ABRUF_ANTWORTEN = {
  ABWEICHUNG: {
    status: 409,
    error: 'evidence_mismatch',
    message:
      'Die gespeicherte Datei stimmt nicht mit dem Nachweis im Tax-CMS überein (SHA-256 oder Größe) und wird nicht ausgeliefert. Bitte informieren Sie die Administration.',
  },
  NICHT_VERFUEGBAR: {
    status: 404,
    error: 'evidence_unavailable',
    message: 'Das Dokument zu diesem Nachweis ist in der Dokumentablage nicht verfügbar.',
  },
} as const;

/** Liefert die Datei eines Nachweises aus oder antwortet mit festem JSON. */
export async function nachweisAusliefern(
  request: NextRequest,
  route: TcmsMandantRoute,
  nachweisId: string,
): Promise<NextResponse> {
  const id = NachweisIdSchema.safeParse(nachweisId);
  if (!id.success) return tcmsRouteAntwort('NICHT_GEFUNDEN');

  const gelesen = await tcmsRouteLesen(route, ENDPUNKTE.nachweisLesen, {
    params: { nachweisId: id.data },
  });
  if (!gelesen.ok) return gelesen.antwort;

  const ergebnis = await tcmsVerweisAusliefern(
    request,
    { flaeche: 'KANZLEI', session: route.session, mandantId: route.mandantId },
    gelesen.daten.nachweis,
  );
  if (ergebnis.art === 'AUSGELIEFERT') return ergebnis.antwort;
  if (ergebnis.art === 'SPEICHER') return tcmsRouteAntwort('SPEICHER');
  const { status, error, message } = NACHWEIS_ABRUF_ANTWORTEN[ergebnis.art];
  return NextResponse.json({ error, message }, { status, headers: TCMS_ROUTE_KOPF });
}
