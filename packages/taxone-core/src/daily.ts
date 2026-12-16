// =============================================================================
// Die Tagesfrage („Abendfrage").
//
// Wer seine Einheiten nicht aufschreibt, schreibt auch keine Rechnungen. taxone
// fragt deshalb einmal am Tag von sich aus: „Hatten Sie heute Einheiten?" Ein
// Tipp auf „Nein" genügt. Bei „Ja" tippt die Nutzerin an, wer da war und was es
// war; daraus entstehen Rechnungsentwürfe, je Kunde einer, der weiter wächst.
//
// Fachregel TX1-TAG-001 (docs/fachregeln.md).
// =============================================================================

import { catalogItemBlocker, catalogItemUsable } from './checks';
import { addDays, clockInGermany, type IsoDate } from './dates';
import type { CatalogItem, Customer, Settings } from './types';

export interface DailyState {
  /** Die Tagesfrage ist an. */
  enabled: boolean;
  /** Ab dieser Stunde (Uhrzeit in Deutschland) fragt taxone nach dem laufenden Tag. */
  hour: number;
  /** Beantwortete Tage: wann geantwortet wurde und wie viele Einheiten es waren. */
  answered: Record<IsoDate, { at: string; sessions: number }>;
  /**
   * Wann die Tagesfrage aus war: vom Tag des Abschaltens bis vor den Tag des
   * Wiedereinschaltens (`to` fehlt, solange sie aus ist). Nach solchen Tagen
   * fragt taxone nicht nach. Nur, was noch in die letzten sechs Tage reicht.
   */
  pauses?: { from: IsoDate; to?: IsoDate }[];
}

export const DEFAULT_DAILY: DailyState = { enabled: true, hour: 17, answered: {} };

/**
 * Ein fester Termin (Fachregel TX1-TAG-003): wer an einem Wochentag üblicherweise
 * kommt und was dann berechnet wird. Die Tagesfrage lautet an solchen Tagen
 * „War alles wie geplant?"; berechnet wird erst mit der Antwort.
 */
export interface PlanSlot {
  id: string;
  /** 1 = Montag bis 7 = Sonntag. */
  weekday: number;
  customerId: string;
  projectId?: string;
  catalogItemId: string;
  quantity: number;
}

export const MAX_PLAN_SLOTS = 60;
export const WEEKDAYS = [
  'Montag',
  'Dienstag',
  'Mittwoch',
  'Donnerstag',
  'Freitag',
  'Samstag',
  'Sonntag',
] as const;

/** Wochentag eines Datums: 1 = Montag bis 7 = Sonntag. */
export function weekdayOf(date: IsoDate): number {
  const day = new Date(`${date}T00:00:00Z`).getUTCDay();
  return day === 0 ? 7 : day;
}

/**
 * Warum die Tagesfrage nach einem festen Termin nicht fragt, in Worten; `null`,
 * wenn sie es tut. Wie bei der Antwort: Den Kunden gibt es, hat er laufende
 * Projekte, gehört der Termin zu einem davon (sonst zu keinem), und die
 * Leistung ist verwendbar.
 */
export function planSlotProblem(
  slot: Pick<PlanSlot, 'customerId' | 'projectId' | 'catalogItemId'>,
  customers: readonly Customer[],
  catalog: readonly CatalogItem[],
  settings: Settings,
): string | null {
  const customer = customers.find((entry) => entry.id === slot.customerId);
  if (!customer) return 'Kunde fehlt';
  if (customer.archived) return 'Kunde nicht mehr aktiv';
  const open = (customer.projects ?? []).filter((project) => !project.archived);
  if (slot.projectId) {
    const project = customer.projects?.find((entry) => entry.id === slot.projectId);
    if (!project) return 'Projekt fehlt';
    if (project.archived) return 'Projekt abgeschlossen';
  } else if (open.length > 0) {
    return 'Bitte neu mit Projekt eintragen';
  }
  const item = catalog.find((entry) => entry.id === slot.catalogItemId);
  if (!item) return 'Leistung fehlt';
  if (catalogItemUsable(item, settings)) return null;
  const blocker = catalogItemBlocker(item, settings);
  return blocker ? `Leistung: ${blocker}` : 'Leistung noch nicht verwendbar';
}

/**
 * Die festen Termine eines Wochentags, nach denen die Tagesfrage fragt
 * (TX1-TAG-003). Startseite und Seite „Heute" zählen damit dieselben.
 */
export function usablePlanSlots(
  plan: readonly PlanSlot[],
  weekday: number,
  customers: readonly Customer[],
  catalog: readonly CatalogItem[],
  settings: Settings,
): PlanSlot[] {
  return plan.filter(
    (slot) =>
      slot.weekday === weekday && planSlotProblem(slot, customers, catalog, settings) === null,
  );
}

/** So viele Tage zurück fragt taxone nach und nimmt es Antworten an. */
export const DAILY_BACK_DAYS = 6;
/** So viele beantwortete Tage merkt sich taxone. */
export const DAILY_KEEP_DAYS = 62;
/** Später am Abend schickt taxone keine Mitteilung mehr. */
export const DAILY_PUSH_UNTIL_HOUR = 22;

/** Ob die Tagesfrage an diesem Tag aus war. */
const pausedOn = (state: DailyState, day: IsoDate): boolean =>
  (state.pauses ?? []).some((pause) => day >= pause.from && (!pause.to || day < pause.to));

/**
 * Tage, zu denen eine Antwort fehlt, der älteste zuerst. Zurückliegende Tage
 * zählen erst ab dem ersten beantworteten Tag: Niemand soll am ersten Abend
 * sechs Fragen vorfinden. Aus demselben Grund zählen Tage nicht, an denen die
 * Tagesfrage aus war. Der laufende Tag zählt ab der eingestellten Stunde.
 */
export function dailyOpenDays(state: DailyState, today: IsoDate, hour: number): IsoDate[] {
  if (!state.enabled) return [];
  const first = Object.keys(state.answered).sort()[0];
  const open: IsoDate[] = [];
  if (first) {
    for (let back = DAILY_BACK_DAYS; back >= 1; back -= 1) {
      const day = addDays(today, -back);
      if (day > first && !state.answered[day] && !pausedOn(state, day)) open.push(day);
    }
  }
  if (hour >= state.hour && !state.answered[today]) open.push(today);
  return open;
}

/**
 * Die Tagesfrage an- oder abschalten und die Stunde wählen. Beim Abschalten
 * beginnt eine Pause, beim Wiedereinschalten endet sie: Nach den Tagen
 * dazwischen fragt taxone dann nicht. Wer nur die Stunde ändert, ändert an
 * den offenen Tagen nichts. Ein Stand, der schon vor dieser Regel aus war,
 * fragt nach dem Wiedereinschalten keinen zurückliegenden Tag mehr nach.
 */
export function withDailySettings(
  state: DailyState,
  enabled: boolean,
  hour: number,
  today: IsoDate,
): DailyState {
  const window = addDays(today, -DAILY_BACK_DAYS);
  const recent = (state.pauses ?? []).filter((pause) => !pause.to || pause.to > window);
  let pauses = recent;
  if (state.enabled && !enabled) pauses = [...recent, { from: today }];
  if (!state.enabled && enabled) {
    const running = recent.some((pause) => !pause.to);
    pauses = running
      ? recent.map((pause) => (pause.to ? pause : { ...pause, to: today }))
      : [...recent, { from: window, to: today }];
  }
  const { pauses: _old, ...rest } = state;
  return { ...rest, enabled, hour, ...(pauses.length > 0 ? { pauses } : {}) };
}

/**
 * Der Tag, nach dem taxone jetzt fragt (Startseite): der älteste ohne Antwort,
 * sonst `null`. Ohne verwendbare Leistung im Katalog fragt es nicht: Antworten
 * ließe sich dann nur mit „Nein", und das wäre für einen Tag mit Einheiten
 * falsch vermerkt. `usable` ist die Zahl der verwendbaren Leistungen.
 */
export function dailyAskDay(
  state: DailyState,
  today: IsoDate,
  hour: number,
  usable: number,
): IsoDate | null {
  return usable > 0 ? (dailyOpenDays(state, today, hour)[0] ?? null) : null;
}

/** Was es bei einem Kunden an einem Tag war: Leistung und Menge. */
export interface DailyChoice {
  catalogItemId: string;
  quantity: number;
}

/**
 * Vorbelegung für „Nein, es war anders" (TX1-TAG-003): je Kunde oder Projekt
 * (`key` wie in der Tagesfrage) alle festen Termine des Tages, in ihrer
 * Reihenfolge. Hat ein Kunde zwei Termine, stehen beide da; keiner fällt still
 * weg. Dieselbe Leistung zweimal zählt als eine, mit beiden Mengen zusammen.
 */
export function plannedChoices(
  planned: readonly { key: string; catalogItemId: string; quantity: number }[],
): Record<string, DailyChoice[]> {
  const choices: Record<string, DailyChoice[]> = {};
  for (const slot of planned) {
    const list = (choices[slot.key] ??= []);
    const same = list.find((choice) => choice.catalogItemId === slot.catalogItemId);
    if (same) same.quantity += slot.quantity;
    else list.push({ catalogItemId: slot.catalogItemId, quantity: slot.quantity });
  }
  return choices;
}

/**
 * Ob jetzt die Mitteilung fällig ist: einmal am Tag, ab der eingestellten
 * Stunde, nicht mehr spät am Abend und nur, solange die Antwort fehlt.
 */
export function dailyPushDue(
  state: DailyState,
  today: IsoDate,
  hour: number,
  lastSent: IsoDate | null,
): boolean {
  return (
    state.enabled &&
    hour >= state.hour &&
    hour < DAILY_PUSH_UNTIL_HOUR &&
    !state.answered[today] &&
    lastSent !== today
  );
}

/**
 * Was die Mitteilung fragt (TX1-TAG-002): dasselbe wie die Seite „Heute" nach
 * dem Tippen. Stehen für heute feste Termine an, nach denen die Tagesfrage
 * fragt (`DailyCheck.planned`, TX1-TAG-003), ist es „War heute alles wie
 * geplant?". Ohne Namen und Zahlen.
 */
export function dailyPushBody(planned: number): string {
  return planned > 0
    ? 'War heute alles wie geplant? Ein Tipp genügt.'
    : 'Hatten Sie heute Einheiten? Ein Tipp genügt.';
}

/**
 * Wie lange die Mitteilungsdienste die Mitteilung zustellen dürfen, in
 * Sekunden: bis 22 Uhr in Deutschland (`DAILY_PUSH_UNTIL_HOUR`), mindestens
 * eine Minute. Ein Handy, das erst nachts wieder Netz hat, zeigt sie dann
 * nicht mehr; nach Mitternacht wäre „heute" schon der falsche Tag.
 */
export function dailyPushTtl(now: Date = new Date()): number {
  const clock = clockInGermany(now);
  const left =
    DAILY_PUSH_UNTIL_HOUR * 3600 - (clock.hour * 3600 + clock.minute * 60 + clock.second);
  return Math.max(left, 60);
}

/** Nur die jüngsten Tage behalten. */
export function pruneDaily(answered: DailyState['answered']): DailyState['answered'] {
  const days = Object.keys(answered).sort().slice(-DAILY_KEEP_DAYS);
  return Object.fromEntries(days.map((day) => [day, answered[day]!]));
}
