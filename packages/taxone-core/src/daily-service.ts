// Anwendungsfälle der Tagesfrage. Teil des Service aus ./service.ts.
//
// Aus einer Antwort entstehen Entwürfe, nie ausgestellte Rechnungen: Ausstellen
// bleibt ein eigener Schritt der Nutzerin. Verwendet werden nur Leistungen, die
// im Katalog verwendbar sind; das Steuerliche bleibt damit bei der betreuenden
// Stelle.

import { z } from 'zod';
import { catalogItemBlocker, catalogItemUsable, projectHours } from './checks';
import {
  DAILY_BACK_DAYS,
  MAX_PLAN_SLOTS,
  WEEKDAYS,
  dailyOpenDays,
  planSlotProblem,
  pruneDaily,
  usablePlanSlots,
  weekdayOf,
  withDailySettings,
  type PlanSlot,
  type DailyState,
} from './daily';
import { addDays, fmtDate, isIsoDate, type IsoDate } from './dates';
import { draftLineInput } from './editor-lines';
import { TaxoneError } from './errors';
import { normalizeQuantity, type Cents } from './money';
import { LIST_PAGE } from './pages';
import type { DraftInput } from './service';
import { customersOf } from './reads';
import type { Store, StoreTx } from './store';
import { computeTotals } from './tax';
import type { BusinessUnit, Customer, Document, PriceMode, Settings, UnitCode } from './types';
import { newId, parse } from './util';

const isoDate = z.string().refine(isIsoDate, 'Bitte ein gültiges Datum angeben.');

const answerSchema = z.object({
  date: isoDate,
  /** Leer heißt: An diesem Tag gab es nichts. */
  sessions: z
    .array(
      z.object({
        customerId: z.string().min(1),
        /** Bei einem Kunden mit Projekten: das Projekt, um das es ging. */
        projectId: z.string().min(1).optional(),
        catalogItemId: z.string().min(1),
        // Erst auf drei Nachkommastellen bringen, dann prüfen: Sonst würde aus 0,0004 die Menge 0.
        quantity: z
          .number()
          .transform(normalizeQuantity)
          .pipe(z.number().positive('Bitte eine Menge über null angeben.').max(1000)),
      }),
    )
    .max(30, 'Das sind zu viele Einheiten auf einmal.'),
  /**
   * Wie die Seite den Tag kannte: `DailyCheck.answered.at` beim Laden, `null`
   * für einen offenen Tag. Ist inzwischen etwas anderes notiert (etwa auf einem
   * anderen Gerät), schreibt taxone nichts und meldet den Stand zurück
   * (`DailyResult.already`). Ohne Angabe wird nicht verglichen.
   */
  seen: z.string().max(40).nullable().optional(),
});
export type DailyAnswerInput = z.input<typeof answerSchema>;

/** So viele Positionen hat ein Entwurf höchstens (wie beim Speichern eines Belegs). */
const MAX_DRAFT_LINES = 200;
/** So lang darf der Text einer Position sein (wie beim Speichern eines Belegs). */
const MAX_LINE_TEXT = 1000;

const settingsSchema = z.object({
  enabled: z.boolean(),
  hour: z.number().int().min(6).max(21),
});
export type DailySettingsInput = z.input<typeof settingsSchema>;

export interface DailyCustomer {
  /** Eindeutig je Zeile: der Kunde oder, bei Kunden mit Projekten, das einzelne Projekt. */
  key: string;
  id: string;
  /** Name des Kunden oder Bezeichnung des Projekts. */
  name: string;
  projectId?: string;
  /** Bei einem Projekt: der Kunde, der bezahlt. */
  payer?: string;
  /** Für diesen Kunden gibt es schon Rechnungen oder Entwürfe; solche stehen vorn. */
  recent: boolean;
  /**
   * Was er zuletzt in der Tagesfrage hatte (die Position mit dem jüngsten Tag),
   * wenn es noch verwendbar ist. Positionen ohne Tag (Serie, Monatslauf,
   * Pauschale) sind nie der Vorschlag.
   */
  last: { catalogItemId: string; quantity: number } | null;
  /** Bei einem Projekt mit Kontingent: bewilligte und schon berechnete Stunden. */
  hours?: { budget: number; used: number };
}

export interface DailyItem {
  id: string;
  name: string;
  unit: UnitCode;
  priceCents: Cents;
  priceMode: PriceMode;
  businessUnitId: string;
  /**
   * Die Leistung trägt Umsatzsteuer. Ohne sie (steuerfrei) steht beim Preis
   * weder „zzgl." noch „inkl. USt.", gleich in welchem Modus er erfasst ist.
   */
  taxable?: boolean;
}

export interface DailyCheck {
  today: IsoDate;
  /** Der Tag, um den es geht. */
  date: IsoDate;
  /** Schon beantwortet; weitere Einheiten lassen sich nachtragen. */
  answered: { at: string; sessions: number } | null;
  /** Andere Tage ohne Antwort, der älteste zuerst. */
  openDays: IsoDate[];
  enabled: boolean;
  hour: number;
  /**
   * Zur Wahl: zuletzt berechnete zuerst. Bei vielen Kunden nur ein Teil, immer
   * samt denen mit festem Termin; die übrigen findet `findDailyCustomers`.
   */
  customers: DailyCustomer[];
  /** So viele Kunden fehlen in `customers`. */
  moreCustomers: number;
  /** Verwendbare Leistungen in der Reihenfolge des Katalogs. */
  items: DailyItem[];
  /** Die festen Termine dieses Wochentags; nur, was sich noch berechnen lässt. */
  planned: DailyPlanned[];
  businessUnits: BusinessUnit[];
  advisorLabel: string;
}

/** Ein fester Termin, wie ihn die Tagesfrage zeigt. */
export interface DailyPlanned {
  /** Wie `DailyCustomer.key`. */
  key: string;
  customerId: string;
  projectId?: string;
  name: string;
  payer?: string;
  catalogItemId: string;
  itemName: string;
  quantity: number;
}

export interface WeekPlanSlot {
  id: string;
  name: string;
  payer?: string;
  itemName: string;
  quantity: number;
  unit?: UnitCode;
  /** Kunde, Projekt und Leistung gibt es noch; sonst fragt taxone nicht danach. */
  valid: boolean;
  /** Warum taxone nicht danach fragt, in Worten („Projekt abgeschlossen"); nur ohne `valid`. */
  reason?: string;
}

export interface WeekPlan {
  days: { weekday: number; label: string; slots: WeekPlanSlot[] }[];
  /** Wie in `DailyCheck`. */
  customers: DailyCustomer[];
  moreCustomers: number;
  items: DailyItem[];
}

const customerSearchSchema = z.object({ text: z.string().trim().max(200) });
export type DailyCustomerSearch = z.input<typeof customerSearchSchema>;

/** Kunden zu einer Suche, höchstens `LIST_PAGE`; `total`: so viele passen. */
export interface DailyCustomers {
  customers: DailyCustomer[];
  total: number;
}

/** Aus so vielen der zuletzt geänderten Rechnungen liest die Tagesfrage, wer oft kommt. */
const RECENT_INVOICES = 200;
/** Und aus so vielen je Kunde und Projekt, was er zuletzt hatte. */
const LATEST_EACH = 12;

const slotSchema = z.object({
  weekday: z.number().int().min(1).max(7),
  customerId: z.string().min(1),
  projectId: z.string().min(1).optional(),
  catalogItemId: z.string().min(1),
  quantity: z
    .number()
    .transform(normalizeQuantity)
    .pipe(z.number().positive('Bitte eine Menge angeben.').max(999, 'Diese Menge ist zu groß.')),
});
export type PlanSlotInput = z.input<typeof slotSchema>;

const slotKey = (slot: { customerId: string; projectId?: string | undefined }) =>
  slot.projectId ? `${slot.customerId}:${slot.projectId}` : slot.customerId;

export interface DailyResult {
  date: IsoDate;
  sessions: number;
  /** Je Kunde der Entwurf, in dem die Einheiten jetzt stehen. */
  drafts: {
    id: string;
    customerName: string;
    lines: number;
    grossCents: Cents;
    created: boolean;
  }[];
  /** Tage, zu denen noch eine Antwort fehlt. */
  openDays: IsoDate[];
  /**
   * Die Seite war nicht mehr aktuell: Für den Tag war schon notiert, was hier
   * steht. Geschrieben wurde nichts; nachtragen lässt sich danach weiter.
   */
  already?: { at: string; sessions: number };
}

interface DailyContext {
  store: Store;
  settingsOf(tx: StoreTx): Promise<Settings>;
  audit(tx: StoreTx, action: string, documentId: string | null, payload: unknown): Promise<void>;
  saveDraft(input: DraftInput): Promise<Document>;
  /**
   * Wie `saveDraft`, aber in einer laufenden Transaktion. Gibt die
   * Host-Anwendung es mit, schreibt die Antwort alle Entwürfe, den Vermerk und
   * das Protokoll in einem Zug.
   */
  saveDraftIn?(tx: StoreTx, input: DraftInput): Promise<Document>;
  today(): IsoDate;
  /** Stunde des Tages in Deutschland (0 bis 23). */
  hour(): number;
  stamp(): string;
}

const least = (a: IsoDate, b: IsoDate) => (a < b ? a : b);
const most = (a: IsoDate, b: IsoDate) => (a > b ? a : b);

/** Ein Schritt, der lesen oder schreiben darf. */
type Step = <R>(work: (tx: StoreTx) => Promise<R>) => Promise<R>;

/** Text einer Position: der Text der Leistung, gekürzt, damit der Tag noch dahinter passt. */
function lineText(description: string | undefined, date: IsoDate): string {
  const day = `am ${fmtDate(date)}`;
  if (!description) return day;
  const room = MAX_LINE_TEXT - day.length - 2;
  // Kein halbes Zeichen am Ende stehen lassen.
  const text = description
    .slice(0, room)
    .replace(/[\uD800-\uDBFF]$/, '')
    .trimEnd();
  return `${text}, ${day}`;
}

export function createDailyService(ctx: DailyContext) {
  const { store } = ctx;

  /**
   * Mit `saveDraftIn` läuft `work` in EINER Transaktion: Scheitert ein Entwurf,
   * bleibt alles beim Alten, und zwei Antworten zur selben Zeit laufen
   * nacheinander. Ohne (ältere Host-Anwendung) läuft jeder Schritt für sich.
   */
  function inOneGo<T>(
    work: (step: Step, save: (input: DraftInput) => Promise<Document>) => Promise<T>,
  ): Promise<T> {
    const saveIn = ctx.saveDraftIn;
    if (saveIn)
      return store.transaction((tx) =>
        work(
          (fn) => fn(tx),
          (input) => saveIn(tx, input),
        ),
      );
    return work(
      (fn) => store.transaction(fn),
      (input) => ctx.saveDraft(input),
    );
  }

  /**
   * Die Kunden, die gleich zur Wahl stehen, und wie viele darüber hinaus es gibt:
   * bis `LIST_PAGE` alle, sonst die mit festem Termin, die zuletzt berechneten und
   * dahinter weitere nach Namen (TX1-LST-001).
   */
  async function choiceOf(
    tx: StoreTx,
    planned: Iterable<Customer>,
  ): Promise<{ shown: Customer[]; more: number }> {
    const page = await tx.listCustomerPage({ offset: 0, limit: LIST_PAGE });
    if (page.all <= page.customers.length) return { shown: page.customers, more: 0 };
    const { documents } = await tx.listDocumentPage({
      kinds: ['invoice'],
      today: ctx.today(),
      offset: 0,
      limit: RECENT_INVOICES,
    });
    const recent = await customersOf(
      tx,
      documents.map((doc) => doc.customerId),
    );
    const shown = new Map<string, Customer>();
    for (const customer of planned) if (!customer.archived) shown.set(customer.id, customer);
    // In der Reihenfolge der Rechnungen, die jüngste zuerst.
    const byUse = documents.flatMap((doc) => recent.get(doc.customerId ?? '') ?? []);
    for (const customer of [...byUse, ...page.customers]) {
      if (shown.size >= LIST_PAGE) break;
      if (!customer.archived) shown.set(customer.id, customer);
    }
    return { shown: [...shown.values()], more: page.all - shown.size };
  }

  /** Diese Kunden, wie die Tagesfrage sie zeigt; zuletzt berechnete zuerst, sonst nach Namen. */
  async function rowsOf(
    tx: StoreTx,
    customers: readonly Customer[],
    usable: ReadonlySet<string>,
  ): Promise<DailyCustomer[]> {
    const invoices = (
      await tx.findDocuments({
        by: 'latest',
        customerIds: customers.map(({ id }) => id),
        each: LATEST_EACH,
      })
    ).sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1));
    // Der jüngste Beleg je Kunde sagt, wer oft kommt.
    const latest = new Map<string, Document>();
    // Was er zuletzt hatte, sagt nur die Tagesfrage: ihre Positionen tragen den Tag.
    const lastDaily = new Map<string, { date: IsoDate; catalogItemId: string; quantity: number }>();
    for (const doc of invoices) {
      const key = `${doc.customerId}:${doc.projectId ?? ''}`;
      if (!latest.has(key)) latest.set(key, doc);
      for (const line of [...doc.lines].reverse()) {
        if (
          !line.date ||
          !line.catalogItemId ||
          !usable.has(line.catalogItemId) ||
          line.quantity <= 0
        )
          continue;
        const known = lastDaily.get(key);
        if (!known || line.date > known.date) {
          lastDaily.set(key, {
            date: line.date,
            catalogItemId: line.catalogItemId,
            quantity: line.quantity,
          });
        }
      }
    }
    // Ein Kontingent rechnet mit allen Rechnungen seines Projekts (TX1-PRJ-002).
    const openProjects = (customer: Customer) =>
      (customer.projects ?? []).filter((project) => !project.archived);
    const budgeted = customers
      .flatMap(openProjects)
      .filter((project) => project.budgetHours)
      .map((project) => project.id);
    const billed =
      budgeted.length > 0 ? await tx.findDocuments({ by: 'projects', projectIds: budgeted }) : [];
    return customers
      .flatMap((customer): (DailyCustomer & { at: string })[] => {
        const row = (
          projectId?: string,
          label?: string,
          budget?: number,
        ): DailyCustomer & { at: string } => {
          const key = `${customer.id}:${projectId ?? ''}`;
          const doc = latest.get(key);
          const line = lastDaily.get(key);
          return {
            key: projectId ? `${customer.id}:${projectId}` : customer.id,
            id: customer.id,
            name: label ?? customer.name,
            ...(projectId ? { projectId, payer: customer.name } : {}),
            ...(budget ? { hours: { budget, used: projectHours(billed, projectId!) } } : {}),
            recent: !!doc,
            last: line ? { catalogItemId: line.catalogItemId, quantity: line.quantity } : null,
            at: doc?.updatedAt ?? '',
          };
        };
        // Hat der Kunde Projekte, steht jedes einzeln zur Wahl: Abgerechnet wird je Projekt.
        const projects = openProjects(customer);
        return projects.length > 0
          ? projects.map((project) => row(project.id, project.label, project.budgetHours))
          : [row()];
      })
      .sort((a, b) => (a.at === b.at ? a.name.localeCompare(b.name, 'de') : a.at < b.at ? 1 : -1))
      .map(({ at: _at, ...customer }) => customer);
  }

  /** Nur der laufende Tag und die letzten sechs: Älteres schreibt man als Rechnung. */
  function requireDay(date: IsoDate): void {
    const today = ctx.today();
    if (date > today) throw new TaxoneError('Dieser Tag liegt in der Zukunft.');
    if (date < addDays(today, -DAILY_BACK_DAYS)) {
      throw new TaxoneError(
        'Dieser Tag liegt zu weit zurück. Bitte schreiben Sie dafür direkt eine Rechnung.',
      );
    }
  }

  /**
   * Die Antwort auf die Tagesfrage: prüfen, Entwürfe schreiben, den Tag
   * vermerken. Mit `saveDraftIn` geschieht alles in einer Transaktion
   * (`inOneGo`): Scheitert eine Einheit, entsteht kein halber Stand.
   */
  async function answer(
    data: z.output<typeof answerSchema>,
    step: Step,
    save: (input: DraftInput) => Promise<Document>,
  ): Promise<DailyResult> {
    const before = await step(async (tx) => ({
      settings: await ctx.settingsOf(tx),
      customers: [
        ...(
          await customersOf(
            tx,
            data.sessions.map((session) => session.customerId),
          )
        ).values(),
      ],
      catalog: await tx.listCatalog(),
      drafts: await tx.findDocuments({ by: 'drafts' }),
    }));
    // Eine veraltete Seite (anderes Gerät, alter Tab) bucht nichts ein zweites Mal.
    const known = before.settings.daily.answered[data.date];
    if (data.seen !== undefined && known && known.at !== data.seen) {
      return {
        date: data.date,
        sessions: 0,
        drafts: [],
        openDays: dailyOpenDays(before.settings.daily, ctx.today(), ctx.hour()),
        already: known,
      };
    }
    // Je Kunde und Projekt ein Entwurf.
    const byCustomer = new Map<string, typeof data.sessions>();
    for (const session of data.sessions) {
      const customer = before.customers.find((entry) => entry.id === session.customerId);
      if (!customer || customer.archived)
        throw new TaxoneError('Einen der Kunden gibt es nicht mehr.');
      const projects = (customer.projects ?? []).filter((project) => !project.archived);
      if (session.projectId && !projects.some((project) => project.id === session.projectId)) {
        throw new TaxoneError(`Dieses Projekt gibt es bei „${customer.name}" nicht mehr.`);
      }
      if (projects.length > 0 && !session.projectId) {
        throw new TaxoneError(`Bei „${customer.name}" gehört jede Einheit zu einem Projekt.`);
      }
      const item = before.catalog.find((entry) => entry.id === session.catalogItemId);
      if (!item) throw new TaxoneError('Eine der Leistungen gibt es im Katalog nicht mehr.');
      if (!catalogItemUsable(item, before.settings)) {
        throw new TaxoneError(
          `„${item.name}" ist noch nicht verwendbar: ${catalogItemBlocker(item, before.settings) ?? 'gesperrt'}.`,
        );
      }
      const key = `${customer.id}:${session.projectId ?? ''}`;
      byCustomer.set(key, [...(byCustomer.get(key) ?? []), session]);
    }

    const drafts: DailyResult['drafts'] = [];
    for (const sessions of byCustomer.values()) {
      const { customerId, projectId } = sessions[0]!;
      const customer = before.customers.find((entry) => entry.id === customerId)!;
      const project = customer.projects?.find((entry) => entry.id === projectId);
      const name = project ? `${project.label} (${customer.name})` : customer.name;
      // Welcher Entwurf wächst: zuerst einer mit Einheiten aus der Tagesfrage (ihre
      // Positionen tragen den Tag), der älteste zuerst. So landen sie nicht im
      // Monatsentwurf einer Serie, der später entstand. Sonst der zuletzt
      // bearbeitete. Ein voller Entwurf bleibt, wie er ist; dann beginnt ein neuer.
      // Eine Neuschrift gehört zur stornierten Rechnung und trägt deren Tage
      // (TX1-STO-001): Neue Einheiten verschöben dort den Zeitraum.
      const roomy = before.drafts.filter(
        (doc) =>
          doc.customerId === customerId &&
          (doc.projectId ?? '') === (projectId ?? '') &&
          !doc.replacesDocumentId &&
          doc.lines.length + sessions.length <= MAX_DRAFT_LINES,
      );
      const existing =
        roomy
          .filter((doc) => doc.lines.some((line) => line.date))
          .sort((a, b) => (a.createdAt < b.createdAt ? -1 : 1))[0] ??
        roomy.sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1))[0];
      // Der Tag steht an der Position: So bleibt er auf einer Sammelrechnung lesbar.
      const added = sessions.map((session) => ({
        catalogItemId: session.catalogItemId,
        quantity: session.quantity,
        description: lineText(
          before.catalog.find((entry) => entry.id === session.catalogItemId)!.description,
          data.date,
        ),
        date: data.date,
      }));
      let saved: Document;
      try {
        if (existing && existing.lines.length > 0) {
          const start = least(
            existing.servicePeriod?.start ?? existing.serviceDate ?? data.date,
            data.date,
          );
          const end = most(
            existing.servicePeriod?.end ?? existing.serviceDate ?? data.date,
            data.date,
          );
          saved = await save({
            id: existing.id,
            kind: 'invoice',
            customerId,
            ...(projectId ? { projectId } : {}),
            ...(start === end
              ? { serviceDate: start, servicePeriod: null }
              : { servicePeriod: { start, end } }),
            // Die vorhandenen Positionen bleiben, wie sie sind; ein leerer Text bleibt leer.
            lines: [...existing.lines.map(draftLineInput), ...added],
          });
        } else {
          saved = await save({
            ...(existing ? { id: existing.id } : {}),
            kind: 'invoice',
            customerId,
            ...(projectId ? { projectId } : {}),
            serviceDate: data.date,
            servicePeriod: null,
            lines: added,
          });
        }
      } catch (error) {
        // Sagen, bei wem es hakt: Der Grund kann eine ältere Position im Entwurf sein.
        if (!(error instanceof TaxoneError)) throw error;
        throw new TaxoneError(
          `Für „${name}" ließ sich nichts eintragen: ${error.message}`,
          error.findings,
        );
      }
      drafts.push({
        id: saved.id,
        customerName: name,
        lines: saved.lines.length,
        grossCents: computeTotals(saved.lines, saved.priceMode).grossCents,
        created: !existing,
      });
    }

    const openDays = await step(async (tx) => {
      const settings = await ctx.settingsOf(tx);
      const earlier = settings.daily.answered[data.date];
      const daily: DailyState = {
        ...settings.daily,
        answered: pruneDaily({
          ...settings.daily.answered,
          [data.date]: {
            at: ctx.stamp(),
            sessions: (earlier?.sessions ?? 0) + data.sessions.length,
          },
        }),
      };
      await tx.saveSettings({ ...settings, daily });
      // Ohne Namen: nur der Tag und die Zahl der Einheiten.
      await ctx.audit(tx, 'daily:answer', null, {
        date: data.date,
        sessions: data.sessions.length,
      });
      return dailyOpenDays(daily, ctx.today(), ctx.hour());
    });
    return { date: data.date, sessions: data.sessions.length, drafts, openDays };
  }

  const api = {
    /** Was die Seite „Heute" braucht: der Tag, die Kunden (zuletzt berechnete zuerst), die Leistungen. */
    getDailyCheck(input: { date?: string } = {}): Promise<DailyCheck> {
      return store.transaction(async (tx) => {
        const settings = await ctx.settingsOf(tx);
        const today = ctx.today();
        const wanted = input.date && isIsoDate(input.date) ? input.date : today;
        const date = wanted > today || wanted < addDays(today, -DAILY_BACK_DAYS) ? today : wanted;
        const catalog = await tx.listCatalog();
        const items = catalog
          .filter((item) => catalogItemUsable(item, settings))
          .sort((a, b) => a.sortOrder - b.sortOrder);
        const usable = new Set(items.map((item) => item.id));
        const slots = settings.plan ?? [];
        const plannedCustomers = await customersOf(
          tx,
          slots.map((slot) => slot.customerId),
        );
        const { shown, more } = await choiceOf(tx, plannedCustomers.values());
        const customers = await rowsOf(tx, shown, usable);
        // Dieselbe Auswahl wie auf der Startseite (`usablePlanSlots`).
        const planned = usablePlanSlots(
          slots,
          weekdayOf(date),
          [...plannedCustomers.values()],
          catalog,
          settings,
        ).flatMap((slot): DailyPlanned[] => {
          const customer = customers.find((entry) => entry.key === slotKey(slot));
          const item = items.find((entry) => entry.id === slot.catalogItemId);
          if (!customer || !item) return [];
          return [
            {
              key: customer.key,
              customerId: slot.customerId,
              ...(slot.projectId ? { projectId: slot.projectId } : {}),
              name: customer.name,
              ...(customer.payer ? { payer: customer.payer } : {}),
              catalogItemId: item.id,
              itemName: item.name,
              quantity: slot.quantity,
            },
          ];
        });
        return {
          today,
          date,
          planned,
          answered: settings.daily.answered[date] ?? null,
          openDays: dailyOpenDays(settings.daily, today, ctx.hour()).filter((day) => day !== date),
          enabled: settings.daily.enabled,
          hour: settings.daily.hour,
          customers,
          moreCustomers: more,
          items: items.map((item) => ({
            id: item.id,
            name: item.name,
            unit: item.unit,
            priceCents: item.price.cents,
            priceMode: item.price.mode,
            businessUnitId: item.businessUnitId,
            taxable: item.vat?.kind === 'taxable',
          })),
          businessUnits: await tx.listBusinessUnits(),
          advisorLabel: settings.advisorLabel,
        };
      });
    },

    /** Kunden zur Wahl über die Suche, wenn die Seite nicht alle mitbringt. Ändert nichts. */
    findDailyCustomers(input: DailyCustomerSearch): Promise<DailyCustomers> {
      const { text } = parse(customerSearchSchema, input);
      return store.transaction(async (tx) => {
        const settings = await ctx.settingsOf(tx);
        const usable = (await tx.listCatalog()).filter((item) => catalogItemUsable(item, settings));
        const page = await tx.listCustomerPage({ text, offset: 0, limit: LIST_PAGE });
        return {
          customers: await rowsOf(tx, page.customers, new Set(usable.map((item) => item.id))),
          total: page.total,
        };
      });
    },

    /**
     * Die Antwort auf die Tagesfrage. Je Kunde wächst ein Entwurf: Gibt es schon
     * einen, kommen die Einheiten dazu, und der Leistungszeitraum wächst mit; bei
     * mehreren zuerst der älteste mit Einheiten aus der Tagesfrage.
     * Eine leere Antwort vermerkt nur, dass es an dem Tag nichts gab.
     */
    async answerDaily(input: DailyAnswerInput): Promise<DailyResult> {
      const data = parse(answerSchema, input);
      requireDay(data.date);
      return inOneGo((step, save) => answer(data, step, save));
    },

    /**
     * Die Tagesfrage an- oder abschalten und die Stunde wählen. Sache der
     * Nutzerin. Nach den Tagen, an denen sie aus war, fragt taxone nicht nach.
     */
    async saveDailySettings(input: DailySettingsInput): Promise<DailyState> {
      const data = parse(settingsSchema, input);
      return store.transaction(async (tx) => {
        const settings = await ctx.settingsOf(tx);
        const daily = withDailySettings(settings.daily, data.enabled, data.hour, ctx.today());
        await tx.saveSettings({ ...settings, daily });
        await ctx.audit(tx, 'daily:settings', null, { enabled: daily.enabled, hour: daily.hour });
        return daily;
      });
    },

    /**
     * Die festen Termine der Woche und was beim Eintragen zur Wahl steht. Ein
     * Termin, nach dem die Tagesfrage nicht fragt, behält seinen Namen und sagt,
     * warum („Projekt abgeschlossen").
     */
    async getWeekPlan(): Promise<WeekPlan> {
      const check = await api.getDailyCheck();
      const { plan, customers, catalog, settings } = await store.transaction(async (tx) => {
        const settings = await ctx.settingsOf(tx);
        const plan = settings.plan ?? [];
        const known = await customersOf(
          tx,
          plan.map((slot) => slot.customerId),
        );
        return {
          plan,
          customers: [...known.values()],
          catalog: await tx.listCatalog(),
          settings,
        };
      });
      return {
        days: WEEKDAYS.map((label, index) => ({
          weekday: index + 1,
          label,
          slots: plan
            .filter((slot) => slot.weekday === index + 1)
            .map((slot): WeekPlanSlot => {
              const customer = customers.find((entry) => entry.id === slot.customerId);
              const project = slot.projectId
                ? customer?.projects?.find((entry) => entry.id === slot.projectId)
                : undefined;
              const item = catalog.find((entry) => entry.id === slot.catalogItemId);
              const reason = planSlotProblem(slot, customers, catalog, settings);
              return {
                id: slot.id,
                name: project?.label ?? customer?.name ?? 'Kunde fehlt',
                ...(project && customer ? { payer: customer.name } : {}),
                itemName: item?.name ?? 'Leistung fehlt',
                quantity: slot.quantity,
                ...(item ? { unit: item.unit } : {}),
                valid: reason === null,
                ...(reason ? { reason } : {}),
              };
            }),
        })),
        customers: check.customers,
        moreCustomers: check.moreCustomers,
        items: check.items,
      };
    },

    /** Ein fester Termin kommt dazu. Berechnet wird dadurch nichts. */
    async savePlanSlot(input: PlanSlotInput): Promise<PlanSlot> {
      const data = parse(slotSchema, input);
      return store.transaction(async (tx) => {
        const settings = await ctx.settingsOf(tx);
        const customer = await tx.getCustomer(data.customerId);
        if (!customer || customer.archived)
          throw new TaxoneError('Diesen Kunden gibt es nicht mehr.');
        const projects = (customer.projects ?? []).filter((project) => !project.archived);
        if (
          data.projectId
            ? !projects.some((project) => project.id === data.projectId)
            : projects.length > 0
        ) {
          throw new TaxoneError(`Bei „${customer.name}" gehört jeder Termin zu einem Projekt.`);
        }
        const item = await tx.getCatalogItem(data.catalogItemId);
        if (!item || !catalogItemUsable(item, settings)) {
          throw new TaxoneError('Diese Leistung ist noch nicht verwendbar.');
        }
        const plan = settings.plan ?? [];
        if (plan.length >= MAX_PLAN_SLOTS)
          throw new TaxoneError('Das sind zu viele feste Termine.');
        if (
          plan.some(
            (slot) =>
              slot.weekday === data.weekday &&
              slotKey(slot) === slotKey(data) &&
              slot.catalogItemId === data.catalogItemId,
          )
        ) {
          throw new TaxoneError('Diesen Termin gibt es schon.');
        }
        const slot: PlanSlot = {
          id: newId(),
          weekday: data.weekday,
          customerId: data.customerId,
          ...(data.projectId ? { projectId: data.projectId } : {}),
          catalogItemId: data.catalogItemId,
          quantity: data.quantity,
        };
        await tx.saveSettings({ ...settings, plan: [...plan, slot] });
        await ctx.audit(tx, 'plan:add', null, { id: slot.id, weekday: slot.weekday });
        return slot;
      });
    },

    removePlanSlot(id: string): Promise<void> {
      return store.transaction(async (tx) => {
        const { plan = [], ...rest } = await ctx.settingsOf(tx);
        if (!plan.some((slot) => slot.id === id))
          throw new TaxoneError('Diesen Termin gibt es nicht.');
        const left = plan.filter((slot) => slot.id !== id);
        await tx.saveSettings(left.length > 0 ? { ...rest, plan: left } : rest);
        await ctx.audit(tx, 'plan:remove', null, { id });
      });
    },
  };
  return api;
}
