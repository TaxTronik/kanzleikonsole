// =============================================================================
// Fristenkontrollbuch — Loader.
//
// Aggregiert die fünf fristenführenden Quellen (Steuertermine, Bescheidprüf-
// fälle/Einspruchsfristen, Klagefristen, Anforderungen, Wiedervorlagen) zu
// einer Kontrollsicht. Eigener Zustand entsteht hier NICHT (siehe eintrag.ts)
// — Erledigung wird aus den Quellmodulen abgelesen, wo sie auditiert geführt
// wird. Jede Quelle ist ein Adapter in quellen/ (Fenster, Abfrage, Abbildung);
// dieser Orchestrator lädt, löst Personen auf und ordnet.
//
// Fensterlogik: OFFENE Fristen erscheinen bis zum Horizont (heute + tage)
// OHNE untere Grenze — eine überfällige Frist verschwindet nie durch
// Zeitablauf. Bescheide mit ungeklärter Fristlage haben kein Datum und
// erscheinen in jedem Fenster. ERLEDIGTE erscheinen nur im Fenster
// [heute − tage, Horizont] (Kontrollsicht der jüngeren Vergangenheit). Der
// CSV-Export ist ein auditierter Kontrollauszug, aber kein Nachweis der
// fristwahrenden Handlung.
//
// Zugriffsmodell: RESTRICTED-/vertrauliche Mandanten werden über die
// Sichtbarkeitsregel (Relationsfilter) ausgeblendet (identisch zu
// Kalender/Exporten).
//
// `loadKontrollbuch` liefert die vollständige Sicht (CSV-Export,
// Tagesabschluss). `loadKontrollbuchSeite` blättert für die Seite getrennt in
// den offenen und den erledigten Einträgen; alle Seiten zusammen ergeben
// dieselben Einträge in derselben Reihenfolge.
// =============================================================================

import type { Prisma } from '@prisma/client';
import type { TxClient } from '@taxtronik/db';
import type { StaffSession } from '@/server/auth/staff';
import { accessibleClientsWhereFor } from '@/server/auth/rbac';
import { withClientAccess } from '@/server/auth/client-access-filter';
import { berlinTodayUtcMidnight } from '@/lib/fmt';
import { clampListPage } from '@/lib/list-page';
import { type FristEintrag, sortEintraege } from './eintrag';
import { type AnyKontrollbuchQuelle, BESCHEIDQUELLEN, KONTROLLBUCH_QUELLEN } from './quellen';
import type { KontrollbuchKontext, OffeneZaehler, Personen, QuellFilter } from './quellen/typen';

export interface KontrollbuchOptions {
  /** Horizont in Tagen (Zukunft) und Rückschau für Erledigte. */
  tage: number;
  /** Erledigte bereits in den Quellabfragen ausschließen. */
  nurOffene?: boolean;
  /** Nur Einträge, für die diese Person verantwortlich ist. */
  nurStaffId?: string | null;
  /** Modulquellen; Kern-Anforderungen bleiben unabhängig davon aktiv. */
  sources?: {
    taxNotices: boolean;
    reminders: boolean;
  };
  /** Festgehaltener fachlicher Stichtag, z. B. aus der DB-Uhr des Tagesabschlusses. */
  referenceDate?: Date;
}

const TAG_MS = 86_400_000;

interface Quelllauf {
  quelle: AnyKontrollbuchQuelle;
  filter: QuellFilter<unknown>;
}

interface Kandidat {
  quelle: AnyKontrollbuchQuelle;
  row: { id: string };
}

interface Geordnet {
  kandidat: Kandidat;
  rang: number;
  eintrag: FristEintrag;
}

async function vorbereiten(
  tx: TxClient,
  session: StaffSession,
  opts: KontrollbuchOptions,
): Promise<{ kontext: KontrollbuchKontext; laeufe: Quelllauf[] }> {
  const heute = opts.referenceDate ?? berlinTodayUtcMidnight();
  const quellen = { taxNotices: true, reminders: true, ...opts.sources };
  const clientAccess = await accessibleClientsWhereFor(tx, session);
  const responsibleClient: Prisma.ClientWhereInput | undefined = opts.nurStaffId
    ? { responsibilities: { some: { role: 'HAUPTBEARBEITER', staffId: opts.nurStaffId } } }
    : undefined;
  const kontext: KontrollbuchKontext = {
    heute,
    horizont: new Date(heute.getTime() + opts.tage * TAG_MS),
    rueckschau: new Date(heute.getTime() - opts.tage * TAG_MS),
    nurOffene: Boolean(opts.nurOffene),
    nurStaffId: opts.nurStaffId ?? null,
    clientAccess,
    responsibleClient,
    sichtbar: (where) => withClientAccess(where, clientAccess, responsibleClient),
  };
  const aktiv = KONTROLLBUCH_QUELLEN.filter((quelle) => quelle.aktiv(quellen));
  // Vorabfragen (z. B. verspätete Einlegungen) laufen vor allen Hauptabfragen
  // derselben REPEATABLE-READ-Transaktion.
  const vorab = await Promise.all(aktiv.map((quelle) => quelle.vorab?.(tx, kontext)));
  return {
    kontext,
    laeufe: aktiv.map((quelle, i) => ({ quelle, filter: quelle.where(kontext, vorab[i]) })),
  };
}

/**
 * Verantwortliche: Hauptbearbeiter je Mandant (eine Query) — Wiedervorlagen mit
 * eigener Zuweisung überschreiben das. Namen in einer zweiten Query.
 *
 * Hat ein Mandant mehrere Hauptbearbeiter, führt die erste Zuordnung (wie bei
 * Wiedervorlagen die erste Zuweisung). Früher gewann die zuletzt gelieferte
 * Zeile; deren Reihenfolge hing vom Abfrageplan ab, sodass Seite, CSV und
 * Tagesabschluss verschiedene Personen nennen konnten.
 */
async function ladePersonen(
  tx: TxClient,
  kandidaten: readonly Kandidat[],
  nurStaffId: string | null,
): Promise<Personen> {
  const bezuege = kandidaten.map(({ quelle, row }) => quelle.bezug(row));
  const clientIds = new Set<string>();
  for (const bezug of bezuege) if (bezug.clientId) clientIds.add(bezug.clientId);
  const responsibilities = clientIds.size
    ? await tx.clientResponsibility.findMany({
        where: {
          clientId: { in: [...clientIds] },
          role: 'HAUPTBEARBEITER',
          ...(nurStaffId ? { staffId: nurStaffId } : {}),
        },
        orderBy: [{ createdAt: 'asc' }, { staffId: 'asc' }],
        select: { clientId: true, staffId: true },
      })
    : [];
  const hauptbearbeiter = new Map<string, string>();
  for (const r of responsibilities) {
    if (!hauptbearbeiter.has(r.clientId)) hauptbearbeiter.set(r.clientId, r.staffId);
  }

  const staffIds = new Set<string>(hauptbearbeiter.values());
  for (const bezug of bezuege) for (const id of bezug.staffIds) if (id) staffIds.add(id);
  const staff = staffIds.size
    ? await tx.staffUser.findMany({
        where: { id: { in: [...staffIds] } },
        select: { id: true, fullName: true },
      })
    : [];
  const staffName = new Map(staff.map((s) => [s.id, s.fullName]));
  return {
    name: (staffId) => (staffId ? (staffName.get(staffId) ?? null) : null),
    hauptbearbeiter: (clientId) => hauptbearbeiter.get(clientId) ?? null,
  };
}

function abbilden(kandidaten: readonly Kandidat[], personen: Personen): Geordnet[] {
  return kandidaten.flatMap((kandidat) => {
    const eintrag = kandidat.quelle.toEintrag(kandidat.row, personen);
    return eintrag ? [{ kandidat, rang: kandidat.quelle.rang, eintrag }] : [];
  });
}

function vergleicheId(a: string, b: string): number {
  if (a === b) return 0;
  return a < b ? -1 : 1;
}

/**
 * Ordnung von `sortEintraege` (offene nach Fälligkeit aufsteigend, erledigte
 * absteigend). Gleichstände ordnet die bisherige Quellreihenfolge (`rang`), dann
 * die ID — stabil, statt von der Zeilenfolge der Datenbank abzuhängen.
 */
function ordnen(liste: readonly Geordnet[]): Geordnet[] {
  const vorsortiert = [...liste].sort(
    (a, b) => a.rang - b.rang || vergleicheId(a.eintrag.id, b.eintrag.id),
  );
  const element = new Map(vorsortiert.map((g) => [g.eintrag, g]));
  return sortEintraege(vorsortiert.map((g) => g.eintrag)).map((e) => element.get(e)!);
}

/**
 * Zeilen je Block. Zu jeder Zeile lädt Prisma den Mandanten nach und übergibt dessen Schlüssel
 * als Parameter; PostgreSQL nimmt je Anweisung höchstens 65.535.
 */
const BLOCK = 5_000;

/** Alle Zeilen eines Fensters, blockweise aus dem Snapshot der Transaktion. */
async function ladeFenster(
  tx: TxClient,
  quelle: AnyKontrollbuchQuelle,
  where: unknown,
): Promise<Kandidat['row'][]> {
  const zeilen: Kandidat['row'][] = [];
  let nach: string | null = null;
  for (;;) {
    const block = await quelle.query(tx, where, { take: BLOCK, nach });
    for (const zeile of block) zeilen.push(zeile);
    if (block.length < BLOCK) return zeilen;
    nach = block.at(-1)!.id;
  }
}

/** Vollständige Kontrollsicht (CSV-Export, Tagesabschluss). */
export async function loadKontrollbuch(
  tx: TxClient,
  session: StaffSession,
  opts: KontrollbuchOptions,
): Promise<FristEintrag[]> {
  const { kontext, laeufe } = await vorbereiten(tx, session, opts);
  // Offen ohne untere Grenze ODER erledigt im Fenster — je Quelle als OR
  // ausgedrückt, da „erledigt" quellspezifisch ist.
  const zeilen = await Promise.all(
    laeufe.map(({ quelle, filter }) => ladeFenster(tx, quelle, filter.fenster)),
  );
  const kandidaten = laeufe.flatMap(({ quelle }, i) => zeilen[i]!.map((row) => ({ quelle, row })));
  const personen = await ladePersonen(tx, kandidaten, kontext.nurStaffId);
  return ordnen(abbilden(kandidaten, personen)).map((g) => g.eintrag);
}

const OHNE_HORIZONT = new Date('9999-12-31T00:00:00.000Z');

/**
 * Offene Bescheidfristen eines Mandanten (Einspruch, Klage, interner Prüftermin,
 * ungeklärte Fristlage) ohne Horizont, für die Mandatsübergabe. Den Zugriff auf
 * den Mandanten prüft der Aufrufer; Personen werden nicht aufgelöst.
 */
export async function ladeOffeneBescheidfristen(
  tx: TxClient,
  clientId: string,
): Promise<FristEintrag[]> {
  const heute = berlinTodayUtcMidnight();
  const kontext: KontrollbuchKontext = {
    heute,
    horizont: OHNE_HORIZONT,
    rueckschau: heute,
    nurOffene: true,
    nurStaffId: null,
    clientAccess: {},
    responsibleClient: undefined,
    sichtbar: (where) => withClientAccess(where, { id: { in: [clientId] } }),
  };
  const kandidaten = await Promise.all(
    BESCHEIDQUELLEN.map(async (quelle) => {
      const { fenster } = quelle.where(kontext, await quelle.vorab?.(tx, kontext));
      return (await quelle.query(tx, fenster)).map((row) => ({ quelle, row }));
    }),
  );
  return ordnen(abbilden(kandidaten.flat(), OHNE_PERSONEN))
    .map((g) => g.eintrag)
    .filter((eintrag) => !eintrag.erledigt);
}

// --- Seitenansicht ------------------------------------------------------------

export interface KontrollbuchSeitenOptionen extends KontrollbuchOptions {
  /** Angefragte Seite der offenen Einträge (1-basiert, auf die letzte Seite begrenzt). */
  seite: number;
  /** Angefragte Seite der erledigten Einträge (1-basiert, auf die letzte Seite begrenzt; Standard 1). */
  erledigtSeite?: number;
  /** Einträge je Seite, für offene und erledigte getrennt; 0 lädt nur die Zählwerte. */
  seitenGroesse: number;
  /** Zählwerte des Tagesabschlusses mitliefern, soweit der Umfang sie abdeckt. */
  tagesabschluss?: boolean;
}

/** Offene Einträge des Abschlusses, davon überfällige und solche ohne Fristdatum. */
export interface Stichtagszaehler {
  offen: number;
  ueberfaellig: number;
  ohneDatum: number;
}

export interface KontrollbuchSeite {
  /** Stichtag der Abfrage (UTC-Mitternacht des Berlin-Kalendertags). */
  heute: Date;
  /** Offene Einträge der Seite, dringlichste zuerst. */
  offen: FristEintrag[];
  /** Als erledigt abgeleitete Einträge der Seite `erledigtSeite`, neueste Fälligkeit zuerst. */
  erledigt: FristEintrag[];
  offenGesamt: number;
  /** Offene Einträge mit Fälligkeit vor dem Stichtag (gesamt, nicht nur die Seite). */
  ueberfaellig: number;
  /** Offene Einträge ohne Fristdatum (gesamt). */
  ohneDatum: number;
  /** Erledigte Einträge über alle Seiten. */
  erledigtGesamt: number;
  seite: number;
  erledigtSeite: number;
  seitenGroesse: number;
  /**
   * Zählwerte des Tagesabschlusses (offener Quellzweig bis einschließlich
   * Stichtag und ohne Fristdatum), wenn angefordert und die Seite alle Quellen ohne
   * Zuständigkeitsfilter umfasst; sonst null.
   */
  tagesabschluss: Stichtagszaehler | null;
}

/** Zählwerte der sicher offenen Zeilen (`offen`) und Umfang der übrigen Zweige. */
interface Teilergebnis extends OffeneZaehler {
  /** Sicher offene Zeilen ohne Fristdatum. */
  ohneDatum: number;
  /** Sicher erledigte Zeilen (`erledigt`) gesamt. */
  erledigtGesamt: number;
  /**
   * Vollständig geladene Zeilen, deren Zustand erst `toEintrag` entscheidet;
   * `vorbehalt` markiert die aus dem offenen Zweig (`offenVorbehalt`).
   */
  zusatz: Array<Geordnet & { vorbehalt: boolean }>;
}

/** Vorläufige Abbildung ohne Personen: genügt für Zustand, Fälligkeit und Ordnung. */
const OHNE_PERSONEN: Personen = { name: () => null, hauptbearbeiter: () => null };

async function ladeTeile(
  tx: TxClient,
  { quelle, filter }: Quelllauf,
  heute: Date,
): Promise<Teilergebnis> {
  const [offene, erledigtGesamt, vorbehalt, erledigtVorbehalt] = await Promise.all([
    quelle.zaehleOffene(tx, filter.offen, heute),
    filter.erledigt ? quelle.count(tx, filter.erledigt) : 0,
    filter.offenVorbehalt ? quelle.query(tx, filter.offenVorbehalt) : [],
    filter.erledigtVorbehalt ? quelle.query(tx, filter.erledigtVorbehalt) : [],
  ]);
  const vorlauf = (rows: readonly Kandidat['row'][], istVorbehalt: boolean) =>
    abbilden(
      rows.map((row) => ({ quelle, row })),
      OHNE_PERSONEN,
    ).map((g) => ({ ...g, vorbehalt: istVorbehalt }));
  return {
    ...offene,
    ohneDatum: quelle.ohneDatum ? offene.gesamt : 0,
    erledigtGesamt,
    zusatz: [...vorlauf(vorbehalt, true), ...vorlauf(erledigtVorbehalt, false)],
  };
}

function summe(
  teile: readonly Teilergebnis[],
  feld: 'gesamt' | 'vorStichtag' | 'bisStichtag' | 'ohneDatum' | 'erledigtGesamt',
) {
  return teile.reduce((total, teil) => total + teil[feld], 0);
}

function zaehle(
  teile: readonly Teilergebnis[],
  zusatzOffen: ReadonlyArray<Geordnet & { vorbehalt: boolean }>,
  zusatzErledigt: readonly Geordnet[],
  heute: Date,
  stichtag: boolean,
) {
  // Zusatzzeilen (nachgewiesene Einlegungen) haben immer ein Fristdatum.
  const abstand = (g: Geordnet) => (g.eintrag.faelligAm?.getTime() ?? Infinity) - heute.getTime();
  const vor = (g: Geordnet) => abstand(g) < 0;
  const bis = (g: Geordnet) => abstand(g) <= 0;
  // Der Tagesabschluss liest nur den offenen Quellzweig: Zusatzzeilen aus dem
  // Rückschau-Zweig zählen für die Seite, aber nicht für den Abschluss.
  const vorbehalt = zusatzOffen.filter((g) => g.vorbehalt);
  const ueberfaellig = summe(teile, 'vorStichtag');
  const ohneDatum = summe(teile, 'ohneDatum');
  return {
    offenGesamt: summe(teile, 'gesamt') + zusatzOffen.length,
    ueberfaellig: ueberfaellig + zusatzOffen.filter(vor).length,
    ohneDatum,
    erledigtGesamt: summe(teile, 'erledigtGesamt') + zusatzErledigt.length,
    tagesabschluss: stichtag
      ? {
          offen: summe(teile, 'bisStichtag') + vorbehalt.filter(bis).length,
          ueberfaellig: ueberfaellig + vorbehalt.filter(vor).length,
          ohneDatum,
        }
      : null,
  };
}

/**
 * Seitenansicht, offene und erledigte Einträge getrennt geblättert. Je Quelle
 * werden nur die ersten `seite × seitenGroesse` sicher offenen Zeilen nach
 * Fälligkeit (aufsteigend) und die ersten `erledigtSeite × seitenGroesse`
 * sicher erledigten Zeilen (Fälligkeit absteigend) geladen. Die kleinen
 * Vorbehalte, deren Zustand erst `toEintrag` entscheidet (verspätete bzw. laut
 * Vorabfrage fristgerechte Einlegungen), werden vollständig geladen und nach
 * ihrem abgeleiteten Zustand eingeordnet. Gesamtzahlen kommen aus einer
 * Zählung je Zweig mit demselben Filter; die offene liefert auch die Werte zum
 * Stichtag. Alle Seiten zusammen ergeben genau die
 * Einträge von `loadKontrollbuch` in derselben Reihenfolge.
 */
export async function loadKontrollbuchSeite(
  tx: TxClient,
  session: StaffSession,
  opts: KontrollbuchSeitenOptionen,
): Promise<KontrollbuchSeite> {
  const { kontext, laeufe } = await vorbereiten(tx, session, opts);
  const { heute } = kontext;
  const stichtag =
    Boolean(opts.tagesabschluss) &&
    kontext.nurStaffId === null &&
    laeufe.length === KONTROLLBUCH_QUELLEN.length;
  const teile = await Promise.all(laeufe.map((lauf) => ladeTeile(tx, lauf, heute)));
  const zusatz = teile.flatMap((teil) => teil.zusatz);
  const zusatzOffen = zusatz.filter((g) => !g.eintrag.erledigt);
  const zusatzErledigt = zusatz.filter((g) => g.eintrag.erledigt);
  const zaehler = zaehle(teile, zusatzOffen, zusatzErledigt, heute, stichtag);
  const seitenGroesse = Math.max(0, opts.seitenGroesse);
  const seite = clampListPage(opts.seite, zaehler.offenGesamt, seitenGroesse);
  const erledigtSeite = clampListPage(opts.erledigtSeite, zaehler.erledigtGesamt, seitenGroesse);
  const ergebnis = { heute, ...zaehler, seite, erledigtSeite, seitenGroesse };
  if (seitenGroesse === 0) return { ...ergebnis, offen: [], erledigt: [] };

  const bis = seite * seitenGroesse;
  const erledigtBis = erledigtSeite * seitenGroesse;
  const [sicherOffen, sicherErledigt] = await Promise.all([
    Promise.all(
      laeufe.map(({ quelle, filter }, i) =>
        teile[i]!.gesamt > 0 ? quelle.query(tx, filter.offen, { take: bis }) : [],
      ),
    ),
    Promise.all(
      laeufe.map(({ quelle, filter }, i) =>
        filter.erledigt && teile[i]!.erledigtGesamt > 0
          ? quelle.query(tx, filter.erledigt, { take: erledigtBis, absteigend: true })
          : [],
      ),
    ),
  ]);
  const vorlaeufig = (zeilen: readonly Kandidat['row'][][]) =>
    laeufe.flatMap(({ quelle }, i) =>
      abbilden(
        zeilen[i]!.map((row) => ({ quelle, row })),
        OHNE_PERSONEN,
      ),
    );
  const seitenOffen = ordnen([...vorlaeufig(sicherOffen), ...zusatzOffen]).slice(
    bis - seitenGroesse,
    bis,
  );
  const seitenErledigt = ordnen([...vorlaeufig(sicherErledigt), ...zusatzErledigt]).slice(
    erledigtBis - seitenGroesse,
    erledigtBis,
  );
  const personen = await ladePersonen(
    tx,
    [...seitenOffen, ...seitenErledigt].map((g) => g.kandidat),
    kontext.nurStaffId,
  );
  const endgueltig = (liste: readonly Geordnet[]) =>
    abbilden(
      liste.map((g) => g.kandidat),
      personen,
    ).map((g) => g.eintrag);
  return { ...ergebnis, offen: endgueltig(seitenOffen), erledigt: endgueltig(seitenErledigt) };
}
