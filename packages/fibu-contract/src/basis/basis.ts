// =============================================================================
// Regeln ohne Abhängigkeiten (weder zod noch node:crypto), damit auch Client-
// Komponenten sie nutzen: `@tcms/contract/basis`. Zeichenzähler und Datumsfelder
// der Oberfläche rechnen so mit derselben Regel wie Vertrag und Dienst, ohne den
// ganzen Vertrag in den Browser zu laden. Dieses Modul importiert nichts;
// `zeichen.ts` und `datum.ts` geben alles hier unverändert weiter.
// =============================================================================

/** Frühester Tag: Stichtage, Fristen, Ereignis- und Datenstände. */
export const FRUEHESTER_TAG = '1990-01-01';
/** Frühester Monat: Ein Lager oder eine Registrierung kann lange bestehen. */
export const FRUEHESTER_MONAT = '1900-01';

/**
 * Zeichen ohne sichtbaren Beitrag, nur für die Zählung sichtbarer Zeichen
 * (`sichtbareLaenge`): standardmäßig Unsichtbares und Formatzeichen (wie in der
 * Zeichenregel) sowie die zwei Platzhalter, die gerendert leer bzw. als bloßer
 * Kasten erscheinen: U+2800 (Braille-Leerzeichen, Kategorie So) und U+FFFC
 * (Objektersatzzeichen, So). Keine Zeichenregel – diese Zeichen bleiben in
 * Texten erlaubt, zählen aber nicht zur Mindestlänge.
 */
const OHNE_SICHTBAREN_BEITRAG = /[\p{Default_Ignorable_Code_Point}\p{Cf}\p{Cs}\u2800\ufffc]/gu;
const LEERRAUM_FOLGE = /\p{White_Space}+/gu;

/**
 * Zahl der sichtbaren Zeichen (Code Points) eines Texts: ohne unsichtbare
 * Zeichen und Platzhalter, Leerraumfolgen zählen als ein Zeichen, Leerraum am
 * Rand gar nicht. Damit erfüllt „a“ + 28 × ZWSP + „b“ oder 30 × U+2800 keine
 * Mindestlänge von 30 Zeichen (Begründungen, AGENTS.md Regel 2 und 4).
 */
export function sichtbareLaenge(s: string): number {
  const rest = s.replace(OHNE_SICHTBAREN_BEITRAG, '').replace(LEERRAUM_FOLGE, ' ').trim();
  let n = 0;
  for (const _ of rest) n += 1;
  return n;
}
