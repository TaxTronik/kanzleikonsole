// =============================================================================
// E-Rechnung lesen: die Angaben einer fremden Rechnung aus ihrer XML.
//
// Gelesen werden beide Syntaxen der EN 16931:
//   CII – UN/CEFACT Cross Industry Invoice (ZUGFeRD, Factur-X, XRechnung CII)
//   UBL – Invoice und CreditNote (XRechnung UBL, Peppol)
//
// Das ist keine Validierung. Gelesen wird, was zum Prüfen und Bezahlen nötig
// ist; fehlt ein Feld, bleibt es leer. Elemente werden über Namensraum und
// lokalen Namen gefunden, das Präfix des Absenders spielt keine Rolle.
//
// Die XML kommt von Fremden. Deshalb: Größe, Tiefe, Element- und Attributzahl
// begrenzt, keine DOCTYPE- oder ENTITY-Deklaration (eine E-Rechnung braucht
// keine), kein Nachladen. Der Inhalt eingebetteter Anlagen zählt bei der Größe
// nicht mit.
//
// Fachregel TX1-EIN-001 (docs/fachregeln.md).
// =============================================================================

import { create } from 'xmlbuilder2';
import { isPlausibleDate, type IsoDate } from '../dates';
import { declaredEncoding, LOST_CHARACTER, plainText, utf16Of } from '../encoding';
import { MAX_INBOUND_FILE_BYTES, type InboundVatGroup } from '../inbound';
import type { Cents } from '../money';

/**
 * Was in einer E-Rechnung steht, sich aber nicht eindeutig lesen lässt oder nicht
 * sein kann: ein Steuersatz über 100, eine Währung ohne drei Buchstaben, ein
 * Betrag mit Text, eine Nummer mit Tausenden Zeichen, ein Name mit einem
 * verlorenen Buchstaben, weil die Kodierung nicht stimmt.
 */
export type UnclearValue =
  | 'number'
  | 'sellerName'
  | 'sellerId'
  | 'buyerName'
  | 'iban'
  | 'currency'
  | 'amounts'
  | 'vatRate';

export interface ReadInvoice {
  syntax: 'cii' | 'ubl';
  /** Rechnungsart nach UNTDID 1001 (380 Rechnung, 381 Gutschrift, 384 Korrektur …). */
  typeCode: string;
  docType: 'invoice' | 'credit';
  number: string;
  issueDate: IsoDate | null;
  dueDate: IsoDate | null;
  currency: string;
  sellerName: string;
  sellerVatId?: string;
  sellerTaxNumber?: string;
  buyerName?: string;
  iban?: string;
  /** Zahlungsart Lastschrift (UNTDID 4461: 49 oder 59). Fehlt sonst. */
  directDebit?: boolean;
  netCents: Cents | null;
  vatCents: Cents | null;
  grossCents: Cents | null;
  /** Zahlbetrag (BT-115); weicht vom Brutto ab, wenn schon etwas bezahlt ist. */
  payableCents: Cents | null;
  vatGroups: InboundVatGroup[];
  /**
   * Nicht eindeutig lesbare Angaben; sie sind oben leer. Fehlt, wenn alles
   * eindeutig ist. Mit `unclear` steht die Rechnung nicht fest: Der Eingang weist
   * darauf hin, und jemand trägt die Angaben ein.
   */
  unclear?: UnclearValue[];
}

/** Grenzen für Angaben aus der XML, wie beim Eintragen von Hand. */
const MAX_NUMBER_CHARS = 80;
const MAX_IBAN_CHARS = 42;
const MAX_CENTS = 9_999_999_999;
/** So viele Steuerblöcke hat keine echte Rechnung; eine präparierte hätte Zehntausende. */
const MAX_VAT_GROUPS = 100;

export const MAX_XML_BYTES = 5 * 1024 * 1024;

const CII_ROOT = 'urn:un:unece:uncefact:data:standard:CrossIndustryInvoice:100';
const UBL_INVOICE = 'urn:oasis:names:specification:ubl:schema:xsd:Invoice-2';
const UBL_CREDIT = 'urn:oasis:names:specification:ubl:schema:xsd:CreditNote-2';

// ----- Kleine DOM-Hilfen -------------------------------------------------------

interface XmlNode {
  nodeType: number;
  localName?: string;
  namespaceURI?: string | null;
  textContent: string | null;
  firstChild: XmlNode | null;
  nextSibling: XmlNode | null;
  getAttribute?(name: string): string | null;
}

const ELEMENT = 1;

function children(parent: XmlNode | undefined, name: string): XmlNode[] {
  if (!parent) return [];
  const result: XmlNode[] = [];
  // Über die Geschwister, nicht über childNodes[i]: Der Zugriff per Index kostet
  // im DOM von xmlbuilder2 je Kind einen Lauf vom Anfang.
  for (let node = parent.firstChild; node; node = node.nextSibling) {
    if (node.nodeType === ELEMENT && node.localName === name) result.push(node);
  }
  return result;
}

/** Größte Verschachtelung einer fremden XML; CII, UBL und CAMT bleiben weit darunter. */
export const MAX_XML_DEPTH = 32;
/**
 * Höchstzahl der Elemente einer fremden E-Rechnung. Eine UBL ohne Zeilenumbrüche,
 * mit den üblichen Präfixen (cac, cbc) und nur den Pflichtangaben je Position,
 * hat bei MAX_XML_BYTES rund 11.000 Positionen und 147.000 Elemente; sie bleibt
 * darunter. CII braucht für dieselben Bytes weit weniger Elemente. Höher nicht:
 * Das Einlesen kostet je Element und je Attribut, mehr mit jeder Ebene darüber.
 * Eine präparierte XML, die Tiefe, Elemente und Attribute ausschöpft, kostet
 * gut eine Sekunde am Stück, auf einem langsamen Rechner bis rund drei
 * (angenommenes Restrisiko, TX1-EIN-001).
 */
export const MAX_XML_ELEMENTS = 160_000;
/**
 * Höchstzahl der Attribute, die für ein Element gelten: seine eigenen und die
 * seiner offenen Vorfahren, Namensraum-Angaben eingeschlossen. CII, UBL und
 * CAMT brauchen weit weniger.
 */
const MAX_XML_ATTRIBUTES = 64;
/**
 * Höchstzahl aller Attribute einer fremden E-Rechnung zusammen, Namensraum-
 * Angaben eingeschlossen. Eine dicht geschriebene UBL bis MAX_XML_BYTES hat
 * rund 34.000, mit Artikelnummer und Grundmenge je Position rund 41.000. Höher
 * nicht: Je Attribut geht xmlbuilder2 die Attribute der Vorfahren durch; an der
 * Elementgrenze kostete das sonst rund anderthalb Sekunden statt gut einer.
 */
export const MAX_XML_ATTRIBUTES_TOTAL = 60_000;

/** Leerraum, wie ihn der Lexer von xmlbuilder2 kennt. */
const XML_SPACE = new Set([' ', '\n', '\r', '\t']);
/** Angaben, die der Lexer in der XML-Deklaration annimmt. */
const DECLARATION_NAMES = new Set(['version', 'encoding', 'standalone']);

/**
 * Ob eine fremde XML flach und klein genug zum Einlesen ist. Der Aufwand des
 * Einlesens wächst mit Tiefe mal Elementzahl, und je Element und Attribut geht
 * xmlbuilder2 alle Attribute des Elements und seiner Vorfahren durch. Begrenzt
 * sind deshalb auch diese Attribute je Element und alle Attribute zusammen
 * (höchstens `limits.elements`, sonst MAX_XML_ATTRIBUTES_TOTAL; nicht die Zahl
 * der Elemente in der Datei). Geprüft wird vorher, in einem Lauf über den
 * Text. Der Text wird dabei so zerlegt wie im Lexer von xmlbuilder2:
 * Kommentare, CDATA, Verarbeitungsanweisungen und Werte in Anführungszeichen,
 * auch die in der XML-Deklaration, zählen nicht als Elemente. Was der Lexer
 * nicht lesen könnte, gilt als zu groß, ebenso ein schließendes Tag ohne
 * offenes Element (xmlbuilder2 überginge es, und die Tiefe stimmte nicht mehr)
 * und eine Datei, die mit offenen Elementen endet, weil sie abgeschnitten ist.
 */
export function xmlWithinLimits(
  xml: string,
  limits: { depth?: number; elements?: number } = {},
): boolean {
  const maxDepth = limits.depth ?? MAX_XML_DEPTH;
  const maxElements = limits.elements ?? MAX_XML_ELEMENTS;
  const maxAttributes = limits.elements ?? MAX_XML_ATTRIBUTES_TOTAL;
  /** Stelle des letzten Zeichens von `token` ab `from`; -1, wenn es fehlt. */
  const close = (token: string, from: number) => {
    const at = xml.indexOf(token, from);
    return at < 0 ? -1 : at + token.length - 1;
  };
  const isSpace = (at: number) => XML_SPACE.has(xml[at] ?? '');
  const skipSpace = (at: number) => {
    while (isSpace(at)) at += 1;
    return at;
  };
  /** Bis vor eines der Zeichen in `stops` oder vor Leerraum, wie takeUntil im Lexer. */
  const until = (at: number, stops: string) => {
    while (at < xml.length && !stops.includes(xml[at]!) && !isSpace(at)) at += 1;
    return at;
  };
  /** Ein Attribut `name="wert"` ab `at`: Stelle dahinter, oder -1, wo der Lexer scheitert. */
  const attribute = (at: number) => {
    at = skipSpace(until(skipSpace(at), '='));
    if (xml[at] !== '=') return -1;
    at = skipSpace(at + 1);
    const quote = xml[at];
    if (quote !== '"' && quote !== "'") return -1;
    const end = xml.indexOf(quote, at + 1);
    return end < 0 ? -1 : end + 1;
  };
  /** XML-Deklaration ab `at` (hinter „<?xml"): Stelle ihres „>" oder -1. */
  const declaration = (at: number) => {
    while (at < xml.length) {
      at = skipSpace(at);
      if (xml.startsWith('?>', at)) return at + 1;
      if (!DECLARATION_NAMES.has(xml.slice(at, until(at, '=')))) return -1;
      at = attribute(at);
      if (at < 0) return -1;
    }
    return -1;
  };
  /**
   * Starttag ab `at` (hinter „<"): Stelle seines „>", ob es sich selbst schließt,
   * und seine Zahl an Attributen; `null`, wo der Lexer scheitert.
   */
  const startTag = (at: number): { end: number; empty: boolean; attributes: number } | null => {
    at = skipSpace(until(skipSpace(at), '>/'));
    let attributes = 0;
    for (;;) {
      if (xml[at] === '>') return { end: at, empty: false, attributes };
      if (xml.startsWith('/>', at)) return { end: at + 1, empty: true, attributes };
      if (at >= xml.length) return null;
      at = attribute(at);
      if (at < 0) return null;
      attributes += 1;
      at = skipSpace(at);
    }
  };
  let depth = 0;
  let elements = 0;
  let attributes = 0;
  /** Attribute je offenem Element und zusammen. */
  const open: number[] = [];
  let inScope = 0;
  let index = xml.indexOf('<');
  while (index !== -1) {
    let end: number;
    if (xml.startsWith('<!--', index)) {
      end = close('-->', index + 4);
    } else if (xml.startsWith('<![CDATA[', index)) {
      end = close(']]>', index + 9);
    } else if (xml.startsWith('<?xml', index) && isSpace(index + 5)) {
      end = declaration(index + 5);
    } else if (xml.startsWith('<?', index)) {
      end = close('?>', index + 2);
    } else if (xml.startsWith('<!', index)) {
      // DOCTYPE oder Unbekanntes: Eine E-Rechnung und ein Kontoauszug brauchen das nicht.
      return false;
    } else if (xml.startsWith('</', index)) {
      if (depth === 0) return false;
      depth -= 1;
      inScope -= open.pop() ?? 0;
      const at = skipSpace(until(skipSpace(index + 2), '>'));
      end = xml[at] === '>' ? at : -1;
    } else {
      const tag = startTag(index + 1);
      if (!tag) return false;
      end = tag.end;
      elements += 1;
      attributes += tag.attributes;
      if (inScope + tag.attributes > MAX_XML_ATTRIBUTES || attributes > maxAttributes) return false;
      if (!tag.empty) {
        depth += 1;
        open.push(tag.attributes);
        inScope += tag.attributes;
      }
      if (depth > maxDepth || elements > maxElements) return false;
    }
    if (end < 0) return false;
    index = xml.indexOf('<', end + 1);
  }
  // Bricht die Datei zwischen zwei Tags ab, läse xmlbuilder2 den Rest als vollständig.
  return depth === 0;
}

function at(parent: XmlNode | undefined, ...path: string[]): XmlNode | undefined {
  let node = parent;
  for (const name of path) node = children(node, name)[0];
  return node;
}

function text(parent: XmlNode | undefined, ...path: string[]): string {
  return plainText(at(parent, ...path)?.textContent ?? '').trim();
}

/** Dezimalzahl der XML in Cent, ohne Umweg über Gleitkomma. */
export function centsOfXml(value: string): Cents | null {
  const match = /^([+-]?)(\d+)(?:\.(\d+))?$/.exec(value.trim());
  if (!match) return null;
  const [, sign, whole, fraction = ''] = match;
  const digits = `${fraction}000`;
  const cents = Number(whole) * 100 + Number(digits.slice(0, 2)) + (Number(digits[2]) >= 5 ? 1 : 0);
  if (!Number.isSafeInteger(cents)) return null;
  return sign === '-' ? -cents : cents;
}

type Amounts = Pick<ReadInvoice, 'netCents' | 'vatCents' | 'grossCents' | 'payableCents'>;

/**
 * Liest die Werte einer Rechnung und merkt sich, was nicht eindeutig ist (FP-A7-12).
 * Eine eindeutige Schreibweise wird angeglichen („19,00", „19 %", „eur"). Alles
 * andere bleibt leer und steht in `unclear`: Ein geratener Wert, etwa 0 % für
 * einen unlesbaren Satz, sähe aus wie gelesen.
 */
function valueReader() {
  const unclear = new Set<UnclearValue>();
  const doubt = <T>(what: UnclearValue, empty: T): T => {
    unclear.add(what);
    return empty;
  };

  const lost = (value: string) => value.includes(LOST_CHARACTER);

  const cents = (value: string): Cents | null => {
    const plain = value.trim();
    if (!plain) return null;
    // Mit Komma nur bis zwei Stellen dahinter: „1,070" kann beides heißen.
    const result = centsOfXml(/^[+-]?\d+,\d{1,2}$/.test(plain) ? plain.replace(',', '.') : plain);
    return result !== null && Math.abs(result) <= MAX_CENTS ? result : doubt('amounts', null);
  };

  const rate = (value: string, category: string, vatCents: Cents): number => {
    const plain = value.trim();
    // Ohne Satz ist es nur dort 0 %, wo keine Steuer anfällt und keine anfallen soll.
    if (!plain && category !== 'S' && vatCents === 0) return 0;
    const match = /^\+?(\d{1,4})(?:[.,](\d{1,20}))?\s*%?$/.exec(plain);
    const percent = match ? Number(`${match[1]}.${match[2] ?? 0}`) : NaN;
    return percent <= 100 ? percent : doubt('vatRate', 0);
  };

  return {
    cents,
    /** Eine Nummer oder Kennung auf einer Zeile; eine zu lange gekürzt wäre eine andere. */
    line(what: UnclearValue, value: string, max = MAX_NUMBER_CHARS): string {
      const line = value.replace(/\s+/g, ' ').trim();
      return line.length <= max && !lost(line) ? line : doubt(what, '');
    },
    /** Ein Name; mit einem verlorenen Buchstaben hieße jemand anders. */
    name: (what: UnclearValue, value: string): string => (lost(value) ? doubt(what, '') : value),
    /**
     * Dreistelliger Code nach ISO 4217. Fehlt er, gilt die eine Währung, die an den
     * Beträgen steht. Nennen auch sie keine oder verschiedene, ist die Währung unklar,
     * nicht Euro.
     */
    currency(value: string, amounts: XmlNode[]): string {
      const stated = value.trim().toUpperCase();
      const codes = stated ? [stated] : [...new Set(amounts.map(currencyAt).filter(Boolean))];
      const [code = ''] = codes;
      return codes.length === 1 && /^[A-Z]{3}$/.test(code) ? code : doubt('currency', 'EUR');
    },
    /** Steht an einem Betrag eine andere Währung als die der Rechnung, ist sie unklar. */
    sameCurrency(currency: string, amounts: (XmlNode | undefined)[]): void {
      if (amounts.some((node) => (currencyAt(node) || currency) !== currency))
        doubt('currency', null);
    },
    vatGroups(
      groups: { category: string; rate: string; net: string; vat: string }[],
    ): InboundVatGroup[] {
      if (groups.length > MAX_VAT_GROUPS) return doubt('vatRate', []);
      // Ein Steuerblock nennt Nettobetrag und Steuer (BT-116, BT-117); fehlt etwas, ist es nicht null.
      const required = (value: string) => cents(value) ?? doubt('amounts', 0);
      return groups.map((group) => {
        const vatCents = required(group.vat);
        const known = group.category.length <= 10 && !lost(group.category);
        const category = known ? group.category : doubt('vatRate', '');
        return {
          category,
          ratePercent: rate(group.rate, category, vatCents),
          netCents: required(group.net),
          vatCents,
        };
      });
    },
    /**
     * Die Rechnung ohne das, was von einem unklaren Wert abhängt: Ohne Währung
     * sagt kein Betrag etwas, und zu einem unklaren passen die anderen nicht sicher.
     */
    finish(invoice: Omit<ReadInvoice, 'unclear'>): ReadInvoice {
      if (unclear.size === 0) return invoice;
      const noAmounts = unclear.has('currency') || unclear.has('amounts');
      const empty: Amounts = {
        netCents: null,
        vatCents: null,
        grossCents: null,
        payableCents: null,
      };
      return {
        ...invoice,
        ...(noAmounts ? empty : {}),
        vatGroups: noAmounts || unclear.has('vatRate') ? [] : invoice.vatGroups,
        unclear: [...unclear],
      };
    },
  };
}

/** Die Währung an einem Betrag (`currencyID`), auch klein geschrieben; leer ohne Angabe. */
const currencyAt = (node: XmlNode | undefined): string =>
  node?.getAttribute?.('currencyID')?.trim().toUpperCase() ?? '';

/**
 * Die Steuersumme der Rechnung. Sie steht je Währung einmal; maßgeblich ist die in
 * Rechnungswährung (BT-110), nicht die in der Währung für die Steuer (BT-111, `taxCurrency`).
 */
const taxTotalOf = (
  totals: XmlNode[],
  amountOf: (total: XmlNode) => XmlNode | undefined,
  currency: string,
  taxCurrency: string,
): XmlNode | undefined => {
  const own = (total: XmlNode) => currencyAt(amountOf(total));
  return (
    totals.find((total) => own(total) === currency) ??
    totals.find((total) => !own(total)) ??
    totals.find((total) => own(total) !== taxCurrency.toUpperCase())
  );
};

/** CII-Datum im Format 102 (JJJJMMTT). */
function ciiDateOf(node: XmlNode | undefined): IsoDate | null {
  const value = text(node, 'DateTimeString');
  const match = /^(\d{4})(\d{2})(\d{2})$/.exec(value);
  const date = match ? `${match[1]}-${match[2]}-${match[3]}` : '';
  return isPlausibleDate(date) ? date : null;
}

function isoDateOf(value: string): IsoDate | null {
  const date = value.slice(0, 10);
  return isPlausibleDate(date) ? date : null;
}

/** Zahlungsarten nach UNTDID 4461, bei denen der Lieferant abbucht: 49 Lastschrift, 59 SEPA-Lastschrift. */
const DIRECT_DEBIT = new Set(['49', '59']);

/** Nur bei Lastschrift gesetzt; sonst fehlt das Feld, wie die übrigen freiwilligen Angaben. */
const debitOf = (codes: string[]): { directDebit?: true } =>
  codes.some((code) => DIRECT_DEBIT.has(code)) ? { directDebit: true } : {};

/** Lässt die freiwilligen Angaben weg, wenn sie leer sind. */
const OPTIONAL = new Set(['sellerVatId', 'sellerTaxNumber', 'buyerName', 'iban']);
const optional = <T extends object>(value: T): T =>
  Object.fromEntries(
    Object.entries(value).filter(([key, entry]) => !OPTIONAL.has(key) || entry !== ''),
  ) as T;

// ----- CII ---------------------------------------------------------------------

function readCii(root: XmlNode): ReadInvoice {
  const document = at(root, 'ExchangedDocument');
  const transaction = at(root, 'SupplyChainTradeTransaction');
  const agreement = at(transaction, 'ApplicableHeaderTradeAgreement');
  const settlement = at(transaction, 'ApplicableHeaderTradeSettlement');
  const seller = at(agreement, 'SellerTradeParty');
  const sums = at(settlement, 'SpecifiedTradeSettlementHeaderMonetarySummation');

  const registrations = children(seller, 'SpecifiedTaxRegistration').map((entry) =>
    at(entry, 'ID'),
  );
  const registration = (scheme: string) =>
    text(registrations.find((id) => id?.getAttribute?.('schemeID') === scheme));

  const values = valueReader();
  const taxes = children(settlement, 'ApplicableTradeTax');
  const amounts = [
    ...['TaxBasisTotalAmount', 'GrandTotalAmount', 'DuePayableAmount'].flatMap((name) =>
      children(sums, name),
    ),
    ...['BasisAmount', 'CalculatedAmount'].flatMap((name) =>
      taxes.flatMap((tax) => children(tax, name)),
    ),
  ];
  const taxTotals = children(sums, 'TaxTotalAmount');
  const currency = values.currency(text(settlement, 'InvoiceCurrencyCode'), [
    ...amounts,
    ...taxTotals,
  ]);
  const taxTotal = taxTotalOf(
    taxTotals,
    (total) => total,
    currency,
    text(settlement, 'TaxCurrencyCode'),
  );
  values.sameCurrency(currency, [...amounts, taxTotal]);

  const typeCode = text(document, 'TypeCode');
  const invoice = optional({
    syntax: 'cii' as const,
    typeCode,
    docType: typeCode === '381' ? ('credit' as const) : ('invoice' as const),
    number: values.line('number', text(document, 'ID')),
    issueDate: ciiDateOf(at(document, 'IssueDateTime')),
    dueDate: ciiDateOf(at(settlement, 'SpecifiedTradePaymentTerms', 'DueDateDateTime')),
    currency,
    sellerName: values.name('sellerName', text(seller, 'Name')),
    sellerVatId: values.line('sellerId', registration('VA')),
    sellerTaxNumber: values.line('sellerId', registration('FC')),
    buyerName: values.name('buyerName', text(agreement, 'BuyerTradeParty', 'Name')),
    iban: values.line(
      'iban',
      text(
        settlement,
        'SpecifiedTradeSettlementPaymentMeans',
        'PayeePartyCreditorFinancialAccount',
        'IBANID',
      ),
      MAX_IBAN_CHARS,
    ),
    ...debitOf(
      children(settlement, 'SpecifiedTradeSettlementPaymentMeans').map((means) =>
        text(means, 'TypeCode'),
      ),
    ),
    netCents: values.cents(text(sums, 'TaxBasisTotalAmount')),
    vatCents: values.cents(taxTotal?.textContent ?? ''),
    grossCents: values.cents(text(sums, 'GrandTotalAmount')),
    payableCents: values.cents(text(sums, 'DuePayableAmount')),
    vatGroups: values.vatGroups(
      taxes.map((tax) => ({
        category: text(tax, 'CategoryCode'),
        rate: text(tax, 'RateApplicablePercent'),
        net: text(tax, 'BasisAmount'),
        vat: text(tax, 'CalculatedAmount'),
      })),
    ),
  });
  return values.finish(invoice);
}

// ----- UBL ---------------------------------------------------------------------

const partyName = (party: XmlNode | undefined): string =>
  text(party, 'PartyLegalEntity', 'RegistrationName') || text(party, 'PartyName', 'Name');

function readUbl(root: XmlNode, credit: boolean): ReadInvoice {
  const supplier = at(root, 'AccountingSupplierParty', 'Party');
  const customer = at(root, 'AccountingCustomerParty', 'Party');
  const totals = at(root, 'LegalMonetaryTotal');

  // BT-31 USt-IdNr. (Steuerschema VAT) und BT-32 Steuernummer (jedes andere Schema).
  const taxIds = children(supplier, 'PartyTaxScheme').map((entry) => ({
    id: text(entry, 'CompanyID'),
    scheme: text(entry, 'TaxScheme', 'ID').toUpperCase(),
  }));

  const values = valueReader();
  const amounts = ['TaxExclusiveAmount', 'TaxInclusiveAmount', 'PayableAmount'].flatMap((name) =>
    children(totals, name),
  );
  const amountsOf = (total: XmlNode | undefined) => [
    ...children(total, 'TaxAmount'),
    ...children(total, 'TaxSubtotal').flatMap((tax) => [
      ...children(tax, 'TaxableAmount'),
      ...children(tax, 'TaxAmount'),
    ]),
  ];
  const taxTotals = children(root, 'TaxTotal');
  const currency = values.currency(text(root, 'DocumentCurrencyCode'), [
    ...amounts,
    ...taxTotals.flatMap(amountsOf),
  ]);
  const taxTotal = taxTotalOf(
    taxTotals,
    (total) => at(total, 'TaxAmount'),
    currency,
    text(root, 'TaxCurrencyCode'),
  );
  values.sameCurrency(currency, [...amounts, ...amountsOf(taxTotal)]);

  const typeCode =
    text(root, credit ? 'CreditNoteTypeCode' : 'InvoiceTypeCode') || (credit ? '381' : '380');
  const dueDate =
    isoDateOf(text(root, 'DueDate')) ?? isoDateOf(text(root, 'PaymentMeans', 'PaymentDueDate'));

  const invoice = optional({
    syntax: 'ubl' as const,
    typeCode,
    docType: credit || typeCode === '381' ? ('credit' as const) : ('invoice' as const),
    number: values.line('number', text(root, 'ID')),
    issueDate: isoDateOf(text(root, 'IssueDate')),
    dueDate,
    currency,
    sellerName: values.name('sellerName', partyName(supplier)),
    sellerVatId: values.line('sellerId', taxIds.find((entry) => entry.scheme === 'VAT')?.id ?? ''),
    sellerTaxNumber: values.line(
      'sellerId',
      taxIds.find((entry) => entry.scheme !== 'VAT')?.id ?? '',
    ),
    buyerName: values.name('buyerName', partyName(customer)),
    iban: values.line(
      'iban',
      text(root, 'PaymentMeans', 'PayeeFinancialAccount', 'ID'),
      MAX_IBAN_CHARS,
    ),
    ...debitOf(children(root, 'PaymentMeans').map((means) => text(means, 'PaymentMeansCode'))),
    netCents: values.cents(text(totals, 'TaxExclusiveAmount')),
    vatCents: values.cents(text(taxTotal, 'TaxAmount')),
    grossCents: values.cents(text(totals, 'TaxInclusiveAmount')),
    payableCents: values.cents(text(totals, 'PayableAmount')),
    vatGroups: values.vatGroups(
      children(taxTotal, 'TaxSubtotal').map((tax) => ({
        category: text(tax, 'TaxCategory', 'ID'),
        rate: text(tax, 'TaxCategory', 'Percent'),
        net: text(tax, 'TaxableAmount'),
        vat: text(tax, 'TaxAmount'),
      })),
    ),
  });
  return values.finish(invoice);
}

// ----- Einstieg ----------------------------------------------------------------

/** Anfang einer eingebetteten Anlage (UBL `EmbeddedDocumentBinaryObject`, CII `AttachmentBinaryObject`). */
const ATTACHMENT =
  /<(?:[\w.-]+:)?(?:EmbeddedDocumentBinaryObject|AttachmentBinaryObject)(?=[\s/>])/g;

/**
 * Inhalt eingebetteter Anlagen, leer gemacht. Zum Lesen braucht es sie nicht,
 * und eine Rechnung mit Stundennachweis als Base64 ist schnell größer als 5 MB.
 * Ein Lauf über den Text, ohne Stapel: Der Starttag reicht bis zum „>" außerhalb
 * von Anführungszeichen und enthält kein „<"; der Inhalt reicht bis zum
 * nächsten „<", und das muss ein schließendes Tag sein.
 */
function stripAttachments(xml: string): string {
  const parts: string[] = [];
  let copied = 0;
  const start = new RegExp(ATTACHMENT.source, 'g');
  for (let match = start.exec(xml); match; match = start.exec(xml)) {
    let at = start.lastIndex;
    let quote = '';
    for (; at < xml.length; at += 1) {
      const char = xml[at];
      if (char === '<') break;
      if (quote) {
        if (char === quote) quote = '';
      } else if (char === '"' || char === "'") {
        quote = char;
      } else if (char === '>') {
        break;
      }
    }
    if (xml[at] !== '>') {
      start.lastIndex = at;
      continue;
    }
    const content = xml.indexOf('<', at + 1);
    if (content < 0 || xml[content + 1] !== '/') {
      start.lastIndex = at + 1;
      continue;
    }
    parts.push(xml.slice(copied, at + 1));
    copied = content;
    start.lastIndex = content;
  }
  parts.push(xml.slice(copied));
  return parts.join('');
}

/** Größte XML, aus der vor dem Lesen die Anlagen entfernt werden: so groß wie eine eingehende Datei. */
export const MAX_RAW_XML_BYTES = MAX_INBOUND_FILE_BYTES;

/** Eine große XML ohne den Inhalt eingebetteter Anlagen; `null`, wenn sie auch dafür zu groß ist. */
function withoutAttachments(xml: string): string | null {
  if (xml.length > MAX_RAW_XML_BYTES) return null;
  return xml.length > MAX_XML_BYTES ? stripAttachments(xml) : xml;
}

const EINVOICE_ROOTS = [CII_ROOT, UBL_INVOICE, UBL_CREDIT];

/**
 * Ob eine XML eine CII- oder UBL-Rechnung zu sein scheint, die nur zu groß zum
 * Lesen ist: auch ohne ihre Anlagen größer als MAX_XML_BYTES, oder mit mehr
 * Elementen (bzw. Attributen insgesamt), als gelesen werden. Zu tief oder
 * kaputt zählt nicht dazu. Für die Meldung an die Nutzerin; gelesen wird dabei
 * nichts.
 */
export function eInvoiceTooLarge(xml: string): boolean {
  // Der Namensraum der Wurzel steht am Anfang.
  const head = xml.slice(0, 4096);
  if (!EINVOICE_ROOTS.some((namespace) => head.includes(namespace))) return false;
  const lean = withoutAttachments(xml);
  if (lean === null || lean.length > MAX_XML_BYTES) return true;
  return !xmlWithinLimits(lean) && xmlWithinLimits(lean, { elements: Number.POSITIVE_INFINITY });
}

/** Liest eine E-Rechnung. `null`, wenn der Text keine CII- oder UBL-Rechnung ist. */
export function readEInvoiceXml(xml: string): ReadInvoice | null {
  if (xml.length === 0) return null;
  const lean = withoutAttachments(xml);
  if (lean === null || lean.length > MAX_XML_BYTES) return null;
  if (/<!DOCTYPE|<!ENTITY/i.test(lean)) return null;
  if (!xmlWithinLimits(lean)) return null;
  let root: XmlNode;
  try {
    root = create(lean).root().node as unknown as XmlNode;
  } catch {
    return null;
  }
  const invoice =
    root.localName === 'CrossIndustryInvoice' && root.namespaceURI === CII_ROOT
      ? readCii(root)
      : root.localName === 'Invoice' && root.namespaceURI === UBL_INVOICE
        ? readUbl(root, false)
        : root.localName === 'CreditNote' && root.namespaceURI === UBL_CREDIT
          ? readUbl(root, true)
          : null;
  // Ohne Rechnungsnummer und ohne Aussteller ist es keine brauchbare Rechnung; ist eines
  // davon nur nicht eindeutig, steht es da.
  if (!invoice) return null;
  const named = (['number', 'sellerName'] as const).some(
    (what) => invoice[what] !== '' || invoice.unclear?.includes(what),
  );
  return named ? invoice : null;
}

/**
 * XML-Bytes in Text: UTF-16, wenn die Bytes es zeigen, sonst nach der Angabe in der
 * XML-Deklaration. Ohne Angabe und bei einer unbekannten gilt UTF-8; ein Byte, das
 * dazu nicht passt, wird das Ersatzzeichen, und `readEInvoiceXml` lässt eine Angabe
 * damit leer (`unclear`), statt den Buchstaben zu raten.
 */
export function decodeXml(bytes: Uint8Array): string {
  return new TextDecoder(utf16Of(bytes) ?? declaredEncoding(bytes) ?? 'utf-8').decode(bytes);
}
