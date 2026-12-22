// =============================================================================
// Anwendungsfälle für Fahrten. Teil des Service aus ./service.ts; dort werden
// sie mit dessen Speicher, Uhr und Protokoll verbunden.
//
// Ins Protokoll gehen nur Kennungen, Daten und Zahlen, keine Ortsnamen und kein
// Anlass: Beides kann Personen und Gesundheitsbezüge nennen.
// =============================================================================

import { z } from 'zod';
import { isPlausibleDate, todayInGermany, yearOf, type IsoDate } from './dates';
import { TaxoneError } from './errors';
import { sha256Hex } from './hash';
import { travelStatementHash } from './integrity';
import type { Cents } from './money';
import { LIST_PAGE, pageInfo, type PageInfo, type TravelSelection } from './pages';
import type { DocumentRenderer } from './service';
import type { Store, StoreTx } from './store';
import {
  MAX_LEARN_ACCURACY_METERS,
  MAX_MATCH_ACCURACY_METERS,
  MAX_ONE_WAY_METERS,
  PLACE_RADIUS_METERS,
  distanceBetween,
  driveIsStale,
  metersBetween,
  pairOf,
  placeAt,
  roundMeters,
  tripAmountCents,
  type Drive,
  type GeoPoint,
  type Place,
  type PlaceDistance,
  type PlaceSnapshot,
  type TravelStatement,
  type TravelStatementGroup,
  type TravelStatementTrip,
  type Trip,
} from './travel';
import type { BusinessUnit, Settings } from './types';
import { clean, formatNumber, newId, parse } from './util';

/** Einfache Fahrstrecke zwischen zwei Orten in Metern; `null`, wenn keine gefunden wird. */
export type DistanceLookup = (from: PlaceSnapshot, to: PlaceSnapshot) => Promise<number | null>;

/** Kürzel der Fahrtkostenabrechnungen im Nummernkreis: „FK-2027-0001". */
export const TRAVEL_PREFIX = 'FK';

// ----- Eingaben ---------------------------------------------------------------

const isoDate = z.string().refine(isPlausibleDate, 'Bitte ein gültiges Datum angeben.');
const oneWayMeters = z
  .number()
  .int()
  .min(100, 'Bitte eine Entfernung ab 0,1 km angeben.')
  .max(MAX_ONE_WAY_METERS, 'So weit kann eine einzelne Strecke nicht sein.');

const geoPoint = z.object({
  lat: z.number().min(-90).max(90),
  lon: z.number().min(-180).max(180),
  /**
   * Ohne Obergrenze: Ein grober Standort (etwa die Ortung übers Netz am PC)
   * gilt als fehlend (`usable`), statt „Losfahren" oder „Angekommen" zu sperren.
   */
  accuracy: z.number().min(0).optional(),
});

const placeSchema = z.object({
  id: z.string().optional(),
  name: z.string().trim().min(1, 'Bitte einen Namen für den Ort eingeben.').max(120),
  address: z.string().trim().max(300).optional(),
  isBase: z.boolean().optional(),
  archived: z.boolean().optional(),
  /** Einfache Strecke vom Ausgangsort in Metern. */
  metersFromBase: oneWayMeters.optional(),
  /** Standort des Orts; `null` vergisst ihn, ohne Angabe bleibt er. */
  position: geoPoint.nullable().optional(),
});
export type PlaceInput = z.input<typeof placeSchema>;

const driveSchema = z.object({
  /** Standort im Augenblick des Tippens; ohne ihn fragt taxone nach dem Ort. */
  position: geoPoint.nullable().optional(),
});
export type DriveInput = z.input<typeof driveSchema>;

/** Ein gespeicherter Ort oder der Name eines neuen. */
const placeChoice = z.union([
  z.object({ placeId: z.string().min(1) }),
  z.object({ name: z.string().trim().min(1, 'Bitte einen Namen für den Ort eingeben.').max(120) }),
]);

const driveCompleteSchema = z.object({
  from: placeChoice,
  to: placeChoice,
  /** Standort bei der Ankunft. */
  position: geoPoint.nullable().optional(),
  oneWayMeters: oneWayMeters.optional(),
  roundTrip: z.boolean(),
  purpose: z.string().trim().min(1, 'Bitte kurz angeben, wofür die Fahrt war.').max(200),
  businessUnitId: z.string().optional(),
});
export type DriveCompleteInput = z.input<typeof driveCompleteSchema>;

const tripSchema = z.object({
  id: z.string().optional(),
  date: isoDate,
  businessUnitId: z.string().optional(),
  fromPlaceId: z.string().min(1, 'Bitte den Start wählen.'),
  toPlaceId: z.string().min(1, 'Bitte das Ziel wählen.'),
  roundTrip: z.boolean(),
  /** Einfache Strecke in Metern. Ohne Angabe gilt die gemerkte Entfernung. */
  oneWayMeters: oneWayMeters.optional(),
  /** Woher `oneWayMeters` stammt. */
  distanceSource: z.enum(['manual', 'lookup']).optional(),
  /** Die Angabe als Entfernung dieses Ortspaars merken, auch wenn schon eine besteht. */
  rememberDistance: z.boolean().optional(),
  purpose: z.string().trim().min(1, 'Bitte kurz angeben, wofür die Fahrt war.').max(200),
  /**
   * Die laufende Fahrt („Losfahren") mit diesem Eintrag beenden: Sie hat die
   * Fahrt lieber von Hand eingetragen. Ohne Angabe bleibt eine laufende Fahrt
   * bestehen, denn eine ältere Fahrt nachzutragen geht auch unterwegs.
   */
  endDrive: z.boolean().optional(),
});
export type TripInput = z.input<typeof tripSchema>;

const statementSchema = z.object({
  /** Fahrten bis einschließlich dieses Tages; ohne Angabe bis heute. */
  until: isoDate.optional(),
  /**
   * So viele Fahrten hat die Nutzerin vor dem Abrechnen gesehen und bestätigt
   * (`TravelOverview.settle.trips`). Sind es inzwischen mehr oder weniger,
   * rechnet taxone nicht ab.
   */
  expectedTrips: z.number().int().min(1).optional(),
  /**
   * Fingerabdruck dessen, was die Bestätigung zeigte (`TravelOverview.settle.fingerprint`).
   * Hat sich inzwischen eine der Fahrten oder der Satz geändert, rechnet taxone
   * nicht ab: Eingefroren wird nur, was sie gesehen hat.
   */
  expectedFingerprint: z.string().min(1).max(200).optional(),
});
export type TravelStatementInput = z.input<typeof statementSchema>;

// ----- Sichten ----------------------------------------------------------------

export interface TripView extends Trip {
  /** `null`, solange kein Kilometersatz festgelegt ist. */
  amountCents: Cents | null;
  /** Nummer der Abrechnung, falls abgerechnet. */
  statementNumber: string | null;
}

export interface TravelTotals {
  trips: number;
  meters: number;
  amountCents: Cents | null;
}

/**
 * Was „Jetzt abrechnen" erfasst: alle offenen Fahrten bis heute aus allen
 * Betrieben (TX1-FAH-001), auch wenn die Übersicht nur einen Betrieb zeigt.
 */
export interface TravelSettle extends TravelTotals {
  /** Davon aus anderen Betrieben als dem gewählten; ohne Auswahl 0. */
  otherUnitTrips: number;
  /** Zwischensummen je Betrieb, wie sie auf der Abrechnung stehen. */
  groups: Array<TravelTotals & { businessUnitId: string; name: string }>;
  /**
   * Fingerabdruck dieser Fahrten in ihrem jetzigen Stand und des Satzes. Die
   * Oberfläche gibt ihn beim Abrechnen zurück (`TravelStatementInput.expectedFingerprint`).
   */
  fingerprint: string;
}

export interface TravelStatementSummary {
  id: string;
  number: string;
  issueDate: IsoDate;
  period: { start: IsoDate; end: IsoDate };
  trips: number;
  meters: number;
  amountCents: Cents;
}

/** Die laufende Fahrt, wie die Oberfläche sie zeigt. */
export interface DriveStatus {
  startedAt: string;
  /** Tag der Abfahrt in Deutschland. */
  date: IsoDate;
  from: { id: string; name: string } | null;
  /**
   * „Losfahren" liegt über zwölf Stunden zurück (`driveIsStale`): Die Fahrt ist
   * wohl vergessen. Der Standort beim „Angekommen" zählt dann nicht mehr.
   */
  stale: boolean;
}

/** Was taxone bei der Ankunft schon weiß; der Rest wird einzeln gefragt. */
export interface DriveArrival {
  today: IsoDate;
  /** `null`: Sie ist angekommen, ohne vorher „Losfahren" zu tippen. */
  drive: DriveStatus | null;
  /** Tag der Fahrt: der Abfahrt oder, ohne laufende Fahrt, heute. */
  date: IsoDate;
  /** Start, wenn taxone ihn erkannt hat. */
  from: Place | null;
  /** Ziel, wenn der Standort an einem gespeicherten Ort liegt. */
  to: Place | null;
  /** Luftlinie zwischen Abfahrt und Ankunft, wenn beide Standorte bekannt sind. */
  straightMeters: number | null;
  places: Place[];
  distances: PlaceDistance[];
  /** Zuletzt verwendete Anlässe, neueste zuerst. */
  purposes: string[];
  businessUnits: BusinessUnit[];
  defaultBusinessUnitId: string | null;
}

export interface TravelOverviewInput {
  businessUnitId?: string | null;
  /** Seite der Fahrten und der Abrechnungen, ab 1; hinter der letzten kommt die letzte. */
  page?: number;
  statementPage?: number;
}

export interface TravelOverview {
  today: IsoDate;
  /** Die laufende Fahrt, wenn sie „Losfahren" getippt hat. */
  drive: DriveStatus | null;
  rateCentsPerKm: number | null;
  advisorLabel: string;
  businessUnits: BusinessUnit[];
  /** Ohne entfernte Orte; der Ausgangsort steht vorn. */
  places: Place[];
  distances: PlaceDistance[];
  /** Eine Seite der Fahrten, neueste zuerst; wo sie steht und wie viele es sind, sagt `tripPage`. */
  trips: TripView[];
  tripPage: PageInfo;
  /** Fahrten, die noch nicht abgerechnet sind, bei gewähltem Betrieb nur seine. */
  open: TravelTotals;
  /**
   * Was „Jetzt abrechnen" erfasst, ohne Rücksicht auf den gewählten Betrieb.
   * Die Bestätigung vor dem Abrechnen nennt diese Zahlen, nicht `open`.
   */
  settle: TravelSettle;
  /** Alle Fahrten des laufenden Kalenderjahrs. */
  year: TravelTotals;
  /** Eine Seite der Abrechnungen, die neueste zuerst. */
  statements: TravelStatementSummary[];
  statementPage: PageInfo;
}

export interface TripEditorData {
  today: IsoDate;
  /** Die laufende Fahrt; eine neue Fahrt kann sie beenden (`TripInput.endDrive`). */
  drive: DriveStatus | null;
  rateCentsPerKm: number | null;
  businessUnits: BusinessUnit[];
  defaultBusinessUnitId: string | null;
  /**
   * Ausgangsort zuerst, ohne entfernte Orte. Nutzt die bearbeitete Fahrt einen
   * entfernten Ort, steht er am Ende (mit `archived`).
   */
  places: Place[];
  distances: PlaceDistance[];
  trip: Trip | null;
  /** Zuletzt verwendete Anlässe, neueste zuerst. */
  purposes: string[];
  /** Ob die Host-Anwendung Entfernungen ermitteln kann. */
  lookupAvailable: boolean;
}

export interface TravelStatementView {
  statement: TravelStatement;
  hasPdf: boolean;
}

// ----- Hilfen -----------------------------------------------------------------

interface TravelContext {
  store: Store;
  renderer?: DocumentRenderer;
  distanceLookup?: DistanceLookup;
  settingsOf(tx: StoreTx): Promise<Settings>;
  audit(tx: StoreTx, action: string, documentId: string | null, payload: unknown): Promise<void>;
  today(): IsoDate;
  stamp(): string;
}

const snapshotOf = (place: Place): PlaceSnapshot =>
  clean({ name: place.name, address: place.address });

/** Ausgangsort zuerst, danach nach Namen. */
function sortPlaces(places: readonly Place[]): Place[] {
  return places
    .filter((place) => !place.archived)
    .sort((a, b) =>
      a.isBase === b.isBase ? a.name.localeCompare(b.name, 'de') : a.isBase ? -1 : 1,
    );
}

/** Der Betrieb, dem eine Fahrt ohne Angabe zugeordnet wird: die tiergestützte Arbeit. */
function defaultUnit(units: readonly BusinessUnit[]): BusinessUnit | undefined {
  return units.find((unit) => unit.kind === 'TGPT') ?? units[0];
}

/** Nur genaue Standorte merkt sich taxone an einem Ort. */
const learnable = (point: GeoPoint | null | undefined): point is GeoPoint =>
  !!point && (point.accuracy ?? 0) <= MAX_LEARN_ACCURACY_METERS;

/**
 * Ein Standort, mit dem sich etwas anfangen lässt. Ein gröberer als
 * `MAX_MATCH_ACCURACY_METERS` gilt als fehlend: Er wird weder gespeichert noch
 * als Luftlinie gezeigt, und taxone fragt nach dem Ort.
 */
const usable = (point: GeoPoint | null | undefined): GeoPoint | undefined =>
  point && (point.accuracy ?? 0) <= MAX_MATCH_ACCURACY_METERS ? point : undefined;

/** Vergleichsform eines Namens oder einer Anschrift: ohne Groß/klein und doppelte Leerzeichen. */
const textKey = (text: string | undefined): string =>
  (text ?? '').trim().replace(/\s+/g, ' ').toLowerCase();

/**
 * Der aktive Ort, den ein neu getippter Name meint: gleicher Name, und die
 * Anschriften widersprechen sich nicht. Statt eines zweiten „Hof" nimmt taxone
 * den vorhandenen.
 */
function twinOf(places: readonly Place[], name: string, address?: string): Place | undefined {
  const key = textKey(name);
  return places.find(
    (place) =>
      !place.archived &&
      textKey(place.name) === key &&
      (!place.address || !textKey(address) || textKey(place.address) === textKey(address)),
  );
}

function driveStatus(
  drive: Drive | undefined,
  places: readonly Place[],
  now: string,
): DriveStatus | null {
  if (!drive) return null;
  const from = places.find((place) => place.id === drive.fromPlaceId && !place.archived);
  return {
    startedAt: drive.startedAt,
    date: todayInGermany(new Date(drive.startedAt)),
    from: from ? { id: from.id, name: from.name } : null,
    stale: driveIsStale(drive.startedAt, now),
  };
}

/** Unter so vielen der neuesten Fahrten sucht der Editor nach Anlässen zum Antippen. */
const LATEST = 200;

const byDay = (a: Trip, b: Trip) =>
  a.date === b.date ? (a.createdAt < b.createdAt ? -1 : 1) : a.date < b.date ? -1 : 1;

/**
 * Fingerabdruck der Fahrten, die „Jetzt abrechnen" einfrieren würde: welche,
 * in welchem Stand (`updatedAt`) und zu welchem Satz. Jede Änderung an einer
 * davon, eine gelöschte oder eine neue Fahrt und ein neuer Satz ändern ihn.
 */
function settleFingerprint(trips: readonly Trip[], rate: number | null): Promise<string> {
  const entries = trips
    .map((trip) => `${trip.id}|${trip.updatedAt}|${trip.businessUnitId}|${trip.meters}`)
    .sort();
  return sha256Hex(`${rate ?? ''}\n${entries.join('\n')}`);
}

/** Ohne Kilometersatz gibt es keinen Betrag, auch nicht null Euro. */
function totalsOf(trips: readonly TripView[], rate: number | null): TravelTotals {
  const priced = trips.length > 0 ? trips.every((trip) => trip.amountCents !== null) : !!rate;
  return {
    trips: trips.length,
    meters: trips.reduce((sum, trip) => sum + trip.meters, 0),
    amountCents: priced ? trips.reduce((sum, trip) => sum + (trip.amountCents ?? 0), 0) : null,
  };
}

function summaryOf(statement: TravelStatement): TravelStatementSummary {
  return {
    id: statement.id,
    number: statement.number,
    issueDate: statement.issueDate,
    period: statement.period,
    trips: statement.trips.length,
    meters: statement.meters,
    amountCents: statement.amountCents,
  };
}

// ----- Service ----------------------------------------------------------------

export function createTravelService(ctx: TravelContext) {
  const { store } = ctx;

  /** Die zuletzt verwendeten Anlässe, neueste zuerst. */
  async function recentPurposes(tx: StoreTx): Promise<string[]> {
    const purposes: string[] = [];
    for (const trip of (await tx.listTripPage({ offset: 0, limit: LATEST })).trips) {
      if (!purposes.includes(trip.purpose)) purposes.push(trip.purpose);
      if (purposes.length === 6) break;
    }
    return purposes;
  }

  const api = {
    /**
     * Übersicht der Fahrten, auf Wunsch nur die eines Betriebs. Fahrten und
     * Abrechnungen kommen je in Seiten (TX1-LST-001); die Summen gelten für alle.
     */
    getTravelOverview(filter: TravelOverviewInput = {}): Promise<TravelOverview> {
      const { businessUnitId } = filter;
      const inUnit = (trip: Trip) => !businessUnitId || trip.businessUnitId === businessUnitId;
      return store.transaction(async (tx) => {
        const settings = await ctx.settingsOf(tx);
        const rate = settings.mileageRateCents;
        const today = ctx.today();
        const year = String(yearOf(today));
        /** Die gewünschte Seite; liegt sie hinter der letzten, diese. */
        const paged = async <T extends { total: number }>(
          wanted: number | undefined,
          read: (selection: TravelSelection) => Promise<T>,
        ): Promise<[T, PageInfo]> => {
          const at = (page: number) =>
            read({ businessUnitId, offset: (page - 1) * LIST_PAGE, limit: LIST_PAGE });
          const asked = pageInfo(Infinity, wanted).page;
          const first = await at(asked);
          const info = pageInfo(first.total, asked);
          return [info.page === asked ? first : await at(info.page), info];
        };
        const [{ trips }, tripPage] = await paged(filter.page, (selection) =>
          tx.listTripPage(selection),
        );
        const [{ statements }, statementPage] = await paged(filter.statementPage, (selection) =>
          tx.listTravelStatementPage(selection),
        );
        const open = (await tx.listOpenTrips()).sort(byDay);
        const thisYear = (
          await tx.findTrips({ by: 'period', from: `${year}-01-01`, to: `${year}-12-31` })
        ).filter(inUnit);
        // Abgerechnete Fahrten tragen den Betrag ihrer Abrechnung, nicht den heutigen Satz.
        const settled = new Map<string, { amountCents: Cents; number: string }>();
        const ids = [...trips, ...thisYear].flatMap((trip) => trip.statementId ?? []);
        for (const statement of await tx.findTravelStatements({
          by: 'ids',
          ids: [...new Set(ids)],
        })) {
          for (const trip of statement.trips) {
            settled.set(trip.id, { amountCents: trip.amountCents, number: statement.number });
          }
        }
        const viewOf = (trip: Trip): TripView => ({
          ...trip,
          amountCents:
            settled.get(trip.id)?.amountCents ?? (rate ? tripAmountCents(trip.meters, rate) : null),
          statementNumber: settled.get(trip.id)?.number ?? null,
        });
        const units = await tx.listBusinessUnits();
        // Wie issueTravelStatement ohne `until`: alle Betriebe, bis heute, älteste zuerst.
        const toSettle = open.filter((trip) => trip.date <= today).map(viewOf);
        const groups: TravelSettle['groups'] = [];
        for (const trip of toSettle) {
          if (groups.some((group) => group.businessUnitId === trip.businessUnitId)) continue;
          groups.push({
            businessUnitId: trip.businessUnitId,
            name: units.find((unit) => unit.id === trip.businessUnitId)?.name ?? 'Betrieb',
            ...totalsOf(
              toSettle.filter((entry) => entry.businessUnitId === trip.businessUnitId),
              rate,
            ),
          });
        }
        return {
          today,
          drive: driveStatus(settings.drive, await tx.listPlaces(), ctx.stamp()),
          rateCentsPerKm: rate,
          advisorLabel: settings.advisorLabel,
          businessUnits: units,
          places: sortPlaces(await tx.listPlaces()),
          distances: await tx.listDistances(),
          trips: trips.map(viewOf),
          tripPage,
          open: totalsOf(open.filter(inUnit).map(viewOf), rate),
          settle: {
            ...totalsOf(toSettle, rate),
            otherUnitTrips: filter.businessUnitId
              ? toSettle.filter((trip) => trip.businessUnitId !== filter.businessUnitId).length
              : 0,
            groups,
            fingerprint: await settleFingerprint(toSettle, rate),
          },
          year: totalsOf(thisYear.map(viewOf), rate),
          // Eine Abrechnung erscheint bei jedem Betrieb, dessen Fahrten sie enthält.
          statements: statements.map(summaryOf),
          statementPage,
        };
      });
    },

    getTripEditorData(tripId?: string): Promise<TripEditorData> {
      return store.transaction(async (tx) => {
        const units = await tx.listBusinessUnits();
        const purposes = await recentPurposes(tx);
        const settings = await ctx.settingsOf(tx);
        const all = await tx.listPlaces();
        const trip = tripId ? await tx.getTrip(tripId) : null;
        // Ein entfernter Ort bleibt bei der Fahrt, die ihn nutzt: Sie lässt sich
        // weiter ändern, ohne den Ort neu zu wählen. Neue Fahrten sehen ihn nicht.
        const kept = trip
          ? all.filter(
              (place) =>
                place.archived && (place.id === trip.fromPlaceId || place.id === trip.toPlaceId),
            )
          : [];
        return {
          today: ctx.today(),
          drive: driveStatus(settings.drive, all, ctx.stamp()),
          rateCentsPerKm: settings.mileageRateCents,
          businessUnits: units,
          defaultBusinessUnitId: defaultUnit(units)?.id ?? null,
          places: [...sortPlaces(all), ...kept],
          distances: await tx.listDistances(),
          trip,
          purposes,
          lookupAvailable: !!ctx.distanceLookup,
        };
      });
    },

    /**
     * Ort anlegen oder ändern; mit `metersFromBase` auch seine Entfernung vom
     * Ausgangsort. Ohne `id` und mit dem Namen eines vorhandenen Orts (`twinOf`)
     * ergänzt taxone diesen, statt einen zweiten anzulegen: Er wird auf Wunsch
     * Ausgangsort und bekommt eine fehlende Anschrift oder Entfernung. Was er schon
     * hat, bleibt, auch eine gemerkte Entfernung (TX1-FAH-001). Ändern lässt sie
     * sich ausdrücklich über den Ort selbst (mit `id`).
     */
    savePlace(input: PlaceInput): Promise<Place> {
      const data = parse(placeSchema, input);
      return store.transaction(async (tx) => {
        const places = await tx.listPlaces();
        const twin = data.id || data.archived ? undefined : twinOf(places, data.name, data.address);
        const existing = data.id ? places.find((place) => place.id === data.id) : twin;
        if (data.id && !existing) throw new TaxoneError('Diesen Ort gibt es nicht mehr.');
        const isBase = twin
          ? !!(data.isBase || twin.isBase)
          : (data.isBase ?? existing?.isBase ?? false);
        const archived = data.archived ?? existing?.archived ?? false;
        if (isBase && archived) {
          throw new TaxoneError(
            'Der Ausgangsort lässt sich nicht entfernen. Bitte zuerst einen anderen festlegen.',
          );
        }
        const place: Place = clean({
          id: existing?.id ?? newId(),
          name: twin ? twin.name : data.name,
          address: twin ? twin.address || data.address : data.address,
          isBase: isBase ? true : undefined,
          archived: archived ? true : undefined,
          position: twin
            ? (twin.position ?? data.position ?? undefined)
            : data.position === undefined
              ? existing?.position
              : (data.position ?? undefined),
        });
        const base = places.find(
          (other) => other.isBase && !other.archived && other.id !== place.id,
        );
        if (isBase && base) {
          const { isBase: _isBase, ...rest } = base;
          await tx.upsertPlace(rest);
        }
        await tx.upsertPlace(place);
        if (data.metersFromBase && !isBase) {
          if (!base) throw new TaxoneError('Bitte zuerst den Ausgangsort festlegen.');
          // Ein neu getippter Name trifft einen vorhandenen Ort: Seine gemerkte
          // Entfernung bleibt, eine abweichende (vielleicht vertippte) ersetzt sie nicht.
          const kept = twin ? distanceBetween(await tx.listDistances(), base.id, place.id) : null;
          if (!kept) {
            await tx.upsertDistance({
              placeIds: pairOf(base.id, place.id),
              meters: roundMeters(data.metersFromBase),
              source: 'manual',
              updatedAt: ctx.stamp(),
            });
          }
        }
        await ctx.audit(tx, 'place:save', null, { id: place.id, isBase, archived });
        return place;
      });
    },

    /**
     * Fahrt eintragen oder ändern. Kennt taxone die Entfernung der beiden Orte
     * noch nicht, merkt es sich die angegebene.
     */
    saveTrip(input: TripInput): Promise<Trip> {
      const data = parse(tripSchema, input);
      return store.transaction(async (tx) => {
        const existing = data.id ? await tx.getTrip(data.id) : null;
        if (data.id && !existing) throw new TaxoneError('Diese Fahrt gibt es nicht mehr.');
        if (existing?.statementId) {
          throw new TaxoneError('Diese Fahrt ist abgerechnet und lässt sich nicht mehr ändern.');
        }
        if (data.date > ctx.today()) {
          throw new TaxoneError(
            'Dieser Tag liegt in der Zukunft. Bitte das Datum der Fahrt wählen.',
          );
        }
        if (data.fromPlaceId === data.toPlaceId) {
          throw new TaxoneError('Start und Ziel sind derselbe Ort.');
        }
        const places = await tx.listPlaces();
        const from = places.find((place) => place.id === data.fromPlaceId);
        const to = places.find((place) => place.id === data.toPlaceId);
        if (!from || !to) throw new TaxoneError('Einen der gewählten Orte gibt es nicht mehr.');

        const units = await tx.listBusinessUnits();
        const unit = data.businessUnitId
          ? units.find((candidate) => candidate.id === data.businessUnitId)
          : defaultUnit(units);
        if (!unit) {
          throw new TaxoneError(
            units.length > 0
              ? 'Diesen Betrieb gibt es nicht.'
              : `Es ist noch kein Betrieb angelegt. Das erledigt ${(await ctx.settingsOf(tx)).advisorLabel}.`,
          );
        }

        const known = distanceBetween(await tx.listDistances(), from.id, to.id);
        const oneWay = data.oneWayMeters ? roundMeters(data.oneWayMeters) : known?.meters;
        if (!oneWay) throw new TaxoneError('Bitte angeben, wie weit die einfache Strecke ist.');
        const at = ctx.stamp();
        if (!known || (data.rememberDistance && known.meters !== oneWay)) {
          await tx.upsertDistance({
            placeIds: pairOf(from.id, to.id),
            meters: oneWay,
            source: data.distanceSource ?? 'manual',
            updatedAt: at,
          });
        }

        const trip: Trip = {
          id: existing?.id ?? newId(),
          date: data.date,
          businessUnitId: unit.id,
          fromPlaceId: from.id,
          toPlaceId: to.id,
          from: snapshotOf(from),
          to: snapshotOf(to),
          roundTrip: data.roundTrip,
          oneWayMeters: oneWay,
          meters: data.roundTrip ? oneWay * 2 : oneWay,
          purpose: data.purpose,
          createdAt: existing?.createdAt ?? at,
          updatedAt: at,
        };
        await tx.upsertTrip(trip);
        await ctx.audit(tx, 'trip:save', null, {
          id: trip.id,
          date: trip.date,
          meters: trip.meters,
        });
        if (data.endDrive) {
          // In derselben Transaktion: Sonst fragt die Startseite weiter „Sind Sie angekommen?".
          const { drive, ...settings } = await ctx.settingsOf(tx);
          if (drive) await tx.saveSettings(settings);
        }
        return trip;
      });
    },

    deleteTrip(id: string): Promise<void> {
      return store.transaction(async (tx) => {
        const trip = await tx.getTrip(id);
        if (!trip) return;
        if (trip.statementId) {
          throw new TaxoneError('Diese Fahrt ist abgerechnet und lässt sich nicht mehr löschen.');
        }
        await tx.deleteTrip(id);
        await ctx.audit(tx, 'trip:delete', null, { id, date: trip.date, meters: trip.meters });
      });
    },

    /** Einfache Strecke zwischen zwei gespeicherten Orten über den Streckendienst der Host-Anwendung. */
    async lookupDistance(fromPlaceId: string, toPlaceId: string): Promise<{ meters: number }> {
      if (!ctx.distanceLookup) {
        throw new TaxoneError('Die Entfernung lässt sich hier nicht automatisch ermitteln.');
      }
      const places = await store.transaction((tx) => tx.listPlaces());
      const from = places.find((place) => place.id === fromPlaceId);
      const to = places.find((place) => place.id === toPlaceId);
      if (!from || !to) throw new TaxoneError('Einen der gewählten Orte gibt es nicht mehr.');
      // Die Anfrage läuft außerhalb der Transaktion.
      const meters = await ctx.distanceLookup(snapshotOf(from), snapshotOf(to));
      if (!meters || meters < 100 || meters > MAX_ONE_WAY_METERS) {
        throw new TaxoneError(
          'Für diese beiden Orte ließ sich keine Strecke finden. Bitte die Entfernung eingeben.',
        );
      }
      return { meters: roundMeters(meters) };
    },

    /**
     * Rechnet alle noch offenen Fahrten bis `until` ab: Nummer vergeben, Stand
     * einfrieren, Fahrten als abgerechnet kennzeichnen, PDF ablegen, Protokoll
     * fortschreiben. Alles in einer Transaktion.
     */
    issueTravelStatement(input: TravelStatementInput = {}): Promise<TravelStatement> {
      const data = parse(statementSchema, input);
      return store.transaction(async (tx) => {
        const settings = await ctx.settingsOf(tx);
        const issueDate = ctx.today();
        const until = data.until && data.until < issueDate ? data.until : issueDate;
        const open = (await tx.listOpenTrips()).filter((trip) => trip.date <= until).sort(byDay);
        if (open.length === 0) {
          throw new TaxoneError('Es gibt keine Fahrten, die noch abzurechnen sind.');
        }
        if (
          (data.expectedTrips !== undefined && data.expectedTrips !== open.length) ||
          (data.expectedFingerprint !== undefined &&
            data.expectedFingerprint !== (await settleFingerprint(open, settings.mileageRateCents)))
        ) {
          throw new TaxoneError(
            'Inzwischen hat sich an den Fahrten etwas geändert. Bitte die Übersicht noch einmal ansehen und dann abrechnen.',
          );
        }
        const rate = settings.mileageRateCents;
        if (!rate) {
          throw new TaxoneError(
            `Der Kilometersatz ist noch nicht festgelegt. Das erledigt ${settings.advisorLabel}.`,
          );
        }
        if (!settings.seller.name.trim()) {
          throw new TaxoneError('Bitte tragen Sie zuerst unter „Einstellungen" Ihren Namen ein.');
        }

        const trips: TravelStatementTrip[] = open.map((trip) => ({
          id: trip.id,
          date: trip.date,
          businessUnitId: trip.businessUnitId,
          from: trip.from,
          to: trip.to,
          roundTrip: trip.roundTrip,
          meters: trip.meters,
          purpose: trip.purpose,
          amountCents: tripAmountCents(trip.meters, rate),
          recordedAt: trip.createdAt,
        }));
        const units = await tx.listBusinessUnits();
        const groups: TravelStatementGroup[] = [];
        for (const trip of trips) {
          let group = groups.find((entry) => entry.businessUnitId === trip.businessUnitId);
          if (!group) {
            group = {
              businessUnitId: trip.businessUnitId,
              name: units.find((unit) => unit.id === trip.businessUnitId)?.name ?? 'Betrieb',
              trips: 0,
              meters: 0,
              amountCents: 0,
            };
            groups.push(group);
          }
          group.trips += 1;
          group.meters += trip.meters;
          group.amountCents += trip.amountCents;
        }

        const year = yearOf(issueDate);
        const no = await tx.nextNumber('travel', year);
        const { seller } = settings;
        const body = {
          id: newId(),
          number: formatNumber(TRAVEL_PREFIX, year, no),
          issuedAt: ctx.stamp(),
          issueDate,
          period: { start: trips[0]!.date, end: trips.at(-1)!.date },
          rateCentsPerKm: rate,
          seller: clean({
            name: seller.name,
            ownerName: seller.ownerName,
            street: seller.street,
            postalCode: seller.postalCode,
            city: seller.city,
          }),
          trips,
          groups,
          meters: trips.reduce((sum, trip) => sum + trip.meters, 0),
          amountCents: trips.reduce((sum, trip) => sum + trip.amountCents, 0),
        };
        const statement: TravelStatement = {
          ...body,
          contentHash: await travelStatementHash(body),
        };

        // Erst die Abrechnung, dann ihre Datei (wie bei Belegen).
        await tx.insertTravelStatement(statement);
        for (const trip of open) {
          await tx.upsertTrip({
            ...trip,
            statementId: statement.id,
            updatedAt: statement.issuedAt,
          });
        }
        // Die PDF druckt den contentHash und kann deshalb nicht in ihn eingehen. Ihr
        // Hash steht stattdessen im Protokoll; die Gesamtprüfung gleicht beide ab.
        let pdfSha256: string | undefined;
        if (ctx.renderer?.renderTravelStatement) {
          const bytes = await ctx.renderer.renderTravelStatement(statement);
          pdfSha256 = await sha256Hex(bytes);
          await tx.putFile({
            documentId: statement.id,
            kind: 'pdf',
            fileName: `${statement.number}.pdf`,
            mimeType: 'application/pdf',
            bytes,
            sha256: pdfSha256,
          });
        }
        await ctx.audit(tx, 'travel:issue', statement.id, {
          number: statement.number,
          trips: trips.length,
          meters: statement.meters,
          amountCents: statement.amountCents,
          contentHash: statement.contentHash,
          ...(pdfSha256 ? { pdfSha256 } : {}),
        });
        return statement;
      });
    },

    getTravelStatement(id: string): Promise<TravelStatementView | null> {
      return store.transaction(async (tx) => {
        const statement = await tx.getTravelStatement(id);
        if (!statement) return null;
        const files = await tx.listFileHashes({ documentId: id });
        return { statement, hasPdf: files.some((file) => file.kind === 'pdf') };
      });
    },

    // ----- Fahrten per Standort: Losfahren und Angekommen ----------------------
    // Fachregel TX1-FAH-002. taxone hält nur den Anfang der Fahrt fest und, an
    // gespeicherten Orten, wo sie liegen. Eine Spur der Fahrt entsteht nicht.

    /** Die laufende Fahrt; `null`, wenn keine läuft. */
    getDrive(): Promise<DriveStatus | null> {
      return store.transaction(async (tx) =>
        driveStatus((await ctx.settingsOf(tx)).drive, await tx.listPlaces(), ctx.stamp()),
      );
    },

    /**
     * „Losfahren": merkt sich Zeit und Standort. Liegt der Standort an einem
     * gespeicherten Ort, ist das der Start; sonst fragt taxone bei der Ankunft.
     * Eine schon laufende Fahrt wird ersetzt.
     */
    async startDrive(input: DriveInput = {}): Promise<DriveStatus> {
      const data = parse(driveSchema, input);
      return store.transaction(async (tx) => {
        const settings = await ctx.settingsOf(tx);
        const places = await tx.listPlaces();
        const position = usable(data.position);
        const drive: Drive = {
          startedAt: ctx.stamp(),
          fromPlaceId: placeAt(places, position)?.id ?? null,
          ...(position ? { fromPosition: position } : {}),
        };
        await tx.saveSettings({ ...settings, drive });
        return driveStatus(drive, places, drive.startedAt)!;
      });
    },

    /** Die laufende Fahrt verwerfen (versehentlich getippt, doch nicht gefahren). */
    cancelDrive(): Promise<void> {
      return store.transaction(async (tx) => {
        const { drive: _drive, ...settings } = await ctx.settingsOf(tx);
        await tx.saveSettings(settings);
      });
    },

    /**
     * „Angekommen": was taxone über die Fahrt schon weiß. Ändert nichts; die
     * Oberfläche fragt, was fehlt, und schließt mit `completeDrive` ab. Bei
     * einer vergessenen Fahrt (`stale`) zählt der jetzige Standort nicht: Sie
     * ist längst woanders, also fragt taxone nach dem Ziel.
     */
    async getDriveArrival(input: DriveInput = {}): Promise<DriveArrival> {
      const data = parse(driveSchema, input);
      return store.transaction(async (tx) => {
        const settings = await ctx.settingsOf(tx);
        const all = await tx.listPlaces();
        const units = await tx.listBusinessUnits();
        const drive = driveStatus(settings.drive, all, ctx.stamp());
        const here = drive?.stale ? undefined : usable(data.position);
        const from = all.find((place) => place.id === drive?.from?.id) ?? null;
        const to = placeAt(
          all.filter((place) => place.id !== from?.id),
          here,
        );
        const start = settings.drive?.fromPosition ?? from?.position;
        return {
          today: ctx.today(),
          drive,
          date: drive?.date ?? ctx.today(),
          from,
          to,
          straightMeters: start && here ? metersBetween(start, here) : null,
          places: sortPlaces(all),
          distances: await tx.listDistances(),
          purposes: await recentPurposes(tx),
          businessUnits: units,
          defaultBusinessUnitId: defaultUnit(units)?.id ?? null,
        };
      });
    },

    /**
     * Schließt die Fahrt ab: legt neue Orte an, trägt die Fahrt ein, merkt sich
     * die Standorte an den Orten und vergisst die laufende Fahrt. Scheitert das
     * Eintragen, bleibt die laufende Fahrt bestehen. Gibt es noch keinen
     * Ausgangsort, wird der Start dazu.
     */
    async completeDrive(input: DriveCompleteInput): Promise<Trip> {
      const data = parse(driveCompleteSchema, input);
      // Zweimal derselbe neue Name: ablehnen, bevor ein Ort angelegt ist.
      const [fromName, toName] = [data.from, data.to].map((choice) =>
        'name' in choice ? textKey(choice.name) : null,
      );
      if (fromName && fromName === toName) {
        throw new TaxoneError('Start und Ziel sind derselbe Ort.');
      }
      const before = await store.transaction(async (tx) => ({
        drive: (await ctx.settingsOf(tx)).drive,
        places: await tx.listPlaces(),
      }));
      // Bei einer vergessenen Fahrt sagt der jetzige Standort nichts über das Ziel.
      const arrival =
        before.drive && driveIsStale(before.drive.startedAt, ctx.stamp())
          ? undefined
          : usable(data.position);
      const departure = before.drive?.fromPosition;

      /** Ein gewählter Ort oder ein neuer mit diesem Namen; ein gleichnamiger wird wiederverwendet. */
      const resolve = async (choice: z.output<typeof placeChoice>) => {
        if ('placeId' in choice) {
          const place = before.places.find(
            (entry) => entry.id === choice.placeId && !entry.archived,
          );
          if (!place) throw new TaxoneError('Einen der gewählten Orte gibt es nicht mehr.');
          return place;
        }
        const same = twinOf(before.places, choice.name);
        if (same) return same;
        // Ohne Standort: Ob er sich merken lässt, entscheidet erst der Abschluss unten.
        return api.savePlace({ name: choice.name });
      };
      const from = await resolve(data.from);
      const to = await resolve(data.to);

      const trip = await api.saveTrip({
        date: before.drive ? todayInGermany(new Date(before.drive.startedAt)) : ctx.today(),
        fromPlaceId: from.id,
        toPlaceId: to.id,
        roundTrip: data.roundTrip,
        purpose: data.purpose,
        ...(data.oneWayMeters ? { oneWayMeters: data.oneWayMeters } : {}),
        ...(data.businessUnitId ? { businessUnitId: data.businessUnitId } : {}),
      });

      await store.transaction(async (tx) => {
        // Wo ein Ort liegt, merkt sich taxone beim ersten Mal; ein gemerkter Standort bleibt.
        // Gemerkt wird nur, was eindeutig ist: Der Punkt liegt an keinem anderen Ort und
        // nicht nah am anderen Ende der Fahrt (etwa „Angekommen" erst zurück am Start).
        for (const [place, point, other] of [
          [from, departure, arrival ?? to.position],
          [to, arrival, departure ?? from.position],
        ] as const) {
          const places = await tx.listPlaces();
          const current = places.find((entry) => entry.id === place.id);
          if (!current || current.position || !learnable(point)) continue;
          if (
            placeAt(
              places.filter((entry) => entry.id !== place.id),
              point,
            )
          )
            continue;
          if (other && metersBetween(point, other) <= PLACE_RADIUS_METERS) continue;
          await tx.upsertPlace({ ...current, position: point });
          // Nur dass der Ort jetzt einen Standort hat, nicht wo er liegt.
          await ctx.audit(tx, 'place:position', null, { id: current.id });
        }
        // Ohne Ausgangsort fände „Fahrt eintragen" keinen Start: Der Start dieser Fahrt
        // wird es. Ändern lässt er sich auf der Seite „Orte".
        const places = await tx.listPlaces();
        const start = places.find((entry) => entry.id === from.id && !entry.archived);
        if (start && !places.some((entry) => entry.isBase && !entry.archived)) {
          await tx.upsertPlace({ ...start, isBase: true });
          await ctx.audit(tx, 'place:save', null, { id: start.id, isBase: true, archived: false });
        }
        const { drive: _drive, ...settings } = await ctx.settingsOf(tx);
        await tx.saveSettings(settings);
      });
      return trip;
    },
  };
  return api;
}
