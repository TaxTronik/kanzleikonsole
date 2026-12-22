// =============================================================================
// XRechnung 3.0 (UN/CEFACT CII) für In-App-Rechnungen
//
// Profil: urn:cen.eu:en16931:2017#compliant#urn:xeinkauf.de:kosit:xrechnung_3.0
//
// Seit dem 16.12.2026 schreibt der Generator aus taxone die XML (`buildCiiXml`
// in der vendorten Kopie @taxone/core, Fachregel TX1-ERE-002 dort), derselbe,
// mit dem taxone seine eigenen Belege schreibt. Dieses Modul bildet nur die
// gespeicherte Rechnung auf dessen Modell ab und behält dabei die Rechen- und
// Steuerlogik der Konsole:
// - Summen und Steuergruppen aus `computeVatTotals` (INV-VAT-TOTALS-001),
//   Kopfbeträge wie gespeichert;
// - Kategorie je Position aus `vatCategory` mit den Kennzeichen der Rechnung:
//   S (Satz > 0), E (0 % mit Befreiungsgrund), Z (0 % ohne Grund), AE
//   (Reverse-Charge);
// - Dokumenttyp 380, bei Storno 384 mit Bezug auf die Rechnung (BG-3,
//   INV-STORNO-REFERENCE-001). Ein Korrekturbeleg trägt wie in taxone keine
//   Zahlungsbedingung und keinen Verwendungszweck (TX1-STO-001);
// - Käuferreferenz (BT-10): hinterlegte Leitweg-ID/Referenz, sonst
//   Rechnungs-E-Mail, sonst Mandantenname;
// - Einheiten als UN/ECE-Codes, Betreff als Hinweis mit Code AAI, Text der
//   Zahlungsbedingung wie bisher „Zahlbar bis …“.
// Abweichungen der Ausgabe gegenüber dem früheren eigenen Generator stehen im
// Prüfbericht docs/reviews/2026-12-16-konsole-erechnung-elster-namen.md.
// =============================================================================

import {
  buildCiiXml,
  type CustomerSnapshot,
  type EInvoiceVat,
  type InvoiceData,
  type Seller,
  type UnitCode,
  type VatGroup,
} from '@taxone/core';
import type { SellerInfo } from '@/server/settings/tenant-settings';
import { computeVatTotals, vatCategory, vatGroupReason } from '@/server/invoicing/vat';
import { fmtDateShort } from '@/lib/fmt';

export interface XRechnungInvoice {
  number: string;
  issueDate: Date;
  dueDate: Date;
  subject: string;
  notes: string | null;
  currency: 'EUR';
  // iter98: Leistungszeitraum (§ 14 Abs. 4 Nr. 6 UStG). Beide gesetzt → BG-14
  // (BT-73/BT-74). NULL → Konvention „Leistungsdatum = Rechnungsdatum" (BT-72).
  servicePeriodStart?: Date | null;
  servicePeriodEnd?: Date | null;
  // INV-STORNO-REFERENCE-001: 384 berichtigt mit invertierten Mengen/Beträgen.
  // 381 (Credit Note) würde diese Beträge als Gutschrift nochmals umkehren.
  // Dokumenttyp (380 Rechnung, 384 Storno/Korrekturbeleg) + Referenz
  // auf die stornierte Rechnung (BG-3/BT-25).
  typeCode?: '380' | '384';
  precedingInvoiceNumber?: string | null;
  // iter101: Befreiungsgrund für 0 %-Umsätze (BT-120, Kategorie „E").
  vatExemptionReason?: string | null;
  // iter107: Reverse-Charge (§ 13b UStG) → EN16931-Kategorie „AE" (0 %,
  // Steuerschuldnerschaft des Leistungsempfängers).
  reverseCharge?: boolean;
  netAmount: number;
  vatAmount: number;
  totalAmount: number;
  // iter86: Steuersatz je Position (§ 14 Abs. 4 Nr. 8 UStG); der Header-
  // Steuerblock wird daraus je Satz gruppiert gebildet.
  positions: Array<{
    position: number;
    description: string;
    quantity: number;
    unit: string;
    unitPrice: number;
    netAmount: number;
    vatRate: number;
  }>;
}

export interface XRechnungBuyer {
  name: string;
  street: string | null;
  postalCode: string | null;
  city: string | null;
  countryIso: string;
  vatId: string | null;
  email: string | null;
  /** Käuferreferenz (BT-10, BR-DE-15 Pflicht). B2G: Leitweg-ID; B2B üblich:
   *  vereinbarte Referenz/E-Mail. Fallback in der Generierung: email → name. */
  reference?: string | null;
}

/**
 * Kleinster gemeinsame DB-Shape für die Abbildung einer gespeicherten Rechnung
 * auf das semantische XRechnungsmodell. Sowohl der direkte XML-Download als auch
 * die ZUGFeRD-/Archiv-Erzeugung MÜSSEN diesen Mapper verwenden; andernfalls
 * driften insbesondere Storno (BT-3/BG-3) und Reverse-Charge (Kategorie AE).
 */
export interface StoredInvoiceForXRechnung {
  number: string;
  issueDate: Date;
  dueDate: Date;
  subject: string;
  notes: string | null;
  servicePeriodStart: Date | null;
  servicePeriodEnd: Date | null;
  vatExemptionReason: string | null;
  reverseCharge: boolean;
  stornoOfId: string | null;
  stornoOf?: { number: string } | null;
  netAmount: number | { toString(): string };
  vatAmount: number | { toString(): string };
  totalAmount: number | { toString(): string };
  positions: Array<{
    position: number;
    description: string;
    quantity: number | { toString(): string };
    unit: string;
    unitPrice: number | { toString(): string };
    netAmount: number | { toString(): string };
    vatRate: number | { toString(): string };
  }>;
}

/** Zentrale, verlustfreie DB→XRechnung-Abbildung. */
export function toXRechnungInvoice(invoice: StoredInvoiceForXRechnung): XRechnungInvoice {
  return {
    number: invoice.number,
    issueDate: invoice.issueDate,
    dueDate: invoice.dueDate,
    subject: invoice.subject,
    notes: invoice.notes,
    currency: 'EUR',
    servicePeriodStart: invoice.servicePeriodStart,
    servicePeriodEnd: invoice.servicePeriodEnd,
    vatExemptionReason: invoice.vatExemptionReason,
    reverseCharge: invoice.reverseCharge,
    ...(invoice.stornoOfId
      ? {
          typeCode: '384' as const,
          precedingInvoiceNumber: invoice.stornoOf?.number ?? null,
        }
      : {}),
    netAmount: Number(invoice.netAmount.toString()),
    vatAmount: Number(invoice.vatAmount.toString()),
    totalAmount: Number(invoice.totalAmount.toString()),
    positions: invoice.positions.map((position) => ({
      position: position.position,
      description: position.description,
      quantity: Number(position.quantity.toString()),
      unit: position.unit,
      unitPrice: Number(position.unitPrice.toString()),
      netAmount: Number(position.netAmount.toString()),
      vatRate: Number(position.vatRate.toString()),
    })),
  };
}

/** Kalendertag eines gespeicherten Datums (UTC-Mitternacht) als ISO-Datum. */
function isoDay(d: Date): string {
  return d.toISOString().slice(0, 10);
}

/** Euro-Betrag mit höchstens zwei Nachkommastellen als ganze Cent. */
function cents(amount: number): number {
  return Math.round(amount * 100);
}

/**
 * Mapping interner Einheiten auf UN/ECE Recommendation 20 codes.
 * Siehe: https://unece.org/trade/uncefact/cl-recommendations
 */
function unitCode(unit: string): UnitCode {
  const u = unit.toLowerCase().trim();
  if (u === 'stunde' || u === 'stunden' || u === 'h' || u === 'std') return 'HUR';
  if (u === 'tag' || u === 'tage' || u === 'd') return 'DAY';
  if (u === 'monat' || u === 'monate') return 'MON';
  if (u === 'kg') return 'KGM';
  if (u === 'liter' || u === 'l') return 'LTR';
  if (u === 'meter' || u === 'm') return 'MTR';
  if (u === 'pauschal' || u === 'pauschale') return 'LS'; // Lump sum
  // Default: Stück
  return 'C62';
}

/** Steuerbehandlung einer Position für die E-Rechnung (Kategorie wie bisher). */
function positionVat(rate: number, invoice: XRechnungInvoice): EInvoiceVat {
  switch (vatCategory(rate, !!invoice.vatExemptionReason, !!invoice.reverseCharge)) {
    case 'S':
      return { kind: 'taxable', ratePercent: rate };
    case 'E':
      return { kind: 'exempt', reason: invoice.vatExemptionReason ?? '' };
    case 'Z':
      return { kind: 'zero' };
    case 'AE':
      return { kind: 'reverse-charge' };
  }
}

/** Steuergruppen (BG-23) aus der Summenbildung der Konsole (INV-VAT-TOTALS-001). */
function vatGroups(invoice: XRechnungInvoice): VatGroup[] {
  return computeVatTotals(invoice.positions).groups.map((group) => {
    const category = vatCategory(group.rate, !!invoice.vatExemptionReason, !!invoice.reverseCharge);
    const exemptionReason = vatGroupReason(group.rate, invoice);
    return {
      category,
      ratePercent: group.rate,
      netCents: cents(group.net),
      vatCents: cents(group.vat),
      grossCents: cents(group.net) + cents(group.vat),
      // BT-120 bei Kategorie E und AE; die PDF druckt denselben Grund.
      ...(exemptionReason ? { exemptionReason } : {}),
    };
  });
}

/** Nur gesetzte, nicht leere Angaben; optionale Felder des Modells bleiben sonst weg. */
function filled<K extends string>(
  values: Record<K, string | null | undefined>,
): Partial<Record<K, string>> {
  return Object.fromEntries(Object.entries(values).filter(([, value]) => value)) as Partial<
    Record<K, string>
  >;
}

/** Verkäufer ohne Inhabernamen: Kontakt (BG-6) und Kontoinhaber (BT-85) tragen den Namen. */
function sellerData(seller: SellerInfo): Seller {
  const { taxNumber, vatId, email, phone, iban, bic, bankName } = seller;
  return {
    name: seller.name,
    street: seller.street ?? '',
    postalCode: seller.postalCode ?? '',
    city: seller.city ?? '',
    countryIso: seller.countryIso,
    ...filled({ taxNumber, vatId, email, phone, iban, bic, bankName }),
  };
}

/**
 * Mandanten der Konsole haben in der Rechnung keine Kundennummer (BT-46) und keine
 * Kundenart; BT-49 ist deshalb die Rechnungs-E-Mail, BT-10 die Referenz.
 */
function buyerData(buyer: XRechnungBuyer): CustomerSnapshot {
  return {
    kind: 'business',
    number: '',
    name: buyer.name,
    street: buyer.street ?? '',
    postalCode: buyer.postalCode ?? '',
    city: buyer.city ?? '',
    countryIso: buyer.countryIso,
    ...filled({ email: buyer.email, vatId: buyer.vatId, buyerReference: buyer.reference }),
  };
}

function linesData(invoice: XRechnungInvoice): InvoiceData['lines'] {
  return invoice.positions.map((position) => {
    const netCents = cents(position.netAmount);
    return {
      position: position.position,
      name: position.description,
      quantity: position.quantity,
      unit: unitCode(position.unit),
      unitPriceCents: cents(position.unitPrice),
      netUnitPrice: position.unitPrice,
      netCents,
      // Nur für die lesbare Darstellung von taxone, die die Konsole nicht nutzt.
      grossCents: netCents + cents((position.netAmount * position.vatRate) / 100),
      vat: positionVat(position.vatRate, invoice),
    };
  });
}

/** BT-72 ohne Leistungszeitraum: das Rechnungsdatum. Die PDF druckt denselben Tag. */
export function serviceDate(
  invoice: Pick<XRechnungInvoice, 'issueDate' | 'servicePeriodEnd'>,
): Date {
  return invoice.servicePeriodEnd ?? invoice.issueDate;
}

/** BT-72: Ende des Leistungszeitraums (mit BG-14), sonst das Rechnungsdatum. */
function serviceData(
  invoice: XRechnungInvoice,
): Pick<InvoiceData, 'serviceDate' | 'servicePeriod'> {
  const { servicePeriodStart: start, servicePeriodEnd: end } = invoice;
  if (start && end)
    return { serviceDate: null, servicePeriod: { start: isoDay(start), end: isoDay(end) } };
  return { serviceDate: isoDay(serviceDate(invoice)), servicePeriod: null };
}

/**
 * Bildet eine Rechnung der Konsole auf das Modell des gemeinsamen Generators ab
 * (`InvoiceData` aus @taxone/core).
 */
export function xrechnungInvoiceData(
  invoice: XRechnungInvoice,
  seller: SellerInfo,
  buyer: XRechnungBuyer,
): InvoiceData {
  const storno = invoice.typeCode === '384';
  const lines = linesData(invoice);
  return {
    kind: storno ? 'cancellation' : 'invoice',
    number: invoice.number,
    typeCode: storno ? '384' : '380',
    issueDate: isoDay(invoice.issueDate),
    ...serviceData(invoice),
    dueDate: isoDay(invoice.dueDate),
    validUntil: null,
    priceMode: 'net',
    seller: sellerData(seller),
    buyer: buyerData(buyer),
    lines,
    totals: {
      lines: lines.map((line) => ({
        lineId: String(line.position),
        netCents: line.netCents,
        grossCents: line.grossCents,
        netUnitPrice: line.netUnitPrice,
      })),
      groups: vatGroups(invoice),
      netCents: cents(invoice.netAmount),
      vatCents: cents(invoice.vatAmount),
      grossCents: cents(invoice.totalAmount),
    },
    ...filled({
      notes: invoice.notes,
      subject: invoice.subject,
      precedingInvoiceNumber: invoice.precedingInvoiceNumber,
    }),
    paymentTerms: `Zahlbar bis ${fmtDateShort(invoice.dueDate)}`,
  };
}

/** XRechnung 3.0 (CII) einer Rechnung, geschrieben vom gemeinsamen Generator. */
export function generateXRechnungCii(
  invoice: XRechnungInvoice,
  seller: SellerInfo,
  buyer: XRechnungBuyer,
): string {
  return buildCiiXml(xrechnungInvoiceData(invoice, seller, buyer), 'xrechnung');
}
