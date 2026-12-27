// =============================================================================
// Anwendungsfälle von taxone. Jede Methode läuft in genau einer Transaktion
// des Speichers. Oberfläche und Host-Anwendung (Standalone oder Portal) rufen
// ausschließlich diese Schicht auf.
// =============================================================================

import { productNameOf } from './brand';
import type { ServiceRecord } from './pdf/record';
import { z } from 'zod';
import {
  asIssuedOn,
  catalogItemUsable,
  projectHours,
  checkDocument,
  hasErrors,
  rewriteFamily,
  unclaimedPaymentOf,
  unclaimedPayments,
} from './checks';
import { DAY_LIMITS, earlyPaymentQuestion, paidLongBeforeInvoice } from './client';
import { DEFAULT_DAILY, dailyAskDay, usablePlanSlots, weekdayOf } from './daily';
import type { BankTransaction } from './bank';
import { bankQuestionCount, createBankService } from './bank-service';
import { createDailyService } from './daily-service';
import {
  addDays,
  fmtDate,
  hourInGermany,
  isIsoDate,
  isPlausibleDate,
  todayInGermany,
  yearOf,
  type IsoDate,
} from './dates';
import { buildCiiXml } from './einvoice/cii';
import { effectiveServiceDate, invoiceDataOf, type InvoiceData } from './einvoice/model';
import type { ReadInvoice } from './einvoice/read';
import { eInvoiceObligation, type Obligation } from './einvoice/obligation';
import { bankPage, type BankPage } from './bank-page';
import {
  DOCUMENT_STATES,
  LIST_PAGE,
  OVERVIEW_ROWS,
  documentInUnit,
  isOverdue,
  pageInfo,
  type DocumentState,
  type PageInfo,
} from './pages';
import { TaxoneError } from './errors';
import { canonicalJson, sha256Hex } from './hash';
import {
  HASH_BLOCK,
  checkHealth,
  type HealthProof,
  type HealthReport,
  type HealthSource,
} from './health';
import { bookingInPeriod, invoiceBookings, sumCents } from './ledger';
import { formatIban, isValidIban } from './iban';
import {
  RATE_DECIMALS_MESSAGE,
  dateInText,
  linesAtCatalog,
  rateHasTwoDecimals,
  textWithoutDay,
  vatComplete,
} from './editor-lines';
import { documentHash } from './integrity';
import { customPriceInMode, defaultPriceMode, priceInMode } from './pricing';
import type { AuditDraft, AuditEntry, Block, Store, StoreTx } from './store';
import { computeTotals } from './tax';
import {
  fmtInboundAmount,
  inboundDebitDue,
  inboundEuroCents,
  inboundForeign,
  inboundOverdue,
  inboundSignedCents,
  inboundToPay,
  inboundWaiting,
  signedForDocType,
  type InboundInvoice,
} from './inbound';
import { DEFAULT_DESIGN, type InvoiceDesign, type LogoFile } from './design';
import { createDesignService } from './design-service';
import {
  createInboundService,
  type DocumentReader,
  type ReadingResult,
  type ReadingRun,
} from './inbound-service';
import { createLedgerService } from './ledger-service';
import { MAX_BUDGET_HOURS, fmtEUR, normalizeQuantity } from './money';
import { unprintable, unprintableMessage } from './pdf-charset';
import { createPackageService } from './package-service';
import { invoiceDueCents, receivedCents, withTaken, withoutTaken } from './payments';
import { createMonthlyService, seriesDueCount, type DocumentMailer } from './monthly-service';
import { DEFAULT_ONBOARDING } from './onboarding';
import { createOnboardingService } from './onboarding-service';
import { questionOpen, questionUnseen, type AdvisorQuestion } from './questions';
import { createQuestionService } from './questions-service';
import { bookingOf, customersOf, moneyInvoices, relatedInvoices, unclaimedMoney } from './reads';
import { nextStepOf, type NextStep } from './steer';
import { createTravelService, type DistanceLookup } from './travel-service';
import { driveIsStale, type TravelStatement } from './travel';
import { clean, formatNumber, newId, parse } from './util';

export { formatNumber } from './util';
import {
  UNITS,
  type BusinessUnit,
  type CatalogItem,
  type Customer,
  type CustomerProject,
  type CustomerSnapshot,
  type Document,
  type DocumentKind,
  type DocumentLine,
  type Finding,
  type PriceMode,
  type Seller,
  type Settings,
  type StoredFile,
  type Totals,
  type UnitCode,
  type VatTreatment,
} from './types';

// ----- Eingaben ---------------------------------------------------------------

const isoDate = z.string().refine(isIsoDate, 'Bitte ein gültiges Datum angeben.');
/** Höchster Einzelpreis: eine Million Euro, am Beleg wie im Katalog. */
const MAX_PRICE_CENTS = 100_000_000;
const unitCode = z.enum(Object.keys(UNITS) as [UnitCode, ...UnitCode[]]);

const vatSchema = z.discriminatedUnion('kind', [
  // Kategorie S der E-Rechnung verlangt einen Satz über null (TX1-KAT-001).
  z.object({
    kind: z.literal('taxable'),
    ratePercent: z
      .number()
      .gt(0, 'Bitte einen Steuersatz über 0 % eingeben.')
      .max(100)
      .refine(rateHasTwoDecimals, RATE_DECIMALS_MESSAGE),
  }),
  z.object({
    kind: z.literal('exempt'),
    reason: z.string().trim().max(300),
    ustg4No: z.number().int().min(1).max(29).optional(),
  }),
]);

const draftSchema = z.object({
  id: z.string().optional(),
  kind: z.enum(['invoice', 'offer']),
  customerId: z.string().nullable(),
  /** Projekt des Kunden; `null` nimmt es heraus, ohne Angabe bleibt es. */
  projectId: z.string().nullable().optional(),
  /**
   * Belegdatum. Ohne Angabe trägt der Beleg den Tag des Ausstellens; als gewählt
   * gilt ein Datum, das vom heutigen abweicht (TX1-PFL-003).
   */
  issueDate: isoDate.optional(),
  serviceDate: isoDate.nullable().optional(),
  servicePeriod: z.object({ start: isoDate, end: isoDate }).nullable().optional(),
  priceMode: z.enum(['net', 'gross']).optional(),
  notes: z.string().max(2000).optional(),
  /**
   * `updatedAt` des Entwurfs, wie ihn der Editor geladen hat. Hat sich der
   * Entwurf seitdem geändert (etwa durch die Tagesfrage), speichert taxone
   * nichts, statt fremde Positionen zu überschreiben. Ohne Angabe kein Vergleich.
   */
  baseUpdatedAt: z.string().max(40).optional(),
  lines: z
    .array(
      z.object({
        id: z.string().optional(),
        catalogItemId: z.string().nullable(),
        // Erst auf drei Nachkommastellen, dann geprüft: So rechnen Beträge,
        // Storno und XML mit derselben Menge, auch wenn der Assistent 0,0625 schickt.
        quantity: z.number().transform(normalizeQuantity).pipe(z.number().min(0).max(1_000_000)),
        unitPriceCents: z.number().int().min(0).max(MAX_PRICE_CENTS).optional(),
        name: z.string().trim().max(200).optional(),
        description: z.string().trim().max(1000).optional(),
        /** Tag der Leistung dieser Position; ohne Angabe bleibt der bisherige. */
        date: isoDate.optional(),
        unit: unitCode.optional(),
        vat: vatSchema.optional(),
        businessUnitId: z.string().optional(),
      }),
    )
    .max(200, 'Ein Beleg hat höchstens 200 Positionen.'),
});
export type DraftInput = z.input<typeof draftSchema>;

const customerSchema = z.object({
  id: z.string().optional(),
  kind: z.enum(['private', 'business', 'public']),
  name: z.string().trim().min(1, 'Bitte einen Namen eingeben.').max(200),
  contactName: z.string().trim().max(200).optional(),
  street: z.string().trim().max(200),
  postalCode: z.string().trim().max(20),
  city: z.string().trim().max(120),
  countryIso: z.string().trim().length(2).default('DE'),
  email: z
    .union([z.literal(''), z.email('Bitte eine gültige E-Mail-Adresse eingeben.')])
    .optional(),
  vatId: z.string().trim().max(20).optional(),
  buyerReference: z.string().trim().max(100).optional(),
  /** Die Projekte des Kunden als ganze Liste; ohne Angabe bleiben sie, wie sie sind. */
  projects: z
    .array(
      z.object({
        id: z.string().optional(),
        label: z
          .string()
          .trim()
          .min(1, 'Bitte eine Bezeichnung für das Projekt eingeben.')
          .max(120),
        reference: z.string().trim().max(60).optional(),
        archived: z.boolean().optional(),
        /** Bewilligte Stunden; ohne Angabe gibt es kein Kontingent. */
        budgetHours: z.number().positive().max(MAX_BUDGET_HOURS).optional(),
      }),
    )
    .max(60, 'Das sind zu viele Projekte für einen Kunden.')
    .optional(),
});
export type CustomerInput = z.input<typeof customerSchema>;

/** Seitenzahl einer Liste, ab 1; ohne Angabe die erste. */
const pageNumber = z.number().int().min(1).max(1_000_000).default(1);

const customerPageSchema = z.object({
  text: z.string().trim().max(200).default(''),
  page: pageNumber,
});

const editorCustomerSchema = z.object({
  text: z.string().trim().max(200).default(''),
  id: z.string().max(80).optional(),
  documentId: z.string().max(80).optional(),
});

const documentPageSchema = z.object({
  kind: z.enum(['invoice', 'offer']),
  state: z.enum(DOCUMENT_STATES).nullish(),
  year: z.number().int().min(0).max(9999).nullish(),
  page: pageNumber,
  businessUnitId: z.string().max(80).nullish(),
});

const documentSearchSchema = z.object({
  kinds: z.array(z.enum(['invoice', 'offer', 'cancellation'])),
  state: z.enum(DOCUMENT_STATES).optional(),
  text: z.string().max(200).optional(),
  limit: z.number().int().min(1).max(LIST_PAGE),
  businessUnitId: z.string().max(80).nullish(),
});

const catalogSchema = z.object({
  id: z.string().optional(),
  businessUnitId: z.string().min(1),
  name: z.string().trim().min(1, 'Bitte eine Bezeichnung eingeben.').max(200),
  description: z.string().trim().max(1000).optional(),
  unit: unitCode,
  price: z.object({
    cents: z.number().int().min(0).max(MAX_PRICE_CENTS),
    mode: z.enum(['net', 'gross']),
  }),
  vat: vatSchema.nullable(),
  active: z.boolean().default(true),
  /** Eine Datenbank der Host-Anwendung speichert die Zahl vielleicht mit 32 Bit. */
  sortOrder: z.number().int().min(0).max(1_000_000).optional(),
  revenueAccount: z.string().trim().max(20).optional(),
});
export type CatalogInput = z.input<typeof catalogSchema>;

const priceSchema = z.object({
  id: z.string().min(1),
  cents: z
    .number()
    .int('Bitte den Preis in Euro und Cent angeben.')
    .min(0, 'Der Preis kann nicht negativ sein.')
    .max(MAX_PRICE_CENTS, 'Dieser Preis ist zu hoch.'),
});
export type CatalogPriceInput = z.input<typeof priceSchema>;

/**
 * Freigabe einer Leistung (TX1-KAT-001). Der Name der freigebenden Person
 * belegt die Freigabe und steht deshalb an der Leistung und im Protokoll.
 */
const approveSchema = z.object({
  id: z.string().min(1).max(80),
  by: z
    .string()
    .trim()
    .min(1, 'Bitte den Namen der freigebenden Person angeben.')
    .max(120, 'Der Name ist zu lang.'),
});

// Einzelne Argumente der Belegmethoden. Die Host-Anwendung reicht sie von außen
// durch; was davon im Protokoll oder im Nummernkreis landet, bleibt dort für immer.
const offerStatusSchema = z.enum(['accepted', 'declined', 'open'], {
  error: 'Diesen Stand gibt es für ein Angebot nicht.',
});
const copyKindSchema = z
  .enum(['invoice', 'offer'], { error: 'Kopieren lässt sich nur als Rechnung oder als Angebot.' })
  .optional();
/** Grund eines Stornos; so lang wie das Feld im Dialog. Ohne Angabe „Storno". */
const cancelReasonSchema = z
  .string({ error: 'Bitte den Grund als Text angeben.' })
  .trim()
  .max(200, 'Der Grund ist zu lang. Bitte höchstens 200 Zeichen.')
  .optional();

/**
 * Zahlungsziel oder Gültigkeit in ganzen Tagen, mit denselben Grenzen wie im
 * Formular. Die Meldungen setzt `parse` auf Deutsch ein (./util.ts).
 */
function daysSchema(field: keyof typeof DAY_LIMITS) {
  const { min, max } = DAY_LIMITS[field];
  return z.number().int().min(min).max(max);
}

const settingsSchema = z.object({
  seller: z.object({
    name: z.string().trim().max(200),
    ownerName: z.string().trim().max(200).optional(),
    street: z.string().trim().max(200),
    postalCode: z.string().trim().max(20),
    city: z.string().trim().max(120),
    countryIso: z.string().trim().length(2).default('DE'),
    /** Steuerliche Kennungen; ohne Angabe bleiben sie, eine leere Angabe entfernt sie. */
    taxNumber: z.string().trim().max(30).optional(),
    vatId: z.string().trim().max(20).optional(),
    email: z.string().trim().max(200).optional(),
    phone: z.string().trim().max(60).optional(),
    // Geprüft, damit kein Tippfehler auf jede Rechnung und in den GiroCode
    // gelangt; gespeichert in Vierergruppen, so lässt sie sich gut abschreiben.
    // Die Grenze lässt Platz für doppelte Leerzeichen; die Prüfung kürzt sie weg.
    iban: z
      .string()
      .trim()
      .max(60)
      .refine(
        (value) => !value || isValidIban(value),
        'Diese IBAN stimmt nicht. Bitte noch einmal vom Kontoauszug abschreiben.',
      )
      .transform((value) => (value ? formatIban(value) : value))
      .optional(),
    // Wie auf der Bankkarte getippt, mit Leerzeichen und klein: gespeichert
    // ohne Leerzeichen und groß, erst dann gezählt.
    bic: z
      .string()
      .transform((value) => value.replace(/\s+/g, '').toUpperCase())
      .pipe(z.string().max(11))
      .optional(),
    bankName: z.string().trim().max(120).optional(),
  }),
  greetingName: z.string().trim().max(120),
  paymentTermDays: daysSchema('paymentTermDays'),
  offerValidDays: daysSchema('offerValidDays'),
});
export type SettingsInput = z.input<typeof settingsSchema>;

const advisorSettingsSchema = z.object({
  advisorLabel: z.string().trim().min(1, 'Bitte eine Bezeichnung eingeben.').max(80),
  smallBusiness: z.boolean(),
  priorYearRevenueOver800k: z.boolean(),
  strictApproval: z.boolean(),
  /** Kilometersatz in Cent; `null` nimmt die Festlegung zurück. Ohne Angabe bleibt er. */
  mileageRateCents: z.number().int().min(1).max(500).nullable().optional(),
  /** Steuernummer und USt-IdNr. für die Nutzerin sperren. Ohne Angabe bleibt die Sperre. */
  lockTaxIds: z.boolean().optional(),
  /** Konten legt nur die betreuende Stelle an. Ohne Angabe bleibt die Sperre. */
  lockAccounts: z.boolean().optional(),
  /** Steuerliche Kennungen; ohne Angabe bleiben sie, eine leere Angabe entfernt sie. */
  taxNumber: z.string().trim().max(30).optional(),
  vatId: z.string().trim().max(20).optional(),
  /** Verkäuferkennung (BT-29) für die E-Rechnung ohne USt-IdNr.; wie die Kennungen oben. */
  sellerId: z.string().trim().max(100).optional(),
});
export type AdvisorSettingsInput = z.input<typeof advisorSettingsSchema>;

const businessUnitSchema = z.object({
  id: z.string().optional(),
  kind: z.enum(['LUF', 'TGPT', 'OTHER']),
  name: z.string().trim().min(1, 'Bitte einen Namen eingeben.').max(80),
  shortName: z.string().trim().min(1, 'Bitte eine Kurzform eingeben.').max(12),
  fiscalYearStartMonth: z.number().int().min(1).max(12),
});
export type BusinessUnitInput = z.input<typeof businessUnitSchema>;

// ----- Sichten ----------------------------------------------------------------

export interface DocumentView {
  document: Document;
  customer: Customer | null;
  totals: Totals;
  findings: Finding[];
  /** Nur bei Rechnungen. */
  obligation: Obligation | null;
  overdue: boolean;
  cancels: { id: string; number: string | null } | null;
  cancelledBy: { id: string; number: string | null } | null;
  /** Bei einer Rechnung, die eine stornierte neu schreibt: die stornierte (TX1-STO-001). */
  replaces?: { id: string; number: string | null } | null;
  /**
   * Bei einer stornierten Rechnung und ihrem Stornobeleg: die Rechnung, die sie
   * neu schreibt (bei mehreren die jüngste); `null`, solange es keine gibt. Dann bietet
   * die Oberfläche „Richtige Rechnung schreiben" an (`correctCancelled`).
   */
  replacedBy?: { id: string; number: string | null; status: Document['status'] } | null;
  /**
   * Nur bei einer offenen Rechnung, die eine bezahlte stornierte neu schreibt:
   * das Geld, das dort eingegangen war, solange es keine andere neue Rechnung
   * trägt. Die Oberfläche fragt, ob es zu dieser Rechnung gehört, und vermerkt
   * es dann mit `markPaid(id, paidAt)`. Von selbst zieht es nicht um: Betrag
   * oder Kunde können sich geändert haben.
   */
  earlierPayment?: { paidAt: IsoDate; grossCents: number; number: string | null } | null;
  /**
   * Nur bei einer stornierten, bezahlten Rechnung, deren Geld keine Rechnung
   * trägt und zu der keine neue offen oder angefangen ist (`unclaimedPayments`
   * in ./checks.ts): Tag und Betrag. Die Oberfläche fragt, was mit dem Geld ist:
   * „Richtige Rechnung schreiben" (`correctCancelled`), „Zurückgezahlt am …"
   * (`markRefunded`), „Es kam kein Geld" (`markUnpaid`) oder „Weiß nicht"
   * (`askAdvisor` mit dieser Rechnung).
   */
  unclaimedPayment?: { paidAt: IsoDate; grossCents: number } | null;
  /**
   * Nur zusammen mit `unclaimedPayment`: offene oder bezahlte Rechnungen
   * desselben Kunden, angelegt nach dieser, die keine stornierte neu schreiben
   * und noch kein Geld einer stornierten tragen, die jüngste zuerst (höchstens
   * drei). Eine davon kann die richtige sein, von Hand geschrieben: Dann fragt
   * die Oberfläche zuerst „Gehört das Geld zu …?" und vermerkt es mit
   * `assignPayment`, statt eine weitere Rechnung schreiben zu lassen.
   */
  paymentCandidates?: Array<{
    id: string;
    number: string | null;
    status: 'open' | 'paid';
    grossCents: number;
    /** Wie in `DocumentSummary`: was nach Teilzahlungen noch offen ist. */
    dueCents?: number;
  }>;
  /**
   * Bei einer stornierten Rechnung, deren Geld zu einer anderen gehört
   * (`assignPayment`), und bei ihrem Stornobeleg: diese.
   */
  paymentTo?: { id: string; number: string | null } | null;
  /**
   * Nur zusammen mit `paymentTo` an einer stornierten Rechnung: `true`, wenn
   * „Zurücknehmen" (`assignPayment(id, null)`) die andere Rechnung wieder öffnet.
   * Das gilt nur, wenn erst die Zuordnung sie bezahlt hat, sie noch bezahlt ist,
   * den Tag des Geldes trägt und keine Buchung vom Konto hat (wie `reopenAssigned`).
   * Ist sie inzwischen storniert, bleibt sie es; trägt sie dort nur dieses Geld,
   * fällt ihr Zahlungstag mit weg, und taxone fragt nur hier wieder danach.
   */
  paymentToReopens?: boolean;
  /**
   * Das Gegenstück zu `paymentTo`: die stornierten Rechnungen, deren Geld zu
   * dieser gehört. Die Oberfläche nennt sie, etwa „Bezahlt mit dem Geld der
   * stornierten Rechnung …". Nimmt die Nutzerin hier die Zahlung zurück, fällt
   * die Zuordnung weg, und taxone fragt dort wieder nach dem Geld. Außer das
   * Geld ist dort als zurückgezahlt vermerkt (`refundedAt`, etwa nach
   * „Zurückgebucht"): Dann fragt dort niemand mehr danach.
   */
  paymentFrom?: Array<{ id: string; number: string | null; refundedAt?: IsoDate }>;
  /**
   * Buchungstag der Buchung vom Konto, deren resolution {kind:'invoice', refId}
   * auf diese Rechnung zeigt; sonst null. Bei einer stornierten, bezahlten
   * Rechnung auch eine, die dasselbe Geld an ihrer Kette oder an einer Rechnung
   * vermerkt, deren Geld ihr zugeordnet ist: Dann kam das Geld, und „Es kam kein
   * Geld" lehnt der Kern ab.
   */
  bankBookingDate?: IsoDate | null;
  /**
   * Nur bei einem Angebot: die Rechnung daraus, wie sie jetzt gilt. Ist sie
   * storniert und neu geschrieben, die neue (bei mehreren die jüngste). `null`,
   * wenn es keine gibt, auch wenn der Verweis ins Leere geht; dann lässt sich
   * das Angebot wieder umwandeln (`convertOfferToInvoice`).
   */
  invoice?: { id: string; number: string | null; status: Document['status'] } | null;
  hasPdf: boolean;
  hasXml: boolean;
  /** Zu dieser Rechnung gibt es einen Leistungsnachweis (TX1-PRJ-003). */
  hasRecord: boolean;
}

export interface DocumentSummary {
  id: string;
  kind: DocumentKind;
  status: Document['status'];
  number: string | null;
  customerName: string;
  /** Projekt des Kunden, zu dem der Beleg gehört. */
  projectLabel?: string;
  issueDate: IsoDate;
  dueDate: IsoDate | null;
  /** Der ganze Betrag des Belegs; bei einer Rechnung das, was der Kunde schuldet. */
  grossCents: number;
  /**
   * Nur in der Ansicht eines Betriebs, bei einer offenen oder bezahlten Rechnung
   * mit Positionen auch anderer Betriebe: der Anteil dieses Betriebs (`label`
   * ist seine Kurzform), wie ihn die Konten buchen. Summen der Ansicht rechnen
   * mit ihm; die Zeile nennt ihn neben dem ganzen Betrag. `dueCents` wie an der Rechnung.
   */
  unitShare?: { label: string; grossCents: number; dueCents?: number };
  /**
   * Nur bei einer offenen Rechnung mit Teilzahlungen vom Kontoauszug: was davon
   * noch offen ist (TX1-BNK-001). Fehlt die Angabe, ist es der ganze Betrag.
   */
  dueCents?: number;
  overdue: boolean;
  updatedAt: string;
}

/** Was `listDocumentPage` zeigen soll; ohne Angaben die erste Seite von allem. */
export interface DocumentPageInput extends UnitFilter {
  /** `invoice`: Rechnungen samt Stornobelegen. */
  kind: 'invoice' | 'offer';
  state?: DocumentState | null;
  /** Kalenderjahr des Belegdatums. */
  year?: number | null;
  /** Ab 1; hinter der letzten Seite kommt die letzte. */
  page?: number;
}

export interface DocumentPage extends PageInfo {
  /** Die zuletzt geänderten zuerst. */
  documents: DocumentSummary[];
  state: DocumentState | null;
  year: number | null;
  /** Jahre mit Belegen, das neueste zuerst. */
  years: number[];
  /** Im gewählten Jahr: alle und je Filter. */
  counts: Record<'all' | DocumentState, number>;
}

/** Suche nach Belegen, etwa durch den Assistenten. */
export interface DocumentSearch extends UnitFilter {
  kinds: readonly DocumentKind[];
  state?: DocumentState;
  /** Teil des Kundennamens oder der Belegnummer. */
  text?: string;
  limit: number;
}

export interface CustomerPageInput {
  /** Teil von Name, Ansprechperson, Projekt, Ort oder Kundennummer. */
  text?: string;
  /** Ab 1; hinter der letzten Seite kommt die letzte. */
  page?: number;
}

export interface CustomerPage extends PageInfo {
  customers: Customer[];
  /** Die Suche, wie sie gilt; leer ohne Suche. */
  text: string;
  /** So viele Kunden gibt es ohne Suche. */
  all: number;
}

/**
 * Die Startseite. Von jeder Liste nur den Anfang (`OVERVIEW_ROWS`) und wie viele
 * es zusammen sind (TX1-LST-001). Die Gesamtprüfung gehört nicht dazu: Sie rechnet
 * den ganzen Bestand nach, und darauf soll die Startseite nicht warten (`getHealth`).
 */
export interface Overview {
  today: IsoDate;
  settings: Settings;
  /** Die zuerst fälligen zuerst. */
  openInvoices: DocumentSummary[];
  openInvoiceCount: number;
  /**
   * Was an den offenen Rechnungen noch offen ist, ohne Teilzahlungen; in der
   * Ansicht eines Betriebs nur sein Anteil (`unitShare`).
   */
  openInvoiceCents: number;
  /** Zählt in `openInvoiceCents` von einer Rechnung nur der Anteil des Betriebs: sein kurzer Name. */
  openShareLabel: string | null;
  overdueCount: number;
  /** Die zuletzt geänderten zuerst, wie `drafts`. */
  openOffers: DocumentSummary[];
  openOfferCount: number;
  drafts: DocumentSummary[];
  draftCount: number;
  /**
   * Das Geld, das im Kalenderjahr gekommen ist, wie die Konten es buchen: jede
   * Teilzahlung an ihrem Tag, ohne Skonto. In der Ansicht eines Betriebs nur sein Anteil.
   */
  paidThisYearCents: number;
  /** Der eine Schritt, der als Nächstes dran ist (./steer.ts). */
  nextStep: NextStep;
  /**
   * Geld zu stornierten Rechnungen, über das noch niemand entschieden hat
   * (`unclaimedPayments` in ./checks.ts, TX1-STO-001), die älteste Zahlung
   * zuerst. Ohne Rechnungen, zu denen nach dem Storno eine Frage an die
   * betreuende Stelle gestellt und noch nicht beantwortet ist. Die Belegseite
   * der Rechnung fragt, was damit ist.
   */
  unclaimedPayments: Array<{
    id: string;
    number: string | null;
    customerName: string;
    paidAt: IsoDate;
    cents: number;
  }>;
  /**
   * Eingangsrechnungen: neu, zu bezahlen (geprüft, ohne Lastschriften und
   * Gutschriften an den Betrieb; Summe) und überfällig.
   */
  inbound: {
    newCount: number;
    toPayCount: number;
    toPayCents: number;
    /** Davon in fremder Währung ohne Betrag in Euro; in toPayCents zählen sie nicht mit. */
    toPayForeignCount: number;
    overdueCount: number;
    /** Wartet in der Zuordnung auf Antworten. */
    waitingCount: number;
    /** Liegt bei der betreuenden Stelle. */
    handedOverCount: number;
  };
  /** Fragen an die betreuende Stelle: offene und Antworten, die noch niemand gesehen hat. */
  questions: { openCount: number; unseenCount: number };
  /** Kontoauszug: Buchungen, zu denen taxone eine Frage hat. */
  bank: { questionCount: number };
}

export interface EditorCustomerInput {
  /** Teil von Name, Ort oder Kundennummer; ohne Angabe die ersten nach dem Namen. */
  text?: string;
  /** Statt der Suche genau dieser Kunde, etwa der eines angefangenen Stands im Browser. */
  id?: string;
  /** Der Entwurf im Editor: Seine Stunden zählen in `projectHours` nicht mit. */
  documentId?: string;
}

/** Kunden zur Wahl im Editor, ohne die stillgelegten (TX1-LST-001). */
export interface EditorCustomers {
  /** Höchstens eine Seite (`LIST_PAGE`), nach Namen. */
  customers: Customer[];
  /** So viele passen zur Suche. */
  total: number;
  /** Wie `EditorData.projectHours`, zu diesen Kunden. */
  projectHours: Record<string, number>;
}

export interface EditorData {
  settings: Settings;
  businessUnits: BusinessUnit[];
  /**
   * Zur Wahl: die ersten nach dem Namen (`LIST_PAGE`), dazu der Kunde des Entwurfs.
   * Sind es weniger als `customerCount`, findet der Editor die übrigen über die
   * Suche (`findEditorCustomers`).
   */
  customers: Customer[];
  /** So viele Kunden stehen insgesamt zur Wahl. */
  customerCount: number;
  catalog: CatalogItem[];
  document: Document | null;
  today: IsoDate;
  /** Je Projekt mit Kontingent, das einer der Kunden hat: Stunden, die andere Belege schon tragen. */
  projectHours: Record<string, number>;
}

/** Erzeugt die lesbare PDF; bei Rechnungen wird die XML eingebettet. */
export interface DocumentRenderer {
  /** `design`: Aussehen samt Logo; ohne Angabe das Standardaussehen. */
  render(
    data: InvoiceData,
    xml: string | null,
    design?: (InvoiceDesign & { logoFile?: LogoFile | null }) | null,
  ): Promise<Uint8Array>;
  /** Leistungsnachweis zu einer Rechnung. Fehlt die Methode, bietet taxone keinen an. */
  renderServiceRecord?(record: ServiceRecord): Promise<Uint8Array>;
  /** Fahrtkostenabrechnung als PDF. Fehlt die Methode, entsteht keine Datei. */
  renderTravelStatement?(statement: TravelStatement): Promise<Uint8Array>;
  /**
   * Eingebettete XML-Dateien einer fremden PDF (ZUGFeRD). Fehlt die Methode,
   * gilt jede PDF im Eingang als Rechnung ohne lesbare Daten.
   */
  readEmbeddedXml?(pdf: Uint8Array): Promise<{ fileName: string; bytes: Uint8Array }[]>;
  /**
   * Wie readEmbeddedXml, liest die E-Rechnung aber gleich mit (im Worker der
   * Host-Anwendung). Hat der Renderer sie, nimmt der Eingang sie statt readEmbeddedXml.
   */
  readEmbeddedInvoice?(pdf: Uint8Array): Promise<ReadInvoice | null>;
}

/**
 * Was nach oder neben einer Änderung schiefging und sie nicht aufhält: der
 * Abgleich mit dem Konto, das Lesen eines Belegs, das Verschicken einer E-Mail.
 * Nur der Schritt, die Art des Fehlers und, wenn er einen trägt, sein Code;
 * nie die Meldung, denn darin können Namen und Beträge stehen.
 */
export interface BackgroundFailure {
  step: 'bank-settle' | 'inbound-read' | 'mail-send' | 'monthly-run';
  errorName: string;
  code?: string;
}

export interface ServiceDeps {
  /**
   * Erfährt von Fehlern, die eine Änderung nicht aufhalten (`BackgroundFailure`),
   * damit die Host-Anwendung sie in ihr Betriebsprotokoll schreibt. Ohne sie
   * bliebe etwa unbemerkt, dass Zahlungen offen stehen, weil der Abgleich mit
   * dem Konto scheitert.
   */
  onBackgroundError?: (failure: BackgroundFailure) => void;
  /**
   * Unter welchem Namen das Programm auftritt (Whitelabel, ./brand.ts). Ohne
   * Angabe „taxone". Der Name steht in Hinweisen, im nächsten Schritt und in
   * dem, was der Assistent über das Programm weiß.
   */
  productName?: string;
  /** Versand per E-Mail; ohne ihn bietet taxone keinen Versand an (./monthly-service.ts). */
  mailer?: DocumentMailer;
  store: Store;
  renderer?: DocumentRenderer;
  now?: () => Date;
  /**
   * Vorbelegung, solange noch keine Einstellungen gespeichert sind. Das Portal
   * übergibt hier die Stammdaten des Mandanten und seine eigene Bezeichnung.
   */
  defaultSettings?: Partial<Settings>;
  /**
   * Ermittelt die einfache Fahrstrecke zwischen zwei Orten in Metern, etwa über
   * einen Streckendienst der Host-Anwendung. Ohne sie gibt die Nutzerin die
   * Entfernung einmal ein, und taxone merkt sie sich.
   */
  distanceLookup?: DistanceLookup;
  /**
   * Liest Fotos und einfache PDFs im Eingang (Lieferant, Datum, Betrag), etwa
   * über einen Dienst der Host-Anwendung. Ohne ihn trägt jemand die Angaben ein.
   */
  documentReader?: DocumentReader;
}

export const DEFAULT_SETTINGS: Settings = {
  seller: { name: '', street: '', postalCode: '', city: '', countryIso: 'DE' },
  greetingName: '',
  advisorLabel: 'Ihre Betreuung',
  paymentTermDays: 14,
  offerValidDays: 30,
  invoicePrefix: 'RE',
  offerPrefix: 'AN',
  smallBusiness: false,
  priorYearRevenueOver800k: false,
  strictApproval: true,
  lockTaxIds: false,
  mileageRateCents: null,
  lockAccounts: false,
  design: DEFAULT_DESIGN,
  onboarding: DEFAULT_ONBOARDING,
  daily: DEFAULT_DAILY,
  demo: false,
};

// ----- Hilfen -----------------------------------------------------------------

const UNKNOWN_UNIT = 'Diesen Betrieb gibt es nicht.';
const UNKNOWN_CUSTOMER = 'Diesen Kunden gibt es nicht mehr.';

/**
 * Nur die Angaben, die zur Art des Kunden gehören, so wie das Formular fragt:
 * Ansprechperson bei Firma und Behörde, USt-IdNr. nur bei einer Firma,
 * Leitweg-ID nur bei einer Behörde. Wechselt die Nutzerin die Art, blieben
 * ausgeblendete Angaben sonst stehen und erschienen auf jeder Rechnung.
 */
function withKindFields<
  T extends Pick<Customer, 'kind' | 'contactName' | 'vatId' | 'buyerReference'>,
>(customer: T): T {
  const { contactName, vatId, buyerReference, ...rest } = customer;
  return {
    ...rest,
    ...(customer.kind !== 'private' && contactName !== undefined ? { contactName } : {}),
    ...(customer.kind === 'business' && vatId !== undefined ? { vatId } : {}),
    ...(customer.kind === 'public' && buyerReference !== undefined ? { buyerReference } : {}),
  } as T;
}

function snapshotOf(stored: Customer): CustomerSnapshot {
  const customer = withKindFields(stored);
  return clean({
    kind: customer.kind,
    number: customer.number,
    name: customer.name,
    contactName: customer.contactName,
    street: customer.street,
    postalCode: customer.postalCode,
    city: customer.city,
    countryIso: customer.countryIso,
    email: customer.email,
    vatId: customer.vatId,
    buyerReference: customer.buyerReference,
  });
}

/**
 * Das Projekt eines Kunden, solange es zur Wahl steht. `kept` ist das Projekt,
 * das der Entwurf schon trägt: Das behält er, auch wenn es inzwischen
 * abgeschlossen wurde. Sonst ließe sich die letzte Rechnung eines Falls nicht
 * mehr ausstellen, sobald der Fall als abgeschlossen markiert ist.
 */
function activeProject(
  customer: Customer | null,
  id: string | undefined,
  kept?: string,
): CustomerProject | undefined {
  return id
    ? customer?.projects?.find(
        (project) => project.id === id && (!project.archived || project.id === kept),
      )
    : undefined;
}

/** Projekt als Kopie am Beleg. */
function projectFields(project: CustomerProject | undefined) {
  return project
    ? {
        projectId: project.id,
        project: clean({ label: project.label, reference: project.reference }),
      }
    : {};
}

/**
 * Welche eigenen Angaben sich geändert haben, nur als Feldnamen wie
 * `seller.iban`. Ihre Werte gehören nicht ins Protokoll (TX1-SPE-001).
 */
function changedSettingFields(before: Settings, after: Settings): string[] {
  const keys = new Set([
    ...Object.keys(before.seller),
    ...Object.keys(after.seller),
  ] as (keyof Seller)[]);
  const changed = [...keys]
    .filter((key) => (before.seller[key] ?? '') !== (after.seller[key] ?? ''))
    .map((key) => `seller.${key}`);
  if (before.greetingName !== after.greetingName) changed.push('greetingName');
  return changed.sort();
}

/**
 * Namen der Felder, die sich zwischen zwei Ständen unterscheiden, sortiert. Fürs
 * Protokoll: Es nennt, was sich geändert hat, nie die Werte. `ignore`: was
 * taxone selbst fortschreibt.
 */
function changedFields<T extends object>(
  before: T | null,
  after: T,
  ignore: readonly (keyof T & string)[],
): string[] {
  const keys = new Set([...Object.keys(before ?? {}), ...Object.keys(after)]);
  const valueOf = (source: T | null, key: string) =>
    canonicalJson((source as Record<string, unknown> | null)?.[key] ?? null);
  return [...keys]
    .filter((key) => !(ignore as readonly string[]).includes(key))
    .filter((key) => valueOf(before, key) !== valueOf(after, key))
    .sort();
}

/**
 * Text, den die PDF druckt, mit Zeichen, die ihre Schrift nicht kennt, etwa
 * Emojis (TX1-DES-001): Schon das Speichern lehnt ihn ab, wie beim Aussehen
 * der Rechnung, und nennt Zeichen und Stelle. Sonst scheiterte erst jedes
 * Ausstellen. Nichts wird still entfernt; Steuerzeichen sind kein Fehler.
 */
function rejectUnprintable(texts: ReadonlyArray<string | undefined>): void {
  for (const text of texts) {
    const chars = text ? unprintable(text) : [];
    if (text && chars.length > 0) throw new TaxoneError(unprintableMessage(chars, text));
  }
}

function seriesOf(kind: DocumentKind): string {
  return kind === 'offer' ? 'offer' : 'invoice';
}

/** Einstellung einer Ansicht auf einen Betrieb; ohne Angabe gelten alle Betriebe. */
export interface UnitFilter {
  businessUnitId?: string | null;
}

/**
 * TX1-STO-001: Wo das Geld einer stornierten, bezahlten Rechnung sonst noch
 * vermerkt ist. `chain`: stornierte Rechnungen ihrer Kette (`rewriteFamily`) mit
 * demselben Zahlungstag, ohne Rückzahlung und Zuordnung; es ist dasselbe Geld,
 * das eine Neuschrift mit „Ja, am …" übernommen hat. `assigned`: stornierte
 * Rechnungen, deren Geld ihr oder einer aus `chain` zugeordnet ist (`assignPayment`).
 */
function sameMoney(
  invoices: readonly Document[],
  doc: Document,
): { chain: Document[]; assigned: Document[] } {
  const chain = rewriteFamily(invoices, doc).filter(
    (entry) =>
      entry.id !== doc.id &&
      entry.status === 'cancelled' &&
      entry.paidAt === doc.paidAt &&
      !entry.refundedAt &&
      !entry.paymentToDocumentId,
  );
  const holders = new Set([doc.id, ...chain.map((entry) => entry.id)]);
  const assigned = invoices.filter(
    (entry) =>
      entry.kind === 'invoice' &&
      entry.id !== doc.id &&
      entry.status === 'cancelled' &&
      !!entry.paymentToDocumentId &&
      holders.has(entry.paymentToDocumentId),
  );
  return { chain, assigned };
}

/**
 * TX1-STO-001: Was die offene Rechnung `target` mit dem Geld der stornierten
 * `money` übernimmt („Ja, am …", „Gehört zu …"). Zog der Kunde Skonto ab und
 * lautet sie auf denselben Betrag, gilt es auch für sie: Sonst buchten die Konten
 * mehr, als gekommen ist. Kam das Geld mit mehreren Zahlungen, behält jede ihren
 * Tag (TX1-KTO-001): Sonst zählte eine Rate aus dem alten Jahr im neuen. Hat die
 * Bank einen Teil zurückgebucht und reicht der Rest nicht für das, was offen ist,
 * lehnt taxone ab.
 */
function takenOver(
  money: Document,
  target: Document,
): Pick<Document, 'discountCents' | 'partPayments'> {
  const due = invoiceDueCents(target);
  if (money.keptCents !== undefined && money.keptCents < due) {
    throw new TaxoneError(
      `Von diesem Geld sind nur noch ${fmtEUR(money.keptCents)} da. An dieser Rechnung sind ${fmtEUR(due)} offen. Bezahlt ist sie erst, wenn der Rest da ist.`,
    );
  }
  const discountCents = due === money.totals?.grossCents ? (money.discountCents ?? 0) : 0;
  return {
    ...(discountCents ? { discountCents } : {}),
    ...withTaken(target.partPayments ?? [], money.partPayments ?? [], due - discountCents),
  };
}

/**
 * Summe eines Entwurfs, wie er heute ausgestellt würde: mit der Steuer des
 * Katalogs (TX1-KAT-001). Ausgestellte Belege tragen ihre eingefrorene Summe.
 */
function totalsOf(doc: Document, catalog: readonly CatalogItem[]): Totals {
  if (doc.totals) return doc.totals;
  return computeTotals(
    doc.status === 'draft' ? linesAtCatalog(doc.lines, catalog) : doc.lines,
    doc.priceMode,
  );
}

/**
 * Anteil eines Betriebs an einer offenen oder bezahlten Rechnung, so wie die
 * Konten ihn buchen (TX1-KTO-001): die Positionen des Betriebs, bei Nettopreisen
 * mit der anteiligen Steuer. Die Anteile aller Betriebe ergeben den Rechnungsbetrag.
 * `openOnly`: nur, was davon noch offen ist.
 */
function unitGrossCents(doc: Document, businessUnitId: string, openOnly = false): number {
  return sumCents(
    invoiceBookings([doc]).filter(
      (booking) => booking.businessUnitId === businessUnitId && !(openOnly && booking.paid),
    ),
  );
}

/**
 * `unit`: der Betrieb, auf den die Ansicht eingestellt ist. Eine offene oder
 * bezahlte Rechnung, die auch Positionen anderer Betriebe trägt, nennt dann
 * dessen Anteil (`unitShare`).
 */
function summaryOf(
  doc: Document,
  customers: Map<string, Customer>,
  today: IsoDate,
  catalog: readonly CatalogItem[],
  unit?: BusinessUnit,
): DocumentSummary {
  const totals = totalsOf(doc, catalog);
  const shared =
    !!unit &&
    doc.kind === 'invoice' &&
    !!doc.totals &&
    (doc.status === 'open' || doc.status === 'paid') &&
    doc.lines.some((line) => line.businessUnitId !== unit.id);
  const partly = doc.kind === 'invoice' && doc.status === 'open' && !!doc.partPayments;
  return {
    id: doc.id,
    kind: doc.kind,
    status: doc.status,
    number: doc.number,
    customerName: nameIn(customers, doc) ?? 'Noch kein Kunde',
    ...(doc.project ? { projectLabel: doc.project.label } : {}),
    // Ein Entwurf zeigt das Datum, mit dem er heute ausgestellt würde, wie
    // Editor und Ansicht (TX1-PFL-003).
    issueDate: asIssuedOn(doc, today).issueDate,
    dueDate: doc.dueDate,
    grossCents: totals.grossCents,
    ...(partly ? { dueCents: invoiceDueCents(doc) } : {}),
    ...(shared
      ? {
          unitShare: {
            label: unit.shortName,
            grossCents: unitGrossCents(doc, unit.id),
            ...(partly ? { dueCents: unitGrossCents(doc, unit.id, true) } : {}),
          },
        }
      : {}),
    overdue: isOverdue(doc, today),
    updatedAt: doc.updatedAt,
  };
}

/** Der Name am ausgestellten Beleg, sonst der des Kunden, wie er heute heißt. */
const nameIn = (customers: ReadonlyMap<string, Customer>, doc: Document): string | undefined =>
  doc.customerSnapshot?.name ?? (doc.customerId ? customers.get(doc.customerId)?.name : undefined);

/** Die Kunden, deren Namen `nameIn` braucht: Ein ausgestellter Beleg trägt ihn selbst. */
const namesFor = (tx: StoreTx, documents: readonly Document[]) =>
  customersOf(
    tx,
    documents.map((doc) => (doc.customerSnapshot ? null : doc.customerId)),
  );

/** Der Betrieb, auf den eine Ansicht eingestellt ist, wenn es ihn gibt. */
async function unitOf(tx: StoreTx, filter: UnitFilter): Promise<BusinessUnit | undefined> {
  return filter.businessUnitId
    ? (await tx.listBusinessUnits()).find((unit) => unit.id === filter.businessUnitId)
    : undefined;
}

// ----- Service ----------------------------------------------------------------

export type TaxoneService = ReturnType<typeof createService>;

export function createService(deps: ServiceDeps) {
  const { store, renderer } = deps;
  const product = productNameOf(deps.productName);
  /** Einen Nachweis gibt es zu ausgestellten Rechnungen mit Projekt oder mit Tagen an den Positionen. */
  const recordAvailable = (doc: Document): boolean =>
    !!renderer?.renderServiceRecord &&
    doc.kind === 'invoice' &&
    !!doc.number &&
    (!!doc.project || doc.lines.some((line) => line.date || dateInText(line.description)));
  const now = deps.now ?? (() => new Date());
  const today = () => todayInGermany(now());
  const stamp = () => now().toISOString();

  /** Meldet einen Fehler, der die Arbeit nicht aufhält, ohne Inhalte. Scheitert selbst nie. */
  function report(step: BackgroundFailure['step'], error: unknown): void {
    const code = (error as { code?: unknown } | null)?.code;
    try {
      deps.onBackgroundError?.({
        step,
        errorName: error instanceof Error ? error.name : typeof error,
        ...(typeof code === 'string' ? { code } : {}),
      });
    } catch {
      // Das Melden hält nichts auf.
    }
  }

  async function settingsOf(tx: StoreTx): Promise<Settings> {
    const stored = await tx.getSettings();
    return stored
      ? { ...DEFAULT_SETTINGS, ...stored }
      : { ...DEFAULT_SETTINGS, ...deps.defaultSettings };
  }

  /** Ein Eintrag des Protokolls, verkettet mit dem Hash des vorigen. */
  async function chained(prevHash: string | null, { action, documentId, payload }: AuditDraft) {
    const detail = canonicalJson(payload);
    const at = stamp();
    const hash = await sha256Hex(`${prevHash ?? ''}|${at}|${action}|${documentId ?? ''}|${detail}`);
    return { at, action, documentId, hash, prevHash, detail };
  }

  async function audit(tx: StoreTx, action: string, documentId: string | null, payload: unknown) {
    const previous = await tx.lastAudit();
    await tx.appendAudit(await chained(previous?.hash ?? null, { action, documentId, payload }));
  }

  /** Viele Einträge auf einmal, in dieser Reihenfolge verkettet wie mit `audit` einzeln. */
  async function auditAll(tx: StoreTx, drafts: readonly AuditDraft[]): Promise<void> {
    if (drafts.length === 0) return;
    let prevHash = (await tx.lastAudit())?.hash ?? null;
    const entries: Omit<AuditEntry, 'seq'>[] = [];
    for (const draft of drafts) {
      const entry = await chained(prevHash, draft);
      entries.push(entry);
      prevHash = entry.hash;
    }
    await tx.appendAudits(entries);
  }

  /**
   * Positionen aus der Eingabe bilden; Katalogleistungen liefern Name, Einheit
   * und Steuer. Hat die betreuende Stelle die Steuer einer Leistung
   * zurückgenommen, behält eine Position, die schon im Entwurf steht, ihre
   * bisherige: So lässt sich der Entwurf weiter speichern und ergänzen. Ausstellen
   * lässt er sich erst, wenn die Steuer wieder festgelegt ist (./checks.ts).
   * Eine freie Position nennt ihren Betrieb selbst; es muss ihn geben.
   * `existing`: der Entwurf, wie er gespeichert ist.
   */
  function buildLines(
    input: z.output<typeof draftSchema>['lines'],
    catalog: readonly CatalogItem[],
    units: readonly BusinessUnit[],
    mode: PriceMode,
    existing: Pick<Document, 'lines' | 'priceMode'> | null,
    advisorLabel: string,
  ): DocumentLine[] {
    const lines: DocumentLine[] = [];
    // Eine Kennung gilt nur für eine Position, die der Entwurf schon hat, und
    // nur einmal. Summen, Konten und E-Rechnung finden die Beträge über sie;
    // zwei Positionen mit derselben Kennung bekämen dieselben Beträge.
    const taken = new Set<string>();
    for (const entry of input) {
      const before =
        entry.id && !taken.has(entry.id)
          ? existing?.lines.find((line) => line.id === entry.id)
          : undefined;
      const id = before?.id ?? newId();
      taken.add(id);
      if (entry.catalogItemId) {
        const item = catalog.find((candidate) => candidate.id === entry.catalogItemId);
        if (!item) throw new TaxoneError('Eine gewählte Leistung gibt es im Katalog nicht mehr.');
        const sameItem = before?.catalogItemId === item.id ? before : undefined;
        const vat = vatComplete(item.vat) ? item.vat : (sameItem?.vat ?? null);
        if (!vat) {
          throw new TaxoneError(
            `„${item.name}" ist steuerlich noch nicht festgelegt. Das legt ${advisorLabel} im Leistungskatalog fest.`,
          );
        }
        // TX1-KAT-003: Eigen ist ein Preis, den die Nutzerin abweichend vom Katalog
        // setzt. Kommt der bisherige Preis einer Position nur zurück (Editor,
        // Tagesfrage), bleibt ihr Vermerk, wie er war: Ein inzwischen geänderter
        // Katalogpreis macht ihn nicht zum eigenen. Gilt der Entwurf jetzt in einem
        // anderen Preismodus, kommt er umgerechnet zurück (`linesInPriceMode`).
        const catalogPrice = priceInMode(item, mode);
        const kept =
          sameItem &&
          customPriceInMode(sameItem.unitPriceCents, { vat }, existing?.priceMode ?? mode, mode);
        const ownPrice =
          entry.unitPriceCents !== undefined &&
          (sameItem && entry.unitPriceCents === kept
            ? sameItem.ownPrice === true
            : entry.unitPriceCents !== catalogPrice);
        lines.push(
          clean({
            id,
            catalogItemId: item.id,
            businessUnitId: item.businessUnitId,
            name: item.name,
            description: entry.description ?? before?.description ?? item.description,
            date: entry.date ?? before?.date,
            quantity: entry.quantity,
            unit: item.unit,
            unitPriceCents: entry.unitPriceCents ?? catalogPrice,
            vat,
            ownPrice: ownPrice || undefined,
          }) as DocumentLine,
        );
        continue;
      }
      if (!entry.name || !entry.unit || !entry.vat || !entry.businessUnitId) {
        throw new TaxoneError('Eine freie Position ist unvollständig.');
      }
      if (!units.some((unit) => unit.id === entry.businessUnitId)) {
        throw new TaxoneError(UNKNOWN_UNIT);
      }
      lines.push(
        clean({
          id,
          catalogItemId: null,
          businessUnitId: entry.businessUnitId,
          name: entry.name,
          description: entry.description,
          date: entry.date ?? before?.date,
          quantity: entry.quantity,
          unit: entry.unit,
          unitPriceCents: entry.unitPriceCents ?? 0,
          vat: entry.vat as VatTreatment,
        }) as DocumentLine,
      );
    }
    return lines;
  }

  /**
   * Einen Entwurf anlegen oder ersetzen und das vermerken (TX1-GOB-001): Art,
   * Kunde als Kennung, Zahl der Positionen, geänderte Felder und woraus er
   * entstand. Ohne Namen, Texte und Beträge; was ausgestellt wird, hält `issue` fest.
   */
  async function putDraft(
    tx: StoreTx,
    doc: Document,
    before: Document | null,
    origin: { copyOf?: string; fromOfferId?: string } = {},
  ): Promise<void> {
    if (before) await tx.updateDocument(doc);
    else await tx.insertDocument(doc);
    await audit(tx, 'draft:save', doc.id, {
      kind: doc.kind,
      created: !before,
      customerId: doc.customerId,
      lines: doc.lines.length,
      ...(before ? { changed: changedFields(before, doc, ['updatedAt']) } : {}),
      ...origin,
    });
  }

  /** Entwurf anlegen oder weiterschreiben, in einer laufenden Transaktion. */
  async function writeDraft(tx: StoreTx, data: z.output<typeof draftSchema>): Promise<Document> {
    const existing = data.id ? await tx.getDocument(data.id) : null;
    if (data.id && !existing) throw new TaxoneError('Diesen Entwurf gibt es nicht mehr.');
    if (existing && existing.status !== 'draft') {
      throw new TaxoneError('Ein ausgestellter Beleg lässt sich nicht mehr ändern.');
    }
    // Der Editor ersetzt alle Positionen. Ist inzwischen etwas dazugekommen,
    // etwa über die Tagesfrage auf einem anderen Gerät, ginge es sonst still verloren.
    if (existing && data.baseUpdatedAt !== undefined && data.baseUpdatedAt !== existing.updatedAt) {
      throw new TaxoneError(
        'Dieser Entwurf hat sich inzwischen geändert, etwa über die Tagesfrage. Bitte laden Sie ihn neu, damit nichts verloren geht.',
      );
    }
    const settings = await settingsOf(tx);
    const customer = data.customerId ? await tx.getCustomer(data.customerId) : null;
    // Ohne Kunden speichert taxone nur, wenn die Eingabe keinen nennt. Sonst verlöre
    // der Entwurf ihn still, und das Projekt mit ihm (FP-A8-13).
    if (data.customerId && !customer) throw new TaxoneError(UNKNOWN_CUSTOMER);
    // Das Projekt gehört zum Kunden: Wechselt der Kunde, fällt ein übernommenes weg.
    const wantedProject =
      data.projectId === undefined ? existing?.projectId : (data.projectId ?? undefined);
    const project = activeProject(customer, wantedProject, existing?.projectId);
    if (data.projectId && !project) {
      throw new TaxoneError('Dieses Projekt gibt es bei diesem Kunden nicht.');
    }
    const priceMode = data.priceMode ?? existing?.priceMode ?? defaultPriceMode(customer);
    const at = stamp();
    const day = today();
    const issueDate = data.issueDate ?? existing?.issueDate ?? day;
    // TX1-PFL-003: Gewählt hat die Nutzerin ein Datum, das vom heutigen abweicht.
    // Ein ungewählter Entwurf zeigt im Editor schon heute (asIssuedOn), und der
    // Editor schickt das Datum nur, wenn sie es angefasst hat. Auch das alte
    // Anlagedatum ist dann ihre Wahl. Ohne Angabe bleibt es, wie es war.
    const wasChosen = existing?.issueDateChosen === true;
    const issueDateChosen = data.issueDate === undefined ? wasChosen : data.issueDate !== day;
    const period = data.servicePeriod === undefined ? existing?.servicePeriod : data.servicePeriod;
    const serviceDate =
      data.serviceDate === undefined ? (existing?.serviceDate ?? issueDate) : data.serviceDate;
    const doc: Document = clean({
      id: existing?.id ?? newId(),
      kind: data.kind,
      status: 'draft' as const,
      number: null,
      customerId: customer?.id ?? null,
      issueDate,
      issueDateChosen: issueDateChosen || undefined,
      serviceDate: period ? null : serviceDate,
      servicePeriod: period ?? null,
      dueDate: null,
      validUntil: null,
      priceMode,
      lines: buildLines(
        data.lines,
        await tx.listCatalog(),
        await tx.listBusinessUnits(),
        priceMode,
        existing,
        settings.advisorLabel,
      ),
      notes: data.notes ?? existing?.notes,
      ...projectFields(project),
      fromOfferId: existing?.fromOfferId,
      replacesDocumentId: existing?.replacesDocumentId,
      createdAt: existing?.createdAt ?? at,
      updatedAt: at,
    }) as Document;
    await putDraft(tx, doc, existing);
    return doc;
  }

  /** Die jüngste zuerst, nach dem Anlegen. */
  const newestFirst = (a: Document, b: Document) =>
    a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : 0;

  /** Rechnungen, die eine stornierte neu schreiben, die jüngste zuerst (TX1-STO-001). */
  async function rewritesOf(tx: StoreTx, originalId: string): Promise<Document[]> {
    return (await tx.findDocuments({ by: 'rewrites', ids: [originalId] })).sort(newestFirst);
  }

  /**
   * Die Kette einer stornierten Rechnung aus Storno und Neuschreiben
   * (`rewriteFamily`), die jüngste zuerst. Daraus der Entwurf, der schon auf das
   * Ausstellen wartet: Ein Tipp an einer anderen Rechnung der Kette legt keinen
   * zweiten an, sonst stünde dieselbe Leistung zweimal im Monatslauf (TX1-STO-001).
   */
  async function rewriteChain(
    tx: StoreTx,
    original: Document,
  ): Promise<{ chain: Document[]; waiting: Document | undefined }> {
    // Die Familie beginnt bei der ersten Rechnung; umgedreht steht bei gleicher
    // Zeit die Neuschrift vor der Rechnung, die sie neu schreibt.
    const chain = rewriteFamily(await relatedInvoices(tx, [original]), original)
      .reverse()
      .sort(newestFirst);
    return { chain, waiting: chain.find((doc) => doc.status === 'draft') };
  }

  /**
   * Die Rechnung aus einem Angebot, wie sie jetzt gilt (TX1-ANG-001): Ist sie
   * storniert, die jüngste geltende ihrer Kette, auch über mehrere Stornos
   * hinweg; gilt keine, die jüngste stornierte. `null` ohne Rechnung.
   */
  async function invoiceOfOffer(tx: StoreTx, offer: Document): Promise<Document | null> {
    const linked =
      offer.kind === 'offer' && offer.invoiceId ? await tx.getDocument(offer.invoiceId) : null;
    if (linked?.status !== 'cancelled') return linked;
    const { chain } = await rewriteChain(tx, linked);
    return chain.find((doc) => doc.status !== 'cancelled') ?? chain[0] ?? linked;
  }

  /**
   * Das Angebot hinter einer Rechnung (TX1-ANG-001). Nur die erste Rechnung ihrer
   * Kette nennt es (`fromOfferId`); eine Neuschrift nennt die stornierte, die sie
   * ersetzt. `null`, wenn keines dahintersteht.
   */
  async function offerBehind(tx: StoreTx, invoice: Document): Promise<Document | null> {
    const seen = new Set<string>();
    let first: Document | null = invoice;
    while (first?.replacesDocumentId && !first.fromOfferId && !seen.has(first.id)) {
      seen.add(first.id);
      first = await tx.getDocument(first.replacesDocumentId);
    }
    return first?.fromOfferId ? tx.getDocument(first.fromOfferId) : null;
  }

  /**
   * TX1-ANG-001: Mit der Rechnung ist das Angebot angenommen. Nach dem Storno
   * konnte die Nutzerin es ablehnen oder wieder öffnen (`setOfferStatus`). Schreibt
   * sie die Rechnung doch neu, gilt es wieder als angenommen: Ein abgelehntes
   * Angebot neben einer gültigen Rechnung widerspräche sich. Der Wechsel steht im
   * Protokoll; ein schon angenommenes Angebot bleibt, wie es ist.
   */
  async function acceptOfferOf(tx: StoreTx, invoice: Document): Promise<void> {
    const offer = await offerBehind(tx, invoice);
    if (offer?.kind !== 'offer' || (offer.status !== 'declined' && offer.status !== 'open')) return;
    await tx.updateDocument({ ...offer, status: 'accepted', updatedAt: stamp() });
    await audit(tx, 'offer:accepted', offer.id, { number: offer.number, invoiceId: invoice.id });
  }

  /**
   * Neuer Entwurf nach dem Vorbild eines Belegs („Noch einmal so"). Eine neue
   * Rechnung gilt für neue Leistungen: Sie bekommt den Tag von heute, die
   * Positionen verlieren ihren Tag, und wo die Nutzerin keinen eigenen Preis
   * gesetzt hat, gilt der Katalogpreis von heute (TX1-KAT-003, TX1-PRJ-003).
   * Schreibt sie eine stornierte Rechnung neu (`rewrite`), ist es dieselbe
   * Leistung: Tage, Texte und Preise bleiben, wie sie waren (TX1-STO-001).
   */
  async function insertCopy(
    tx: StoreTx,
    source: Document,
    kind: 'invoice' | 'offer',
    rewrite: boolean,
  ): Promise<Document> {
    const at = stamp();
    const day = today();
    const catalog = rewrite ? [] : await tx.listCatalog();
    const lines = source.lines.map((line): DocumentLine => {
      if (rewrite) return { ...line, id: newId() };
      const { date: _date, ...rest } = line;
      const item = line.catalogItemId
        ? catalog.find((entry) => entry.id === line.catalogItemId)
        : undefined;
      // Den Standardtext der Leistung nur, wenn vom Text der Vorlage nach dem Tag
      // nichts bleibt. Ein bewusst geleerter Text bleibt leer.
      const text = line.description
        ? textWithoutDay(line.description) || item?.description
        : undefined;
      return clean({
        ...rest,
        id: newId(),
        description: text,
        unitPriceCents:
          item && !line.ownPrice ? priceInMode(item, source.priceMode) : line.unitPriceCents,
      }) as DocumentLine;
    });
    const copy: Document = {
      id: newId(),
      kind,
      status: 'draft',
      number: null,
      customerId: source.customerId,
      issueDate: day,
      serviceDate: rewrite ? source.serviceDate : day,
      servicePeriod: rewrite ? source.servicePeriod : null,
      dueDate: null,
      validUntil: null,
      priceMode: source.priceMode,
      lines,
      ...(source.notes ? { notes: source.notes } : {}),
      ...(source.projectId && source.project
        ? { projectId: source.projectId, project: source.project }
        : {}),
      ...(rewrite ? { replacesDocumentId: source.id } : {}),
      createdAt: at,
      updatedAt: at,
    };
    await putDraft(tx, copy, null, { copyOf: source.id });
    if (rewrite) await acceptOfferOf(tx, copy);
    return copy;
  }

  /**
   * Was an Rechnungen noch offen ist und was im laufenden Jahr kam, wie die
   * Konten es buchen: jede Teilzahlung an ihrem Tag, ohne Skonto. In der Ansicht
   * eines Betriebs zählt bei gemischten Rechnungen sein Anteil (TX1-KTO-001).
   */
  async function invoiceSumsOf(
    tx: StoreTx,
    day: IsoDate,
    { businessUnitId }: UnitFilter,
  ): Promise<{ openCents: number; paidCents: number; openShared: boolean }> {
    const year = String(yearOf(day)).padStart(4, '0');
    const period = { start: `${year}-01-01`, end: `${year}-12-31` };
    const { openCents, paidCents, mixed } = await tx.sumInvoices({
      paidFrom: period.start,
      paidTo: period.end,
      ...(businessUnitId ? { businessUnitId } : {}),
    });
    const shares = invoiceBookings(mixed).filter(
      (booking) => booking.businessUnitId === businessUnitId,
    );
    return {
      openCents: openCents + sumCents(shares.filter((booking) => !booking.paid)),
      paidCents: paidCents + sumCents(shares.filter((booking) => bookingInPeriod(booking, period))),
      openShared: mixed.some((doc) => doc.status === 'open'),
    };
  }

  /** So viele feste Termine fragt die Seite „Heute" an diesem Tag ab (TX1-TAG-003). */
  async function plannedOn(
    tx: StoreTx,
    day: IsoDate,
    catalog: readonly CatalogItem[],
    settings: Settings,
  ): Promise<number> {
    const plan = settings.plan ?? [];
    const customers = await customersOf(
      tx,
      plan.map((slot) => slot.customerId),
    );
    return usablePlanSlots(plan, weekdayOf(day), [...customers.values()], catalog, settings).length;
  }

  /**
   * TX1-STO-001: Geld zu stornierten Rechnungen, das keine Rechnung trägt und zu
   * dem keine neue offen oder angefangen ist. Liegt zu der Rechnung eine Frage bei
   * der betreuenden Stelle („Weiß nicht"), fragt die Übersicht nicht. Nur eine
   * offene, nach dem Storno gestellte: Eine frühere Frage zur Rechnung galt etwas
   * anderem, und nach der Antwort ist die Nutzerin wieder dran.
   */
  async function moneyWaiting(
    tx: StoreTx,
    questions: readonly AdvisorQuestion[],
    day: IsoDate,
    { businessUnitId }: UnitFilter,
  ): Promise<Overview['unclaimedPayments']> {
    const waiting: Document[] = [];
    for (const doc of await unclaimedMoney(tx)) {
      if (!documentInUnit(doc, businessUnitId)) continue;
      const asked = questions.filter(
        (question) =>
          questionOpen(question) && question.ref?.kind === 'document' && question.ref.id === doc.id,
      );
      const cancellation =
        asked.length > 0 && doc.cancelledByDocumentId
          ? await tx.getDocument(doc.cancelledByDocumentId)
          : null;
      const cancelledAt = cancellation?.createdAt ?? doc.updatedAt;
      if (!asked.some((question) => question.askedAt >= cancelledAt)) waiting.push(doc);
    }
    const customers = await namesFor(tx, waiting);
    return waiting.map((doc) => ({
      id: doc.id,
      number: doc.number,
      customerName: nameIn(customers, doc) ?? 'Kunde',
      paidAt: doc.paidAt ?? day,
      cents: receivedCents(doc),
    }));
  }

  /** Stunden je Projekt, die andere Belege als `exceptId` schon tragen (TX1-PRJ-002). */
  async function hoursIn(
    tx: StoreTx,
    projectIds: readonly string[],
    exceptId?: string,
  ): Promise<Record<string, number>> {
    if (projectIds.length === 0) return {};
    const documents = await tx.findDocuments({ by: 'projects', projectIds });
    return Object.fromEntries(projectIds.map((id) => [id, projectHours(documents, id, exceptId)]));
  }

  /** Was der Editor zu diesen Kunden braucht: die Stunden ihrer Projekte mit Kontingent. */
  const budgetHours = (tx: StoreTx, customers: readonly Customer[], exceptId?: string) =>
    hoursIn(
      tx,
      customers.flatMap((customer) =>
        (customer.projects ?? []).filter((project) => project.budgetHours).map(({ id }) => id),
      ),
      exceptId,
    );

  async function viewOf(tx: StoreTx, stored: Document): Promise<DocumentView> {
    const day = today();
    // Ein Entwurf zeigt das Datum, das er beim Ausstellen heute bekäme (TX1-PFL-003).
    const dated = asIssuedOn(stored, day);
    const settings = await settingsOf(tx);
    const catalog = await tx.listCatalog();
    // Ebenso Steuer und Summen: in der Fassung des Katalogs (TX1-KAT-001). Die
    // Prüfung sieht die gespeicherten Positionen und weist auf eine neue Steuer hin.
    const doc: Document =
      dated.status === 'draft' ? { ...dated, lines: linesAtCatalog(dated.lines, catalog) } : dated;
    const customer = doc.customerId ? await tx.getCustomer(doc.customerId) : null;
    const totals = totalsOf(doc, catalog);
    const findings =
      doc.status === 'draft'
        ? checkDocument(dated, {
            settings,
            customer,
            catalog,
            today: day,
            ...(doc.projectId
              ? { projectHoursUsed: (await hoursIn(tx, [doc.projectId], doc.id))[doc.projectId]! }
              : {}),
          })
        : [];
    const party = doc.customerSnapshot ?? customer;
    const obligation =
      doc.kind !== 'offer' && party
        ? eInvoiceObligation({
            customerKind: party.kind,
            customerCountryIso: party.countryIso,
            serviceDate: effectiveServiceDate(doc),
            grossCents: totals.grossCents,
            lines: doc.lines,
            smallBusiness: settings.smallBusiness,
            priorYearRevenueOver800k: settings.priorYearRevenueOver800k,
          })
        : null;
    const link = async (id: string | undefined) => {
      if (!id) return null;
      const other = await tx.getDocument(id);
      return other ? { id: other.id, number: other.number } : null;
    };
    // TX1-STO-001: Zur stornierten Rechnung (auch vom Stornobeleg aus) die neu
    // geschriebene, und zur neu geschriebenen das Geld der stornierten.
    const cancelledSide = doc.kind === 'cancellation' || doc.status === 'cancelled';
    const originalId = cancelledSide
      ? doc.kind === 'cancellation'
        ? doc.cancelsDocumentId
        : doc.id
      : undefined;
    const newest = originalId ? (await rewritesOf(tx, originalId))[0] : undefined;
    // Das Geld sucht taxone in der ganzen Familie, auch über eine dazwischen
    // stornierte Neuschrift ohne Geld hinweg. Trägt es schon eine Rechnung der
    // Familie, zählte es sonst doppelt (`unclaimedPaymentOf`).
    let earlierPayment: DocumentView['earlierPayment'] = null;
    let unclaimedPayment: DocumentView['unclaimedPayment'] = null;
    let paymentCandidates: NonNullable<DocumentView['paymentCandidates']> = [];
    const rewriteOpen = doc.kind === 'invoice' && doc.status === 'open' && !!doc.replacesDocumentId;
    const cancelledPaid = doc.kind === 'invoice' && doc.status === 'cancelled' && !!doc.paidAt;
    // Mit Zahlung auch für das Geld stornierter Rechnungen, das sie trägt (`assignPayment`).
    const paidInvoice = doc.kind === 'invoice' && !!doc.paidAt;
    const invoices = rewriteOpen || paidInvoice ? await moneyInvoices(tx, doc) : [];
    if (rewriteOpen || cancelledPaid) {
      if (rewriteOpen) {
        const money = unclaimedPaymentOf(rewriteFamily(invoices, doc));
        if (money?.paidAt) {
          earlierPayment = {
            paidAt: money.paidAt,
            grossCents: receivedCents(money),
            number: money.number,
          };
        }
      } else if (doc.paidAt && unclaimedPayments(invoices).some((money) => money.id === doc.id)) {
        unclaimedPayment = { paidAt: doc.paidAt, grossCents: receivedCents(doc) };
        // Eine von Hand geschriebene neue Rechnung kennt die Familie nicht; das Geld
        // kann trotzdem zu ihr gehören. Eine weitere Neuschrift zählte es dann doppelt.
        const later = (
          doc.customerId
            ? await tx.findDocuments({ by: 'customer', customerId: doc.customerId })
            : []
        ).filter(
          (entry) =>
            (entry.status === 'open' || entry.status === 'paid') &&
            entry.createdAt > doc.createdAt &&
            !entry.replacesDocumentId,
        );
        const taken = new Set(
          (await tx.findDocuments({ by: 'paymentTo', ids: later.map((entry) => entry.id) })).map(
            (entry) => entry.paymentToDocumentId,
          ),
        );
        paymentCandidates = later
          .filter((entry) => !taken.has(entry.id))
          .sort(newestFirst)
          .slice(0, 3)
          .map((entry) => ({
            id: entry.id,
            number: entry.number,
            status: entry.status === 'paid' ? ('paid' as const) : ('open' as const),
            grossCents: entry.totals?.grossCents ?? 0,
            ...(entry.status === 'open' && entry.partPayments
              ? { dueCents: invoiceDueCents(entry) }
              : {}),
          }));
      }
    }
    // Hat eine Buchung vom Konto die Zahlung vermerkt, nennt die Seite den Kontoauszug.
    // Ohne Zahlung zählt eine noch nicht gelöste Zuordnung nicht (wie `releaseStale`).
    // An einer stornierten auch die Buchung, die dasselbe Geld an der Kette oder an
    // einer Rechnung vermerkt, deren Geld ihr zugeordnet ist: Es kam (`unpayInvoice`).
    const held = cancelledPaid ? sameMoney(invoices, doc) : null;
    const booking = paidInvoice
      ? ((await bookingOf(tx, [doc])) ??
        (held ? await bookingOf(tx, [...held.chain, ...held.assigned]) : undefined))
      : undefined;
    const paymentFrom = invoices
      .filter((entry) => entry.status === 'cancelled' && entry.paymentToDocumentId === doc.id)
      .map((entry) => ({
        id: entry.id,
        number: entry.number,
        ...(entry.refundedAt ? { refundedAt: entry.refundedAt } : {}),
      }));
    const undo =
      doc.kind === 'invoice' && doc.status === 'cancelled' ? await assignedUndo(tx, doc) : null;
    const current = await invoiceOfOffer(tx, doc);
    const invoice: DocumentView['invoice'] = current
      ? { id: current.id, number: current.number, status: current.status }
      : null;
    const files = await tx.listFileHashes({ documentId: doc.id });
    return {
      document: doc,
      customer,
      totals,
      findings,
      obligation,
      overdue: isOverdue(doc, day),
      cancels: await link(doc.cancelsDocumentId),
      cancelledBy: await link(doc.cancelledByDocumentId),
      replaces: cancelledSide ? null : await link(doc.replacesDocumentId),
      replacedBy: newest ? { id: newest.id, number: newest.number, status: newest.status } : null,
      earlierPayment,
      unclaimedPayment,
      paymentCandidates,
      paymentTo:
        doc.kind === 'invoice'
          ? await link(doc.paymentToDocumentId)
          : doc.kind === 'cancellation' && doc.cancelsDocumentId
            ? await link((await tx.getDocument(doc.cancelsDocumentId))?.paymentToDocumentId)
            : null,
      paymentToReopens: !!undo && 'unpay' in undo && undo.unpay.status === 'paid',
      paymentFrom,
      bankBookingDate: booking?.bookingDate ?? null,
      invoice,
      hasPdf: files.some((file) => file.kind === 'pdf'),
      hasXml: files.some((file) => file.kind === 'xml'),
      hasRecord: recordAvailable(doc),
    };
  }

  /**
   * Nummer vergeben, Stand einfrieren, Beleg speichern, Dateien erzeugen und
   * ablegen, Protokoll fortschreiben. Der Beleg wird vor seinen Dateien
   * gespeichert: Ein Adapter darf Dateien an den gespeicherten Beleg binden
   * (Fremdschlüssel, Titel in einem Archiv). `buyer` ist der Käufer, wie er auf
   * dem Beleg steht: beim Ausstellen aus dem Kundenstamm, beim Storno genau so
   * wie auf der Rechnung.
   */
  async function issue(
    tx: StoreTx,
    doc: Document,
    buyer: CustomerSnapshot,
    settings: Settings,
    options: { precedingInvoiceNumber?: string; newDocument?: boolean } = {},
  ): Promise<Document> {
    const year = yearOf(doc.issueDate);
    const no = await tx.nextNumber(seriesOf(doc.kind), year);
    const prefix = doc.kind === 'offer' ? settings.offerPrefix : settings.invoicePrefix;
    const at = stamp();
    const issued: Document = {
      ...doc,
      number: formatNumber(prefix, year, no),
      customerSnapshot: buyer,
      sellerSnapshot: clean({ ...settings.seller }),
      totals: computeTotals(doc.lines, doc.priceMode),
      design: settings.design,
      finalizedAt: at,
      updatedAt: at,
    };

    const data = invoiceDataOf(issued, options);
    const files: StoredFile[] = [];
    let xml: string | null = null;
    if (issued.kind !== 'offer') {
      xml = buildCiiXml(data, 'en16931');
      const bytes = new TextEncoder().encode(xml);
      files.push({
        documentId: issued.id,
        kind: 'xml',
        fileName: `${issued.number}.xml`,
        mimeType: 'application/xml',
        bytes,
        sha256: await sha256Hex(bytes),
      });
      // Die XRechnung entsteht ebenfalls jetzt, einmal: Was eine Behörde bekommt,
      // ist so abgelegt und von Hash und Protokoll gedeckt (TX1-GOB-001). Erst beim
      // ersten Abruf abgelegt, änderte sie den Hash eines ausgestellten Belegs.
      const xrechnung = new TextEncoder().encode(buildCiiXml(data, 'xrechnung'));
      files.push({
        documentId: issued.id,
        kind: 'xrechnung',
        fileName: `${issued.number}-xrechnung.xml`,
        mimeType: 'application/xml',
        bytes: xrechnung,
        sha256: await sha256Hex(xrechnung),
      });
    }
    if (renderer) {
      const logoFile = settings.design.logo ? await tx.getLogo() : null;
      const bytes = await renderer.render(data, xml, { ...settings.design, logoFile });
      files.push({
        documentId: issued.id,
        kind: 'pdf',
        fileName: `${issued.number}.pdf`,
        mimeType: 'application/pdf',
        bytes,
        sha256: await sha256Hex(bytes),
      });
    }

    issued.contentHash = await documentHash(issued, files);
    if (options.newDocument) await tx.insertDocument(issued);
    else await tx.updateDocument(issued);
    for (const file of files) await tx.putFile(file);
    await audit(tx, `issue:${issued.kind}`, issued.id, {
      number: issued.number,
      contentHash: issued.contentHash,
    });
    return issued;
  }

  /**
   * Geldeingang einer Rechnung vermerken, in einer laufenden Transaktion: für
   * `markPaid` und für den Kontoauszug, der so Vermerk und Zuordnung in einem
   * Schritt schreibt (./bank-service.ts). Ruft nie `store.transaction` auf.
   * `money`: die stornierte Rechnung, deren Geld diese bezahlt (`takenOver`).
   */
  async function payInvoice(
    tx: StoreTx,
    id: string,
    paidAt?: IsoDate,
    confirm: { early?: boolean } = {},
    money: Document | null = null,
  ): Promise<Document> {
    const doc = await tx.getDocument(id);
    const day = paidAt ?? today();
    requirePayable(doc, day);
    if (confirm.early !== true && paidLongBeforeInvoice(day, doc.issueDate)) {
      // Am Tag des Geldes einer stornierten Rechnung („Ja, am …", TX1-STO-001) fragt
      // taxone nicht nach, auch über eine dazwischen stornierte Neuschrift hinweg (wie `earlierPayment`).
      const money = doc.replacesDocumentId
        ? unclaimedPaymentOf(rewriteFamily(await relatedInvoices(tx, [doc]), doc))
        : null;
      if (money?.paidAt !== day) {
        const question = earlyPaymentQuestion(day, doc.issueDate);
        throw new TaxoneError(question, [
          {
            ruleId: 'TX1-EIN-012-FRUEH',
            level: 'warning',
            message: question,
            hint: 'Stimmt er, bitte bestätigen. Sonst den Tag vom Kontoauszug nehmen.',
          },
        ]);
      }
    }
    const paid: Document = {
      ...doc,
      ...(money ? takenOver(money, doc) : {}),
      status: 'paid',
      paidAt: day,
      updatedAt: stamp(),
    };
    await tx.updateDocument(paid);
    const { action, payload } = paidDraft(doc, day);
    await audit(tx, action, id, payload);
    return paid;
  }

  /** Ob sich zu der Rechnung an diesem Tag ein Geldeingang vermerken lässt. */
  function requirePayable(doc: Document | null, day: IsoDate): asserts doc is Document {
    if (!doc || doc.kind !== 'invoice') throw new TaxoneError('Diese Rechnung gibt es nicht.');
    if (doc.status !== 'open')
      throw new TaxoneError('Nur offene Rechnungen können bezahlt werden.');
    if (!isPlausibleDate(day)) throw new TaxoneError('Bitte ein gültiges Datum angeben.');
    if (day > today()) {
      throw new TaxoneError(
        'Dieser Tag liegt in der Zukunft. Bitte den Tag des Geldeingangs wählen.',
      );
    }
  }

  /** Der Eintrag im Protokoll zu einem Geldeingang. */
  const paidDraft = (doc: Document, day: IsoDate): AuditDraft => ({
    action: 'invoice:paid',
    documentId: doc.id,
    payload: { number: doc.number, paidAt: day },
  });

  /** Die stornierte Rechnung, deren Geld die offene Neuschrift an diesem Tag bezahlt („Ja, am …"). */
  async function earlierMoney(tx: StoreTx, id: string, day: IsoDate): Promise<Document | null> {
    const doc = await tx.getDocument(id);
    if (doc?.status !== 'open' || !doc.replacesDocumentId) return null;
    const money = unclaimedPaymentOf(rewriteFamily(await relatedInvoices(tx, [doc]), doc));
    return money?.paidAt === day ? money : null;
  }

  /**
   * Den Geldeingang zurücknehmen, in einer laufenden Transaktion (wie `payInvoice`).
   * Auch an einer stornierten Rechnung, die versehentlich als bezahlt vermerkt
   * war („Es kam kein Geld", TX1-STO-001): Sie bleibt storniert, ohne Zahlungstag,
   * Rückzahlung und Zuordnung des Geldes. Dasselbe Geld an der Kette fällt mit
   * weg (`sameMoney`), sonst fragte taxone gleich wieder danach. Steht das Geld
   * im Kontoauszug, auch an der Kette oder an einer Rechnung, deren Geld ihr
   * zugeordnet ist, kam es. Trug die Rechnung das Geld einer stornierten
   * (`assignPayment`), fällt diese Zuordnung weg: Dann fragt taxone dort wieder.
   * `closing`: Nur eine Buchung, die sie ganz oder mit dem Rest bezahlt, hält sie
   * fest (`reopenAssigned`). Eigene Teilzahlungen bleiben stehen; an einer
   * stornierten Rechnung ohne Zahlungstag fragt der Kontoauszug neu nach ihnen.
   */
  async function unpayInvoice(
    tx: StoreTx,
    id: string,
    { closing = false } = {},
  ): Promise<Document> {
    const doc = await tx.getDocument(id);
    const cancelledPaid = doc?.kind === 'invoice' && doc.status === 'cancelled' && !!doc.paidAt;
    if (!doc || doc.kind !== 'invoice' || (doc.status !== 'paid' && !cancelledPaid)) {
      throw new TaxoneError('Diese Rechnung ist nicht als bezahlt vermerkt.');
    }
    const invoices = await moneyInvoices(tx, doc);
    if (cancelledPaid) {
      const { chain, assigned } = sameMoney(invoices, doc);
      const booking = await bookingOf(tx, [doc, ...chain, ...assigned], { closing });
      if (booking) {
        throw new TaxoneError(
          `Das Geld steht im Kontoauszug vom ${fmtDate(booking.bookingDate)}. Ist es zurückgezahlt, bitte „Zurückgezahlt am …" wählen.`,
        );
      }
      const {
        paidAt: _paid,
        keptCents: _keptCents,
        discountCents: _discount,
        refundedAt: _refunded,
        paymentToDocumentId: _to,
        paymentToMarkedPaid: _marked,
        ...kept
      } = withoutTaken(doc);
      const unpaid: Document = { ...kept, updatedAt: stamp() };
      await tx.updateDocument(unpaid);
      await audit(tx, 'invoice:unpaid', id, { number: doc.number });
      for (const entry of chain) {
        const {
          paidAt: _same,
          keptCents: _keptSame,
          discountCents: _discountSame,
          ...rest
        } = withoutTaken(entry);
        await tx.updateDocument({ ...rest, updatedAt: stamp() });
        await audit(tx, 'invoice:unpaid', entry.id, { number: entry.number });
      }
      await releaseAssigned(tx, assigned);
      // Wie „Zurücknehmen": Hatte erst ihr Geld eine andere Rechnung bezahlt, ist diese wieder offen.
      await reopenAssigned(tx, doc);
      return unpaid;
    }
    // Skonto und übernommene Raten gibt es nur mit der Zahlung; hängt eine Buchung daran, rechnet
    // der Abgleich neu.
    const { paidAt: _paidAt, discountCents: _discount, ...rest } = withoutTaken(doc);
    const open: Document = { ...rest, status: 'open', updatedAt: stamp() };
    await tx.updateDocument(open);
    await audit(tx, 'invoice:unpaid', id, { number: doc.number });
    // Ohne Zahlung trägt sie kein Geld einer stornierten Rechnung mehr.
    await releaseAssigned(
      tx,
      invoices.filter((entry) => entry.status === 'cancelled' && entry.paymentToDocumentId === id),
    );
    return open;
  }

  /**
   * TX1-STO-001: Die Zuordnung des Geldes dieser stornierten Rechnungen fällt
   * weg, weil die Rechnung, zu der es gehörte, es nicht mehr trägt. Dann fragt
   * taxone dort wieder nach dem Geld. Ins Protokoll gehen nur die Nummern.
   */
  async function releaseAssigned(tx: StoreTx, entries: readonly Document[]): Promise<void> {
    for (const { id } of entries) {
      const current = await tx.getDocument(id);
      if (!current?.paymentToDocumentId) continue;
      const { paymentToDocumentId: _to, paymentToMarkedPaid: _marked, ...rest } = current;
      await tx.updateDocument({ ...rest, updatedAt: stamp() });
      await audit(tx, 'invoice:payment-unassigned', id, { number: current.number });
    }
  }

  /**
   * TX1-STO-001: Fällt die Zuordnung des Geldes einer stornierten Rechnung weg
   * (`before` ist ihr Stand davor) und hatte erst sie die andere Rechnung als
   * bezahlt vermerkt, ist diese wieder offen. Sonst trüge sie Geld, das nicht zu
   * ihr gehört, und eine neue Zuordnung zählte es doppelt. Trägt sie inzwischen
   * einen anderen Zahlungstag oder hängt an ihr eine Buchung vom Konto, bleibt
   * sie bezahlt. Ist sie inzwischen storniert, nimmt taxone dort den Zahlungstag
   * mit zurück oder lehnt ab (`assignedUndo`).
   */
  async function reopenAssigned(tx: StoreTx, before: Document): Promise<void> {
    const undo = await assignedUndo(tx, before);
    if (!undo) return;
    if ('blocked' in undo) throw new TaxoneError(undo.blocked);
    await unpayInvoice(tx, undo.unpay.id, { closing: true });
  }

  /**
   * TX1-STO-001: Was das Zurücknehmen der Zuordnung `before` (Stand der
   * stornierten Rechnung davor) mit der anderen Rechnung tut. `unpay`: Erst die
   * Zuordnung hat sie als bezahlt vermerkt, und ihr Zahlungstag ist dieses Geld.
   * Eine bezahlte ist danach wieder offen. Eine inzwischen stornierte bleibt es
   * und verliert den Zahlungstag samt Kette wie bei „Es kam kein Geld"
   * (`unpayInvoice`); sonst fragte taxone dort und hier nach demselben Geld.
   * `blocked`: Dort ist über das Geld schon weiter entschieden (eine bezahlte
   * Neuschrift trägt es mit „Ja, am …", es ist zurückgezahlt oder einer anderen
   * Rechnung zugeordnet); erst dort zurücknehmen, sonst zählte es doppelt. Eine
   * Neuschrift mit eigenem Geld (an einem anderen Tag bezahlt) trägt es nicht und
   * bleibt bezahlt. `null`: Sie
   * bleibt, wie sie ist, etwa mit anderem Zahlungstag oder einer Buchung vom Konto,
   * die sie ganz oder mit dem Rest bezahlt. Eine eigene Teilzahlung bezahlt sie nicht.
   */
  async function assignedUndo(
    tx: StoreTx,
    before: Document,
  ): Promise<{ unpay: Document } | { blocked: string } | null> {
    if (!before.paymentToDocumentId || !before.paymentToMarkedPaid || !before.paidAt) return null;
    const target = await tx.getDocument(before.paymentToDocumentId);
    if (target?.kind !== 'invoice' || target.paidAt !== before.paidAt) return null;
    if (target.status !== 'paid' && target.status !== 'cancelled') return null;
    // Ohne dieses Geld ist der Rest neben einer eigenen Teilzahlung wieder offen.
    if (target.status === 'paid')
      return (await bookingOf(tx, [target], { closing: true })) ? null : { unpay: target };
    const invoices = await moneyInvoices(tx, target);
    const family = rewriteFamily(invoices, target);
    // In derselben Familie gibt es ohnehin nur eine Frage zum Geld.
    if (family.some((entry) => entry.id === before.id)) return null;
    const { chain, assigned } = sameMoney(invoices, target);
    const held = [target, ...chain, ...assigned].filter((entry) => entry.id !== before.id);
    if (await bookingOf(tx, held, { closing: true })) return null;
    // Träger ist eine bezahlte Rechnung, die dieses Geld mit „Ja, am …" übernommen hat: mit seinem Tag.
    // Ziel, Kette und Zuordnungen bezahlt keine Buchung (oben); eine Buchung an ihr mit diesem Tag ist
    // darum eben dieses Geld, nachträglich vom Kontoauszug angehängt. Eigenes Geld zeigt hier nur ein
    // anderer Tag (anders als `carrierOf` im Kontoauszug, wo die stornierte selbst eine Buchung hat).
    const carrier = family.find(
      (entry) => entry.status === 'paid' && entry.paidAt === target.paidAt,
    );
    if (carrier) {
      return {
        blocked: `Das Geld trägt inzwischen Rechnung ${carrier.number}. Bitte dort erst „Doch noch nicht bezahlt" wählen.`,
      };
    }
    const same = family.filter(
      (entry) => entry.status === 'cancelled' && entry.paidAt === target.paidAt,
    );
    const refunded = same.find((entry) => entry.refundedAt);
    if (refunded) {
      return {
        blocked: `An der stornierten Rechnung ${refunded.number} ist das Geld als zurückgezahlt vermerkt. Bitte den Vermerk dort erst zurücknehmen.`,
      };
    }
    const passed = same.find((entry) => entry.paymentToDocumentId);
    if (passed) {
      const to = await tx.getDocument(passed.paymentToDocumentId!);
      return {
        blocked: `An der stornierten Rechnung ${passed.number} ist das Geld schon ${to?.number ? `Rechnung ${to.number}` : 'einer anderen Rechnung'} zugeordnet. Bitte den Vermerk dort erst zurücknehmen.`,
      };
    }
    return { unpay: target };
  }

  const travel = createTravelService({
    store,
    ...(renderer ? { renderer } : {}),
    ...(deps.distanceLookup ? { distanceLookup: deps.distanceLookup } : {}),
    settingsOf,
    audit,
    today,
    stamp,
  });

  // Die Wege in einer laufenden Transaktion gehören nur dem Kontoauszug, nicht
  // in den öffentlichen Service.
  const { payInboundWithin, unpayInboundWithin, inboundPaidDraft, ...inbound } =
    createInboundService({
      store,
      ...(renderer ? { renderer } : {}),
      ...(deps.documentReader ? { documentReader: deps.documentReader } : {}),
      settingsOf,
      audit,
      report,
      today,
      stamp,
    });

  const ledger = createLedgerService({ store, settingsOf, audit, today, stamp });
  const design = createDesignService({
    store,
    ...(renderer ? { renderer } : {}),
    settingsOf,
    audit,
    today,
  });

  const core = {
    // ----- Fahrten (./travel-service.ts) -------------------------------------
    ...travel,
    // ----- Konten (./ledger-service.ts) --------------------------------------
    ...ledger,
    // ----- Rechnungsdesign (./design-service.ts) -----------------------------
    ...design,
    // ----- Einrichtung und Einführung (./onboarding-service.ts) --------------
    ...createOnboardingService({ store, settingsOf, today, stamp, productName: product }),
    // ----- Eingangsrechnungen (./inbound-service.ts) --------------------------
    ...inbound,
    // ----- Fragen an die betreuende Stelle (./questions-service.ts) -----------
    ...createQuestionService({ store, settingsOf, audit, stamp }),

    // ----- Lesen ------------------------------------------------------------

    getSettings: () => store.transaction(settingsOf),

    getEditorData(documentId?: string): Promise<EditorData> {
      return store.transaction(async (tx) => {
        const day = today();
        const doc = documentId ? await tx.getDocument(documentId) : null;
        const { customers, all } = await tx.listCustomerPage({ offset: 0, limit: LIST_PAGE });
        if (doc?.customerId && !customers.some((customer) => customer.id === doc.customerId)) {
          const own = await tx.getCustomer(doc.customerId);
          if (own && !own.archived) customers.push(own);
        }
        // Zur Wahl stehen die Leistungen im Angebot. Eine, die nicht mehr angeboten
        // wird, aber schon im Entwurf steht, kommt mit: Der Editor zeigt die Position,
        // rechnet sie in die Summe und lässt sie herausnehmen (TX1-KAT-001).
        const inDraft = new Set(
          doc?.status === 'draft' ? doc.lines.map((line) => line.catalogItemId) : [],
        );
        return {
          settings: await settingsOf(tx),
          businessUnits: await tx.listBusinessUnits(),
          customers,
          customerCount: all,
          catalog: (await tx.listCatalog()).filter((item) => item.active || inDraft.has(item.id)),
          // Ohne gewähltes Datum beginnt der Editor mit heute, dem Tag des Ausstellens (TX1-PFL-003).
          document: doc ? asIssuedOn(doc, day) : null,
          today: day,
          projectHours: await budgetHours(tx, customers, documentId),
        };
      });
    },

    /** Kunden zur Wahl im Editor: über die Suche oder genau einer (TX1-LST-001). */
    findEditorCustomers(input: EditorCustomerInput = {}): Promise<EditorCustomers> {
      const { text, id, documentId } = parse(editorCustomerSchema, input);
      return store.transaction(async (tx) => {
        const found = id ? await tx.getCustomer(id) : null;
        const { customers, total } = id
          ? { customers: found && !found.archived ? [found] : [], total: 0 }
          : await tx.listCustomerPage({ text, offset: 0, limit: LIST_PAGE });
        return {
          customers,
          total: id ? customers.length : total,
          projectHours: await budgetHours(tx, customers, documentId),
        };
      });
    },

    listCustomers: () => store.transaction((tx) => tx.listCustomers()),

    /** Eine Seite der Kunden ohne die stillgelegten, auf Wunsch mit Suche (TX1-LST-001). */
    listCustomerPage(input: CustomerPageInput = {}): Promise<CustomerPage> {
      const { text, page: wanted } = parse(customerPageSchema, input);
      return store.transaction(async (tx) => {
        const read = (page: number) =>
          tx.listCustomerPage({ text, offset: (page - 1) * LIST_PAGE, limit: LIST_PAGE });
        let slice = await read(wanted);
        const info = pageInfo(slice.total, wanted);
        if (info.page !== wanted) slice = await read(info.page);
        return { ...info, text, customers: slice.customers, all: slice.all };
      });
    },
    getCustomer: (id: string) => store.transaction((tx) => tx.getCustomer(id)),
    listBusinessUnits: () => store.transaction((tx) => tx.listBusinessUnits()),
    listCatalog: () => store.transaction((tx) => tx.listCatalog()),

    listDocuments(kind?: DocumentKind, filter: UnitFilter = {}): Promise<DocumentSummary[]> {
      return store.transaction(async (tx) => {
        const customers = new Map((await tx.listCustomers()).map((c) => [c.id, c]));
        const documents = (await tx.listDocuments(kind ? { kind } : undefined)).filter((doc) =>
          documentInUnit(doc, filter.businessUnitId),
        );
        const day = today();
        const catalog = await tx.listCatalog();
        const unit = await unitOf(tx, filter);
        return documents
          .map((doc) => summaryOf(doc, customers, day, catalog, unit))
          .sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1));
      });
    },

    /**
     * Eine Seite der Rechnungen samt Stornobelegen oder der Angebote, nach Stand,
     * Jahr und Betrieb gefiltert (TX1-LST-001). Gelesen werden nur die Belege der
     * Seite und die Kunden ihrer Entwürfe.
     */
    listDocumentPage(input: DocumentPageInput): Promise<DocumentPage> {
      const { kind, state, year, page: wanted, businessUnitId } = parse(documentPageSchema, input);
      return store.transaction(async (tx) => {
        const day = today();
        const read = (page: number) =>
          tx.listDocumentPage({
            kinds: kind === 'offer' ? ['offer'] : ['invoice', 'cancellation'],
            today: day,
            ...(state ? { state } : {}),
            ...(year ? { year } : {}),
            ...(businessUnitId ? { businessUnitId } : {}),
            offset: (page - 1) * LIST_PAGE,
            limit: LIST_PAGE,
          });
        let slice = await read(wanted);
        const info = pageInfo(slice.counts[state ?? 'all'], wanted);
        if (info.page !== wanted) slice = await read(info.page);
        const customers = await namesFor(tx, slice.documents);
        const catalog = await tx.listCatalog();
        const unit = await unitOf(tx, { businessUnitId });
        return {
          ...info,
          state: state ?? null,
          year: year ?? null,
          years: slice.years,
          counts: slice.counts,
          documents: slice.documents.map((doc) => summaryOf(doc, customers, day, catalog, unit)),
        };
      });
    },

    /** Belege zu einer Suche, die zuletzt geänderten zuerst, und wie viele es sind. */
    findDocuments(input: DocumentSearch): Promise<{ documents: DocumentSummary[]; total: number }> {
      const { kinds, state, text, limit, businessUnitId } = parse(documentSearchSchema, input);
      return store.transaction(async (tx) => {
        const day = today();
        const { documents, counts } = await tx.listDocumentPage({
          kinds,
          today: day,
          ...(state ? { state } : {}),
          ...(text ? { text } : {}),
          ...(businessUnitId ? { businessUnitId } : {}),
          offset: 0,
          limit,
        });
        const customers = await namesFor(tx, documents);
        const catalog = await tx.listCatalog();
        const unit = await unitOf(tx, { businessUnitId });
        return {
          documents: documents.map((doc) => summaryOf(doc, customers, day, catalog, unit)),
          total: counts[state ?? 'all'],
        };
      });
    },

    getDocument(id: string): Promise<DocumentView | null> {
      return store.transaction(async (tx) => {
        const doc = await tx.getDocument(id);
        return doc ? viewOf(tx, doc) : null;
      });
    },

    getFile(documentId: string, kind: StoredFile['kind']): Promise<StoredFile | null> {
      return store.readFile(documentId, kind);
    },

    /**
     * Leistungsnachweis zu einer ausgestellten Rechnung: die Einheiten Tag für
     * Tag. Er entsteht bei jedem Abruf neu aus dem eingefrorenen Beleg.
     */
    async getServiceRecord(
      documentId: string,
    ): Promise<{ fileName: string; bytes: Uint8Array } | null> {
      const doc = await store.transaction((tx) => tx.getDocument(documentId));
      if (!doc || !recordAvailable(doc) || !renderer?.renderServiceRecord) return null;
      const rows = doc.lines
        .filter((line) => line.quantity > 0)
        .map((line) => ({
          // Ältere Positionen aus der Tagesfrage tragen den Tag nur im Text.
          date: line.date ?? dateInText(line.description),
          name: line.name,
          quantity: line.quantity,
          unit: line.unit,
        }))
        .sort((a, b) =>
          (a.date ?? '9999') < (b.date ?? '9999')
            ? -1
            : (a.date ?? '9999') > (b.date ?? '9999')
              ? 1
              : 0,
        );
      const sums = new Map<UnitCode, number>();
      for (const row of rows)
        sums.set(row.unit, Math.round(((sums.get(row.unit) ?? 0) + row.quantity) * 1000) / 1000);
      const seller = doc.sellerSnapshot;
      const bytes = await renderer.renderServiceRecord({
        seller: {
          name: seller?.name ?? '',
          ...(seller?.ownerName ? { ownerName: seller.ownerName } : {}),
          street: seller?.street ?? '',
          postalCode: seller?.postalCode ?? '',
          city: seller?.city ?? '',
        },
        customerName: doc.customerSnapshot?.name ?? '',
        ...(doc.project ? { project: doc.project } : {}),
        number: doc.number!,
        issueDate: doc.issueDate,
        rows,
        totals: [...sums].map(([unit, quantity]) => ({ unit, quantity })),
      });
      return { fileName: `Leistungsnachweis-${doc.number}.pdf`, bytes };
    },

    /**
     * XRechnung-XML für Empfänger, die das reine XML-Format verlangen: die beim
     * Ausstellen abgelegte Datei. Ältere Rechnungen haben keine; dort entsteht
     * sie wie bisher aus dem eingefrorenen Beleg, ohne abgelegt zu werden.
     */
    async getXRechnung(documentId: string): Promise<{ fileName: string; xml: string } | null> {
      // Bytes nur außerhalb einer Transaktion lesen (./store.ts).
      const stored = await store.readFile(documentId, 'xrechnung');
      if (stored) return { fileName: stored.fileName, xml: new TextDecoder().decode(stored.bytes) };
      return store.transaction(async (tx) => {
        const doc = await tx.getDocument(documentId);
        if (!doc?.number || doc.kind === 'offer') return null;
        const original = doc.cancelsDocumentId ? await tx.getDocument(doc.cancelsDocumentId) : null;
        const data = invoiceDataOf(doc, {
          ...(original?.number ? { precedingInvoiceNumber: original.number } : {}),
        });
        return { fileName: `${doc.number}-xrechnung.xml`, xml: buildCiiXml(data, 'xrechnung') };
      });
    },

    async getHealth(): Promise<HealthReport> {
      return checkHealth(await healthSource());
    },

    /**
     * Übersicht der Startseite, auf Wunsch für einen Betrieb. Liest von Belegen,
     * Eingang und Fahrten nur, was offen ist, und bildet die Summen im Speicher:
     * So wächst ihre Dauer nicht mit den Jahren (TX1-LST-001).
     */
    getOverview(filter: UnitFilter = {}): Promise<Overview> {
      return store.transaction(async (tx) => {
        const settings = await settingsOf(tx);
        const day = today();
        const ofUnit = filter.businessUnitId ? { businessUnitId: filter.businessUnitId } : {};
        const work = await tx.getDocumentOverview({
          today: day,
          limit: OVERVIEW_ROWS,
          ...ofUnit,
        });
        const catalog = await tx.listCatalog();
        const unit = await unitOf(tx, filter);
        const { oldestDraft } = work;
        const customers = await namesFor(tx, [
          ...[...work.openInvoices, ...work.openOffers, ...work.drafts],
          ...(oldestDraft ? [oldestDraft] : []),
        ]);
        const rows = (documents: readonly Document[]) =>
          documents.map((doc) => summaryOf(doc, customers, day, catalog, unit));
        const openInvoices = rows(work.openInvoices);
        const sums = await invoiceSumsOf(tx, day, filter);
        const { invoices: received, counts: inboundCounts } = await tx.getInboundWork(
          filter.businessUnitId,
        );
        // Lastschriften und Gutschriften an den Betrieb bezahlt sie nicht selbst.
        // Was bei der Betreuung liegt, mahnt taxone ihr nicht an (TX1-EIN-011).
        const toPay = received.filter((invoice) => inboundToPay(invoice) && !invoice.handedOver);
        // Was noch in der Zuordnung wartet oder bei der Betreuung liegt, mahnt taxone nicht an.
        const pending = (due: (invoice: InboundInvoice, today: IsoDate) => boolean) =>
          received
            .filter(
              (invoice) => due(invoice, day) && !inboundWaiting(invoice) && !invoice.handedOver,
            )
            .sort((a, b) => ((a.dueDate ?? '') < (b.dueDate ?? '') ? -1 : 1))
            .map((invoice) => ({
              id: invoice.id,
              supplierName: invoice.supplierName,
              cents: inboundSignedCents(invoice),
              dueDate: invoice.dueDate ?? day,
              // Fremde Währung ohne Betrag in Euro: der Betrag, wie er auf dem Beleg steht.
              ...(inboundForeign(invoice) && inboundEuroCents(invoice) === null
                ? {
                    amountText: fmtInboundAmount(
                      signedForDocType(
                        invoice.docType,
                        invoice.payableCents ?? invoice.grossCents ?? 0,
                      ),
                      invoice.currency,
                    ),
                  }
                : {}),
            }));
        const openTrips = (await tx.listOpenTrips()).filter(
          (trip) => !filter.businessUnitId || trip.businessUnitId === filter.businessUnitId,
        );
        const drive = settings.drive
          ? {
              startedAt: settings.drive.startedAt,
              fromName:
                (await tx.listPlaces()).find((place) => place.id === settings.drive?.fromPlaceId)
                  ?.name ?? null,
              // Über zwölf Stunden alt: Sie wartet hinter der Tagesfrage (./steer.ts).
              stale: driveIsStale(settings.drive.startedAt, now()),
            }
          : null;
        // Der Kontoauszug gilt für alle Betriebe zusammen.
        const bankQuestions = await bankQuestionCount(tx, settings);
        const dueSeries = seriesDueCount(settings, day);
        // Ohne verwendbare Leistung fragt die Tagesfrage nicht; sie ließe sich
        // dann nur mit „Nein" beantworten (./daily.ts).
        const dailyDay = dailyAskDay(
          settings.daily,
          day,
          hourInGermany(now()),
          catalog.filter((item) => catalogItemUsable(item, settings)).length,
        );
        const questions = await tx.listQuestions();
        const moneyOpen = await moneyWaiting(tx, questions, day, filter);
        // Das Geld nennt der nächste Schritt nach den überfälligen Kunden (./steer.ts, 5a).
        const steerFacts = {
          productName: product,
          today: day,
          drive,
          dailyDay,
          // Nur die festen Termine, nach denen die Seite „Heute" auch fragt (TX1-TAG-003).
          dailyPlanned: dailyDay ? await plannedOn(tx, dailyDay, catalog, settings) : 0,
          waiting: received.filter(inboundWaiting).length,
          bankQuestions: bankQuestions,
          // Mit ausgelassenen Monaten nennt der Schritt alle: „September bis Oktober 2026".
          seriesDue: { monthLabel: dueSeries.label, count: dueSeries.count },
          overdueInbound: pending(inboundOverdue),
          // Lastschriften bezahlt sie nicht selbst; nach ihrem Tag fragt taxone, ob abgebucht wurde.
          debitDueInbound: pending(inboundDebitDue),
          // Die zuerst fälligen stehen vorn; der Schritt nennt nur die erste.
          overdueInvoices: openInvoices
            .filter((doc) => doc.overdue)
            .map((doc) => ({
              id: doc.id,
              customerName: doc.customerName,
              cents: doc.dueCents ?? doc.grossCents,
              dueDate: doc.dueDate ?? day,
            })),
          // Am Beleg, nicht an der Zeile der Liste: Dort steht ohne Kunden ein Ersatztext.
          // Mit `updatedAt` meldet der Schritt erst einen liegen gebliebenen Entwurf,
          // den ältesten zuerst: Dafür genügt der älteste.
          drafts: (oldestDraft ? [oldestDraft] : []).map((doc) => ({
            id: doc.id,
            kind: doc.kind,
            customerName: nameIn(customers, doc) ?? null,
            updatedAt: doc.updatedAt,
          })),
          openTripDates: openTrips.map((trip) => trip.date),
          // Ohne Kilometersatz lässt sich nichts abrechnen; das meldet TX1-PRF-012.
          mileageRateSet: !!settings.mileageRateCents,
          unclaimedPayments: moneyOpen,
        };
        const nextStep = nextStepOf(steerFacts);
        return {
          today: day,
          nextStep,
          unclaimedPayments: moneyOpen,
          questions: {
            openCount: questions.filter(questionOpen).length,
            unseenCount: questions.filter(questionUnseen).length,
          },
          bank: { questionCount: bankQuestions },
          inbound: {
            waitingCount: received.filter(inboundWaiting).length,
            handedOverCount: inboundCounts.handedOver,
            newCount: received.filter((invoice) => invoice.status === 'new').length,
            toPayCount: toPay.length,
            toPayCents: toPay.reduce((sum, invoice) => sum + inboundSignedCents(invoice), 0),
            toPayForeignCount: toPay.filter(
              (invoice) => inboundForeign(invoice) && inboundEuroCents(invoice) === null,
            ).length,
            overdueCount: received.filter(
              (invoice) => inboundOverdue(invoice, day) && !invoice.handedOver,
            ).length,
          },
          settings,
          openInvoices,
          openInvoiceCount: work.counts.openInvoices,
          openInvoiceCents: sums.openCents,
          openShareLabel: sums.openShared ? (unit?.shortName ?? null) : null,
          overdueCount: work.counts.overdueInvoices,
          openOffers: rows(work.openOffers),
          openOfferCount: work.counts.openOffers,
          drafts: rows(work.drafts),
          draftCount: work.counts.drafts,
          paidThisYearCents: sums.paidCents,
        };
      });
    },

    // ----- Stammdaten -------------------------------------------------------

    saveSettings(input: SettingsInput): Promise<Settings> {
      const data = parse(settingsSchema, input);
      return store.transaction(async (tx) => {
        // Was die PDF als Absender druckt, wie die Prüfung des Belegs (./checks.ts).
        // Gesperrte Kennungen übernimmt das Speichern nicht; die prüft es auch nicht.
        const { seller } = data;
        const current = await settingsOf(tx);
        rejectUnprintable([
          seller.name,
          seller.ownerName,
          seller.street,
          seller.postalCode,
          seller.city,
          seller.phone,
          seller.email,
          seller.bic,
          ...(current.lockTaxIds ? [] : [seller.taxNumber, seller.vatId]),
        ]);
        const next: Settings = {
          ...current,
          seller: clean({
            ...data.seller,
            // Ohne Angabe bleiben die Kennungen, eine leere Angabe entfernt sie. So
            // überschreibt ein länger offenes Formular nicht, was die Betreuung
            // inzwischen eingetragen hat. Gesperrte Kennungen bleiben ohnehin,
            // was auch immer die Eingabe nennt.
            taxNumber:
              current.lockTaxIds || data.seller.taxNumber === undefined
                ? current.seller.taxNumber
                : data.seller.taxNumber,
            vatId:
              current.lockTaxIds || data.seller.vatId === undefined
                ? current.seller.vatId
                : data.seller.vatId,
            // Die Verkäuferkennung pflegt nur die betreuende Stelle (saveAdvisorSettings).
            sellerId: current.seller.sellerId,
          }),
          greetingName: data.greetingName,
          paymentTermDays: data.paymentTermDays,
          offerValidDays: data.offerValidDays,
        };
        await tx.saveSettings(next);
        // Ohne Werte: Name, Anschrift, Bankverbindung und Kennungen stünden sonst
        // für immer im Protokoll. Es nennt nur, welche Angaben sich geändert haben.
        await audit(tx, 'settings:save', null, {
          changed: changedSettingFields(current, next),
          paymentTermDays: next.paymentTermDays,
          offerValidDays: next.offerValidDays,
        });
        return next;
      });
    },

    /**
     * Steuerliche Grundeinstellungen. Wie die Katalogpflege Sache der
     * betreuenden Stelle; die Host-Anwendung bietet die Methode nur dort an.
     */
    saveAdvisorSettings(input: AdvisorSettingsInput): Promise<Settings> {
      const data = parse(advisorSettingsSchema, input);
      return store.transaction(async (tx) => {
        // Die Kennungen druckt die PDF; wie beim Speichern der eigenen Angaben (TX1-DES-001).
        rejectUnprintable([data.taxNumber, data.vatId]);
        const current = await settingsOf(tx);
        const next: Settings = {
          ...current,
          advisorLabel: data.advisorLabel,
          smallBusiness: data.smallBusiness,
          priorYearRevenueOver800k: data.priorYearRevenueOver800k,
          strictApproval: data.strictApproval,
          mileageRateCents:
            data.mileageRateCents === undefined ? current.mileageRateCents : data.mileageRateCents,
          lockTaxIds: data.lockTaxIds ?? current.lockTaxIds,
          lockAccounts: data.lockAccounts ?? current.lockAccounts,
          seller: clean({
            ...current.seller,
            ...(data.taxNumber === undefined ? {} : { taxNumber: data.taxNumber }),
            ...(data.vatId === undefined ? {} : { vatId: data.vatId }),
            ...(data.sellerId === undefined ? {} : { sellerId: data.sellerId }),
          }),
        };
        await tx.saveSettings(next);
        // Die Kennungen selbst gehören nicht ins Protokoll, nur dass sie sich
        // geändert haben; derselbe Wert noch einmal ist keine Änderung.
        const { taxNumber: _taxNumber, vatId: _vatId, sellerId: _sellerId, ...logged } = data;
        const taxIdsChanged = (['taxNumber', 'vatId', 'sellerId'] as const).some(
          (key) => (current.seller[key] ?? '') !== (next.seller[key] ?? ''),
        );
        await audit(tx, 'settings:advisor', null, {
          ...logged,
          ...(taxIdsChanged ? { taxIdsChanged: true } : {}),
        });
        return next;
      });
    },

    /** Betrieb anlegen oder ändern (z. B. Hof, tiergestützte Arbeit). */
    saveBusinessUnit(input: BusinessUnitInput): Promise<BusinessUnit> {
      const data = parse(businessUnitSchema, input);
      return store.transaction(async (tx) => {
        const units = await tx.listBusinessUnits();
        if (data.id && !units.some((unit) => unit.id === data.id)) {
          throw new TaxoneError(UNKNOWN_UNIT);
        }
        const unit: BusinessUnit = { ...data, id: data.id ?? newId() };
        await tx.upsertBusinessUnit(unit);
        // Der frei gewählte Name des Betriebs bleibt draußen, wie bei Konten nur die Kennung.
        await audit(tx, 'unit:save', null, {
          id: unit.id,
          kind: unit.kind,
          fiscalYearStartMonth: unit.fiscalYearStartMonth,
        });
        return unit;
      });
    },

    saveCustomer(input: CustomerInput): Promise<Customer> {
      const data = parse(customerSchema, input);
      return store.transaction(async (tx) => {
        // Was die PDF vom Kunden druckt, nur die Angaben seiner Art (wie ./checks.ts).
        const printed = withKindFields(data);
        rejectUnprintable([
          printed.name,
          printed.contactName,
          printed.street,
          printed.postalCode,
          printed.city,
          printed.vatId,
          printed.buyerReference,
          // Ein abgeschlossenes Projekt kommt auf keinen neuen Beleg mehr.
          ...(data.projects ?? [])
            .filter((project) => !project.archived)
            .flatMap((project) => [project.label, project.reference]),
        ]);
        const existing = data.id ? await tx.getCustomer(data.id) : null;
        // Eine Kennung heißt „ändern". Fehlt der Kunde, entsteht kein zweiter mit
        // neuer Nummer (FP-A8-13), wie bei Betrieb, Konto, Ort und Fahrt.
        if (data.id && !existing) throw new TaxoneError(UNKNOWN_CUSTOMER);
        const number =
          existing?.number ?? `K-${String(await tx.nextNumber('customer', 0)).padStart(4, '0')}`;
        // Kennungen vergibt taxone; eine fremde Kennung gilt nur, wenn es das Projekt schon gab.
        const projects =
          data.projects === undefined
            ? existing?.projects
            : data.projects.map(
                (project) =>
                  clean({
                    id:
                      project.id && existing?.projects?.some((entry) => entry.id === project.id)
                        ? project.id
                        : newId(),
                    label: project.label,
                    reference: project.reference,
                    archived: project.archived ? true : undefined,
                    budgetHours: project.budgetHours,
                  }) as CustomerProject,
              );
        // Was zur gewählten Art nicht gehört, fällt weg (nicht schon beim Umschalten
        // im Formular: Ein versehentlicher Wechsel hin und zurück verliert so nichts).
        const customer: Customer = clean({
          ...withKindFields(data),
          id: existing?.id ?? newId(),
          number,
          projects: projects && projects.length > 0 ? projects : undefined,
          archived: existing?.archived,
        }) as Customer;
        await tx.upsertCustomer(customer);
        // Wie bei den eigenen Angaben: welche Felder sich geändert haben, nicht die Werte.
        await audit(tx, 'customer:save', null, {
          id: customer.id,
          created: !existing,
          changed: changedFields(existing, customer, ['id', 'number']),
        });
        return customer;
      });
    },

    /** Pflege des Katalogs durch die betreuende Stelle. Jede Änderung setzt die Freigabe zurück. */
    saveCatalogItem(input: CatalogInput): Promise<CatalogItem> {
      const data = parse(catalogSchema, input);
      return store.transaction(async (tx) => {
        const existing = data.id ? await tx.getCatalogItem(data.id) : null;
        if (data.id && !existing) throw new TaxoneError('Diese Leistung gibt es nicht mehr.');
        if (!(await tx.listBusinessUnits()).some((unit) => unit.id === data.businessUnitId)) {
          throw new TaxoneError(UNKNOWN_UNIT);
        }
        const all = await tx.listCatalog();
        const item: CatalogItem = clean({
          ...data,
          id: existing?.id ?? newId(),
          sortOrder: data.sortOrder ?? existing?.sortOrder ?? all.length + 1,
          review: { status: 'draft' as const },
        }) as CatalogItem;
        await tx.upsertCatalogItem(item);
        await audit(tx, 'catalog:save', null, { id: item.id, name: item.name, vat: item.vat });
        return item;
      });
    },

    /**
     * Fachregel TX1-KAT-003: Den Preis einer Leistung legt die Nutzerin selbst
     * fest. Geändert wird nur der Betrag; ob er brutto oder netto gilt, die
     * Einheit und die steuerliche Behandlung bleiben, und mit ihnen die
     * Freigabe. Der neue Preis gilt für alles, was ab jetzt geschrieben wird;
     * ausgestellte Belege und Positionen in Entwürfen behalten ihren Preis.
     */
    setCatalogPrice(input: CatalogPriceInput): Promise<CatalogItem> {
      const data = parse(priceSchema, input);
      return store.transaction(async (tx) => {
        const item = await tx.getCatalogItem(data.id);
        if (!item) throw new TaxoneError('Diese Leistung gibt es nicht.');
        if (item.price.cents === data.cents) return item;
        const changed: CatalogItem = { ...item, price: { ...item.price, cents: data.cents } };
        await tx.upsertCatalogItem(changed);
        await audit(tx, 'catalog:price', null, {
          id: item.id,
          cents: data.cents,
          before: item.price.cents,
        });
        return changed;
      });
    },

    /**
     * Fachliche Freigabe einer Leistung. `by` ist der Name des Menschen, der
     * freigibt; die Host-Anwendung darf diese Methode nur für angemeldete
     * Mitarbeitende der betreuenden Stelle anbieten.
     */
    approveCatalogItem(id: string, by: string): Promise<CatalogItem> {
      return store.transaction(async (tx) => {
        const data = parse(approveSchema, { id, by });
        const item = await tx.getCatalogItem(data.id);
        if (!item) throw new TaxoneError('Diese Leistung gibt es nicht.');
        // Ein Satz wie 7,125 % aus dem Bestand: dieselbe Meldung wie beim Speichern (TX1-KAT-001).
        if (
          item.vat?.kind === 'taxable' &&
          item.vat.ratePercent > 0 &&
          !rateHasTwoDecimals(item.vat.ratePercent)
        ) {
          throw new TaxoneError(RATE_DECIMALS_MESSAGE);
        }
        // Auch ein gespeicherter Satz von 0 % ist nicht festgelegt (TX1-KAT-001).
        if (!vatComplete(item.vat)) {
          throw new TaxoneError('Ohne festgelegte Steuerbehandlung ist keine Freigabe möglich.');
        }
        const approved: CatalogItem = {
          ...item,
          review: { status: 'approved', by: data.by, at: stamp() },
        };
        await tx.upsertCatalogItem(approved);
        // Mit Namen, bis die Betreiberin entscheidet (TX1-KAT-001, Offen): Er belegt, wer
        // freigegeben hat. Ändert jemand die Leistung, fällt er an ihr weg; hier bleibt er.
        await audit(tx, 'catalog:approve', null, { id: data.id, by: data.by });
        return approved;
      });
    },

    // ----- Belege -----------------------------------------------------------

    saveDraft(input: DraftInput): Promise<Document> {
      const data = parse(draftSchema, input);
      return store.transaction((tx) => writeDraft(tx, data));
    },

    /**
     * Entwurf löschen, etwa nach einem Tipp zu viel auf „Noch einmal so". Stammt
     * er aus einem Angebot, verliert das Angebot den Verweis darauf: Es lässt sich
     * dann wieder in eine Rechnung umwandeln. Der Verweis ist veränderlich
     * (./integrity.ts), der eingefrorene Stand des Angebots bleibt.
     */
    deleteDraft(id: string): Promise<void> {
      return store.transaction(async (tx) => {
        const doc = await tx.getDocument(id);
        if (!doc) return;
        if (doc.status !== 'draft' || doc.number) {
          throw new TaxoneError('Nur Entwürfe lassen sich löschen. Rechnungen werden storniert.');
        }
        await tx.deleteDraft(id);
        await audit(tx, 'draft:delete', id, {
          kind: doc.kind,
          lines: doc.lines.length,
          ...(doc.fromOfferId ? { fromOfferId: doc.fromOfferId } : {}),
        });
        const offer = doc.fromOfferId ? await tx.getDocument(doc.fromOfferId) : null;
        if (offer?.invoiceId === id) {
          const { invoiceId: _invoiceId, ...rest } = offer;
          await tx.updateDocument({ ...rest, updatedAt: stamp() });
        }
      });
    },

    /** Beleg ausstellen: prüfen, Nummer vergeben, einfrieren, Dateien erzeugen. */
    finalize(id: string): Promise<Document> {
      return store.transaction(async (tx) => {
        const draft = await tx.getDocument(id);
        if (!draft) throw new TaxoneError('Diesen Entwurf gibt es nicht mehr.');
        if (draft.status !== 'draft')
          throw new TaxoneError('Dieser Beleg ist bereits ausgestellt.');
        // Ein Stornobeleg entsteht nur über `cancelInvoice`, mit Bezug auf die
        // Rechnung, die er zurücknimmt (TX1-STO-001). Eine Nummer ließe sich nicht zurücknehmen.
        if (draft.kind !== 'invoice' && draft.kind !== 'offer') {
          throw new TaxoneError(
            'Dieser Entwurf lässt sich nicht ausstellen. Ein Stornobeleg entsteht nur beim Stornieren einer Rechnung.',
          );
        }
        const settings = await settingsOf(tx);
        const catalog = await tx.listCatalog();
        const customer = draft.customerId ? await tx.getCustomer(draft.customerId) : null;
        const day = today();

        // Die Steuerbehandlung gilt in der Fassung des Katalogs zum Zeitpunkt des
        // Ausstellens. Legt der Katalog gerade keine fest, verhindert die Prüfung
        // das Ausstellen, statt still die alte Kopie zu nehmen.
        const lines = linesAtCatalog(draft.lines, catalog);
        // Auch das Projekt gilt in der Fassung vom Tag des Ausstellens. Ohne selbst
        // gewähltes Datum trägt der Beleg diesen Tag (TX1-PFL-003); Nummernjahr,
        // Fälligkeit und Gültigkeit folgen daraus. Der Vermerk der Wahl endet hier.
        const {
          projectId: _projectId,
          project: _project,
          issueDateChosen: _issueDateChosen,
          ...rest
        } = asIssuedOn(draft, day);
        const doc: Document = {
          ...rest,
          lines,
          ...projectFields(activeProject(customer, draft.projectId, draft.projectId)),
        };

        const findings = checkDocument(doc, { settings, customer, catalog, today: day });
        if (hasErrors(findings) || !customer) {
          throw new TaxoneError(
            'Der Beleg ist noch nicht vollständig.',
            findings.filter((finding) => finding.level === 'error'),
          );
        }
        doc.status = 'open';
        if (doc.kind === 'invoice') doc.dueDate = addDays(doc.issueDate, settings.paymentTermDays);
        if (doc.kind === 'offer') doc.validUntil = addDays(doc.issueDate, settings.offerValidDays);
        const issued = await issue(tx, doc, snapshotOf(customer), settings);
        if (issued.kind === 'invoice') await acceptOfferOf(tx, issued);
        return issued;
      });
    },

    /**
     * Geldeingang einer Rechnung vermerken (TX1-EIN-012). Ein Tag weit vor dem
     * Rechnungsdatum oder in einem früheren Jahr kann stimmen (Vorkasse), ist
     * aber oft vertippt und verschöbe die Einnahme in ein anderes Jahr
     * (`paidLongBeforeInvoice`). Dann vermerkt taxone ihn erst, wenn die
     * Nutzerin ihn bestätigt (`early`), und meldet sonst die Rückfrage als
     * TX1-EIN-012-FRUEH. Das Geld der stornierten Rechnung, die diese neu
     * schreibt, braucht keine Bestätigung. Mit ihm gelten auch ihr Skonto und die
     * Tage ihrer Teilzahlungen (`takenOver`).
     */
    markPaid(id: string, paidAt?: IsoDate, confirm: { early?: boolean } = {}): Promise<Document> {
      return store.transaction(async (tx) =>
        payInvoice(tx, id, paidAt, confirm, await earlierMoney(tx, id, paidAt ?? today())),
      );
    },

    /**
     * Zahlungseingang zurücknehmen (z. B. versehentlich angeklickt), auch an
     * einer stornierten Rechnung („Es kam kein Geld", TX1-STO-001).
     */
    markUnpaid(id: string): Promise<Document> {
      return store.transaction((tx) => unpayInvoice(tx, id));
    },

    /**
     * TX1-STO-001: Das Geld einer stornierten, bezahlten Rechnung ist
     * zurückgezahlt, am Tag `refundedAt` (ohne Angabe heute). `null` nimmt den
     * Vermerk zurück. taxone vermerkt nur den Tag; wie die Rückzahlung gebucht
     * wird, klärt die betreuende Stelle. Danach fragt taxone nicht mehr nach dem Geld.
     */
    markRefunded(id: string, refundedAt?: IsoDate | null): Promise<Document> {
      return store.transaction(async (tx) => {
        const doc = await tx.getDocument(id);
        if (!doc || doc.kind !== 'invoice') throw new TaxoneError('Diese Rechnung gibt es nicht.');
        if (doc.status !== 'cancelled' || !doc.paidAt) {
          throw new TaxoneError(
            'Als zurückgezahlt vermerken lässt sich nur das Geld einer stornierten, bezahlten Rechnung.',
          );
        }
        if (refundedAt === null) {
          if (!doc.refundedAt) return doc;
          const { refundedAt: _refundedAt, ...rest } = doc;
          const back: Document = { ...rest, updatedAt: stamp() };
          await tx.updateDocument(back);
          await audit(tx, 'invoice:refund-undone', id, { number: doc.number });
          return back;
        }
        const day = refundedAt ?? today();
        if (!isIsoDate(day)) throw new TaxoneError('Bitte ein gültiges Datum angeben.');
        if (day > today()) {
          throw new TaxoneError(
            'Dieser Tag liegt in der Zukunft. Bitte den Tag der Rückzahlung wählen.',
          );
        }
        if (day < doc.paidAt) {
          throw new TaxoneError(
            `Das Geld kam erst am ${fmtDate(doc.paidAt)}. Bitte den Tag der Rückzahlung vom Kontoauszug nehmen.`,
          );
        }
        const refunded: Document = { ...doc, refundedAt: day, updatedAt: stamp() };
        await tx.updateDocument(refunded);
        await audit(tx, 'invoice:refunded', id, { number: doc.number, refundedAt: day });
        return refunded;
      });
    },

    /**
     * TX1-STO-001: Das Geld einer stornierten, bezahlten Rechnung gehört zu einer
     * anderen Rechnung `invoiceId`, die sie nicht neu schreibt, etwa einer von
     * Hand geschriebenen („Gehört das Geld zu …?", `paymentCandidates`). Ist diese
     * noch offen, ist sie damit am Tag des Geldes bezahlt, wie bei „Ja, am …".
     * Danach fragt taxone nicht mehr nach dem Geld, und keine Neuschrift bekommt
     * es noch einmal angeboten. `null` nimmt den Vermerk zurück; hatte erst er
     * die andere Rechnung bezahlt, ist sie danach wieder offen, sonst zählte das
     * Geld bei einer neuen Zuordnung doppelt. Ist sie inzwischen storniert, fällt
     * dort ihr Zahlungstag mit weg; ist dort schon weiter über das Geld
     * entschieden, lehnt taxone ab (`assignedUndo`). Einer anderen Rechnung zuordnen
     * lässt es sich erst nach dem Zurücknehmen. Ins Protokoll gehen nur die Nummern.
     */
    assignPayment(id: string, invoiceId: string | null): Promise<Document> {
      return store.transaction(async (tx) => {
        const doc = await tx.getDocument(id);
        if (!doc || doc.kind !== 'invoice') throw new TaxoneError('Diese Rechnung gibt es nicht.');
        if (doc.status !== 'cancelled' || !doc.paidAt) {
          throw new TaxoneError(
            'Zuordnen lässt sich nur das Geld einer stornierten, bezahlten Rechnung.',
          );
        }
        if (invoiceId === null) {
          if (!doc.paymentToDocumentId) return doc;
          const { paymentToDocumentId: _to, paymentToMarkedPaid: _marked, ...rest } = doc;
          const back: Document = { ...rest, updatedAt: stamp() };
          await tx.updateDocument(back);
          await audit(tx, 'invoice:payment-unassigned', id, { number: doc.number });
          await reopenAssigned(tx, doc);
          return back;
        }
        if (doc.refundedAt) {
          throw new TaxoneError(
            `Das Geld ist als am ${fmtDate(doc.refundedAt)} zurückgezahlt vermerkt. Bitte den Vermerk erst zurücknehmen.`,
          );
        }
        if (doc.paymentToDocumentId && doc.paymentToDocumentId !== invoiceId) {
          const before = await tx.getDocument(doc.paymentToDocumentId);
          throw new TaxoneError(
            `Das Geld gehört schon zu ${before?.number ? `Rechnung ${before.number}` : 'einer anderen Rechnung'}. Bitte den Vermerk erst zurücknehmen.`,
          );
        }
        const target = await tx.getDocument(invoiceId);
        if (
          !target ||
          target.kind !== 'invoice' ||
          target.id === doc.id ||
          (target.status !== 'open' && target.status !== 'paid')
        ) {
          throw new TaxoneError(
            'Das Geld lässt sich nur einer offenen oder bezahlten Rechnung zuordnen.',
          );
        }
        if (doc.paymentToDocumentId === target.id) return doc;
        // Wie „Ja, am …": am Tag des Geldes, ohne Rückfrage zum frühen Zahlungstag.
        // Bezahlt erst dieses Geld sie, vermerkt die Zuordnung das: Fällt sie weg, ist sie wieder offen.
        const opened = target.status === 'open';
        if (opened) await payInvoice(tx, target.id, doc.paidAt, { early: true }, doc);
        const assigned: Document = {
          ...doc,
          paymentToDocumentId: target.id,
          ...(opened ? { paymentToMarkedPaid: true } : {}),
          updatedAt: stamp(),
        };
        await tx.updateDocument(assigned);
        await audit(tx, 'invoice:payment-assigned', id, { number: doc.number, to: target.number });
        return assigned;
      });
    },

    /**
     * Rechnung stornieren. Fachregel TX1-STO-001: Die Rechnung bleibt samt
     * Nummer erhalten; ein Korrekturbeleg (Typ 384) mit gespiegelten Mengen
     * nimmt sie zurück.
     */
    cancelInvoice(id: string, reason?: string): Promise<Document> {
      return store.transaction(async (tx) => {
        const why = parse(cancelReasonSchema, reason);
        const original = await tx.getDocument(id);
        if (!original || original.kind !== 'invoice') {
          throw new TaxoneError('Diese Rechnung gibt es nicht.');
        }
        if (original.status !== 'open' && original.status !== 'paid') {
          throw new TaxoneError('Diese Rechnung lässt sich nicht stornieren.');
        }
        // Der Stornobeleg nennt den Käufer genau so wie die Rechnung: Was dort
        // fehlte, kommt nicht aus dem heutigen Kundenstamm dazu (TX1-STO-001).
        const customer =
          original.customerSnapshot || !original.customerId
            ? null
            : await tx.getCustomer(original.customerId);
        const buyer = original.customerSnapshot ?? (customer ? snapshotOf(customer) : null);
        if (!buyer || !original.number) throw new TaxoneError('Der Rechnung fehlt der Kunde.');
        const settings = await settingsOf(tx);
        const at = stamp();
        const draft: Document = {
          id: newId(),
          kind: 'cancellation',
          status: 'final',
          number: null,
          customerId: original.customerId,
          issueDate: today(),
          serviceDate: original.serviceDate,
          servicePeriod: original.servicePeriod,
          dueDate: null,
          validUntil: null,
          priceMode: original.priceMode,
          lines: original.lines.map((line) => ({ ...line, id: newId(), quantity: -line.quantity })),
          // Der Stornobeleg nennt dasselbe Projekt wie die Rechnung, die er zurücknimmt.
          ...(original.projectId && original.project
            ? { projectId: original.projectId, project: original.project }
            : {}),
          cancelsDocumentId: original.id,
          cancellationReason: why || 'Storno',
          createdAt: at,
          updatedAt: at,
        };
        // Der Stornobeleg trägt Verkäufer- und Käuferdaten der Ursprungsrechnung.
        const issued = await issue(
          tx,
          draft,
          buyer,
          { ...settings, seller: original.sellerSnapshot ?? settings.seller },
          { precedingInvoiceNumber: original.number, newDocument: true },
        );
        await tx.updateDocument({
          ...original,
          status: 'cancelled',
          cancelledByDocumentId: issued.id,
          updatedAt: at,
        });
        await audit(tx, 'invoice:cancelled', original.id, {
          number: original.number,
          by: issued.number,
        });
        return issued;
      });
    },

    setOfferStatus(id: string, status: 'accepted' | 'declined' | 'open'): Promise<Document> {
      return store.transaction(async (tx) => {
        // Der Stand steht auch im Protokoll: nur die drei, die es gibt.
        const wanted = parse(offerStatusSchema, status);
        const doc = await tx.getDocument(id);
        if (!doc || doc.kind !== 'offer' || doc.status === 'draft') {
          throw new TaxoneError('Dieses Angebot gibt es nicht.');
        }
        // TX1-ANG-001: Mit der Rechnung ist das Angebot angenommen. Ein abgelehntes
        // neben einer gültigen Rechnung widerspräche sich.
        const invoice = wanted === 'accepted' ? null : await invoiceOfOffer(tx, doc);
        if (invoice?.status === 'draft') {
          throw new TaxoneError(
            'Zu diesem Angebot gibt es schon einen Rechnungsentwurf. Bitte löschen Sie zuerst den Entwurf.',
          );
        }
        if (invoice && invoice.status !== 'cancelled') {
          throw new TaxoneError(
            `Aus diesem Angebot ist die Rechnung ${invoice.number} entstanden. Bitte stornieren Sie zuerst die Rechnung.`,
          );
        }
        const next: Document = { ...doc, status: wanted, updatedAt: stamp() };
        await tx.updateDocument(next);
        await audit(tx, `offer:${wanted}`, id, { number: doc.number });
        return next;
      });
    },

    /**
     * Aus einem Angebot einen Rechnungsentwurf mit denselben Positionen anlegen.
     * Das Angebot gilt damit als angenommen; das steht wie bei `setOfferStatus`
     * im Protokoll, einmal, auch wenn der Entwurf gelöscht und neu angelegt wird.
     */
    convertOfferToInvoice(id: string): Promise<Document> {
      return store.transaction(async (tx) => {
        const offer = await tx.getDocument(id);
        if (!offer || offer.kind !== 'offer' || offer.status === 'draft') {
          throw new TaxoneError('Dieses Angebot gibt es nicht.');
        }
        if (offer.invoiceId) {
          const existing = await tx.getDocument(offer.invoiceId);
          if (existing) return existing;
        }
        const at = stamp();
        const day = today();
        const invoice: Document = {
          id: newId(),
          kind: 'invoice',
          status: 'draft',
          number: null,
          customerId: offer.customerId,
          issueDate: day,
          serviceDate: day,
          servicePeriod: null,
          dueDate: null,
          validUntil: null,
          priceMode: offer.priceMode,
          lines: offer.lines.map((line) => ({ ...line, id: newId() })),
          ...(offer.notes ? { notes: offer.notes } : {}),
          ...(offer.projectId && offer.project
            ? { projectId: offer.projectId, project: offer.project }
            : {}),
          fromOfferId: offer.id,
          createdAt: at,
          updatedAt: at,
        };
        await putDraft(tx, invoice, null, { fromOfferId: offer.id });
        await tx.updateDocument({
          ...offer,
          status: 'accepted',
          invoiceId: invoice.id,
          updatedAt: at,
        });
        if (offer.status !== 'accepted') {
          await audit(tx, 'offer:accepted', offer.id, {
            number: offer.number,
            invoiceId: invoice.id,
          });
        }
        return invoice;
      });
    },

    /**
     * „Noch einmal so": neuer Entwurf mit denselben Leistungen und demselben
     * Kunden, für neue Leistungen: mit Leistungstag heute, Positionen ohne ihren
     * Tag und zum Katalogpreis von heute, außer bei eigenen Preisen. Ist die
     * Rechnung storniert, schreibt die Kopie sie neu (wie `correctCancelled`),
     * und ein schon wartender Entwurf dafür kommt zurück.
     */
    duplicate(id: string, kind?: 'invoice' | 'offer'): Promise<Document> {
      return store.transaction(async (tx) => {
        // Ein Stornobeleg entsteht nur über `cancelInvoice` (TX1-STO-001).
        const wanted = parse(copyKindSchema, kind);
        const source = await tx.getDocument(id);
        if (!source || source.kind === 'cancellation') {
          throw new TaxoneError('Dieser Beleg lässt sich nicht kopieren.');
        }
        const target = wanted ?? (source.kind as 'invoice' | 'offer');
        const rewrite = source.status === 'cancelled' && target === 'invoice';
        // Wie bei `correctCancelled`: Wartet in ihrer Kette schon ein Entwurf,
        // kommt dieser zurück. Sonst stünde dieselbe Leistung zweimal im
        // Monatslauf (TX1-STO-001). Vorlage ist die Rechnung, die sie kopiert.
        const waiting = rewrite ? (await rewriteChain(tx, source)).waiting : undefined;
        return waiting ?? insertCopy(tx, source, target, rewrite);
      });
    },

    /**
     * „Richtige Rechnung schreiben" nach einem Storno (TX1-STO-001): ein Entwurf
     * wie die stornierte Rechnung, mit ihrem Leistungstag oder -zeitraum, den
     * Tagen, Texten und Preisen der Positionen. `id` ist die stornierte Rechnung
     * oder ihr Stornobeleg. Liegt in ihrer Kette (`rewriteFamily`) schon ein
     * Entwurf bereit, kommt dieser zurück: Ein zweiter Tipp legt keinen zweiten
     * an. Ist sie schon neu geschrieben und die neue wieder storniert, ist die
     * zuletzt stornierte Rechnung der Kette die Vorlage.
     */
    correctCancelled(id: string): Promise<Document> {
      return store.transaction(async (tx) => {
        const found = await tx.getDocument(id);
        const original =
          found?.kind === 'cancellation' && found.cancelsDocumentId
            ? await tx.getDocument(found.cancelsDocumentId)
            : found;
        if (!original || original.kind !== 'invoice' || original.status !== 'cancelled') {
          throw new TaxoneError('Neu schreiben lässt sich nur eine stornierte Rechnung.');
        }
        // Über die ganze Kette: Wartet dort schon ein Entwurf, kommt dieser. Sonst
        // ist die zuletzt stornierte Rechnung der Kette die Vorlage, nicht die
        // erste, an der vielleicht das Geld hängt: Sie trägt die letzte Korrektur.
        const { chain, waiting } = await rewriteChain(tx, original);
        const source = chain.find((doc) => doc.status === 'cancelled') ?? original;
        return waiting ?? insertCopy(tx, source, 'invoice', true);
      });
    },
  };

  // ----- Kontoauszug (./bank-service.ts) --------------------------------------
  // Er vermerkt Zahlungen über dieselben Wege wie die Oberfläche.
  const bank = createBankService({
    store,
    settingsOf,
    audit,
    today,
    stamp,
    // Der Buchungstag steht auf dem Kontoauszug; vertippt ist er nicht.
    markPaid: (id: string, paidAt?: IsoDate) => core.markPaid(id, paidAt, { early: true }),
    markUnpaid: core.markUnpaid,
    markInboundPaid: core.markInboundPaid,
    unmarkInboundPaid: core.unmarkInboundPaid,
    // Dieselben Wege in der Transaktion des Abgleichs: Prüfen, Vermerk und
    // Zuordnung (beim Lösen Lösen und Rücknahme) geschehen in einem Schritt.
    payWithin: (tx, kind, id, paidAt) =>
      kind === 'invoice'
        ? payInvoice(tx, id, paidAt, { early: true })
        : payInboundWithin(tx, id, paidAt),
    unpayWithin: (tx, kind, id) =>
      kind === 'invoice' ? unpayInvoice(tx, id) : unpayInboundWithin(tx, id),
    // Und für viele auf einmal, am Stand derselben Transaktion.
    bundle: {
      paid(payment) {
        if (payment.kind === 'inbound')
          return inboundPaidDraft(payment.invoice, payment.paidAt, payment.unitCount);
        requirePayable(payment.doc, payment.paidAt);
        return paidDraft(payment.doc, payment.paidAt);
      },
      auditAll,
    },
    askAdvisor: core.askAdvisor,
    withdrawQuestion: core.withdrawQuestion,
  });
  /**
   * Nach jeder Änderung an einem Beleg gleicht taxone mit dem Konto ab: Ein
   * Beleg, der nach dem Auszug hereinkommt oder erst jetzt vollständig ist,
   * findet so seine Buchung. Ein Fehler dabei hält die Änderung selbst nicht auf;
   * die Host-Anwendung erfährt davon (`onBackgroundError`).
   */
  const settle = () =>
    bank.settleBank().catch((error: unknown) => {
      report('bank-settle', error);
    });
  const thenSettle =
    <Args extends unknown[], Result>(work: (...args: Args) => Promise<Result>) =>
    async (...args: Args): Promise<Result> => {
      const result = await work(...args);
      await settle();
      return result;
    };

  /**
   * Wie `saveDraft`, aber in einer laufenden Transaktion: für Tagesfrage und
   * Monatslauf, die Entwurf, Vermerk und Protokoll in einem Zug schreiben. Ruft
   * nie `store.transaction` auf; die Warteschlange des Speichers ist nicht
   * wiedereintrittsfähig und bliebe hängen. Deshalb nicht im Service selbst.
   */
  const saveDraftIn = (tx: StoreTx, input: DraftInput): Promise<Document> =>
    writeDraft(tx, parse(draftSchema, input));

  // ----- Monatslauf und Versand (./monthly-service.ts) -------------------------
  const monthly = createMonthlyService({
    store,
    settingsOf,
    audit,
    today,
    stamp,
    saveDraft: core.saveDraft,
    saveDraftIn,
    finalize: core.finalize,
    serviceRecord: core.getServiceRecord,
    report,
    ...(deps.mailer ? { mailer: deps.mailer } : {}),
  });

  return {
    /** Der Name, unter dem das Programm auftritt. */
    productName: product,
    ...core,
    ...bank,
    /** Der Kontoauszug mit den Fragen einer Seite, die älteste zuerst (TX1-LST-001). */
    getBankList: async (input: { page?: number } = {}): Promise<BankPage> =>
      bankPage(await bank.getBankList(), input.page),
    answerBank: async (...input: Parameters<typeof bank.answerBank>): Promise<BankPage> =>
      bankPage(await bank.answerBank(...input)),
    undoBank: async (...input: Parameters<typeof bank.undoBank>): Promise<BankPage> =>
      bankPage(await bank.undoBank(...input)),
    ...monthly,
    // ----- Monatspaket für die betreuende Stelle (./package-service.ts) --------
    ...createPackageService({
      store,
      settingsOf,
      today,
      exportLedger: (filter) => core.exportLedger(filter),
    }),
    receiveInbound: thenSettle(core.receiveInbound),
    /** Nach einem Abbruch gleicht erst der nächste Durchlauf mit dem Konto ab (FP-A6-09). */
    readWaitingInbound: async (run: ReadingRun = {}): Promise<ReadingResult> => {
      const result = await core.readWaitingInbound(run);
      if (!run.signal?.aborted) await settle();
      return result;
    },
    saveInboundInvoice: thenSettle(core.saveInboundInvoice),
    fillInboundBasics: thenSettle(core.fillInboundBasics),
    assignInboundUnit: thenSettle(core.assignInboundUnit),
    restoreInboundInvoice: thenSettle(core.restoreInboundInvoice),
    // Hing an der stornierten Rechnung oder dem aussortierten Beleg eine Teilzahlung,
    // fragt taxone gleich neu, wozu das Geld gehört.
    cancelInvoice: thenSettle(core.cancelInvoice),
    rejectInboundInvoice: thenSettle(core.rejectInboundInvoice),
    // Erst mit dem Betrag in Euro passt ein Beleg in fremder Währung zur Abbuchung.
    setInboundEuroAmount: thenSettle(core.setInboundEuroAmount),
    // Nach „Zahlung zurücknehmen" und nach einer zurückgenommenen Frage löst der
    // Abgleich gleich die Kontobuchung, die noch daran hängt; sie steht dann
    // wieder als Frage da. Die Bank selbst nutzt die Fassungen ohne Abgleich.
    markUnpaid: thenSettle(core.markUnpaid),
    // Ebenso nach „Zurücknehmen" einer Zuordnung: Die andere Rechnung ist wieder offen oder,
    // storniert, ohne Zahlungstag; dann fragt taxone neu nach ihrer Teilzahlung.
    assignPayment: async (id: string, invoiceId: string | null): Promise<Document> => {
      const doc = await core.assignPayment(id, invoiceId);
      if (invoiceId === null) await settle();
      return doc;
    },
    unmarkInboundPaid: thenSettle(core.unmarkInboundPaid),
    withdrawQuestion: thenSettle(core.withdrawQuestion),
    finalize: thenSettle(core.finalize),
    // Der Monatslauf stellt mit dem inneren `finalize` aus; abgeglichen wird
    // einmal nach dem ganzen Stapel, nicht nach jedem Beleg.
    issueDrafts: thenSettle(monthly.issueDrafts),
    // ----- Tagesfrage (./daily-service.ts) ------------------------------------
    // Sie legt Entwürfe über denselben Weg an wie die Oberfläche, und zwar alle
    // samt Vermerk des Tages in einer Transaktion: Scheitert ein Kunde, bleibt
    // auch bei den anderen nichts halb eingetragen.
    ...createDailyService({
      store,
      settingsOf,
      audit,
      saveDraft: core.saveDraft,
      saveDraftIn,
      today,
      hour: () => hourInGermany(now()),
      stamp,
    }),
  };

  /**
   * Was die Gesamtprüfung braucht (./health.ts). Sie rechnet den ganzen Bestand
   * nach und liest ihn dafür in Blöcken, jeden in einer eigenen Transaktion, und
   * rechnet dazwischen (TX1-LST-001): Solange eine Transaktion läuft, warten
   * andere Anfragen.
   */
  async function healthSource(): Promise<HealthSource> {
    const proofOf = async (tx: StoreTx, documentIds: readonly string[]): Promise<HealthProof> => ({
      fileHashes: await tx.listFileHashes({ documentIds }),
      audit: await tx.findAudit(documentIds),
    });
    const first = await store.transaction(async (tx) => {
      const settings = await settingsOf(tx);
      return {
        settings,
        catalog: await tx.listCatalog(),
        openTrips: await tx.listOpenTrips(),
        // Aussortiertes, Bezahltes und Abgegebenes ohne offene Frage prüft sie nicht.
        inbound: (await tx.getInboundWork()).invoices,
        unclaimed: await unclaimedMoney(tx),
        bankQuestions: await bankQuestionCount(tx, settings),
        lastNumbers: await tx.listLastNumbers(),
      };
    });
    return {
      productName: product,
      ...first,
      documents: blocks<HealthProof & { documents: Document[] }, string>(async (tx, block) => {
        const documents = await tx.listDocumentBlock(block);
        const issued = documents.flatMap((doc) => (doc.number ? [doc.id] : []));
        return [{ documents, ...(await proofOf(tx, issued)) }, documents.map((doc) => doc.id)];
      }),
      travelStatements: blocks<HealthProof & { statements: TravelStatement[] }, string>(
        async (tx, block) => {
          const statements = await tx.listTravelStatementBlock(block);
          const ids = statements.map((statement) => statement.id);
          return [{ statements, ...(await proofOf(tx, ids)) }, ids];
        },
      ),
      audit: blocks<AuditEntry[], number>(async (tx, block) => {
        const entries = await tx.listAuditBlock(block);
        return [entries, entries.map((entry) => entry.seq)];
      }),
      numbersNow: () => store.transaction((tx) => tx.listLastNumbers()),
      today: today(),
      checkedAt: stamp(),
    };
  }

  /**
   * Ein ganzer Bestand in Blöcken, jeder aus einer eigenen Transaktion. `read`
   * liefert den Block und seine Schlüssel; nach dem letzten geht es weiter.
   */
  async function* blocks<T, K>(
    read: (tx: StoreTx, block: Block<K>) => Promise<[T, readonly K[]]>,
  ): AsyncGenerator<T> {
    for (let after: K | null = null; ; ) {
      const [block, keys]: [T, readonly K[]] = await store.transaction((tx) =>
        read(tx, { after, limit: HASH_BLOCK }),
      );
      if (keys.length > 0) yield block;
      if (keys.length < HASH_BLOCK) return;
      after = keys.at(-1)!;
    }
  }
}
