// =============================================================================
// Semantisches Rechnungsmodell für die XML- und PDF-Ausgabe. Wird aus einem
// ausgestellten Beleg gebildet (invoiceDataOf) und ist die einzige Quelle für
// beide Darstellungen, damit PDF und XML nie auseinanderlaufen.
// =============================================================================

import type { IsoDate } from '../dates';
import { fmtDate } from '../dates';
import type {
  ProjectSnapshot,
  CustomerSnapshot,
  Document,
  EInvoiceVat,
  Seller,
  Totals,
  UnitCode,
} from '../types';

export interface InvoiceLineData {
  position: number;
  name: string;
  description?: string;
  quantity: number;
  unit: UnitCode;
  /** Einzelpreis im Preismodus des Belegs (für die lesbare Darstellung). */
  unitPriceCents: number;
  netUnitPrice: number;
  netCents: number;
  grossCents: number;
  /** Aus einem Beleg von taxone nur S oder E; Z und AE setzt nur die Konsole (TX1-ERE-002). */
  vat: EInvoiceVat;
}

export interface InvoiceData {
  kind: Document['kind'];
  number: string;
  /** 380 Rechnung, 384 Korrekturbeleg (Storno). */
  typeCode: '380' | '384';
  issueDate: IsoDate;
  serviceDate: IsoDate | null;
  servicePeriod: { start: IsoDate; end: IsoDate } | null;
  dueDate: IsoDate | null;
  validUntil: IsoDate | null;
  priceMode: Document['priceMode'];
  /** `sellerId`: Verkäuferkennung (BT-29), wenn die betreuende Stelle eine festgelegt hat. */
  seller: Seller & { sellerId?: string };
  buyer: CustomerSnapshot;
  lines: InvoiceLineData[];
  totals: Totals;
  notes?: string;
  /**
   * Betreff als Hinweis mit Themencode AAI (BT-21, BT-22). taxone setzt ihn
   * nicht; die Konsole übergibt den Betreff ihrer Rechnung (TX1-ERE-002).
   */
  subject?: string;
  /**
   * Text der Zahlungsbedingung (BT-20) einer Rechnung. Ohne Angabe der von
   * taxone (`paymentTermsText`); die Konsole übergibt ihren eigenen.
   */
  paymentTerms?: string;
  /** Projekt des Käufers, zu dem der Beleg gehört (BT-11). */
  project?: ProjectSnapshot;
  precedingInvoiceNumber?: string;
  cancellationReason?: string;
}

export function invoiceDataOf(
  doc: Document,
  options: { precedingInvoiceNumber?: string } = {},
): InvoiceData {
  if (!doc.number || !doc.totals || !doc.customerSnapshot || !doc.sellerSnapshot) {
    throw new Error('Nur ausgestellte Belege lassen sich ausgeben.');
  }
  const totals = doc.totals;
  return {
    kind: doc.kind,
    number: doc.number,
    typeCode: doc.kind === 'cancellation' ? '384' : '380',
    issueDate: doc.issueDate,
    serviceDate: doc.serviceDate,
    servicePeriod: doc.servicePeriod,
    dueDate: doc.dueDate,
    validUntil: doc.validUntil,
    priceMode: doc.priceMode,
    seller: doc.sellerSnapshot,
    buyer: doc.customerSnapshot,
    lines: doc.lines.map((line, index) => {
      const amounts = totals.lines.find((entry) => entry.lineId === line.id);
      if (!amounts) throw new Error(`Summen fehlen für Position ${index + 1}.`);
      return {
        position: index + 1,
        name: line.name,
        ...(line.description ? { description: line.description } : {}),
        quantity: line.quantity,
        unit: line.unit,
        unitPriceCents: line.unitPriceCents,
        netUnitPrice: amounts.netUnitPrice,
        netCents: amounts.netCents,
        grossCents: amounts.grossCents,
        vat: line.vat,
      };
    }),
    totals,
    ...(doc.notes ? { notes: doc.notes } : {}),
    ...(doc.project ? { project: doc.project } : {}),
    ...(options.precedingInvoiceNumber
      ? { precedingInvoiceNumber: options.precedingInvoiceNumber }
      : {}),
    ...(doc.cancellationReason ? { cancellationReason: doc.cancellationReason } : {}),
  };
}

/** Tag, an dem der Umsatz als ausgeführt gilt. */
export function effectiveServiceDate(
  doc: Pick<Document, 'serviceDate' | 'servicePeriod' | 'issueDate'>,
): IsoDate {
  return doc.servicePeriod?.end ?? doc.serviceDate ?? doc.issueDate;
}

export function paymentTermsText(data: Pick<InvoiceData, 'dueDate'>): string {
  return data.dueDate ? `Zahlbar bis ${fmtDate(data.dueDate)} ohne Abzug.` : 'Zahlbar sofort.';
}
