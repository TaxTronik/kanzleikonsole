// =============================================================================
// Statusmodelle (Fachkonzept Abschnitt 9). „Fällig" und „Überfällig" werden
// aus Datum und gespeichertem Status abgeleitet, nicht gespeichert — dadurch
// stimmen sie auch für jeden Stichtag.
// =============================================================================

import type { BetriebsStand } from './bewertung';
import type { Turnus } from './frequenz';
import { nachTag } from './kalender';
import {
  abschlussDerFassung,
  nachkontrolleLage,
  type MassnahmeZurNachkontrolle,
  type NachkontrolleZeile,
} from './nachkontrolle';
import { addTage, perioden } from './perioden';

/** Gespeicherter Status einer Kontrolldurchführung. */
export type DurchfuehrungStatus =
  | 'GEPLANT'
  | 'IN_DURCHFUEHRUNG'
  | 'ZUR_GEGENZEICHNUNG'
  | 'ZURUECKGEWIESEN'
  | 'OHNE_BEFUND'
  | 'MIT_BEFUND'
  | 'ENTFALLEN';

/** Angezeigter Status (inkl. abgeleiteter Zustände). */
export type AnzeigeStatus =
  | 'GEPLANT'
  | 'FAELLIG'
  | 'IN_DURCHFUEHRUNG'
  | 'ZUR_GEGENZEICHNUNG'
  | 'ZURUECKGEWIESEN'
  | 'OHNE_BEFUND'
  | 'MIT_BEFUND'
  | 'UEBERFAELLIG'
  | 'ENTFALLEN';

export const ANZEIGE_LABEL: Record<AnzeigeStatus, string> = {
  GEPLANT: 'Geplant',
  FAELLIG: 'Fällig',
  IN_DURCHFUEHRUNG: 'In Durchführung',
  ZUR_GEGENZEICHNUNG: 'Zur Gegenzeichnung',
  ZURUECKGEWIESEN: 'Zurückgewiesen',
  OHNE_BEFUND: 'abgeschlossen – ohne Befund',
  MIT_BEFUND: 'abgeschlossen – mit Befund',
  UEBERFAELLIG: 'Überfällig',
  ENTFALLEN: 'Entfallen',
};

export const ANZEIGE_BADGE: Record<AnzeigeStatus, string> = {
  GEPLANT: 'badge-gray',
  FAELLIG: 'badge-brand',
  IN_DURCHFUEHRUNG: 'badge-brand',
  ZUR_GEGENZEICHNUNG: 'badge-purple',
  ZURUECKGEWIESEN: 'badge-yellow',
  OHNE_BEFUND: 'badge-green',
  MIT_BEFUND: 'badge-yellow',
  UEBERFAELLIG: 'badge-red',
  ENTFALLEN: 'badge-gray',
};

export interface DurchfuehrungZeit {
  status: DurchfuehrungStatus;
  periodeBis: Date;
  faelligAm: Date;
  begonnenAm?: Date | null;
  /** Letzte Einreichung (eine erneute Einreichung überschreibt sie). */
  eingereichtAm?: Date | null;
  /**
   * Letzte Zurückweisung; bleibt nach erneuter Einreichung stehen. `null` bei
   * Durchführungen ohne Zurückweisung und bei Zurückweisungen, die vor der
   * Spalte entstanden sind (dann gilt die Zurückweisung ab `eingereichtAm`).
   */
  zurueckgewiesenAm: Date | null;
  /**
   * Zeitpunkte einer früheren Prüfrunde aus dem Audit: `status` nennt dann nicht, welcher
   * der beiden Schritte der letzte war.
   */
  frueherePruefrunde?: boolean;
  abgeschlossenAm?: Date | null;
  entfallenAm?: Date | null;
}

const OFFEN: readonly DurchfuehrungStatus[] = ['GEPLANT', 'IN_DURCHFUEHRUNG', 'ZURUECKGEWIESEN'];

/**
 * Status, wie er zum Stichtag `stand` galt. Für den aktuellen Stand ist
 * `stand` = heute. Zustände gelten ab dem Kalendertag (Europe/Berlin) ihres
 * Zeitstempels (`kalendertagVon`).
 *
 * Gespeichert sind nur die letzte Einreichung und die letzte Zurückweisung. Liegen beide
 * bis zum Stichtag, nennt der gespeicherte Status den letzten Schritt – nie die Uhrzeit:
 * Am festen Tag der Demo läuft sie über Mitternacht zurück. Für Stichtage in früheren
 * Prüfrunden setzt der Dienst deren Zeitpunkte aus dem Audit ein (`pruefrundeZumStand`,
 * kern/rueckrechnung-durchfuehrung.ts); nur dort zählt der spätere der beiden Schritte.
 */
export function statusAm(d: DurchfuehrungZeit, stand: Date): AnzeigeStatus {
  const vor = (x: Date | null | undefined) => x != null && !nachTag(x, stand);
  if ((d.status === 'OHNE_BEFUND' || d.status === 'MIT_BEFUND') && vor(d.abgeschlossenAm)) {
    return d.status;
  }
  if (d.status === 'ENTFALLEN' && vor(d.entfallenAm)) return 'ENTFALLEN';
  if (d.status !== 'GEPLANT' && d.status !== 'IN_DURCHFUEHRUNG') {
    // Altbestand ohne Zeitpunkt der Zurückweisung: zurückgewiesen ab der Einreichung. Eine
    // eingereichte Durchführung entfällt nur nach einer Zurückweisung.
    const zurueckZuletzt = d.status === 'ZURUECKGEWIESEN' || d.status === 'ENTFALLEN';
    const zurueckAm = d.zurueckgewiesenAm ?? (zurueckZuletzt ? d.eingereichtAm : null);
    const eingereicht = vor(d.eingereichtAm);
    const erneutEingereicht =
      eingereicht && (d.frueherePruefrunde ? d.eingereichtAm! > zurueckAm! : !zurueckZuletzt);
    if (vor(zurueckAm) && !erneutEingereicht)
      return nachTag(stand, d.faelligAm) ? 'UEBERFAELLIG' : 'ZURUECKGEWIESEN';
    if (eingereicht) return 'ZUR_GEGENZEICHNUNG';
  }
  if (nachTag(stand, d.faelligAm)) return 'UEBERFAELLIG';
  const begonnen = vor(d.begonnenAm) && d.status !== 'GEPLANT';
  if (begonnen) return 'IN_DURCHFUEHRUNG';
  return nachTag(d.periodeBis, stand) ? 'GEPLANT' : 'FAELLIG';
}

export function istOffen(s: AnzeigeStatus): boolean {
  return (
    s === 'FAELLIG' || s === 'IN_DURCHFUEHRUNG' || s === 'ZURUECKGEWIESEN' || s === 'UEBERFAELLIG'
  );
}

export function istAbgeschlossen(s: AnzeigeStatus): boolean {
  return s === 'OHNE_BEFUND' || s === 'MIT_BEFUND';
}

/** Durchführung mit den Feldern, die ihre Stellung im Betriebsstand festlegen. */
export interface DurchfuehrungImBetrieb extends DurchfuehrungZeit {
  id: string;
  periodeVon: Date;
  /** Durchführung, die dieser Nachtrag korrigiert (AGENTS.md Regel 3), sonst `null`. */
  nachtragZuId: string | null;
  /** Zeitpunkt der Anlage. */
  angelegtAm: Date;
  /** Zusatz- oder Nachkontrolle; bei einem Nachtrag zählt die Einordnung seines Originals. */
  ausserplanmaessig: boolean;
  gegengezeichnetVon: string | null;
  /**
   * Je nicht verworfener Feststellung aus dieser Durchführung: ihre Nachkontrolle
   * (Durchführungs-ID, `null` ohne) und ihre Maßnahmen, beides zum Stichtag.
   */
  nachkontrollen: readonly {
    id: string | null;
    massnahmen: readonly MassnahmeZurNachkontrolle[];
  }[];
  /** IDs aller je zu ihren Feststellungen angelegten Nachkontrollen (auch ersetzter und verworfener). */
  eigeneNachkontrollen: readonly string[];
}

/**
 * Durchführung samt ihren Nachträgen: Es gilt die zuletzt abgeschlossene oder eine
 * überfällige Korrektur (Nachtrag vor Original, auch Nachträge zu Nachträgen;
 * Reihenfolge wie `nachkontrolleLage`).
 */
interface Vorgang {
  original: DurchfuehrungImBetrieb;
  massgeblich: DurchfuehrungImBetrieb;
  status: 'OHNE_BEFUND' | 'MIT_BEFUND' | 'UEBERFAELLIG';
  /** Original und alle Nachträge, auch offene. */
  fassungen: readonly DurchfuehrungImBetrieb[];
}

const nachId = (a: { id: string }, b: { id: string }) => (a.id < b.id ? 1 : a.id > b.id ? -1 : 0);

/**
 * Abgeschlossene und überfällige Vorgänge zum Stichtag, jüngste zuerst: späteste
 * Periode, dann zuletzt angelegt, zuletzt die ID – unabhängig von der
 * Reihenfolge der Eingabe.
 */
function vorgaenge(durchfuehrungen: readonly DurchfuehrungImBetrieb[], stand: Date): Vorgang[] {
  const jeId = new Map(durchfuehrungen.map((d) => [d.id, d]));
  /** Original und Zahl der Nachtragsstufen (begrenzt, falls Daten einen Kreis bilden). */
  const herkunft = (d: DurchfuehrungImBetrieb) => {
    let original = d;
    let stufe = 0;
    for (; original.nachtragZuId && stufe < jeId.size; stufe++) {
      const vorgaenger = jeId.get(original.nachtragZuId);
      if (!vorgaenger) break;
      original = vorgaenger;
    }
    return { original, stufe };
  };
  const jeOriginal = new Map<string, Vorgang & { stufe: number }>();
  const fassungenJe = new Map<string, DurchfuehrungImBetrieb[]>();
  for (const d of durchfuehrungen) {
    const { original, stufe } = herkunft(d);
    const fassungen = fassungenJe.get(original.id) ?? [];
    fassungenJe.set(original.id, fassungen);
    fassungen.push(d);
    const status = statusAm(d, stand);
    if (status !== 'OHNE_BEFUND' && status !== 'MIT_BEFUND' && status !== 'UEBERFAELLIG') continue;
    const bisher = jeOriginal.get(original.id);
    const spaeter =
      !bisher ||
      (abschlussDerFassung(d, jeId) - abschlussDerFassung(bisher.massgeblich, jeId) ||
        stufe - bisher.stufe ||
        d.angelegtAm.getTime() - bisher.massgeblich.angelegtAm.getTime() ||
        nachId(bisher.massgeblich, d)) > 0;
    if (spaeter)
      jeOriginal.set(original.id, { original, massgeblich: d, status, fassungen, stufe });
  }
  return [...jeOriginal.values()].sort(
    (a, b) =>
      b.original.periodeVon.getTime() - a.original.periodeVon.getTime() ||
      b.original.angelegtAm.getTime() - a.original.angelegtAm.getTime() ||
      nachId(a.original, b.original),
  );
}

/**
 * Betriebsstand einer Kontrolle für Netto (Betrieb). Maßgeblich ist die jüngste
 * planmäßige Durchführung (samt Nachträgen), die abgeschlossen oder überfällig
 * ist; eingereichte, noch nicht fällige werden übersprungen.
 *
 * Außerplanmäßige Durchführungen verbessern den Stand mit Turnus nie: Eine
 * Nachkontrolle hebt nur den Befund der Durchführung auf, zu deren Feststellung sie
 * gehört, und nur, solange sie auch das Schließen der Feststellung erlaubt
 * (`nachkontrolleLage`: ohne Befund, gegengezeichnet, kein offener Nachtrag, nicht
 * durch spätere Maßnahmen überholt). Eine Zusatzkontrolle mit Befund oder in Verzug
 * verschlechtert ihn, bis sie selbst nachkontrolliert ist oder eine planmäßige
 * Durchführung, deren Periode ihren Tag erreicht, danach ohne Befund
 * abgeschlossen wurde.
 *
 * Ohne Turnus (nur ereignisbezogen, auch nach einem Wechsel vom Turnus) zählt die
 * jüngste Prüfung, planmäßig oder nicht: Ein Befund oder Verzug gilt, bis eine
 * Prüfung ohne Befund über einen mindestens ebenso späten Tag danach abgeschlossen
 * wurde. Ein später festgestellter Befund (auch aus einem Nachtrag) oder
 * eingetretener Verzug bleibt also sichtbar; ein Nachtrag ohne Befund berichtigt nur
 * und prüft nicht neu. Eine Nachkontrolle löst den Befund, zu dem sie gehört, nur nach
 * `nachkontrolleLage` ab. Ist die letzte planmäßige überfällig, bleibt es dabei, bis
 * sie erledigt ist.
 *
 * Mit Turnus, aber ohne Plan (etwa nach dem Ende des Wirksamkeitszeitraums
 * aufgenommen), fehlt die planmäßige Durchführung: Der Stand bleibt `KEINE`, bis
 * eine geplant und abgeschlossen ist; Befund und Verzug einer Zusatzkontrolle
 * zählen trotzdem.
 *
 * Ist der Turnus verstrichen, ohne dass eine weitere Durchführung geplant war
 * (`plan.verstrichen`, aus `turnusVerstrichenSeit`), trägt das frühere
 * Ergebnis ohne Befund nicht mehr: `KEINE`.
 *
 * `plan.turnus` ist der zum Stichtag geltende Turnus der Kontrolle.
 * `alle` sind die Durchführungen, unter denen Nachkontrollen gesucht werden
 * (eine Nachkontrolle kann an einer anderen Kontrolle liegen).
 */
export function betriebsStand(
  eigene: readonly DurchfuehrungImBetrieb[],
  stand: Date,
  plan: { turnus: Turnus; verstrichen: boolean },
  alle: readonly DurchfuehrungImBetrieb[] = eigene,
): BetriebsStand {
  const ergebnis = ausDurchfuehrungen(eigene, stand, plan.turnus, alle);
  return ergebnis === 'OK' && plan.verstrichen ? 'KEINE' : ergebnis;
}

/**
 * Fälligkeit der ersten Durchführung, die nach der letzten planmäßigen Periode
 * anstünde, aber nicht geplant ist – etwa nach dem Ende des
 * Wirksamkeitszeitraums. `null`, solange sie nicht überfällig wäre, ohne Turnus
 * und ohne planmäßige Durchführung (es gibt keinen Beginn, von dem aus sie
 * anstünde; `betriebsStand` rechnet dann ohne Abschlag).
 */
export function turnusVerstrichenSeit(
  planmaessig: readonly { periodeBis: Date }[],
  plan: { turnus: Turnus; faelligNachTagen: number },
  stand: Date,
): Date | null {
  if (planmaessig.length === 0) return null;
  const letzte = new Date(Math.max(...planmaessig.map((d) => d.periodeBis.getTime())));
  const naechste = perioden(plan.turnus, addTage(letzte, 1), stand)[0];
  if (!naechste) return null;
  const faellig = addTage(naechste.bis, plan.faelligNachTagen);
  return nachTag(stand, faellig) ? faellig : null;
}

function ausDurchfuehrungen(
  eigene: readonly DurchfuehrungImBetrieb[],
  stand: Date,
  turnus: Turnus,
  alle: readonly DurchfuehrungImBetrieb[],
): BetriebsStand {
  let zeilen: Map<string, NachkontrolleZeile> | null = null;
  const nachkontrolliert = (n: DurchfuehrungImBetrieb['nachkontrollen'][number]) => {
    if (n.id === null) return false;
    zeilen ??= new Map(
      alle.map((d) => [
        d.id,
        {
          id: d.id,
          nachtragZuId: d.nachtragZuId,
          status: statusAm(d, stand),
          gegengezeichnetVon: d.gegengezeichnetVon,
          eingereichtAm: d.eingereichtAm ?? null,
          abgeschlossenAm: d.abgeschlossenAm ?? null,
          angelegtAm: d.angelegtAm,
        },
      ]),
    );
    const nk = zeilen.get(n.id);
    return !!nk && nachkontrolleLage(nk, [...zeilen.values()], n.massnahmen).ohneBefund;
  };
  const zustand = (v: Vorgang): BetriebsStand => {
    if (v.status === 'OHNE_BEFUND') return 'OK';
    if (v.status === 'UEBERFAELLIG') return 'UEBERFAELLIG';
    const nk = v.massgeblich.nachkontrollen;
    return nk.length > 0 && nk.every(nachkontrolliert) ? 'OK' : 'MIT_BEFUND';
  };

  const liste = vorgaenge(eigene, stand);
  const ohneTurnus = turnus === 'KEIN';
  /** Zeitpunkt, ab dem der Zustand des Vorgangs feststand. */
  const seit = (v: Vorgang) =>
    (v.status === 'UEBERFAELLIG'
      ? v.massgeblich.faelligAm
      : (v.massgeblich.abgeschlossenAm ?? v.massgeblich.faelligAm)
    ).getTime();
  const nachkontrolleZu = (z: Vorgang, v: Vorgang) =>
    z.fassungen.some((d) => d.eigeneNachkontrollen.includes(v.original.id));
  /** Wurde `v` (ohne Befund) abgeschlossen, nachdem der Zustand von `z` feststand? */
  const danach = (v: Vorgang, z: Vorgang) => {
    if (!ohneTurnus) return seit(v) >= seit(z);
    const geprueft = v.original.abgeschlossenAm ?? v.massgeblich.faelligAm;
    // In Verzug ist `z` erst nach dem Tag der Fälligkeit (`statusAm`).
    return z.status === 'UEBERFAELLIG'
      ? nachTag(geprueft, z.massgeblich.faelligAm)
      : geprueft.getTime() >= seit(z);
  };
  const ueberholt = (z: Vorgang) =>
    liste.some(
      (v) =>
        (!v.original.ausserplanmaessig || (ohneTurnus && !nachkontrolleZu(z, v))) &&
        v.status === 'OHNE_BEFUND' &&
        v.original.periodeBis.getTime() >= z.original.periodeBis.getTime() &&
        danach(v, z),
    );

  const planmaessig = liste.find((v) => !v.original.ausserplanmaessig);
  const ergebnis = planmaessig ? zustand(planmaessig) : 'KEINE';
  if (ergebnis === 'UEBERFAELLIG' || (ergebnis === 'MIT_BEFUND' && !ohneTurnus)) return ergebnis;
  const offen = liste.find(
    (v) => (ohneTurnus || v.original.ausserplanmaessig) && zustand(v) !== 'OK' && !ueberholt(v),
  );
  if (offen) return zustand(offen);
  return ohneTurnus && liste.length > 0 ? 'OK' : ergebnis;
}

export { OFFEN as OFFENE_GESPEICHERTE_STATUS };

// ----------------------------------------------------------------------------
// Feststellung
// ----------------------------------------------------------------------------

export type FeststellungStatus =
  | 'ERFASST'
  | 'IN_WUERDIGUNG'
  | 'MASSNAHMEN_OFFEN'
  | 'NACHKONTROLLE'
  | 'GESCHLOSSEN'
  | 'VERWORFEN';

export const FESTSTELLUNG_STATUS_LABEL: Record<FeststellungStatus, string> = {
  ERFASST: 'Erfasst',
  IN_WUERDIGUNG: 'In Würdigung',
  MASSNAHMEN_OFFEN: 'Maßnahmen offen',
  NACHKONTROLLE: 'Nachkontrolle',
  GESCHLOSSEN: 'Geschlossen',
  VERWORFEN: 'Verworfen',
};

export const FESTSTELLUNG_SCHRITTE: readonly FeststellungStatus[] = [
  'ERFASST',
  'IN_WUERDIGUNG',
  'MASSNAHMEN_OFFEN',
  'NACHKONTROLLE',
  'GESCHLOSSEN',
];

export type FeststellungQuelle =
  | 'KONTROLLE'
  | 'EREIGNIS'
  | 'STICHPROBE'
  | 'HINWEIS'
  | 'AUSSENPRUEFUNG';
export const QUELLE_LABEL: Record<FeststellungQuelle, string> = {
  KONTROLLE: 'Kontrolle',
  EREIGNIS: 'Ereignis',
  STICHPROBE: 'Stichprobe',
  HINWEIS: 'Hinweis',
  AUSSENPRUEFUNG: 'Außenprüfung',
};

export type FeststellungKlasse =
  | 'DESIGNMANGEL'
  | 'DURCHFUEHRUNGSMANGEL'
  | 'STEUERLICHER_FEHLER'
  | 'HINWEIS';
export const FESTSTELLUNG_KLASSE_LABEL: Record<FeststellungKlasse, string> = {
  DESIGNMANGEL: 'Designmangel',
  DURCHFUEHRUNGSMANGEL: 'Durchführungsmangel',
  STEUERLICHER_FEHLER: 'steuerlicher Fehler',
  HINWEIS: 'Hinweis',
};

export type Auswirkung = 'JA' | 'NEIN' | 'UNKLAR';
export const AUSWIRKUNG_LABEL: Record<Auswirkung, string> = {
  JA: 'ja',
  NEIN: 'nein',
  UNKLAR: 'unklar',
};
export const AUSWIRKUNG_BADGE: Record<Auswirkung, string> = {
  JA: 'badge-red',
  NEIN: 'badge-gray',
  UNKLAR: 'badge-yellow',
};

/** Vier gleichrangige §-153-Optionen ohne Vorauswahl. */
export type Paragraph153Entscheidung =
  | 'BERICHTIGUNG'
  | 'KEINE_PFLICHT'
  | 'WEITERE_KLAERUNG'
  | 'UEBERGABE';
export const P153_LABEL: Record<Paragraph153Entscheidung, string> = {
  BERICHTIGUNG: 'Berichtigung erforderlich',
  KEINE_PFLICHT: 'Keine Berichtigungspflicht',
  WEITERE_KLAERUNG: 'Weitere Klärung bis …',
  UEBERGABE: 'Übergabe an spezialisierte Beratung',
};

export function p153Erforderlich(a: Auswirkung): boolean {
  return a === 'JA' || a === 'UNKLAR';
}

/** Eine Entscheidung „weitere Klärung" ist nicht abschließend und erlaubt eine Folgeentscheidung. */
export function p153Abschliessend(e: string | null | undefined): boolean {
  return e != null && e !== 'WEITERE_KLAERUNG';
}

/**
 * §-153-Würdigung offen zum Stichtag `ende`: Steuerwirkung nicht
 * ausgeschlossen, nicht verworfen und bis zum Stichtag keine abschließende
 * Entscheidung („weitere Klärung" lässt sie offen). Eine abschließende
 * Entscheidung ist endgültig; liegt sie nach dem Stichtag, war die Würdigung
 * zum Stichtag offen. Einzige Regel für Listen, Kontext, Länder-Monitor und
 * Arbeitskorb (wie `naechsterFeststellungsschritt`).
 */
export function p153Offen(
  f: {
    auswirkung: Auswirkung;
    status: FeststellungStatus;
    p153Entscheidung: string | null;
    p153EntschiedenAm: Date | null;
  },
  ende: Date,
): boolean {
  if (!p153Erforderlich(f.auswirkung) || f.status === 'VERWORFEN') return false;
  const abschliessend =
    p153Abschliessend(f.p153Entscheidung) &&
    f.p153EntschiedenAm != null &&
    f.p153EntschiedenAm.getTime() <= ende.getTime();
  return !abschliessend;
}

export interface FeststellungFakten {
  status: FeststellungStatus;
  auswirkung: Auswirkung;
  p153Entschieden: boolean;
  massnahmen: number;
  massnahmenOffen: number;
  /** Aus `nachkontrolleLage`: ohne Befund, gegengezeichnet und nicht überholt. */
  nachkontrolleOhneBefund: boolean;
  /** Aus `nachkontrolleLage`: nennt den Grund der Sperre genauer. */
  nachkontrolleUeberholt?: boolean;
}

/** Nächster zulässiger Status und, falls blockiert, der Grund. */
export function naechsterFeststellungsschritt(f: FeststellungFakten): {
  ziel: FeststellungStatus | null;
  blockiert: string | null;
} {
  switch (f.status) {
    case 'ERFASST':
      return { ziel: 'IN_WUERDIGUNG', blockiert: null };
    case 'IN_WUERDIGUNG':
      if (p153Erforderlich(f.auswirkung) && !f.p153Entschieden) {
        return {
          ziel: 'MASSNAHMEN_OFFEN',
          blockiert: '§-153-Würdigung durch Berufsträger steht aus',
        };
      }
      if (f.massnahmen === 0)
        return { ziel: 'MASSNAHMEN_OFFEN', blockiert: 'mindestens eine Maßnahme anlegen' };
      return { ziel: 'MASSNAHMEN_OFFEN', blockiert: null };
    case 'MASSNAHMEN_OFFEN':
      if (f.massnahmenOffen > 0)
        return { ziel: 'NACHKONTROLLE', blockiert: 'offene Maßnahmen erledigen' };
      return { ziel: 'NACHKONTROLLE', blockiert: null };
    case 'NACHKONTROLLE':
      if (!f.nachkontrolleOhneBefund) {
        return {
          ziel: 'GESCHLOSSEN',
          blockiert: f.nachkontrolleUeberholt
            ? 'erneute Nachkontrolle fehlt (nach der letzten Nachkontrolle wurde eine Maßnahme angelegt oder erledigt)'
            : 'Nachkontrolle ohne Befund und gegengezeichnet fehlt',
        };
      }
      return { ziel: 'GESCHLOSSEN', blockiert: null };
    default:
      return { ziel: null, blockiert: null };
  }
}

// ----------------------------------------------------------------------------
// Ereignis
// ----------------------------------------------------------------------------

export type EreignisStatus = 'NEU' | 'IN_TRIAGE' | 'ERLEDIGT' | 'VERWORFEN';
export const EREIGNIS_STATUS_LABEL: Record<EreignisStatus, string> = {
  NEU: 'neu',
  IN_TRIAGE: 'in Triage',
  ERLEDIGT: 'erledigt',
  VERWORFEN: 'verworfen',
};
export const EREIGNIS_STATUS_BADGE: Record<EreignisStatus, string> = {
  NEU: 'badge-brand',
  IN_TRIAGE: 'badge-yellow',
  ERLEDIGT: 'badge-green',
  VERWORFEN: 'badge-gray',
};

export type EreignisQuelle = 'PORTAL' | 'KONTROLLE' | 'STAMMDATEN' | 'RSS' | 'MANUELL';
export const EREIGNIS_QUELLE_LABEL: Record<EreignisQuelle, string> = {
  PORTAL: 'Portal',
  KONTROLLE: 'Kontrolle',
  STAMMDATEN: 'Stammdaten',
  RSS: 'RSS',
  MANUELL: 'manuell',
};

export type FolgeStatus = 'VORGESCHLAGEN' | 'ANGELEGT' | 'ERLEDIGT' | 'VERWORFEN';

/** Ein Ereignis ist erst erledigt, wenn jede Folge erledigt oder verworfen ist. */
export function ereignisErledigt(folgen: readonly { status: FolgeStatus }[]): boolean {
  return (
    folgen.length > 0 && folgen.every((f) => f.status === 'ERLEDIGT' || f.status === 'VERWORFEN')
  );
}
