// =============================================================================
// Filter der Kontenliste (F6): Suche und „nur bebuchte Konten“
// Fachkatalog: im Dienst FIBU-CHART-001 (ungeprüfter Entwurf)
//
// Wie der Quellstand (feat/fibu-modul @ 76ca3380, `listAccountsTx`): Die
// Nummer beginnt mit der Eingabe oder der Name enthält sie (ohne
// Groß-/Kleinschreibung); „bebucht“ heißt, dass die festgeschriebene Soll-
// oder Habensumme nicht `0.00` ist (fibu liefert die Summen mit zwei
// Nachkommastellen). `kontenLesen` kennt keine Such-Query (Bericht F6).
// =============================================================================

import type { KontenAntwortSchema } from '@taxtronik/fibu-contract';
import type { z } from 'zod';

type Konto = z.output<typeof KontenAntwortSchema>['accounts'][number];

/** Festgeschriebene Summe ohne Betrag, wie fibu sie liefert. */
export const NULL_SUMME = '0.00';

export function kontenFiltern(
  konten: readonly Konto[],
  suche: string,
  nurBebucht: boolean,
): Konto[] {
  const nadel = suche.trim();
  const klein = nadel.toLocaleLowerCase('de-DE');
  return konten.filter(
    (konto) =>
      (nadel === '' ||
        konto.code.startsWith(nadel) ||
        konto.name.toLocaleLowerCase('de-DE').includes(klein)) &&
      (!nurBebucht || konto.postedDebit !== NULL_SUMME || konto.postedCredit !== NULL_SUMME),
  );
}
