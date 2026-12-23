// =============================================================================
// Text von fibu für die Mandantin als bereinigte Zeile: die Meldung zu
// TAXONE_ABGELEHNT (Entscheidung F6 im Kopf von ./aktion.ts) und der Hinweis zu
// einem angenommenen Beleg (./auszugsergebnis.ts). Steuer- und Richtungszeichen
// entfernt, Leerraum zusammengefasst, höchstens 500 Zeichen wie `FehlerSchema`.
// Fachkatalog: FIBU-PORTAL-001
// =============================================================================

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
