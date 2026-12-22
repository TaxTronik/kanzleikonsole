// Zod-Felder für Beträge und Dezimalzahlen in Server-Actions. Texte liest
// `lib/betrag.ts` in derselben Schreibweise wie das Eingabefeld; Zahlen (z. B. aus
// Vorbelegungen) durchlaufen dieselbe Regel. Ersetzt `z.coerce.number()`, das
// „1.500“ als 1,5 las.

import { z } from 'zod';
import { BETRAG_FORMAT, pruefeZahl, pruefeZahlwert, type Zahlregel } from '@/lib/betrag';

const eingabe = z.union([z.string().max(100), z.number()], { error: BETRAG_FORMAT }).nullish();

function geprueft(regel: Zahlregel, leer: string | null) {
  return eingabe.transform((wert, ctx): number | null => {
    const ergebnis =
      typeof wert === 'number' ? pruefeZahlwert(wert, regel) : pruefeZahl(wert ?? '', regel);
    if (ergebnis.ok && (ergebnis.wert !== null || leer === null)) return ergebnis.wert;
    ctx.addIssue({ code: 'custom', message: ergebnis.ok ? leer! : ergebnis.fehler });
    return z.NEVER;
  });
}

/** Freiwilliger Betrag: leer oder fehlend → `null`. */
export function betragOptional(regel: Zahlregel = {}) {
  return geprueft(regel, null);
}

/** Pflichtbetrag: leer oder fehlend → „Pflichtfeld.“ */
export function betragPflicht(regel: Zahlregel = {}) {
  const leer = regel.bezeichnung ? `${regel.bezeichnung}: Pflichtfeld.` : 'Pflichtfeld.';
  return geprueft(regel, leer).pipe(z.number());
}
