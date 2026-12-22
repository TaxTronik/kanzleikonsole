// =============================================================================
// Fachmodell von taxone.
//
// Leitgedanke: Die Person, die Rechnungen schreibt, trifft keine steuerliche
// Entscheidung. Alles Steuerliche hängt an der Leistung im Katalog und wird
// dort von der betreuenden Stelle festgelegt und freigegeben. Ein Beleg
// übernimmt diese Festlegung je Position als Kopie, damit eine spätere
// Katalogänderung keinen ausgestellten Beleg verändert.
// =============================================================================

import type { DailyState } from './daily';
import type { PlanSlot } from './daily';
import type { IsoDate } from './dates';
import type { InvoiceDesign } from './design';
import type { Cents } from './money';
import type { OnboardingState } from './onboarding';
import type { PartPayment } from './payments';
import type { Drive } from './travel';
import type { InvoiceSeries } from './monthly';

// ----- Betriebe ---------------------------------------------------------------

/** LUF = Land- und Forstwirtschaft, TGPT = tiergestützte Pädagogik/Therapie. */
export type BusinessUnitKind = 'LUF' | 'TGPT' | 'OTHER';

export interface BusinessUnit {
  id: string;
  kind: BusinessUnitKind;
  name: string;
  /** Kurzform für Chips und enge Stellen, z. B. „Hof". */
  shortName: string;
  /** Erster Monat des Wirtschaftsjahrs (1 = Kalenderjahr). */
  fiscalYearStartMonth: number;
}

// ----- Umsatzsteuer -----------------------------------------------------------

export type VatTreatment =
  | { kind: 'taxable'; ratePercent: number }
  | {
      kind: 'exempt';
      /** Wortlaut des Hinweises auf dem Beleg (§ 14 Abs. 4 Satz 1 Nr. 8 UStG). */
      reason: string;
      /** Nummer in § 4 UStG, falls die Befreiung dort steht (z. B. 21). */
      ustg4No?: number;
    };

/**
 * Steuerbehandlung einer Position in der E-Rechnung (EN 16931). Katalog und
 * Belege von taxone kennen nur `VatTreatment` (Kategorien S und E). Die
 * Kanzleikonsole schreibt ihre Rechnungen mit demselben Generator und braucht
 * dazu zwei weitere Fälle (TX1-ERE-002):
 *   zero           – Kategorie Z, Umsatz zum Steuersatz null
 *   reverse-charge – Kategorie AE, die Steuer schuldet der Leistungsempfänger
 * Beide tragen den Satz 0 %. Wählen lassen sie sich in taxone nicht.
 */
export type EInvoiceVat = VatTreatment | { kind: 'zero' } | { kind: 'reverse-charge' };

export type PriceMode = 'net' | 'gross';

/** Einheiten nach UN/ECE Recommendation 20 (Auswahl). */
export const UNITS = {
  C62: 'Stück',
  HUR: 'Stunde',
  DAY: 'Tag',
  MON: 'Monat',
  KGM: 'kg',
  TNE: 't',
  LTR: 'Liter',
  MTR: 'm',
  MTK: 'm²',
  MTQ: 'm³',
  HAR: 'ha',
  LS: 'pauschal',
} as const;
export type UnitCode = keyof typeof UNITS;

/** Kurzform für Tabellen und Belege. */
export const UNIT_SHORT: Record<UnitCode, string> = {
  C62: 'Stk.',
  HUR: 'Std.',
  DAY: 'Tg.',
  MON: 'Mon.',
  KGM: 'kg',
  TNE: 't',
  LTR: 'l',
  MTR: 'm',
  MTK: 'm²',
  MTQ: 'm³',
  HAR: 'ha',
  LS: 'pausch.',
};

// ----- Leistungskatalog -------------------------------------------------------

export interface CatalogReview {
  /** `approved` setzt ausschließlich ein Mensch der betreuenden Stelle. */
  status: 'draft' | 'approved';
  by?: string;
  at?: string;
  note?: string;
}

export interface CatalogItem {
  id: string;
  businessUnitId: string;
  name: string;
  description?: string;
  unit: UnitCode;
  price: { cents: Cents; mode: PriceMode };
  /** `null`: steuerliche Behandlung noch nicht festgelegt, nicht verwendbar. */
  vat: VatTreatment | null;
  review: CatalogReview;
  active: boolean;
  sortOrder: number;
  /** Erlöskonto für die Übergabe an die Buchhaltung (optional). */
  revenueAccount?: string;
}

// ----- Kunden -----------------------------------------------------------------

/**
 * Ein Vorhaben eines Kunden, das auf der Rechnung genannt werden muss. Bei einem
 * öffentlichen Träger (etwa einem Jugendamt) ist das der einzelne Fall. Die
 * Bezeichnung steht so auf der Rechnung, wie sie hier eingetragen ist.
 */
export interface CustomerProject {
  id: string;
  /** Was auf der Rechnung steht, z. B. „Hilfe für M. B.". */
  label: string;
  /** Aktenzeichen des Kunden, falls er eines vergeben hat. */
  reference?: string;
  /** Abgeschlossen: steht nicht mehr zur Wahl, bleibt aber an alten Belegen. */
  archived?: boolean;
  /** Bewilligte Stunden; taxone warnt, bevor sie aufgebraucht sind (TX1-PRJ-002). */
  budgetHours?: number;
}

/** Projekt, wie es am Tag des Belegs hieß. */
export interface ProjectSnapshot {
  label: string;
  reference?: string;
}

/** private = Verbraucher, business = Unternehmer, public = Behörde. */
export type CustomerKind = 'private' | 'business' | 'public';

export interface Customer {
  id: string;
  kind: CustomerKind;
  number: string;
  name: string;
  contactName?: string;
  street: string;
  postalCode: string;
  city: string;
  countryIso: string;
  email?: string;
  vatId?: string;
  /** Käuferreferenz (BT-10); bei Behörden die Leitweg-ID. */
  buyerReference?: string;
  /** Projekte dieses Kunden. Gibt es welche, gehört jede Rechnung zu einem davon. */
  projects?: CustomerProject[];
  archived?: boolean;
}

// ----- Einstellungen ----------------------------------------------------------

export interface Seller {
  name: string;
  ownerName?: string;
  street: string;
  postalCode: string;
  city: string;
  countryIso: string;
  taxNumber?: string;
  vatId?: string;
  /**
   * Verkäuferkennung (BT-29). Ohne USt-IdNr. verlangt BR-CO-26 eine Kennung des
   * Verkäufers; welche, legt die betreuende Stelle fest. Nur sie pflegt sie.
   */
  sellerId?: string;
  email?: string;
  phone?: string;
  iban?: string;
  bic?: string;
  bankName?: string;
}

export interface Settings {
  seller: Seller;
  /** Anrede auf der Startseite, z. B. „Frau Beispiel". */
  greetingName: string;
  /** Wie die betreuende Stelle in der Oberfläche heißt. */
  advisorLabel: string;
  paymentTermDays: number;
  offerValidDays: number;
  invoicePrefix: string;
  offerPrefix: string;
  /** Kleinunternehmer nach § 19 UStG. */
  smallBusiness: boolean;
  /** Gesamtumsatz des Vorjahres über 800.000 € (§ 27 Abs. 38 UStG). */
  priorYearRevenueOver800k: boolean;
  /** Nur freigegebene Katalogleistungen dürfen auf Belege. */
  strictApproval: boolean;
  /**
   * Steuernummer und USt-IdNr. ändert nur die betreuende Stelle. Die Nutzerin
   * sieht beide in ihren Einstellungen, kann sie dort aber nicht ändern.
   */
  lockTaxIds: boolean;
  /**
   * Kilometersatz für Fahrten in Cent. `null`, solange die betreuende Stelle
   * ihn nicht festgelegt hat; dann lassen sich Fahrten nicht abrechnen.
   */
  mileageRateCents: number | null;
  /**
   * Konten legt nur die betreuende Stelle an. Die Nutzerin ordnet ihre
   * Eingangsrechnungen dann weiter zu, legt aber keine eigenen Konten an.
   */
  lockAccounts: boolean;
  /** Aussehen von Rechnungen und Angeboten (./design.ts). */
  design: InvoiceDesign;
  /** Was die Nutzerin von Einführung und Hinweisen schon gesehen hat (./onboarding.ts). */
  onboarding: OnboardingState;
  /** Die Tagesfrage: an oder aus, ab wann, und welche Tage beantwortet sind (./daily.ts). */
  daily: DailyState;
  /** Die laufende Fahrt zwischen „Losfahren" und „Angekommen" (./travel.ts). */
  drive?: Drive;
  /** Was jeden Monat gleich berechnet wird (./monthly.ts). */
  series?: InvoiceSeries[];
  /** Feste Termine der Woche (./daily.ts). */
  plan?: PlanSlot[];
  /** Kennzeichnet einen Bestand mit Beispieldaten. */
  demo: boolean;
}

// ----- Belege -----------------------------------------------------------------

export type DocumentKind = 'invoice' | 'offer' | 'cancellation';

export type DocumentStatus =
  | 'draft'
  | 'open' // ausgestellt: Rechnung unbezahlt bzw. Angebot unbeantwortet
  | 'paid'
  | 'cancelled'
  | 'accepted'
  | 'declined'
  | 'final'; // Stornobeleg

export interface DocumentLine {
  id: string;
  catalogItemId: string | null;
  businessUnitId: string;
  name: string;
  description?: string;
  quantity: number;
  unit: UnitCode;
  /** Einzelpreis im Preismodus des Belegs. */
  unitPriceCents: Cents;
  vat: VatTreatment;
  /** Tag der Leistung dieser Position, etwa aus der Tagesfrage: für den Leistungsnachweis. */
  date?: IsoDate;
  /**
   * Die Nutzerin hat für diese Position selbst einen Preis gesetzt, der vom
   * Katalog abweicht (TX1-KAT-003). „Noch einmal so" und eine Serie übernehmen
   * ihn. Ohne die Angabe stammt der Preis aus dem Katalog vom Tag, an dem die
   * Position entstand; eine Kopie bekommt dann den Katalogpreis von heute.
   */
  ownPrice?: true;
}

export interface PartySnapshot {
  name: string;
  contactName?: string;
  street: string;
  postalCode: string;
  city: string;
  countryIso: string;
  email?: string;
  vatId?: string;
}

export interface CustomerSnapshot extends PartySnapshot {
  kind: CustomerKind;
  number: string;
  buyerReference?: string;
}

export interface Document {
  id: string;
  kind: DocumentKind;
  status: DocumentStatus;
  /** Wird erst beim Ausstellen vergeben, damit der Nummernkreis lückenlos bleibt. */
  number: string | null;
  customerId: string | null;
  issueDate: IsoDate;
  /**
   * Nur an Entwürfen: Die Nutzerin hat das Datum selbst gewählt. Ohne diese
   * Angabe trägt der Beleg beim Ausstellen den Tag des Ausstellens (TX1-PFL-003).
   */
  issueDateChosen?: boolean;
  /** Leistungsdatum oder Leistungszeitraum (§ 14 Abs. 4 Satz 1 Nr. 6 UStG). */
  serviceDate: IsoDate | null;
  servicePeriod: { start: IsoDate; end: IsoDate } | null;
  dueDate: IsoDate | null;
  validUntil: IsoDate | null;
  priceMode: PriceMode;
  lines: DocumentLine[];
  notes?: string;
  /** Projekt des Kunden, zu dem der Beleg gehört, und wie es dabei hieß. */
  projectId?: string;
  project?: ProjectSnapshot;

  // Erst beim Ausstellen gesetzt und danach unveränderlich:
  customerSnapshot?: CustomerSnapshot;
  sellerSnapshot?: Seller;
  totals?: Totals;
  /** Das Design am Tag des Ausstellens; so sieht die gespeicherte PDF aus. */
  design?: InvoiceDesign;
  finalizedAt?: string;
  contentHash?: string;

  paidAt?: IsoDate;
  /**
   * Teilzahlungen und Skonto vom Kontoauszug (TX1-BNK-001). Beides vermerkt der
   * Abgleich, solange die Buchungen an der Rechnung hängen. Mit dem Geld einer
   * stornierten Rechnung übernimmt sie auch deren Teilzahlungen (`takenOver`) und
   * Skonto (TX1-STO-001). Veränderlich wie der Zahlungstag.
   */
  partPayments?: PartPayment[];
  discountCents?: Cents;
  /**
   * Nur an einer stornierten Rechnung mit Zahlung (TX1-STO-001): Die Bank hat
   * einzelne ihrer Zahlungen zurückgebucht; so viel Geld ist davon noch da.
   * Fehlt die Angabe, ist es alles (`receivedCents`). Veränderlich wie der Zahlungstag.
   */
  keptCents?: Cents;
  /**
   * Nur an einer stornierten Rechnung mit Zahlung (TX1-STO-001): Die Nutzerin
   * hat das Geld an diesem Tag zurückgezahlt. Wie das gebucht wird, klärt die
   * betreuende Stelle; taxone bucht dazu nichts.
   */
  refundedAt?: IsoDate;
  /**
   * Nur an einer stornierten Rechnung mit Zahlung (TX1-STO-001): Das Geld gehört
   * zu dieser anderen Rechnung, die sie nicht neu schreibt, etwa einer von Hand
   * geschriebenen („Gehört zu …", `assignPayment`). Veränderlich wie der Zahlungstag.
   */
  paymentToDocumentId?: string;
  /**
   * Nur zusammen mit `paymentToDocumentId`: Die andere Rechnung war beim Zuordnen
   * offen, erst dieses Geld hat sie als bezahlt vermerkt. Fällt die Zuordnung
   * weg, ist sie wieder offen (TX1-STO-001). Veränderlich wie der Zahlungstag.
   */
  paymentToMarkedPaid?: boolean;
  /** Per E-Mail verschickt: wann und an welche Adresse. */
  sentAt?: string;
  sentTo?: string;
  /**
   * Seit wann der Beleg gerade verschickt wird (TX1-MON-002). Steht nur während
   * des Versands da, damit ihn kein zweites Gerät zugleich schickt.
   */
  sendingSince?: string;
  cancelsDocumentId?: string;
  cancelledByDocumentId?: string;
  cancellationReason?: string;
  /**
   * Nur an einer Rechnung, die eine stornierte neu schreibt (TX1-STO-001): die
   * stornierte Rechnung. Gesetzt beim Anlegen des Entwurfs, danach unveränderlich.
   */
  replacesDocumentId?: string;
  fromOfferId?: string;
  invoiceId?: string;

  createdAt: string;
  updatedAt: string;
}

// ----- Summen -----------------------------------------------------------------

/**
 * Steuerkategorie nach EN 16931 (BT-118, BT-151). Die Summen von taxone
 * (`computeTotals`) bilden nur S und E; Z und AE kommen nur über
 * `EInvoiceVat` in die E-Rechnung.
 */
export type VatCategory = 'S' | 'Z' | 'E' | 'AE';

export interface LineAmounts {
  lineId: string;
  netCents: Cents;
  grossCents: Cents;
  /** Netto-Einzelpreis in Euro mit bis zu vier Nachkommastellen (BT-146). */
  netUnitPrice: number;
}

export interface VatGroup {
  category: VatCategory;
  ratePercent: number;
  netCents: Cents;
  vatCents: Cents;
  grossCents: Cents;
  exemptionReason?: string;
}

export interface Totals {
  lines: LineAmounts[];
  groups: VatGroup[];
  netCents: Cents;
  vatCents: Cents;
  grossCents: Cents;
}

// ----- Prüfungen --------------------------------------------------------------

export type FindingLevel = 'error' | 'warning' | 'info' | 'ok';

export interface Finding {
  /** Kennung der Regel, siehe docs/fachregeln.md. */
  ruleId: string;
  level: FindingLevel;
  /** Ein Satz in einfacher Sprache. */
  message: string;
  /** Was zu tun ist, ebenfalls in einfacher Sprache. */
  hint?: string;
  /** Wohin die Oberfläche zum Beheben führt; `notes` ist der Text unter dem Beleg. */
  target?:
    | 'customer'
    | 'lines'
    | 'notes'
    | 'dates'
    | 'settings'
    | 'catalog'
    | 'documents'
    | 'travel'
    | 'inbound'
    | 'accounts';
  refId?: string;
}

/**
 * Eine beim Ausstellen erzeugte Datei: die PDF, die eingebettete XML nach
 * EN 16931 (`xml`) und die eigenständige XRechnung (`xrechnung`). Ältere
 * Rechnungen haben keine abgelegte XRechnung (TX1-GOB-001).
 */
export interface StoredFile {
  documentId: string;
  kind: 'pdf' | 'xml' | 'xrechnung';
  fileName: string;
  mimeType: string;
  bytes: Uint8Array;
  sha256: string;
}
