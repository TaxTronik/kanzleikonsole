import 'server-only';

// =============================================================================
// Bausteine der taxone-Aktionen (Portal und Mandantenakte, F6, ADR 0016).
// Fachkatalog: FIBU-PORTAL-001
//
// Die Aktionen selbst laufen über fibuPortalAktion bzw. fibuKanzleiAktion
// (server/fibu/aktion.ts); hier stehen nur, was beide taxone-Bereiche teilen:
//
//   taxoneAbgelehnt(fehler)  Entscheidung F6 zu TAXONE_ABGELEHNT (unten)
//   taxoneEingabe(input)     Eingabe des Kerns als JSON (`TaxoneDatenSchema`)
//   TAXONE_TEXTE             feste Texte für das, was taxone hier nicht anbietet
//
// Entscheidung F6 zu TAXONE_ABGELEHNT (server/fibu/zustand.ts: „Entscheidung
// mit F6“): Für diesen einen Konfliktgrund zeigt die Oberfläche die
// `meldung` des Dienstes. Begründung:
//   - Der Vertrag beschreibt sie ausdrücklich als Text für die Mandantin
//     (fehler.ts: „TAXONE_ABGELEHNT … `meldung` ist der Text für die
//     Mandantin“); fibu setzt sie aus `TaxoneError.message` des Kerns
//     (fibu packages/service/src/taxone/kern.ts, `taxoneFehler`), dessen
//     Meldungen für Nutzerinnen geschrieben sind.
//   - Der Quellstand zeigte genau diesen Text (76ca3380,
//     server/taxone/action-result.ts: `error: error.message`).
//   - Ohne ihn wären fachliche Ablehnungen (Pflichtangaben beim Ausstellen,
//     Bildgröße des Logos, Zahltag, Stornogrund …) nur „Die Angaben wurden nicht
//     angenommen“, ohne Hinweis, was fehlt.
// Grenzen: nur bei `konflikt === 'TAXONE_ABGELEHNT'` (andere Gründe, 400, 403,
// 404 bleiben feste Texte); nur in den taxone-Aktionen beider Bereiche (derselbe
// Kern, dieselben Texte); bereinigt (Steuer- und Richtungszeichen entfernt,
// Leerraum zusammengefasst, höchstens 500 Zeichen wie `FehlerSchema`), leer →
// fester Text. Ausgegeben wird nur als Text (React escapt). Protokolliert wird
// wie sonst nur die Klassifikation, nie die Meldung.
// =============================================================================

import { FibuKonflikt } from '@taxtronik/fibu-client';
import { TaxoneDatenSchema } from '@taxtronik/fibu-contract';
import type { ActionFailure, ActionParseResult } from '@/server/actions/action-runner';
import { parseActionInput } from '@/server/actions/form-data';
import { FIBU_KONFLIKT_TEXTE, protokolliereFibuFehler } from '../zustand';

/** Feste Texte der taxone-Aktionen (Wortlaut wie im Quellstand, action-result.ts). */
export const TAXONE_TEXTE = {
  /** Was nur die betreuende Stelle tut (im Portal). */
  betreuung: 'Das erledigt Ihre Betreuung.',
  /** Funktionen der eigenständigen App, die die Konsole nicht anbietet. */
  nichtVerfuegbar: 'Das ist hier noch nicht verfügbar.',
  /** Schreiblimit des Portals überschritten. */
  gedrosselt: 'Zu viele Aktionen in kurzer Zeit. Bitte warten Sie einen Moment.',
  /** Mandantenakte: Fragen stellt nur die Mandantin. */
  fragenNurMandantin: 'Fragen stellt die Mandantin im Portal.',
  /** Mandantenakte: zurücknehmen kann nur die Mandantin. */
  zuruecknehmenNurMandantin: 'Zurücknehmen kann nur die Mandantin.',
  /** Logo: kein Bild im Formular. */
  logoFehlt: 'Bitte ein Bild auswählen.',
  /** Logo: größer als `MAX_LOGO_BYTES` (Wortlaut des Kerns, 400 KB). */
  logoZuGross: 'Das Bild ist größer als 400 KB. Bitte eine kleinere Datei wählen.',
} as const;

export function taxoneFehlschlag(
  error: string,
  errorCode: ActionFailure['errorCode'] = 'FORBIDDEN',
): ActionFailure {
  return { ok: false, error, errorCode };
}

/** Steuerzeichen (C0, DEL, C1), Nullbreiten-, Richtungs- und Isolierungszeichen, BOM. */
function unsichtbar(code: number): boolean {
  return (
    code <= 0x1f ||
    (code >= 0x7f && code <= 0x9f) ||
    (code >= 0x200b && code <= 0x200f) ||
    (code >= 0x202a && code <= 0x202e) ||
    (code >= 0x2066 && code <= 0x2069) ||
    code === 0xfeff
  );
}
const MELDUNG_MAX = 500;

/** Meldung des Dienstes als einzeiliger Text oder `null`. */
export function bereinigteMeldung(meldung: string | null | undefined): string | null {
  if (typeof meldung !== 'string') return null;
  const sichtbar = Array.from(meldung, (z) => (unsichtbar(z.codePointAt(0) ?? 0) ? ' ' : z));
  const text = sichtbar.join('').replace(/\s+/g, ' ').trim();
  if (text === '') return null;
  return text.length > MELDUNG_MAX ? `${text.slice(0, MELDUNG_MAX - 1)}…` : text;
}

/**
 * Ergebnis zu einer fachlichen Ablehnung des taxone-Kerns (Entscheidung F6,
 * Kopf) oder `null`, wenn der Fehler keine ist (dann gilt das feste Mapping
 * von fibuPortalAktion/fibuKanzleiAktion).
 */
export function taxoneAbgelehnt(fehler: unknown, endpunkt: string | null = null) {
  if (!(fehler instanceof FibuKonflikt) || fehler.konflikt !== 'TAXONE_ABGELEHNT') return null;
  protokolliereFibuFehler({ komponente: 'fibu-aktion', endpunkt }, fehler);
  return taxoneFehlschlag(
    bereinigteMeldung(fehler.meldung) ?? FIBU_KONFLIKT_TEXTE.TAXONE_ABGELEHNT,
    'CONFLICT',
  );
}

/**
 * Eingabe aus der Oberfläche als JSON-Wert (ohne `undefined`, Datumswerte als
 * Text), wie der Client sie ohnehin sendet; `undefined`, wenn sie sich nicht
 * als JSON schreiben lässt.
 */
export function jsonWert(input: unknown): unknown {
  try {
    const text = JSON.stringify(input);
    return text === undefined ? undefined : (JSON.parse(text) as unknown);
  } catch {
    return undefined;
  }
}

/**
 * Eingabe des Kerns für einen Endpunkt mit `TaxoneDatenSchema`: nur die Form
 * (Objekt, Tiefe, Größe) wie der Vertrag; den Inhalt prüft der Kern in fibu.
 */
export function taxoneEingabe(input: unknown): ActionParseResult<Record<string, unknown>> {
  return parseActionInput(TaxoneDatenSchema, jsonWert(input ?? {}));
}
