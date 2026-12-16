// =============================================================================
// Kontoauszug: die Buchungen vom Bankkonto lesen und Belegen zuordnen.
//
// Die Nutzerin wirft den Auszug hinein wie einen Beleg. taxone liest die
// Buchungen, ordnet zu, was eindeutig ist, und fragt zum Rest je Buchung eine
// Frage (./bank-service.ts). Der Tag der Buchung wird zum Zahlungstag.
//
// Gelesen werden:
//   CSV  – die Umsatzliste aus dem Online-Banking. Jede Bank nennt ihre Spalten
//          anders; gefunden werden sie über ihre Überschrift.
//   CAMT – ISO 20022 camt.052, camt.053 und camt.054 (XML).
//
// Die Datei kommt von außen. Deshalb: Größe und Zeilenzahl begrenzt, bei CAMT
// auch Tiefe und Zahl der Elemente, keine DOCTYPE- oder ENTITY-Deklaration,
// kein Nachladen. Was sich nicht lesen lässt, wird ausgelassen und gezählt,
// nie geraten.
//
// Fachregel TX1-BNK-001 (docs/fachregeln.md).
// =============================================================================

import { create } from 'xmlbuilder2';
import { isIsoDate, type IsoDate } from './dates';
import { xmlWithinLimits } from './einvoice/read';
import type { Cents } from './money';

export const MAX_STATEMENT_BYTES = 5 * 1024 * 1024;
export const MAX_STATEMENT_LINES = 5000;

/** Eine gelesene Zeile des Auszugs. */
export interface BankLine {
  bookingDate: IsoDate;
  valueDate?: IsoDate;
  /** Mit Vorzeichen: positiv ist ein Geldeingang, negativ eine Abbuchung. */
  amountCents: Cents;
  /** Wer gezahlt hat oder an wen gezahlt wurde; leer, wenn der Auszug es nicht nennt. */
  counterparty: string;
  counterpartyIban?: string;
  purpose: string;
  /**
   * Die Bank hat eine frühere Buchung zurückgebucht (CAMT: RvslInd). Das
   * Vorzeichen ist das der Rückbuchung: Ein zurückgerufener Geldeingang ist eine
   * Abbuchung.
   */
  reversal?: true;
}

export interface BankStatementRead {
  format: 'csv' | 'camt';
  lines: BankLine[];
  /** Zeilen, die taxone nicht übernimmt: unlesbar, fremde Währung, nur vorgemerkt. */
  skipped: number;
}

/**
 * Ein Kontoauszug, den taxone erkennt, aber nicht übernimmt: größer als
 * `MAX_STATEMENT_BYTES` (`bytes`) oder mit mehr als `MAX_STATEMENT_LINES`
 * Buchungen (`lines`). Er ist kein Beleg und gehört nicht auf den Stapel.
 */
export interface BankStatementRefusal {
  refused: 'bytes' | 'lines';
}

/**
 * Was mit einer Buchung geschehen ist.
 * - `invoice`, `inbound`: Sie gehört zu einer eigenen Rechnung oder einem Beleg.
 *   `paid` sagt, ob erst diese Zuordnung die Zahlung vermerkt hat.
 * - `private`: Sie gehört nicht zum Betrieb.
 * - `advisor`: Die Nutzerin hat die betreuende Stelle gefragt.
 * - `reversed`: Die Bank hat zurückgebucht. Gilt für die Rückbuchung und die
 *   Buchung, die sie zurückbucht. `refId` ist die andere Buchung des Paars,
 *   leer, wenn taxone sie nicht kennt.
 */
export type BankResolution =
  | { kind: 'invoice' | 'inbound'; refId: string; by: 'auto' | 'user'; at: string; paid: boolean }
  | { kind: 'private'; at: string }
  | { kind: 'advisor'; at: string; questionId: string }
  | { kind: 'reversed'; at: string; refId: string };

/** Eine Buchung vom Konto. Was die Bank gemeldet hat, ändert sich nicht mehr. */
export interface BankTransaction extends BankLine {
  id: string;
  /** Erkennt dieselbe Buchung wieder, wenn ein Auszug zweimal hereinkommt. */
  fingerprint: string;
  importedAt: string;
  resolution?: BankResolution;
  /** Belege, zu denen die Buchung nicht gehört: Die Nutzerin hat den Vorschlag abgelehnt. */
  declined?: string[];
  /**
   * Wann taxone die Zuordnung zu einer Rechnung oder einem Beleg zuletzt gelöst
   * hat: von Hand oder weil die Zahlung dort zurückgenommen ist. Ein Nein zu
   * einem Vorschlag setzt es nicht. Spricht dafür, dass eine Rückbuchung diese
   * Buchung zurückbucht; von mehreren gelösten die zuerst gelöste, eine mit
   * zurückgenommener Zahlung vor einer bloß gelösten.
   */
  releasedAt?: string;
  /**
   * Nur mit `releasedAt`: `auto`, wenn dabei die Zahlung zurückgenommen ist: am
   * Beleg („Doch noch nicht bezahlt") oder mit „Lösen" einer Zuordnung, die die
   * Zahlung vermerkt hat, solange eine Rückbuchung über den Betrag ihr
   * Gegenstück noch sucht oder schon diese Buchung hat (`hinted`; der Hinweis
   * dazu steht in beiden Fällen), gleich wer zugeordnet hat.
   * `user`, wenn die Nutzerin sonst gelöst hat, etwa zum Umhängen. Fehlt es,
   * zählt es wie `auto`.
   */
  releasedBy?: 'auto' | 'user';
}

// ----- Text und Zahlen -----------------------------------------------------------

const squeeze = (text: string) => text.replace(/\s+/g, ' ').trim();

function decodeText(bytes: Uint8Array): string {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes);
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes);
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    // Viele Banken liefern die Umsatzliste noch in der Windows-Kodierung.
    return new TextDecoder('windows-1252').decode(bytes);
  }
}

/** „12.11.2026", „12.11.26", „2026-11-12" oder „12/11/2026". */
export function bankDateOf(value: string): IsoDate | null {
  const text = value.trim();
  let match = /^(\d{1,2})[./](\d{1,2})[./](\d{4}|\d{2})$/.exec(text);
  if (match) {
    const year = match[3]!.length === 2 ? `20${match[3]}` : match[3]!;
    const date = `${year}-${match[2]!.padStart(2, '0')}-${match[1]!.padStart(2, '0')}`;
    return isIsoDate(date) ? date : null;
  }
  match = /^(\d{4})-(\d{2})-(\d{2})/.exec(text);
  if (match) {
    const date = `${match[1]}-${match[2]}-${match[3]}`;
    return isIsoDate(date) ? date : null;
  }
  return null;
}

/**
 * Betrag in Cent, ohne Umweg über Gleitkomma: „1.234,56", „-12,34", „12,34-",
 * „1234.56", auch mit „€" oder „EUR". `null`, wenn es kein Betrag ist.
 */
export function bankAmountOf(value: string): Cents | null {
  let text = value.replace(/[\s ']/g, '').replace(/€|EUR/gi, '');
  if (!text) return null;
  let negative = false;
  if (/[-+]$/.test(text)) {
    negative = text.endsWith('-');
    text = text.slice(0, -1);
  } else if (/^[-+]/.test(text)) {
    negative = text.startsWith('-');
    text = text.slice(1);
  }
  if (text.includes(',')) text = text.replace(/\./g, '').replace(',', '.');
  else if (/^\d{1,3}(\.\d{3})+$/.test(text)) text = text.replace(/\./g, '');
  const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(text);
  if (!match) return null;
  const cents = Number(match[1]) * 100 + Number((match[2] ?? '').padEnd(2, '0'));
  if (!Number.isSafeInteger(cents)) return null;
  return negative ? -cents : cents;
}

/**
 * Betrag aus einer CAMT-Datei in Cent: Punkt als Dezimalzeichen, bis zu fünf
 * Nachkommastellen, ohne Tausendertrenner und ohne Minus (die Richtung steht in
 * CdtDbtInd). „12.500" sind 12,50 €. Stellen nach der zweiten nimmt taxone nur,
 * wenn sie 0 sind; sonst `null`.
 */
function camtAmountOf(value: string): Cents | null {
  const match = /^\+?(\d+)(?:\.(\d{1,5}))?$/.exec(value.trim());
  if (!match) return null;
  const fraction = match[2] ?? '';
  if (/[1-9]/.test(fraction.slice(2))) return null;
  const cents = Number(match[1]) * 100 + Number(fraction.slice(0, 2).padEnd(2, '0'));
  return Number.isSafeInteger(cents) ? cents : null;
}

// ----- CSV -----------------------------------------------------------------------

function splitCsv(text: string, delimiter: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index]!;
    if (quoted) {
      if (char !== '"') cell += char;
      else if (text[index + 1] === '"') {
        cell += '"';
        index += 1;
      } else quoted = false;
    } else if (char === '"' && cell === '') {
      quoted = true;
    } else if (char === delimiter) {
      row.push(cell);
      cell = '';
    } else if (char === '\n' || char === '\r') {
      if (char === '\r' && text[index + 1] === '\n') index += 1;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else cell += char;
  }
  if (cell !== '' || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }
  return rows;
}

/** Überschrift einer Spalte ohne Umlaute, Leerzeichen und Zeichen: „Betrag (€)" wird „betrag". */
const headKey = (text: string) =>
  text
    .toLowerCase()
    .replace(/ä/g, 'ae')
    .replace(/ö/g, 'oe')
    .replace(/ü/g, 'ue')
    .replace(/ß/g, 'ss')
    .replace(/[^a-z0-9]/g, '');

type Role =
  | 'booking'
  | 'value'
  | 'amount'
  | 'debit'
  | 'credit'
  | 'sign'
  | 'party'
  | 'payer'
  | 'payee'
  | 'iban'
  | 'purpose'
  | 'text'
  | 'currency'
  | 'status';

/** Wofür eine Spalte steht. Angaben zum eigenen Konto und Salden zählen nicht. */
function roleOf(head: string): Role | null {
  const key = headKey(head);
  if (!key || key.includes('auftragskonto') || key.includes('saldo') || key.includes('bic'))
    return null;
  if (['buchungstag', 'buchungsdatum', 'buchung', 'datum', 'buchungstagdatum'].includes(key))
    return 'booking';
  if (key.startsWith('valuta') || key.startsWith('wertstellung') || key === 'wert') return 'value';
  if (/^(betrag|umsatz)(in)?(eur|euro)?$/.test(key)) return 'amount';
  if (key === 'soll') return 'debit';
  if (key === 'haben') return 'credit';
  if (['sollhaben', 'sh', 'sollhabenkennzeichen'].includes(key)) return 'sign';
  if (key.includes('iban') || key === 'kontonummer') return 'iban';
  // Getrennte Spalten „Auftraggeber" und „Empfänger": Welche die Gegenseite nennt, hängt an der Richtung.
  if (
    key.startsWith('zahlungspflichtige') ||
    ['auftraggeber', 'auftraggebername', 'nameauftraggeber'].includes(key)
  ) {
    return 'payer';
  }
  if (
    key.startsWith('zahlungsempfaenger') ||
    ['empfaenger', 'empfaengername', 'nameempfaenger'].includes(key)
  ) {
    return 'payee';
  }
  // „Auftraggeber/Empfänger" und ähnliche Spalten nennen immer die Gegenseite.
  if (
    key.includes('beguenstigter') ||
    key.includes('zahlungsbeteiligter') ||
    key.includes('auftraggeber') ||
    ['name', 'gegenkontoinhaber'].includes(key)
  ) {
    return 'party';
  }
  if (key.startsWith('verwendungszweck')) return 'purpose';
  if (['buchungstext', 'vorgang', 'umsatzart'].includes(key)) return 'text';
  if (key.startsWith('waehrung')) return 'currency';
  // Manche Banken nennen die Spalte „Info" („Umsatz gebucht", „Umsatz vorgemerkt").
  if (['status', 'info', 'umsatzstatus', 'buchungsstatus'].includes(key)) return 'status';
  return null;
}

const CSV_DELIMITERS = [';', '\t', ','] as const;

/** Die Zeile mit den Überschriften der Umsatzliste; -1, wenn es keine gibt. */
function headerRow(rows: readonly string[][]): number {
  // Vor der Tabelle stehen oft ein paar Zeilen zu Konto und Zeitraum.
  return rows.slice(0, 40).findIndex((row) => {
    const roles = row.map(roleOf);
    // Datum und Betrag hat jede Liste; erst mit Zweck oder Gegenseite ist es ein Auszug.
    return (
      roles.includes('booking') &&
      (roles.includes('amount') || (roles.includes('debit') && roles.includes('credit'))) &&
      roles.some(
        (role) =>
          role === 'purpose' ||
          role === 'text' ||
          role === 'party' ||
          role === 'payer' ||
          role === 'payee',
      )
    );
  });
}

/**
 * Der eigene Name bei getrennten Spalten für Auftraggeber und Empfänger. Gezählt
 * werden nur Zeilen mit zwei verschiedenen Namen: Einer davon ist der eigene,
 * und er steht in fast jeder solchen Zeile, öfter als jeder andere. Eine Zeile
 * mit nur einem Namen sagt nichts darüber; eine Gegenseite, die in einem
 * gefilterten Auszug überwiegt, gilt so nicht als eigener Name. Leer, wenn es
 * keinen eindeutigen gibt, etwa bei nur einer solchen Zeile.
 */
function ownNameOf(names: readonly (readonly [string, string])[]): string {
  const counts = new Map<string, number>();
  let rows = 0;
  for (const [payer, payee] of names) {
    const pair = [payer.toLowerCase(), payee.toLowerCase()] as const;
    if (!pair[0] || !pair[1] || pair[0] === pair[1]) continue;
    rows += 1;
    for (const name of pair) counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  const [top, next] = [...counts].sort(([, a], [, b]) => b - a);
  if (!top || top[1] < 2 || top[1] < rows * 0.8 || next?.[1] === top[1]) return '';
  return top[0];
}

/**
 * Die Gegenseite aus getrennten Spalten für Auftraggeber und Empfänger. Steht
 * nur ein Name da, gilt er, auch wenn es der eigene sein mag: So hängt die
 * Gegenseite einer Zeile nicht an den anderen Zeilen des Auszugs, und ein
 * längerer Auszug desselben Zeitraums erkennt die Buchung wieder. Stehen zwei
 * da, zählt bei einem Eingang der Auftraggeber, bei einer Abbuchung der
 * Empfänger, nie der eigene Name.
 */
function counterpartyOf(amount: Cents, payer: string, payee: string, own: string): string {
  if (!payer || !payee) return payer || payee;
  const order = amount > 0 ? [payer, payee] : [payee, payer];
  return order.find((name) => name.toLowerCase() !== own) ?? order[0]!;
}

function readCsv(text: string): BankStatementRead | BankStatementRefusal | null {
  for (const delimiter of CSV_DELIMITERS) {
    const rows = splitCsv(text, delimiter);
    const top = headerRow(rows);
    if (top < 0) continue;

    const roles = rows[top]!.map(roleOf);
    const cells = (row: string[], role: Role) =>
      roles.flatMap((entry, index) => (entry === role ? [squeeze(row[index] ?? '')] : []));
    const first = (row: string[], role: Role) =>
      cells(row, role).find((value) => value !== '') ?? '';
    // Manche Banken füllen Auftraggeber und Empfänger beide, eine der Spalten mit
    // dem eigenen Namen. Er ist nie die Gegenseite (`ownNameOf`).
    const own =
      roles.includes('payer') && roles.includes('payee')
        ? ownNameOf(
            rows
              .slice(top + 1)
              .map((row): [string, string] => [first(row, 'payer'), first(row, 'payee')]),
          )
        : '';

    const lines: BankLine[] = [];
    let skipped = 0;
    for (const row of rows.slice(top + 1)) {
      if (row.every((cell) => cell.trim() === '')) continue;
      const bookingDate = bankDateOf(first(row, 'booking'));
      let amount = bankAmountOf(first(row, 'amount'));
      if (amount === null && roles.includes('debit')) {
        const debit = bankAmountOf(first(row, 'debit'));
        const credit = bankAmountOf(first(row, 'credit'));
        if (debit !== null || credit !== null)
          amount = Math.abs(credit ?? 0) - Math.abs(debit ?? 0);
      }
      // „S" und „H" stehen bei manchen Banken neben einem Betrag ohne Vorzeichen.
      const sign = first(row, 'sign').toUpperCase();
      if (amount !== null && sign === 'S') amount = -Math.abs(amount);
      const foreign = cells(row, 'currency').some(
        (value) => value !== '' && value.toUpperCase() !== 'EUR',
      );
      // Vorgemerkte Umsätze sind noch nicht gebucht.
      const pending = /vorgemerkt|pending/i.test(first(row, 'status'));
      if (!bookingDate || amount === null || amount === 0 || foreign || pending) {
        skipped += 1;
        continue;
      }
      const valueDate = bankDateOf(first(row, 'value'));
      // Manche Banken führen Zahler und Empfänger in zwei Spalten (`counterpartyOf`).
      const counterparty =
        first(row, 'party') ||
        counterpartyOf(amount, first(row, 'payer'), first(row, 'payee'), own);
      const iban = first(row, 'iban').replace(/\s/g, '').toUpperCase();
      lines.push({
        bookingDate,
        ...(valueDate ? { valueDate } : {}),
        amountCents: amount,
        counterparty,
        ...(/^[A-Z]{2}\d{2}[A-Z0-9]{10,30}$/.test(iban) ? { counterpartyIban: iban } : {}),
        purpose: cells(row, 'purpose').filter(Boolean).join(' ') || first(row, 'text'),
      });
      if (lines.length > MAX_STATEMENT_LINES) return { refused: 'lines' };
    }
    return { format: 'csv', lines, skipped };
  }
  return null;
}

// ----- CAMT ----------------------------------------------------------------------

interface XmlNode {
  nodeType: number;
  localName?: string | null;
  namespaceURI?: string | null;
  textContent: string | null;
  firstChild: XmlNode | null;
  nextSibling: XmlNode | null;
  getAttribute?(name: string): string | null;
}

function children(parent: XmlNode | undefined, name: string): XmlNode[] {
  if (!parent) return [];
  const result: XmlNode[] = [];
  // Über die Geschwister, nicht über childNodes[i]: Der Zugriff per Index kostet
  // im DOM von xmlbuilder2 je Kind einen Lauf vom Anfang.
  for (let node = parent.firstChild; node; node = node.nextSibling) {
    if (node.nodeType === 1 && node.localName === name) result.push(node);
  }
  return result;
}

function at(parent: XmlNode | undefined, ...path: string[]): XmlNode | undefined {
  let node = parent;
  for (const name of path) node = children(node, name)[0];
  return node;
}

const textOf = (parent: XmlNode | undefined, ...path: string[]) =>
  squeeze(at(parent, ...path)?.textContent ?? '');

/**
 * Die Einzelumsätze einer Sammelbuchung mit Betrag und Vorzeichen. `null`, wenn
 * einer sich nicht sicher lesen lässt. Der Betrag steht je nach Fassung direkt am
 * Posten oder unter AmtDtls/TxAmt; der beauftragte Betrag (InstdAmt) zählt nicht.
 */
function partsOf(
  items: readonly XmlNode[],
  direction: string,
): { node: XmlNode; cents: Cents }[] | null {
  const parts: { node: XmlNode; cents: Cents }[] = [];
  for (const item of items) {
    const amountNode = at(item, 'Amt') ?? at(item, 'AmtDtls', 'TxAmt', 'Amt');
    const cents = camtAmountOf(amountNode?.textContent ?? '');
    const currency = amountNode?.getAttribute?.('Ccy') ?? 'EUR';
    const side = textOf(item, 'CdtDbtInd') || direction;
    if (cents === null || cents === 0 || currency !== 'EUR' || !['CRDT', 'DBIT'].includes(side))
      return null;
    parts.push({ node: item, cents: side === 'CRDT' ? cents : -cents });
  }
  return parts;
}

/**
 * Höchstzahl der Elemente eines CAMT-Auszugs. Auch dicht geschrieben hat ein
 * Auszug von 5 MB keine 300.000; die allgemeine Grenze für fremde XML (160.000)
 * wiese einen langen, echten Auszug ab, statt ihn zu lesen.
 */
const MAX_CAMT_ELEMENTS = 300_000;

function readCamt(xml: string): BankStatementRead | BankStatementRefusal | null {
  if (/<!DOCTYPE|<!ENTITY/i.test(xml)) return null;
  // Tief verschachtelt oder mit sehr vielen Elementen: Das Einlesen dauerte
  // Minuten. Ein echter Auszug bleibt darunter.
  if (!xmlWithinLimits(xml, { elements: MAX_CAMT_ELEMENTS })) return null;
  let root: XmlNode;
  try {
    root = create(xml).root().node as unknown as XmlNode;
  } catch {
    return null;
  }
  if (root.localName !== 'Document' || !/camt\.05[234]/.test(root.namespaceURI ?? '')) return null;
  const statements = [
    ...children(at(root, 'BkToCstmrStmt'), 'Stmt'),
    ...children(at(root, 'BkToCstmrAcctRpt'), 'Rpt'),
    ...children(at(root, 'BkToCstmrDbtCdtNtfctn'), 'Ntfctn'),
  ];
  const lines: BankLine[] = [];
  let skipped = 0;
  for (const statement of statements) {
    const own = textOf(statement, 'Acct', 'Id', 'IBAN').replace(/\s/g, '').toUpperCase();
    for (const entry of children(statement, 'Ntry')) {
      const amountNode = at(entry, 'Amt');
      const value = camtAmountOf(amountNode?.textContent ?? '');
      const currency = amountNode?.getAttribute?.('Ccy') ?? 'EUR';
      const bookingDate = bankDateOf(
        textOf(entry, 'BookgDt', 'Dt') || textOf(entry, 'BookgDt', 'DtTm'),
      );
      const direction = textOf(entry, 'CdtDbtInd');
      // Vorgemerkte Umsätze sind noch nicht gebucht.
      const pending = textOf(entry, 'Sts') === 'PDNG';
      if (
        value === null ||
        value === 0 ||
        !bookingDate ||
        currency !== 'EUR' ||
        pending ||
        !['CRDT', 'DBIT'].includes(direction)
      ) {
        skipped += 1;
        continue;
      }
      // CdtDbtInd nennt schon die Richtung der Buchung selbst, auch bei einer
      // Rückbuchung: Ein zurückgerufener Geldeingang steht als DBIT da.
      const amountCents = direction === 'CRDT' ? value : -value;
      const reversal = textOf(entry, 'RvslInd') === 'true';
      const valueDate = bankDateOf(textOf(entry, 'ValDt', 'Dt') || textOf(entry, 'ValDt', 'DtTm'));
      const base = {
        bookingDate,
        ...(valueDate ? { valueDate } : {}),
      };
      const flag = reversal ? { reversal: true as const } : {};

      /** Gegenseite und Verwendungszweck aus einem Einzelumsatz (TxDtls). */
      const describe = (details: XmlNode | undefined, incoming: boolean) => {
        const parties = at(details, 'RltdPties');
        const partyOf = (side: 'Dbtr' | 'Cdtr') => ({
          // Je nach Fassung steht der Name direkt an der Partei oder eine Ebene tiefer.
          name: textOf(parties, side, 'Nm') || textOf(parties, side, 'Pty', 'Nm'),
          iban: textOf(parties, `${side}Acct`, 'Id', 'IBAN').replace(/\s/g, '').toUpperCase(),
        });
        const usual = partyOf(incoming ? 'Dbtr' : 'Cdtr');
        // Eine Rückbuchung nennt oft noch die Parteien der ursprünglichen Buchung,
        // die Gegenseite steht dann auf der anderen Seite. Das eigene Konto ist nie die Gegenseite.
        const party = reversal
          ? ([partyOf(incoming ? 'Cdtr' : 'Dbtr'), usual].find(
              (candidate) => (candidate.name || candidate.iban) && !(own && candidate.iban === own),
            ) ?? { name: '', iban: '' })
          : usual;
        const purpose = children(at(details, 'RmtInf'), 'Ustrd')
          .map((node) => squeeze(node.textContent ?? ''))
          .filter(Boolean);
        const reference = textOf(details, 'Refs', 'EndToEndId');
        if (reference && reference !== 'NOTPROVIDED' && !purpose.join(' ').includes(reference)) {
          purpose.push(reference);
        }
        return {
          counterparty: party.name,
          ...(party.iban ? { counterpartyIban: party.iban } : {}),
          purpose:
            purpose.join(' ') || textOf(details, 'AddtlTxInf') || textOf(entry, 'AddtlNtryInf'),
        };
      };

      // Eine Sammelbuchung trägt mehrere Einzelumsätze. Jeder wird eine eigene
      // Buchung, wenn sie zusammen genau den Betrag der Sammelbuchung ergeben.
      const items = children(entry, 'NtryDtls').flatMap((block) => children(block, 'TxDtls'));
      if (items.length > 1) {
        const parts = partsOf(items, direction);
        if (parts && parts.reduce((sum, part) => sum + part.cents, 0) === amountCents) {
          for (const part of parts) {
            lines.push({
              ...base,
              amountCents: part.cents,
              ...describe(part.node, part.cents > 0),
              ...flag,
            });
            if (lines.length > MAX_STATEMENT_LINES) return { refused: 'lines' };
          }
        } else {
          // Nicht sicher aufzuteilen: eine Buchung ohne Gegenseite statt eines geratenen Postens.
          lines.push({
            ...base,
            amountCents,
            counterparty: '',
            purpose: textOf(entry, 'AddtlNtryInf') || `Sammelbuchung mit ${items.length} Posten`,
            ...flag,
          });
        }
      } else {
        lines.push({ ...base, amountCents, ...describe(items[0], amountCents > 0), ...flag });
      }
      if (lines.length > MAX_STATEMENT_LINES) return { refused: 'lines' };
    }
  }
  return { format: 'camt', lines, skipped };
}

/** So viel vom Anfang einer zu großen Datei sieht taxone an, um sie als Auszug zu erkennen. */
const HEAD_BYTES = 64 * 1024;

/** Sieht der Anfang nach einem Auszug aus: CAMT-Namensraum oder die Überschriften einer Umsatzliste? */
function looksLikeStatement(head: Uint8Array): boolean {
  // Nur bis zum letzten Zeilenende: So schneidet der Ausschnitt kein Zeichen entzwei.
  const end = head.lastIndexOf(0x0a);
  const text = decodeText(end > 0 ? head.subarray(0, end + 1) : head);
  if (text.includes('\u0000')) return false;
  if (/^\s*</.test(text))
    return !/<!DOCTYPE|<!ENTITY/i.test(text) && /camt\.05[234]/.test(text.slice(0, 4096));
  return CSV_DELIMITERS.some((delimiter) => headerRow(splitCsv(text, delimiter)) >= 0);
}

/** PDF und Bilder sind nie eine Umsatzliste. */
function pdfOrImage(bytes: Uint8Array): boolean {
  const head = String.fromCharCode(...bytes.subarray(0, 12));
  return (
    head.includes('%PDF') ||
    head.startsWith('ÿØÿ') ||
    head.startsWith('\u0089PNG') ||
    head.startsWith('RIFF')
  );
}

/**
 * Sieht die Datei nach einem Kontoauszug aus? Nur ihr Anfang zählt, wie bei
 * einem zu großen Auszug; gelesen wird nichts. Für den Hinweis an einem Anhang
 * einer E-Mail, den taxone ohnehin nicht übernimmt (TX1-EIN-008).
 */
export function looksLikeBankStatement(bytes: Uint8Array): boolean {
  return (
    bytes.length >= 20 && !pdfOrImage(bytes) && looksLikeStatement(bytes.subarray(0, HEAD_BYTES))
  );
}

/**
 * Liest einen Kontoauszug. `null`, wenn die Datei keiner ist: Dann ist sie
 * vielleicht ein Beleg und geht ihren üblichen Weg. Ein Auszug über den Grenzen
 * kommt als `{ refused }` zurück. Über 5 MB sieht taxone nur den Anfang an:
 * Ein großes Foto oder PDF bleibt so ein Beleg.
 */
export function inspectBankStatement(
  bytes: Uint8Array,
): BankStatementRead | BankStatementRefusal | null {
  if (bytes.length < 20 || pdfOrImage(bytes)) return null;
  if (bytes.length > MAX_STATEMENT_BYTES) {
    return looksLikeStatement(bytes.subarray(0, HEAD_BYTES)) ? { refused: 'bytes' } : null;
  }
  const text = decodeText(bytes);
  if (text.includes('\u0000')) return null;
  return /^\s*</.test(text) ? readCamt(text) : readCsv(text);
}

/**
 * Liest einen Kontoauszug. `null`, wenn die Datei keiner ist oder über den
 * Grenzen liegt; den Unterschied nennt `inspectBankStatement`.
 */
export function readBankStatement(bytes: Uint8Array): BankStatementRead | null {
  const read = inspectBankStatement(bytes);
  return read && 'lines' in read ? read : null;
}

// ----- Zuordnen ------------------------------------------------------------------

const compact = (text: string) => text.toUpperCase().replace(/[^A-Z0-9]/g, '');

/**
 * Steht die Rechnungsnummer im Verwendungszweck? Trennzeichen spielen keine
 * Rolle. Eine reine Ziffernfolge muss für sich stehen, damit „1234" nicht in
 * einer Kontonummer gefunden wird. Zwischen ihren Ziffernblöcken darf im Zweck
 * ein Bindestrich, Schrägstrich, Punkt oder Leerzeichen stehen oder nichts:
 * „2026-5512" passt zu „2026/5512" und „20265512", „12-34" aber nicht zum Betrag „12,34".
 */
export function mentionsNumber(purpose: string, number: string): boolean {
  return numberFinder(number)?.(purposeKey(purpose)) ?? false;
}

/** Ein Verwendungszweck, einmal aufbereitet für viele Rechnungsnummern (`numberFinder`). */
export interface PurposeKey {
  text: string;
  /** Nur Großbuchstaben und Ziffern. */
  compact: string;
}

export const purposeKey = (text: string): PurposeKey => ({ text, compact: compact(text) });

/**
 * `mentionsNumber` für viele Verwendungszwecke: Die Nummer wird einmal
 * aufbereitet, der Zweck einmal mit `purposeKey`. `null`, wenn die Nummer zu
 * kurz ist, um zu zählen.
 */
export function numberFinder(number: string): ((purpose: PurposeKey) => boolean) | null {
  const wanted = compact(number);
  if (wanted.length < 4) return null;
  if (/^\d+$/.test(wanted)) {
    // Nur Ziffern: Die Blöcke sind reine Ziffernfolgen und brauchen keine Maskierung.
    const blocks = number.split(/[^0-9A-Za-z]+/).filter(Boolean);
    const pattern = new RegExp(`(?<!\\d)${blocks.join('[-/. ]?')}(?!\\d)`);
    return (purpose) => pattern.test(purpose.text);
  }
  return (purpose) => purpose.compact.includes(wanted);
}

const FILLER = new Set([
  'gmbh',
  'mbh',
  'ohg',
  'gbr',
  'und',
  'der',
  'die',
  'das',
  'familie',
  'herr',
  'frau',
  'firma',
  'inhaber',
  'haftungsbeschraenkt',
  'gesellschaft',
  'verein',
  'stadt',
  'gemeinde',
  'landkreis',
]);

function nameWords(name: string): string[] {
  return name
    .toLowerCase()
    .replace(/ä/g, 'ae')
    .replace(/ö/g, 'oe')
    .replace(/ü/g, 'ue')
    .replace(/ß/g, 'ss')
    .replace(/ı/g, 'i')
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .split(/[^a-z0-9]+/)
    .filter((word) => word.length >= 4 && !FILLER.has(word));
}

/** Passen zwei Namen zusammen? Es genügt ein gemeinsames Wort, das kein Füllwort ist. */
export function namesMatch(a: string, b: string): boolean {
  const words = new Set(nameWords(a));
  return nameWords(b).some((word) => words.has(word));
}

/** Eine Bankverbindung zum Vergleichen: ohne Leerzeichen, in Großbuchstaben. */
export const ibanKey = (iban: string | undefined) => (iban ?? '').replace(/\s/g, '').toUpperCase();

export const sameIban = (a: string | undefined, b: string | undefined) =>
  !!a && !!b && ibanKey(a) === ibanKey(b);
