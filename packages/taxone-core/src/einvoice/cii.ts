// =============================================================================
// E-Rechnung als UN/CEFACT-CII-XML (EN 16931).
//
// Zwei Profile aus derselben Quelle:
//   en16931   – eingebettet in die ZUGFeRD-/Factur-X-PDF (factur-x.xml)
//   xrechnung – eigenständige XRechnung 3.0, z. B. für Behörden
//
// Aufbau und Elementreihenfolge folgen dem früheren, gegen den KoSIT-Validator
// geprüften Generator der Kanzleikonsole, die seit M5 diesen hier nutzt. Die
// Steuerbehandlung hängt an der Position, deshalb wird der Steuerblock je
// Kategorie und Satz gebildet: S und E aus Belegen von taxone, Z und AE nur aus
// Rechnungen der Konsole (EInvoiceVat).
//
// Fachregel TX1-ERE-002 (docs/fachregeln.md). Mit dem KoSIT-Validator geprüft
// ist ein Beispielsatz, nicht jede mögliche Ausgabe (Stand dort).
// =============================================================================

import { create } from 'xmlbuilder2';
import type { XMLBuilder } from 'xmlbuilder2/lib/interfaces';
import { ciiDate, type IsoDate } from '../dates';
import { normalizeIban } from '../iban';
import { normalizeQuantity, xmlAmount } from '../money';
import { vatCategory, vatRate } from '../tax';
import { effectiveServiceDate, paymentTermsText, type InvoiceData } from './model';

export type CiiProfile = 'en16931' | 'xrechnung';

const GUIDELINE: Record<CiiProfile, string> = {
  en16931: 'urn:cen.eu:en16931:2017',
  xrechnung: 'urn:cen.eu:en16931:2017#compliant#urn:xeinkauf.de:kosit:xrechnung_3.0',
};

const RSM = 'urn:un:unece:uncefact:data:standard:CrossIndustryInvoice:100';
const RAM = 'urn:un:unece:uncefact:data:standard:ReusableAggregateBusinessInformationEntity:100';
const UDT = 'urn:un:unece:uncefact:data:standard:UnqualifiedDataType:100';

function dateTime(parent: XMLBuilder, date: IsoDate): void {
  parent.ele(UDT, 'udt:DateTimeString', { format: '102' }).txt(ciiDate(date));
}

/** Drei Nachkommastellen, symmetrisch gerundet: Die Menge im Storno spiegelt die der Rechnung. */
function quantityText(quantity: number): string {
  return String(normalizeQuantity(quantity));
}

function priceText(price: number): string {
  return price.toFixed(4);
}

function address(
  party: XMLBuilder,
  data: { postalCode: string; street: string; city: string; countryIso: string },
): void {
  const el = party.ele(RAM, 'ram:PostalTradeAddress');
  if (data.postalCode) el.ele(RAM, 'ram:PostcodeCode').txt(data.postalCode);
  if (data.street) el.ele(RAM, 'ram:LineOne').txt(data.street);
  if (data.city) el.ele(RAM, 'ram:CityName').txt(data.city);
  el.ele(RAM, 'ram:CountryID').txt(data.countryIso);
}

function appendAgreement(sct: XMLBuilder, data: InvoiceData, profile: CiiProfile): void {
  const agreement = sct.ele(RAM, 'ram:ApplicableHeaderTradeAgreement');
  const { seller, buyer } = data;

  // BT-10 Käuferreferenz: bei XRechnung Pflicht (BR-DE-15), sonst nur wenn vorhanden.
  const reference =
    buyer.buyerReference || (profile === 'xrechnung' ? buyer.email || buyer.name : '');
  if (reference) agreement.ele(RAM, 'ram:BuyerReference').txt(reference);

  const sellerEl = agreement.ele(RAM, 'ram:SellerTradeParty');
  // BT-29 Verkäuferkennung. Ohne USt-IdNr. verlangt BR-CO-26 eine Kennung des
  // Verkäufers; welche, legt die betreuende Stelle fest. Sie steht vor dem Namen.
  const sellerId = seller.sellerId?.trim();
  if (sellerId) sellerEl.ele(RAM, 'ram:ID').txt(sellerId);
  sellerEl.ele(RAM, 'ram:Name').txt(seller.name);

  // BG-6 Verkäufer-Kontakt (bei XRechnung Pflicht, BR-DE-2).
  if (seller.phone || seller.email || profile === 'xrechnung') {
    const contact = sellerEl.ele(RAM, 'ram:DefinedTradeContact');
    contact.ele(RAM, 'ram:PersonName').txt(seller.ownerName || seller.name);
    if (seller.phone) {
      contact
        .ele(RAM, 'ram:TelephoneUniversalCommunication')
        .ele(RAM, 'ram:CompleteNumber')
        .txt(seller.phone);
    }
    if (seller.email) {
      contact
        .ele(RAM, 'ram:EmailURIUniversalCommunication')
        .ele(RAM, 'ram:URIID')
        .txt(seller.email);
    }
  }
  address(sellerEl, seller);
  if (seller.email) {
    sellerEl
      .ele(RAM, 'ram:URIUniversalCommunication')
      .ele(RAM, 'ram:URIID', { schemeID: 'EM' })
      .txt(seller.email);
  }
  if (seller.vatId) {
    sellerEl
      .ele(RAM, 'ram:SpecifiedTaxRegistration')
      .ele(RAM, 'ram:ID', { schemeID: 'VA' })
      .txt(seller.vatId);
  }
  if (seller.taxNumber) {
    sellerEl
      .ele(RAM, 'ram:SpecifiedTaxRegistration')
      .ele(RAM, 'ram:ID', { schemeID: 'FC' })
      .txt(seller.taxNumber);
  }

  const buyerEl = agreement.ele(RAM, 'ram:BuyerTradeParty');
  // BT-46 Käuferkennung: die Kundennummer. Ohne Nummer (Rechnungen der Konsole)
  // bleibt das Element weg, statt leer zu stehen.
  const buyerId = buyer.number.trim();
  if (buyerId) buyerEl.ele(RAM, 'ram:ID').txt(buyerId);
  buyerEl.ele(RAM, 'ram:Name').txt(buyer.name);
  address(buyerEl, buyer);
  // BT-49 elektronische Adresse des Käufers, in der XRechnung Pflicht. Bei einer
  // Behörde mit Leitweg-ID ist es diese (Schema 0204), sonst die E-Mail-Adresse.
  const buyerAddress =
    profile === 'xrechnung' && buyer.kind === 'public' && buyer.buyerReference
      ? { schemeID: '0204', value: buyer.buyerReference }
      : buyer.email
        ? { schemeID: 'EM', value: buyer.email }
        : null;
  if (buyerAddress) {
    buyerEl
      .ele(RAM, 'ram:URIUniversalCommunication')
      .ele(RAM, 'ram:URIID', { schemeID: buyerAddress.schemeID })
      .txt(buyerAddress.value);
  }
  if (buyer.vatId) {
    buyerEl
      .ele(RAM, 'ram:SpecifiedTaxRegistration')
      .ele(RAM, 'ram:ID', { schemeID: 'VA' })
      .txt(buyer.vatId);
  }

  // BT-11 Projektreferenz: das Aktenzeichen des Käufers, sonst die Bezeichnung.
  // Das Element steht am Ende der Vereinbarung; der Name ist dort Pflicht.
  if (data.project) {
    const project = agreement.ele(RAM, 'ram:SpecifiedProcuringProject');
    project.ele(RAM, 'ram:ID').txt(data.project.reference || data.project.label);
    project.ele(RAM, 'ram:Name').txt(data.project.label);
  }
}

export function buildCiiXml(data: InvoiceData, profile: CiiProfile = 'en16931'): string {
  if (data.kind === 'offer') throw new Error('Angebote sind keine Rechnungen und haben keine XML.');

  // Steuerzeichen sind in XML 1.0 verboten (etwa aus Word kopiert). Wie in der
  // PDF wird aus \v und \f ein Leerzeichen; die übrigen fallen weg.
  const doc = create({
    version: '1.0',
    encoding: 'UTF-8',
    invalidCharReplacement: (char) => (/[\v\f]/.test(char) ? ' ' : ''),
  });
  const root = doc.ele(RSM, 'rsm:CrossIndustryInvoice', { 'xmlns:ram': RAM, 'xmlns:udt': UDT });

  const context = root.ele(RSM, 'rsm:ExchangedDocumentContext');
  if (profile === 'xrechnung') {
    context
      .ele(RAM, 'ram:BusinessProcessSpecifiedDocumentContextParameter')
      .ele(RAM, 'ram:ID')
      .txt('urn:fdc:peppol.eu:2017:poacc:billing:01:1.0');
  }
  context
    .ele(RAM, 'ram:GuidelineSpecifiedDocumentContextParameter')
    .ele(RAM, 'ram:ID')
    .txt(GUIDELINE[profile]);

  const exchanged = root.ele(RSM, 'rsm:ExchangedDocument');
  exchanged.ele(RAM, 'ram:ID').txt(data.number);
  exchanged.ele(RAM, 'ram:TypeCode').txt(data.typeCode);
  dateTime(exchanged.ele(RAM, 'ram:IssueDateTime'), data.issueDate);
  if (data.notes) exchanged.ele(RAM, 'ram:IncludedNote').ele(RAM, 'ram:Content').txt(data.notes);
  // BT-22 mit Themencode BT-21 „AAI" (allgemeine Information): der Betreff einer
  // Rechnung der Konsole. taxone selbst setzt keinen.
  if (data.subject) {
    const note = exchanged.ele(RAM, 'ram:IncludedNote');
    note.ele(RAM, 'ram:Content').txt(data.subject);
    note.ele(RAM, 'ram:SubjectCode').txt('AAI');
  }
  if (data.cancellationReason) {
    exchanged.ele(RAM, 'ram:IncludedNote').ele(RAM, 'ram:Content').txt(data.cancellationReason);
  }

  const sct = root.ele(RSM, 'rsm:SupplyChainTradeTransaction');

  for (const line of data.lines) {
    const item = sct.ele(RAM, 'ram:IncludedSupplyChainTradeLineItem');
    item
      .ele(RAM, 'ram:AssociatedDocumentLineDocument')
      .ele(RAM, 'ram:LineID')
      .txt(String(line.position));

    const product = item.ele(RAM, 'ram:SpecifiedTradeProduct');
    product.ele(RAM, 'ram:Name').txt(line.name);
    if (line.description) product.ele(RAM, 'ram:Description').txt(line.description);

    item
      .ele(RAM, 'ram:SpecifiedLineTradeAgreement')
      .ele(RAM, 'ram:NetPriceProductTradePrice')
      .ele(RAM, 'ram:ChargeAmount')
      .txt(priceText(line.netUnitPrice));

    item
      .ele(RAM, 'ram:SpecifiedLineTradeDelivery')
      .ele(RAM, 'ram:BilledQuantity', { unitCode: line.unit })
      .txt(quantityText(line.quantity));

    const settlement = item.ele(RAM, 'ram:SpecifiedLineTradeSettlement');
    const tax = settlement.ele(RAM, 'ram:ApplicableTradeTax');
    tax.ele(RAM, 'ram:TypeCode').txt('VAT');
    tax.ele(RAM, 'ram:CategoryCode').txt(vatCategory(line.vat));
    tax.ele(RAM, 'ram:RateApplicablePercent').txt(vatRate(line.vat).toFixed(2));
    settlement
      .ele(RAM, 'ram:SpecifiedTradeSettlementLineMonetarySummation')
      .ele(RAM, 'ram:LineTotalAmount')
      .txt(xmlAmount(line.netCents));
  }

  appendAgreement(sct, data, profile);

  // BT-72 Leistungsdatum: Ende des Zeitraums, sonst der Leistungstag.
  dateTime(
    sct
      .ele(RAM, 'ram:ApplicableHeaderTradeDelivery')
      .ele(RAM, 'ram:ActualDeliverySupplyChainEvent')
      .ele(RAM, 'ram:OccurrenceDateTime'),
    effectiveServiceDate(data),
  );

  const settle = sct.ele(RAM, 'ram:ApplicableHeaderTradeSettlement');
  // BT-83 Verwendungszweck: die Rechnungsnummer, wie im Zahlungskasten und im
  // GiroCode der PDF. Daran erkennt der Kontoabgleich die Zahlung.
  if (data.kind === 'invoice' && data.seller.iban) {
    settle.ele(RAM, 'ram:PaymentReference').txt(data.number);
  }
  settle.ele(RAM, 'ram:InvoiceCurrencyCode').txt('EUR');

  if (data.seller.iban) {
    const pay = settle.ele(RAM, 'ram:SpecifiedTradeSettlementPaymentMeans');
    pay.ele(RAM, 'ram:TypeCode').txt('58');
    const account = pay.ele(RAM, 'ram:PayeePartyCreditorFinancialAccount');
    // Gespeichert ist die IBAN lesbar in Vierergruppen; die XML will sie ohne Leerzeichen und groß.
    account.ele(RAM, 'ram:IBANID').txt(normalizeIban(data.seller.iban));
    account.ele(RAM, 'ram:AccountName').txt(data.seller.ownerName || data.seller.name);
    const bic = (data.seller.bic ?? '').replace(/\s+/g, '').toUpperCase();
    if (bic) {
      pay.ele(RAM, 'ram:PayeeSpecifiedCreditorFinancialInstitution').ele(RAM, 'ram:BICID').txt(bic);
    }
  }

  // BG-23: ein Steuerblock je Kategorie und Satz.
  for (const group of data.totals.groups) {
    const tax = settle.ele(RAM, 'ram:ApplicableTradeTax');
    tax.ele(RAM, 'ram:CalculatedAmount').txt(xmlAmount(group.vatCents));
    tax.ele(RAM, 'ram:TypeCode').txt('VAT');
    if (group.category === 'E') {
      // BT-120: bei steuerfreien Umsätzen ist der Grund Pflicht (BR-E-10).
      tax.ele(RAM, 'ram:ExemptionReason').txt(group.exemptionReason ?? 'Steuerfrei');
    } else if (group.category === 'AE') {
      // BT-120 auch bei Steuerschuld des Leistungsempfängers (BR-AE-10). Der
      // Wortlaut ist der des KoSIT-geprüften Generators der Konsole.
      tax
        .ele(RAM, 'ram:ExemptionReason')
        .txt(group.exemptionReason ?? 'Steuerschuldnerschaft des Leistungsempfängers');
    }
    // Kategorie Z trägt keinen Befreiungsgrund (BR-Z-10).
    tax.ele(RAM, 'ram:BasisAmount').txt(xmlAmount(group.netCents));
    tax.ele(RAM, 'ram:CategoryCode').txt(group.category);
    tax.ele(RAM, 'ram:RateApplicablePercent').txt(group.ratePercent.toFixed(2));
  }

  if (data.servicePeriod) {
    const period = settle.ele(RAM, 'ram:BillingSpecifiedPeriod');
    dateTime(period.ele(RAM, 'ram:StartDateTime'), data.servicePeriod.start);
    dateTime(period.ele(RAM, 'ram:EndDateTime'), data.servicePeriod.end);
  }

  // BT-20 und BT-9 nur in der Rechnung: Ein Stornobeleg fordert keine Zahlung,
  // und seine PDF nennt keine Zahlungsbedingung (BR-CO-25 verlangt sie nur bei
  // einem positiven Zahlbetrag).
  if (data.kind === 'invoice') {
    const terms = settle.ele(RAM, 'ram:SpecifiedTradePaymentTerms');
    terms.ele(RAM, 'ram:Description').txt(data.paymentTerms || paymentTermsText(data));
    if (data.dueDate) dateTime(terms.ele(RAM, 'ram:DueDateDateTime'), data.dueDate);
  }

  const sum = settle.ele(RAM, 'ram:SpecifiedTradeSettlementHeaderMonetarySummation');
  sum.ele(RAM, 'ram:LineTotalAmount').txt(xmlAmount(data.totals.netCents));
  sum.ele(RAM, 'ram:TaxBasisTotalAmount').txt(xmlAmount(data.totals.netCents));
  sum.ele(RAM, 'ram:TaxTotalAmount', { currencyID: 'EUR' }).txt(xmlAmount(data.totals.vatCents));
  sum.ele(RAM, 'ram:GrandTotalAmount').txt(xmlAmount(data.totals.grossCents));
  sum.ele(RAM, 'ram:DuePayableAmount').txt(xmlAmount(data.totals.grossCents));

  // BG-3: Bezug auf die berichtigte Rechnung.
  if (data.precedingInvoiceNumber) {
    settle
      .ele(RAM, 'ram:InvoiceReferencedDocument')
      .ele(RAM, 'ram:IssuerAssignedID')
      .txt(data.precedingInvoiceNumber);
  }

  return doc.end({ prettyPrint: true });
}
