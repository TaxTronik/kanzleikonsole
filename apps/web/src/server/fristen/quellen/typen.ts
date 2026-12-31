// =============================================================================
// Fristenkontrollbuch — Vertrag der Quellenadapter.
//
// Fachkatalog: TAX-CONTROL-STATUS-001
//
// Jede fristenführende Quelle beschreibt ihr Prisma-Fenster (`where`), ihre
// Abfragen (`query`/`count`) und die Abbildung einer Quellzeile auf einen
// Kontrollbuch-Eintrag (`toEintrag`). Der Orchestrator in kontrollbuch.ts kennt
// keine Quelle im Einzelnen; eine neue Quelle ist ein neuer Adapter in
// quellen/index.ts.
// =============================================================================

import type { Prisma } from '@prisma/client';
import type { TxClient } from '@taxtronik/db';
import type { WithClientAccess } from '@/server/auth/client-access-filter';
import type { FristEintrag } from '../eintrag';

/** Modulschalter; Anforderungen sind Kernfunktion und immer aktiv. */
export interface KontrollbuchQuellen {
  taxNotices: boolean;
  reminders: boolean;
}

export interface KontrollbuchKontext {
  /** Fachlicher Stichtag als UTC-Mitternacht des Berlin-Kalendertags. */
  heute: Date;
  /** Obergrenze aller Fenster: heute + tage. */
  horizont: Date;
  /** Untergrenze des Rückschau-Zweigs nachgewiesen erledigter Fristen: heute − tage. */
  rueckschau: Date;
  nurOffene: boolean;
  nurStaffId: string | null;
  /** Sichtbarkeitsregel aus `accessibleClientsWhereFor`; `{}` heißt keine Einschränkung. */
  clientAccess: Prisma.ClientWhereInput;
  /** Zuständigkeitsfilter „Meine“ (Hauptbearbeiter), sonst undefined. */
  responsibleClient: Prisma.ClientWhereInput | undefined;
  /**
   * Umschließt einen Quellfilter mit Sichtbarkeitsregel und optionaler Zuständigkeit.
   * Als Schlüssel im Objekt-Spread könnte eine Seite die andere überschreiben.
   */
  sichtbar: <Where extends object>(where: Where) => WithClientAccess<Where>;
}

/**
 * Prisma-Filter einer Quelle. Offener und erledigter Zweig sind disjunkt, ihre
 * Teile ebenso.
 *
 * - `fenster`: Gesamtabfrage des vollständigen Loaders. Offen ohne untere
 *   Grenze bis zum Horizont, ohne `nurOffene` zusätzlich nachgewiesen Erledigte
 *   im Rückschau-Fenster.
 * - `offen`: Teil des offenen Zweigs, dessen Zeilen nach `toEintrag` immer offen
 *   sind. Wird seitenweise (Fälligkeit aufsteigend) geladen und per
 *   `zaehleOffene` gezählt.
 * - `offenVorbehalt`: Rest des offenen Zweigs, dessen Abschluss erst `toEintrag`
 *   entscheidet (nach Fristende dokumentierte Einlegungen). Kleine Menge, wird
 *   vollständig geladen; `null`, wenn es ihn nicht gibt.
 * - `erledigt`: Teil des Rückschau-Zweigs, dessen Zeilen nach `toEintrag` immer
 *   erledigt sind; nur ohne `nurOffene` (sonst `null`). Wird seitenweise
 *   (Fälligkeit absteigend) geladen und per `count` gezählt (K-05).
 * - `erledigtVorbehalt`: Rest des Rückschau-Zweigs, dessen Abschluss erst
 *   `toEintrag` entscheidet (laut Vorabfrage fristgerechte Einlegungen); kann
 *   offen bleiben. Kleine Menge, wird vollständig geladen; `null`, wenn es ihn
 *   nicht gibt oder `nurOffene` gilt.
 */
export interface QuellFilter<Where> {
  fenster: Where;
  offen: Where;
  offenVorbehalt: Where | null;
  erledigt: Where | null;
  erledigtVorbehalt: Where | null;
}

/**
 * Seitenabfrage: höchstens `take` Zeilen nach Fälligkeit, offene aufsteigend,
 * erledigte (`absteigend`) neueste zuerst; Gleichstände nach ID aufsteigend.
 * Das entspricht innerhalb einer Quelle der Ordnung von `sortEintraege`.
 */
export interface Seitenabfrage {
  take: number;
  absteigend?: boolean;
  /**
   * Blockweise durch ein ganzes Fenster: nach ID statt nach Fälligkeit, hinter dieser ID;
   * `null` beginnt vorn.
   */
  nach?: string | null;
}

/** Zeilen einer offenen Teilmenge gesamt, vor dem Stichtag und bis einschließlich Stichtag. */
export interface OffeneZaehler {
  gesamt: number;
  vorStichtag: number;
  bisStichtag: number;
}

/** Personenbezug eines Eintrags, aufgelöst nach dem Laden aller Quellzeilen. */
export interface Personen {
  name(staffId: string | null): string | null;
  /** Hauptbearbeiter des Mandanten (bei „Meine“ nur die gefilterte Person). */
  hauptbearbeiter(clientId: string): string | null;
}

/** Mandant und Personen, deren Namen ein Eintrag braucht. */
export interface QuellBezug {
  clientId: string | null;
  staffIds: ReadonlyArray<string | null>;
}

/**
 * Adapter einer fristenführenden Quelle. Methoden-Syntax (bivariante
 * Parameter), damit Adapter verschiedener Zeilentypen in einer Liste stehen;
 * der Orchestrator reicht nur Werte desselben Adapters weiter.
 */
export interface KontrollbuchQuelle<Row extends { id: string }, Where, Vorab = undefined> {
  /** Bisherige Einfügereihenfolge; ordnet Einträge gleicher Fälligkeit. */
  readonly rang: number;
  /** Einträge dieser Quelle haben kein Fristdatum; `bisStichtag` umfasst sie alle. */
  readonly ohneDatum?: true;
  aktiv(quellen: KontrollbuchQuellen): boolean;
  /** Optionale Vorabfrage im selben Transaktions-Snapshot wie die Hauptabfragen. */
  vorab?(tx: TxClient, k: KontrollbuchKontext): Promise<Vorab>;
  where(k: KontrollbuchKontext, vorab: Vorab): QuellFilter<Where>;
  /** Mit `seite`: in der Ordnung von `Seitenabfrage`, höchstens `take` Zeilen. */
  query(tx: TxClient, where: Where, seite?: Seitenabfrage): Promise<Row[]>;
  count(tx: TxClient, where: Where): Promise<number>;
  /** Alle drei Zählwerte aus einer Abfrage, gruppiert nach der Fälligkeit. */
  zaehleOffene(tx: TxClient, where: Where, heute: Date): Promise<OffeneZaehler>;
  bezug(row: Row): QuellBezug;
  /** `null` überspringt eine Zeile, der die Fälligkeit dieser Quelle fehlt. */
  toEintrag(row: Row, personen: Personen): FristEintrag | null;
}

const TAG_MS = 86_400_000;

/**
 * Zählwerte aus Fälligkeitsgruppen. Ohne `grenzen` sind die Fälligkeiten
 * Kalendertage (UTC-Mitternacht) wie `heute`; eine Quelle mit Zeitpunkten nennt
 * Beginn und Ende des Stichtags selbst.
 */
export function zaehlwerte(
  gruppen: ReadonlyArray<{ faellig: Date | null; anzahl: number }>,
  heute: Date,
  grenzen: { beginn: Date; ende: Date } = {
    beginn: heute,
    ende: new Date(heute.getTime() + TAG_MS),
  },
): OffeneZaehler {
  const zaehler: OffeneZaehler = { gesamt: 0, vorStichtag: 0, bisStichtag: 0 };
  for (const { faellig, anzahl } of gruppen) {
    zaehler.gesamt += anzahl;
    if (faellig === null) continue;
    if (faellig < grenzen.beginn) zaehler.vorStichtag += anzahl;
    if (faellig < grenzen.ende) zaehler.bisStichtag += anzahl;
  }
  return zaehler;
}

/** Verantwortliche Person: Hauptbearbeiter des Mandanten. */
export function verantwortung(
  personen: Personen,
  clientId: string,
): { id: string | null; name: string | null } {
  const id = personen.hauptbearbeiter(clientId);
  return { id, name: personen.name(id) };
}

/** Gemeinsame Sortierung der Seitenabfragen: Fälligkeit in Seitenrichtung, dann ID aufsteigend. */
export function seitenAbfrage<OrderBy>(
  seite: Seitenabfrage | undefined,
  faelligkeit: (richtung: 'asc' | 'desc') => OrderBy,
  id: OrderBy,
): { orderBy?: OrderBy[]; take?: number; cursor?: { id: string }; skip?: number } {
  if (!seite) return {};
  if (seite.nach !== undefined) return blockAbfrage(seite.take, seite.nach, id);
  return { orderBy: [faelligkeit(seite.absteigend ? 'desc' : 'asc'), id], take: seite.take };
}

/** Der nächste Block eines Fensters nach ID, hinter `nach`. */
export function blockAbfrage<OrderBy>(take: number, nach: string | null, id: OrderBy) {
  return { orderBy: [id], take, ...(nach === null ? {} : { cursor: { id: nach }, skip: 1 }) };
}
