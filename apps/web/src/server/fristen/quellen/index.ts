// =============================================================================
// Fristenkontrollbuch — Register der fristenführenden Quellen.
//
// Fachkatalog: TAX-CONTROL-STATUS-001
//
// Die Listenreihenfolge ist die Abfragereihenfolge des Loaders (Klagefristen
// vor internen Prüfterminen). `rang` ist davon unabhängig die bisherige
// Einfügereihenfolge und ordnet Einträge gleicher Fälligkeit.
// =============================================================================

import { anforderungen } from './anforderungen';
import { einspruchsfristen } from './einspruchsfristen';
import { internePrueftermine } from './interne-prueftermine';
import { klagefristen } from './klagefristen';
import { steuertermine } from './steuertermine';
import type { KontrollbuchQuelle } from './typen';
import { ungeklaerteFristlage } from './ungeklaerte-fristlage';
import { wiedervorlagen } from './wiedervorlagen';

export type AnyKontrollbuchQuelle = KontrollbuchQuelle<{ id: string }, unknown, unknown>;

/** Alle Fristen eines Bescheids. */
export const BESCHEIDQUELLEN: readonly AnyKontrollbuchQuelle[] = [
  einspruchsfristen,
  klagefristen,
  internePrueftermine,
  ungeklaerteFristlage,
];

export const KONTROLLBUCH_QUELLEN: readonly AnyKontrollbuchQuelle[] = [
  steuertermine,
  ...BESCHEIDQUELLEN,
  anforderungen,
  wiedervorlagen,
];
