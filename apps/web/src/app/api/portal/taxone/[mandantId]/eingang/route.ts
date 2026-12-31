// =============================================================================
// Hochladen in den taxone-Eingang: Rechnungen, Fotos, Kontoauszüge
// (taxone im Portal, F6, ADR 0016 Punkt 4)
// Fachkatalog: FIBU-PORTAL-001; im Dienst FIBU-SOURCE-IMPORT-001, FIBU-BANK-001
//
// Eine Route statt einer Server Action, weil Dateien größer sind, als Actions
// annehmen (`paths.inboundUpload`, Feld `files`). Reihenfolge:
//   1. gleiche Herkunft (assertSameOrigin), bevor etwas gepuffert wird;
//   2. fibuPortalRoute (portalAuth zuerst, angezeigter Mandant aus dem Pfad wie
//      die Sitzung, Modul `fibu`, Dienst eingerichtet, Akteur; abgelegt wird nur
//      für den Mandanten der Sitzung) und Schreiblimit des Portals;
//   3. Freischaltung: Ein leichter Lesezugriff (`portalEinstellungenLesen`)
//      lässt fibu entscheiden, ob die Mandantin taxone nutzen darf (403
//      PORTAL_GESPERRT), bevor eine Datei gespeichert wird;
//   4. Sendung begrenzt lesen (MAX_TAXONE_SENDUNG_BYTES, 25 MiB). Next lässt so viel
//      durch (PROXY_BODY_LIMIT_BYTES in lib/upload-limits.mjs). Kommt trotzdem weniger
//      an, als der Kopf angibt, wurde unterwegs gekürzt: Noch einmal senden hilft nicht;
//   5. je Datei Ablage in der Konsole und Auftrag an den Worker
//      (server/fibu/taxone/eingang.ts);
//   6. ist ein Kontoauszug dabei, der Stand des Bankkontos dafür
//      (`portalAuszugskontoLesen`), damit die Antwort sagt, wenn es noch fehlt
//      (FP-A7-16). Scheitert dieses Lesen, bleibt es bei der übrigen Antwort.
// Antworten immer im Format von @taxone/ui (`{ ok: false, error }` mit festem
// Text; die Auswertung kommt asynchron, siehe eingang.ts).
// =============================================================================

import { NextResponse, type NextRequest } from 'next/server';
import { portalBaseUrl } from '@taxtronik/config';
import { ENDPUNKTE } from '@taxtronik/fibu-contract';
import { assertSameOrigin } from '@/server/http/assert-same-origin';
import {
  isRequestBodyTooLargeError,
  readRequestBodyBounded,
} from '@/server/http/bounded-form-data';
import { fibuPortalRoute, fibuRouteLesen } from '@/server/fibu/portal-route';
import { TAXONE_TEXTE } from '@/server/fibu/taxone/aktion';
import {
  eingangAntwort,
  MAX_TAXONE_SENDUNG_BYTES,
  taxoneEingangAnnehmen,
} from '@/server/fibu/taxone/eingang';
import { checkPortalWriteLimit, getClientIp } from '@/server/rate-limit';

const ZU_VIEL = 'Das ist zu viel auf einmal. Bitte in kleineren Teilen hochladen.';
const NICHT_VOLLSTAENDIG =
  'Die Dateien sind nicht vollständig angekommen, zusammen sind sie zu groß. Bitte laden Sie sie einzeln oder kleiner hoch.';
const NICHT_ANGEKOMMEN = 'Die Dateien sind nicht angekommen. Bitte noch einmal versuchen.';
const KEINE_DATEI = 'Bitte eine Datei auswählen.';
const KOPF = { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' };

function taxoneFehler(status: number, error: string, extra: Record<string, string> = {}) {
  return NextResponse.json({ ok: false, error }, { status, headers: { ...KOPF, ...extra } });
}

/** Feste Antwort der Konsole (`{ error, message }`) in der Form der Oberfläche. */
async function alsTaxoneFehler(antwort: Response): Promise<NextResponse> {
  let text = NICHT_ANGEKOMMEN;
  try {
    const body = (await antwort.json()) as { message?: unknown };
    if (typeof body.message === 'string' && body.message !== '') text = body.message;
  } catch {
    // Antwort ohne festen Text: Standardtext.
  }
  return taxoneFehler(antwort.status, text);
}

/** Weniger Bytes gelesen, als die Anfrage angibt; ohne Angabe (chunked) nicht erkennbar. */
function gekuerzt(request: NextRequest, gelesen: number): boolean {
  return Number(request.headers.get('content-length') ?? 0) > gelesen;
}

async function dateienAus(request: NextRequest): Promise<File[] | NextResponse> {
  let form: FormData;
  try {
    const inhalt = await readRequestBodyBounded(request, MAX_TAXONE_SENDUNG_BYTES + 1024 * 1024);
    if (gekuerzt(request, inhalt.byteLength)) return taxoneFehler(413, NICHT_VOLLSTAENDIG);
    const headers = { 'content-type': request.headers.get('content-type') ?? '' };
    form = await new Response(inhalt, { headers }).formData();
  } catch (fehler) {
    return isRequestBodyTooLargeError(fehler)
      ? taxoneFehler(413, ZU_VIEL)
      : taxoneFehler(400, NICHT_ANGEKOMMEN);
  }
  const dateien = form
    .getAll('files')
    .filter((eintrag): eintrag is File => eintrag instanceof File);
  if (dateien.length === 0) return taxoneFehler(400, KEINE_DATEI);
  if (dateien.reduce((summe, datei) => summe + datei.size, 0) > MAX_TAXONE_SENDUNG_BYTES) {
    return taxoneFehler(413, ZU_VIEL);
  }
  return dateien;
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ mandantId: string }> },
) {
  const csrf = assertSameOrigin(request, portalBaseUrl);
  if (csrf) return taxoneFehler(csrf.status, NICHT_ANGEKOMMEN);
  const { mandantId } = await params;
  const route = await fibuPortalRoute(mandantId);
  if (!route.ok) return alsTaxoneFehler(route.antwort);
  const { tenantId, contactId } = route.session.user;
  const limit = await checkPortalWriteLimit(contactId);
  if (!limit.ok) {
    return taxoneFehler(429, TAXONE_TEXTE.gedrosselt, { 'retry-after': String(limit.retryAfter) });
  }
  const zugang = await fibuRouteLesen(route, ENDPUNKTE.portalEinstellungenLesen);
  if (!zugang.ok) return alsTaxoneFehler(zugang.antwort);
  const dateien = await dateienAus(request);
  if (dateien instanceof NextResponse) return dateien;
  const ergebnis = await taxoneEingangAnnehmen(
    {
      tenantId,
      mandantId: route.mandantId,
      kontaktId: contactId,
      ip: getClientIp(request.headers),
      userAgent: request.headers.get('user-agent'),
    },
    dateien,
  );
  const konto = ergebnis.kontoauszug
    ? await fibuRouteLesen(route, ENDPUNKTE.portalAuszugskontoLesen)
    : null;
  const { status, body } = eingangAntwort(ergebnis, konto?.ok ? konto.daten.stand : null);
  return NextResponse.json(body, { status, headers: KOPF });
}
