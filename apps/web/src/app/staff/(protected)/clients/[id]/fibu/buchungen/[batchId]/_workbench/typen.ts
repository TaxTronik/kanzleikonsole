// =============================================================================
// Typen der Buchungswerkbank (F6): Antworten des Vertrags, keine eigenen Formen
//
// Typen nur als `import type` aus dem Vertrag, damit Client-Komponenten weder
// das Endpunktregister noch Server-Code laden. Quellstand: die Sichten aus
// `server/fibu/queries/batches.ts` (feat/fibu-modul @ 76ca3380), jetzt die
// Antworten von `stapelLesen` und `buchungskatalogLesen`.
// =============================================================================

import type { z } from 'zod';
import type {
  BuchungskatalogAntwortSchema,
  StapelDetailAntwortSchema,
} from '@taxtronik/fibu-contract/bereiche/buchen';

/** Antwort von `stapelLesen`. */
export type StapelDetail = z.output<typeof StapelDetailAntwortSchema>;
export type StapelKopf = StapelDetail['batch'];
/** Beleg, den fibu kennt und der zugeordnet werden kann (ohne Titel). */
export type ZuordenbarerBeleg = StapelDetail['documents'][number];

/** Beleg zur Auswahl: aus dem Stapel oder aus der Belegsuche, immer mit Titel. */
export interface Belegtreffer {
  readonly dokumentId: string;
  readonly titel: string;
  readonly referenz: string | null;
  /** Buchungszeilen, auf die der Beleg schon aufgeteilt ist. */
  readonly aufteilungen: number;
}

/** Titel des Belegs, dazu die Referenz aus fibu, wenn es eine gibt. */
export function belegname(beleg: Pick<Belegtreffer, 'titel' | 'referenz'>): string {
  return beleg.referenz ? `${beleg.titel} · ${beleg.referenz}` : beleg.titel;
}

/** Antwort von `buchungskatalogLesen` (Konten, Steuerregeln, Schlüssel, Zwecke). */
export type Buchungskatalog = z.output<typeof BuchungskatalogAntwortSchema>;

/** Auswahl einer Zuordnung: ID und Bezeichnung. */
export interface Zuordnungswahl {
  readonly id: string;
  readonly name: string;
}

/** Gesellschafter und Anlagegüter für Privat- und Anlagekonten; `null`: nicht geladen. */
export interface Zuordnungen {
  readonly gesellschafter: readonly Zuordnungswahl[] | null;
  readonly anlagen: readonly Zuordnungswahl[] | null;
  /** Seiten zum Anlegen; `null`: Dieser Person fehlt das Recht dazu. */
  readonly wege: { readonly gesellschafter: string | null; readonly anlagen: string | null };
}

/** Dokument-ID (klein geschrieben) → Titel aus der Konsole; fehlt: nicht verfügbar. */
export type Belegtitel = Readonly<Record<string, string>>;

/** Titel eines Belegs oder `null` (anderer Mandant, gelöscht, nicht sichtbar). */
export function titelVon(titel: Belegtitel, dokumentId: string): string | null {
  const schluessel = dokumentId.toLowerCase();
  return Object.hasOwn(titel, schluessel) ? (titel[schluessel] ?? null) : null;
}
