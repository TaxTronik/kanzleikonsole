// =============================================================================
// Eingegebene Beträge lesen
// Fachkatalog: FIBU-POST-BALANCE-001 (ungeprüfter Entwurf)
//
// Eine Lesart für Maske und Dienst (FP-L1-N08): Die Oberfläche prüft damit vor
// dem Senden, der Dienst beim Speichern. Zwei Fassungen lasen dieselbe Eingabe
// verschieden; „1 19,00“ war in der Maske ungültig, der Dienst strich die
// Leerzeichen und buchte 119,00.
// =============================================================================

/** „1234,5“, „1.234,50“ oder „1 234,50“: Tausender nur als volle Dreiergruppen (FP-A9-16). */
const BETRAG_MIT_KOMMA =
  /^(-?)\s*(\d+|[1-9]\d{0,2}(?:\.\d{3})+|[1-9]\d{0,2}(?:\s\d{3})+),(\d{1,2})$/;
/** „1234“, „1234.5“ oder „1 234“: ohne Komma ist der Punkt Dezimaltrenner. */
const BETRAG_OHNE_KOMMA = /^(-?)\s*(\d+|[1-9]\d{0,2}(?:\s\d{3})+)(?:\.(\d{1,2}))?$/;
/** So viele Vorkommastellen rechnet die Oberfläche in Cent noch genau. */
const HOECHSTENS_VORKOMMASTELLEN = 13;

/**
 * Betrag als Dezimaltext mit zwei Nachkommastellen (`-1234.50`); `null`, wenn die
 * Eingabe kein Betrag ist. Ein Komma ist immer Dezimaltrenner (deutsches
 * Formular, Punkte dann Tausender); ohne Komma gilt der Punkt als Dezimaltrenner.
 * Mehr als zwei Nachkommastellen und falsch gesetzte Tausendertrenner („1.23,4“,
 * „1 19,00“) werden abgelehnt statt gerundet oder umgedeutet.
 */
export function betragAusEingabe(wert: string): string | null {
  const text = wert
    .trim()
    .replace(/^€\s*|\s*€$/g, '')
    .trim();
  const treffer = BETRAG_MIT_KOMMA.exec(text) ?? BETRAG_OHNE_KOMMA.exec(text);
  if (!treffer) return null;
  const [, vorzeichen = '', ganz = '', bruch = ''] = treffer;
  const ziffern = ganz.replace(/[.\s]/g, '').replace(/^0+(?=\d)/, '');
  if (ziffern.length > HOECHSTENS_VORKOMMASTELLEN) return null;
  return `${vorzeichen}${ziffern}.${bruch.padEnd(2, '0')}`;
}
