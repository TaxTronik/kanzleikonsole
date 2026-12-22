// Textbeträge aus BWA-Exporten (Addison-CSV, DATEV-XLSX).
//
// Fachkatalog: BWA-IMPORT-MAPPING-001. Gelesen wird wie im Eingabefeld
// (lib/betrag.ts): deutsche Schreibweise, ein eindeutiger Dezimalpunkt zählt als
// solcher. Was sich nicht sicher lesen lässt, fehlt im Import und wird gemeldet.

import { leseZahl } from '@/lib/betrag';

/** Exporte tragen mehr Nachkommastellen als Eingaben; die Spalte rundet auf Cent. */
const NACHKOMMASTELLEN = 15;

/** „300,00-“, „300,00 €-“, „300,00- €“: Minus hinter statt vor dem Betrag. */
const MINUS_NACHGESTELLT = /^([^-+\u2212\u2013]+)[-\u2212\u2013]\s*(?:€|EUR)?$/i;

/** Leer oder ohne Ziffer („-“) → `null`; nicht sicher lesbar → `'fehler'`. */
export function leseImportbetrag(text: string): number | null | 'fehler' {
  if (!/\d/.test(text)) return null;
  const nachgestellt = MINUS_NACHGESTELLT.exec(text.trim())?.[1];
  if (nachgestellt === undefined) return liesBetrag(text);
  const betrag = liesBetrag(nachgestellt);
  // 0 minus Betrag: „0,00-“ bleibt 0 statt -0.
  return typeof betrag === 'number' ? 0 - betrag : betrag;
}

function liesBetrag(text: string): number | null | 'fehler' {
  const betrag = text
    .trim()
    .replace(/^\+/, '')
    .replace(/^(-?),/, (_, minus: string) => `${minus}0,`);
  return leseZahl(betrag, NACHKOMMASTELLEN);
}

/** Liest die Beträge eines Imports und sammelt die unlesbaren für eine Warnung. */
export function importbetraege() {
  const unlesbar: string[] = [];
  return {
    lies(text: string, position: number, periode: string): number | null {
      const betrag = leseImportbetrag(text);
      if (betrag !== 'fehler') return betrag;
      unlesbar.push(`„${text.trim().slice(0, 40)}“ (Position ${position}, ${periode})`);
      return null;
    },
    warnungen(): string[] {
      const [erster] = unlesbar;
      if (!erster) return [];
      const anzahl =
        unlesbar.length === 1
          ? '1 Betrag ist nicht lesbar und fehlt'
          : `${unlesbar.length} Beträge sind nicht lesbar und fehlen`;
      return [`${anzahl} im Import, z. B. ${erster}.`];
    },
  };
}
