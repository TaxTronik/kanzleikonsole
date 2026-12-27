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
import { dayInGermany, isIsoDate, type IsoDate } from './dates';
import { xmlWithinLimits } from './einvoice/read';
import { declaredEncoding, plainText, singleByteEncoding, utf16Of } from './encoding';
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
  /** Das eigene Konto, wenn der Auszug seine IBAN nennt. */
  accountIban?: string;
  /**
   * Die Kennung, die die Bank der Buchung gegeben hat (CAMT: AcctSvcrRef). Zwei
   * gleich aussehende Buchungen mit verschiedenen Kennungen sind zwei Buchungen.
   */
  bankRef?: string;
}

export interface BankStatementRead {
  format: 'csv' | 'camt';
  /**
   * Nur bei CAMT: die Art der Nachricht. Ein Tagesauszug (053) enthält alle
   * Buchungen seiner Tage, ein untertägiger (052) und ein Avis (054) nicht.
   */
  camt?: '052' | '053' | '054';
  /** Die eigenen Konten, zu denen der Auszug gehört, soweit er ihre IBAN nennt. */
  accounts?: string[];
  /**
   * Eigene Konten, die der Auszug anders als mit einer IBAN nennt, etwa mit der
   * Kontonummer (CAMT: Othr). An der Buchung steht davon nichts; die Host-Anwendung
   * prüft daran, ob der Auszug zu einem Konto gehört.
   */
  otherAccounts?: string[];
  /**
   * So viele Buchungen nennen gar kein Konto, obwohl der Auszug zu anderen eines
   * nennt. Fehlt, wenn es keine gibt oder der Auszug nirgends ein Konto nennt.
   */
  withoutAccount?: number;
  lines: BankLine[];
  /** Zeilen, die taxone nicht übernimmt: unlesbar, fremde Währung, noch nicht gebucht. */
  skipped: number;
}

/**
 * Ein Kontoauszug, den taxone erkennt, aber nicht übernimmt. Er ist kein Beleg
 * und gehört nicht auf den Stapel. Den Satz dazu gibt `bankRefusalText`.
 * - `bytes`: größer als `MAX_STATEMENT_BYTES`.
 * - `lines`: mehr als `MAX_STATEMENT_LINES` Buchungen.
 * - `unreadable`: eine CAMT-Datei, die kaputt, abgeschnitten oder zu
 *   verschachtelt ist oder eine DOCTYPE-Deklaration enthält.
 * - `format`: eine Umsatzliste, deren Aufbau taxone nicht kennt.
 * Ein Auszug ohne Buchungen ist gelesen: `lines` ist leer und `skipped` null.
 */
export interface BankStatementRefusal {
  refused: 'bytes' | 'lines' | 'unreadable' | 'format';
}

/**
 * Was mit einer Buchung geschehen ist.
 * - `invoice`, `inbound`: Sie gehört zu einer eigenen Rechnung oder einem Beleg.
 *   `paid` sagt, ob erst diese Zuordnung die Zahlung vermerkt hat.
 * - `private`: Sie gehört nicht zum Betrieb.
 * - `advisor`: Die Nutzerin hat die betreuende Stelle gefragt.
 * - `duplicate`: Es ist dieselbe Buchung wie `duplicateOf`; sie zählt nicht.
 * - `reversed`: Die Bank hat zurückgebucht. Gilt für die Rückbuchung und die
 *   Buchung, die sie zurückbucht. `refId` ist die andere Buchung des Paars,
 *   leer, wenn taxone sie nicht kennt.
 */
export type BankResolution =
  | {
      kind: 'invoice' | 'inbound';
      refId: string;
      by: 'auto' | 'user';
      at: string;
      paid: boolean;
      /** Nur ein Teil des Betrags: Der Beleg ist damit noch nicht bezahlt. `paid` ist dann falsch. */
      part?: true;
      /** Mit dieser Zahlung ist der Beleg bezahlt, um so viel Skonto weniger. */
      discountCents?: Cents;
    }
  | { kind: 'private'; at: string }
  | { kind: 'advisor'; at: string; questionId: string }
  | { kind: 'reversed'; at: string; refId: string }
  | { kind: 'duplicate'; at: string };

/**
 * Womit eine Buchung kam: Umsatzliste, eine der drei CAMT-Nachrichten oder der
 * Abruf der Host-Anwendung. Nur im selben Format sagen verschiedene Kennungen
 * der Bank (`bankRef`) sicher, dass es zwei Buchungen sind.
 */
export type StatementKind = 'csv' | 'camt.052' | 'camt.053' | 'camt.054' | 'fetch';

/** Eine Buchung vom Konto. Was die Bank gemeldet hat, ändert sich nicht mehr. */
export interface BankTransaction extends BankLine {
  id: string;
  /** Erkennt dieselbe Buchung wieder, wenn ein Auszug zweimal hereinkommt. */
  fingerprint: string;
  importedAt: string;
  /**
   * Buchungen aus Auszügen, die sich überschneiden, tragen dieselbe Kennung: Sie
   * sind vom selben Konto, auch wenn keiner es nennt (`sortArrivals`). Ohne sie
   * (STORE_VERSION 7 und davor) gilt, was laut `importedAt` zusammen hereinkam.
   */
  sourceId?: string;
  /** Mit welcher Art Auszug sie zuerst kam; fehlt bei Buchungen aus älteren Beständen. */
  statementKind?: StatementKind;
  resolution?: BankResolution;
  /**
   * Vielleicht dieselbe Buchung aus einem anderen Auszug: die Kennung der
   * gespeicherten (`sortArrivals`). Solange die Nutzerin nicht geantwortet hat,
   * ordnet taxone sie nichts zu. Ein Nein macht daraus `distinctFrom`, ein Ja
   * erledigt sie als `duplicate`.
   */
  duplicateOf?: string;
  /**
   * Die Buchung aus `duplicateOf`, nachdem die Nutzerin gesagt hat, dass es nicht
   * dieselbe ist: Kommt eine der beiden Dateien noch einmal, fragt taxone nicht
   * wieder und legt nichts an.
   */
  distinctFrom?: string;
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

const squeeze = (text: string) => plainText(text).replace(/\s+/g, ' ').trim();

/** Der Text einer Datei; `cut`: nur ihr Anfang, der mitten in einem Zeichen enden kann. */
function decodeText(bytes: Uint8Array, cut = false): string {
  const options = { stream: cut };
  const utf16 = utf16Of(bytes);
  if (utf16) return new TextDecoder(utf16).decode(bytes, options);
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes, options);
  } catch {
    // Viele Banken liefern die Umsatzliste noch mit einem Byte je Zeichen.
    const declared = declaredEncoding(bytes);
    const other = declared === null || declared === 'utf-8' ? singleByteEncoding(bytes) : declared;
    return new TextDecoder(other).decode(bytes, options);
  }
}

/**
 * „12.11.2026", „12.11.26", „2026-11-12" oder „12/11/2026". Ein Zeitpunkt mit
 * Zeitzone („2026-12-31T23:30:00Z") zählt am Kalendertag in Deutschland, hier
 * also am 1.1.2027; ohne Zeitzone nennt die Bank die Zeit hier.
 */
export function bankDateOf(value: string): IsoDate | null {
  const text = value.trim();
  let match = /^(\d{1,2})[./](\d{1,2})[./](\d{4}|\d{2})$/.exec(text);
  if (match) {
    const year = match[3]!.length === 2 ? `20${match[3]}` : match[3]!;
    const date = `${year}-${match[2]!.padStart(2, '0')}-${match[1]!.padStart(2, '0')}`;
    return isIsoDate(date) ? date : null;
  }
  match = /^(\d{4}-\d{2}-\d{2})(?:[T ]([\d:.]+)(Z|[+-]\d{2}:?\d{2}))?/.exec(text);
  if (!match || !isIsoDate(match[1])) return null;
  if (!match[2]) return match[1];
  const zone = match[3]!.replace(/^(.\d{2})(\d{2})$/, '$1:$2');
  const moment = new Date(`${match[1]}T${match[2]}${zone}`);
  return Number.isNaN(moment.getTime()) ? null : dayInGermany(moment);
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

/** Woran sich verschluckte Buchungen erkennen lassen, sobald die Spalten bekannt sind. */
interface TableSense {
  /** Ob diese Zeile für sich gelesen eine der Tabelle ist: ihre Überschriften oder eine Buchung. */
  isRow(line: string): boolean;
  /** Ob dieser Text in dieser Spalte der Tag oder der Betrag einer Buchung ist. */
  isValue(cell: string, column: number): boolean;
}

const NO_TABLE: TableSense = { isRow: () => false, isValue: () => false };

/**
 * Das Feld, das bei `start` mit einem Anführungszeichen beginnt: sein Inhalt und
 * die Stelle dahinter. `null`, wenn das Zeichen zum Text gehört („"24 Zoll
 * Reifen") und kein Feld öffnet: Es kommt keines, das schließt; eine der Zeilen,
 * in die das Feld reicht, ist für sich gelesen eine Zeile der Tabelle; oder es
 * endet nicht vor einem Trennzeichen oder am Zeilenende und reicht dabei über
 * Zeilen oder über Tag oder Betrag. So verschluckt ein offenes
 * Anführungszeichen keine Buchung.
 *
 * Steht das Feld in der ersten Spalte, sieht seine letzte Zeile samt den Spalten
 * dahinter immer wie eine Buchung aus. Es ist dann ihre eigene, wenn die Zeile, in
 * der es beginnt, für sich keine ist; verloren geht damit keine.
 *
 * Jede Zeile wird dabei nur einmal angesehen, gleich wie viele Umbrüche das
 * Feld hat: Die Datei kommt von außen, und ein Quadrat hielte den Dienst an.
 */
function quotedCell(
  text: string,
  start: number,
  delimiter: string,
  column: number,
  table: TableSense,
): { cell: string; next: number } | null {
  let end = text.indexOf('"', start + 1);
  while (end >= 0 && text[end + 1] === '"') end = text.indexOf('"', end + 2);
  if (end < 0) return null;
  const raw = text.slice(start + 1, end);
  const after = text[end + 1];
  const closed = after === undefined || after === delimiter || after === '\n' || after === '\r';
  const firstBreak = raw.search(/[\r\n]/);
  if (firstBreak >= 0) {
    if (!closed) return null;
    // Jede Zeile bis zu der, in der das Feld endet, und die ganz bis zu ihrem Ende.
    const lines = /[^\r\n]+/g;
    lines.lastIndex = start + 1 + firstBreak;
    for (let line = lines.exec(text); line && line.index <= end; line = lines.exec(text)) {
      if (!line[0].includes(delimiter) || !table.isRow(line[0])) continue;
      const ownRow =
        column === 0 &&
        lines.lastIndex > end &&
        !text.slice(line.index, end).includes(delimiter) &&
        !table.isRow(text.slice(start, start + 1 + firstBreak));
      if (!ownRow) return null;
    }
  } else if (
    !closed &&
    raw.split(delimiter).some((cell, offset) => offset > 0 && table.isValue(cell, column + offset))
  ) {
    return null;
  }
  return { cell: raw.replace(/""/g, '"'), next: end + 1 };
}

/** Die Zeilen einer CSV-Datei, eine nach der anderen; `table` wie bei `quotedCell`. */
function* csvRows(
  text: string,
  delimiter: string,
  table: TableSense = NO_TABLE,
): Generator<string[]> {
  let row: string[] = [];
  let cell = '';
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index]!;
    const quoted =
      char === '"' && cell === '' ? quotedCell(text, index, delimiter, row.length, table) : null;
    if (quoted) {
      cell = quoted.cell;
      index = quoted.next - 1;
    } else if (char === delimiter) {
      row.push(cell);
      cell = '';
    } else if (char === '\n' || char === '\r') {
      if (char === '\r' && text[index + 1] === '\n') index += 1;
      row.push(cell);
      yield row;
      row = [];
      cell = '';
    } else cell += char;
  }
  if (cell !== '' || row.length > 0) {
    row.push(cell);
    yield row;
  }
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
  | 'account'
  | 'purpose'
  | 'text'
  | 'currency'
  | 'status';

/** Wofür eine Spalte steht. Salden und BIC zählen nicht. */
function roleOf(head: string): Role | null {
  const key = headKey(head);
  if (!key || key.includes('saldo') || key.includes('bic')) return null;
  // Das eigene Konto, nicht das der Gegenseite.
  if (key.includes('auftragskonto')) return 'account';
  if (['buchungstag', 'buchungsdatum', 'buchung', 'datum', 'buchungstagdatum'].includes(key))
    return 'booking';
  if (key.startsWith('valuta') || key.startsWith('wertstellung') || key === 'wert') return 'value';
  if (/^(betrag|umsatz)(in)?(eur|euro)?$/.test(key)) return 'amount';
  if (key === 'soll') return 'debit';
  if (key === 'haben') return 'credit';
  if (key.startsWith('sollhaben') || ['sh', 'dc', 'debitcredit'].includes(key)) return 'sign';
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

/** Was in der Spalte Soll/Haben für eine Abbuchung und für einen Geldeingang steht. */
const DEBIT_SIGNS: ReadonlySet<string> = new Set(['S', 'SOLL', 'D', 'DR', 'DEBIT', 'DBIT', '-']);
const CREDIT_SIGNS: ReadonlySet<string> = new Set(['H', 'HABEN', 'C', 'CR', 'CREDIT', 'CRDT', '+']);

/**
 * Der Betrag mit der Richtung aus der Spalte Soll/Haben: Manche Banken nennen
 * ihn ohne Vorzeichen. `null`, wenn sich die Richtung nicht sicher lesen lässt:
 * ein unbekanntes oder fehlendes Kennzeichen, oder eines, das dem Minus am
 * Betrag widerspricht.
 */
function directedAmount(amount: Cents, sign: string): Cents | null {
  if (DEBIT_SIGNS.has(sign)) return -Math.abs(amount);
  if (amount < 0) return sign === '' ? amount : null;
  return CREDIT_SIGNS.has(sign) ? amount : null;
}

const CSV_DELIMITERS = [';', '\t', ','] as const;

/** Eine IBAN ohne Leerzeichen aus einer Zelle; leer, wenn dort keine steht. */
function ibanIn(cell: string): string {
  const iban = ibanKey(cell);
  return /^[A-Z]{2}\d{2}[A-Z0-9]{10,30}$/.test(iban) ? iban : '';
}

/** Sammelt, zu welchen eigenen Konten die Buchungen eines Auszugs gehören. */
function accountCollector() {
  const ibans = new Set<string>();
  const others = new Set<string>();
  let without = 0;
  return {
    /** `lines` Buchungen gehören zu diesem Konto: seiner IBAN oder dem, was sonst dafür dasteht. */
    add(iban: string, other: string, lines: number) {
      const named = ibanKey(other);
      if (iban) ibans.add(iban);
      else if (named) others.add(named);
      else without += lines;
    },
    found: (): Pick<BankStatementRead, 'accounts' | 'otherAccounts' | 'withoutAccount'> => ({
      ...(ibans.size > 0 ? { accounts: [...ibans] } : {}),
      ...(others.size > 0 ? { otherAccounts: [...others] } : {}),
      ...(without > 0 && ibans.size + others.size > 0 ? { withoutAccount: without } : {}),
    }),
  };
}

/** Ob diese Spalten die Überschriften einer Umsatzliste sind. */
function isHeading(roles: readonly (Role | null)[]): boolean {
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
}

const isDay = (role: Role | null | undefined, cell: string) =>
  role === 'booking' && bankDateOf(squeeze(cell)) !== null;
const isAmount = (role: Role | null | undefined, cell: string) =>
  (role === 'amount' || role === 'debit' || role === 'credit') &&
  bankAmountOf(squeeze(cell)) !== null;

/** Ob eine Zeile eine Buchung nennt: ein Tag und ein Betrag, jeder in seiner Spalte. */
const isBooking = (row: readonly string[], roles: readonly (Role | null)[]) =>
  row.some((cell, column) => isDay(roles[column], cell)) &&
  row.some((cell, column) => isAmount(roles[column], cell));

/** Vor der Tabelle stehen oft ein paar Zeilen zu Konto und Zeitraum; mehr sind keine Umsatzliste. */
const MAX_ROWS_ABOVE = 40;

interface CsvTable {
  /** Wofür die Spalten stehen, aus der Zeile mit den Überschriften. */
  roles: (Role | null)[];
  /** Was über den Überschriften steht. */
  above: string[][];
  rows: string[][];
}

/** Die Umsatzliste mit ihren Überschriften; `null`, wenn der Text keine ist. */
function readTable(text: string, delimiter: string): CsvTable | null {
  let roles: (Role | null)[] | null = null;
  // Was ein offenes Anführungszeichen verschlucken kann: erst die Überschriften, dann Buchungen.
  const table: TableSense = {
    isRow(line) {
      const [cells = []] = csvRows(line, delimiter);
      return roles ? isBooking(cells, roles) : isHeading(cells.map(roleOf));
    },
    isValue: (cell, column) => isDay(roles?.[column], cell) || isAmount(roles?.[column], cell),
  };
  const above: string[][] = [];
  const rows: string[][] = [];
  for (const row of csvRows(text, delimiter, table)) {
    if (roles) {
      rows.push(row);
      continue;
    }
    const heads = row.map(roleOf);
    if (isHeading(heads)) roles = heads;
    else if (above.push(row) >= MAX_ROWS_ABOVE) return null;
  }
  return roles && { roles, above, rows };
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
    const table = readTable(text, delimiter);
    if (!table) continue;

    const { roles, rows } = table;
    const cells = (row: string[], role: Role) =>
      roles.flatMap((entry, index) => (entry === role ? [squeeze(row[index] ?? '')] : []));
    const first = (row: string[], role: Role) =>
      cells(row, role).find((value) => value !== '') ?? '';
    // Manche Banken füllen Auftraggeber und Empfänger beide, eine der Spalten mit
    // dem eigenen Namen. Er ist nie die Gegenseite (`ownNameOf`).
    const own =
      roles.includes('payer') && roles.includes('payee')
        ? ownNameOf(rows.map((row): [string, string] => [first(row, 'payer'), first(row, 'payee')]))
        : '';

    // Das eigene Konto steht in einer Spalte oder über der Tabelle; zwei verschiedene dort sagen nichts.
    const above = new Set(table.above.flat().map(ibanIn).filter(Boolean));
    const heading = above.size === 1 ? [...above][0]! : '';
    const accounts = accountCollector();

    // Eine durchweg leere Spalte Soll/Haben sagt nichts; dann gilt das Vorzeichen des Betrags.
    const directed = rows.some((row) => first(row, 'sign') !== '');

    const lines: BankLine[] = [];
    let skipped = 0;
    for (const row of rows) {
      if (row.every((cell) => cell.trim() === '')) continue;
      const bookingDate = bankDateOf(first(row, 'booking'));
      let amount = bankAmountOf(first(row, 'amount'));
      if (amount === null && roles.includes('debit')) {
        const debit = bankAmountOf(first(row, 'debit'));
        const credit = bankAmountOf(first(row, 'credit'));
        if (debit !== null || credit !== null)
          amount = Math.abs(credit ?? 0) - Math.abs(debit ?? 0);
      }
      if (amount !== null && directed)
        amount = directedAmount(amount, first(row, 'sign').toUpperCase());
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
      const iban = ibanIn(first(row, 'iban'));
      const account = cells(row, 'account').map(ibanIn).find(Boolean) ?? heading;
      accounts.add(account, first(row, 'account'), 1);
      lines.push({
        bookingDate,
        ...(valueDate ? { valueDate } : {}),
        amountCents: amount,
        counterparty,
        ...(iban ? { counterpartyIban: iban } : {}),
        purpose: cells(row, 'purpose').filter(Boolean).join(' ') || first(row, 'text'),
        ...(account ? { accountIban: account } : {}),
      });
      if (lines.length > MAX_STATEMENT_LINES) return { refused: 'lines' };
    }
    return { format: 'csv', ...accounts.found(), lines, skipped };
  }
  return null;
}

/** So viel vom Anfang einer Datei sieht taxone an, um sie als Auszug zu erkennen, ohne sie zu lesen. */
const HEAD_BYTES = 64 * 1024;
/** So viele Zeilen sieht taxone an, um eine Umsatzliste mit unbekanntem Aufbau zu erkennen. */
const MAX_ROWS_LOOKED_AT = 60;

/**
 * Ob der Text eine Umsatzliste ist, deren Aufbau taxone nicht kennt: eine
 * Tabelle, in der mindestens eine Zeile in je einer eigenen Spalte einen Tag und
 * einen Betrag mit Cent nennt, oder eine Datei im Format MT940. Übernommen wird
 * daraus nichts; es geht nur darum, was die Nutzerin dazu liest.
 */
function isUnknownList(text: string): boolean {
  const head = text.slice(0, HEAD_BYTES);
  if (/^:20:/m.test(head) && /^:25:/m.test(head)) return true;
  return CSV_DELIMITERS.some((delimiter) => {
    let seen = 0;
    for (const row of csvRows(head, delimiter)) {
      const cells = row.map(squeeze);
      if (
        cells.length >= 3 &&
        cells.some((cell) => /^[\d./-]{6,10}$/.test(cell) && bankDateOf(cell) !== null) &&
        cells.some((cell) => /[.,]\d{2}(?!\d)/.test(cell) && bankAmountOf(cell) !== null)
      ) {
        return true;
      }
      if ((seen += 1) >= MAX_ROWS_LOOKED_AT) return false;
    }
    return false;
  });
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

/** Ein Wahrheitswert in XML (xs:boolean): „true" oder „1". */
const xmlTrue = (value: string) => value === 'true' || value === '1';

/**
 * Der Status einer CAMT-Buchung: `Sts` ist je nach Fassung selbst der Schlüssel
 * oder enthält ihn unter `Cd`. Ein eigener Schlüssel der Bank (`Prtry`) ist keiner davon.
 */
function entryStatus(entry: XmlNode): string {
  const status = at(entry, 'Sts');
  if (at(status, 'Prtry')) return '';
  return textOf(status, 'Cd') || squeeze(status?.textContent ?? '');
}

/**
 * Die Kennung, die die Bank der Buchung gegeben hat (AcctSvcrRef): die des
 * Einzelumsatzes, sonst die der Buchung. Leer, wenn sie keine nennt.
 */
function bankRefOf(details: XmlNode | undefined, entry: XmlNode): string {
  const refs = [textOf(details, 'Refs', 'AcctSvcrRef'), textOf(entry, 'AcctSvcrRef')];
  return refs.find((ref) => ref && !['NONREF', 'NOTPROVIDED'].includes(ref.toUpperCase())) ?? '';
}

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

/** Der Namensraum von CAMT als Angabe eines Elements, nicht bloß im Text erwähnt. */
const CAMT_NAMESPACE = /\sxmlns(?::[^\s=]+)?\s*=\s*["'][^"'<>]*camt\.05[234]/;

function readCamt(xml: string): BankStatementRead | BankStatementRefusal | null {
  // Nennt der Anfang den Namensraum, ist die Datei ein Auszug, auch wenn sie sich nicht lesen lässt.
  const failed = CAMT_NAMESPACE.test(xml.slice(0, 4096))
    ? { refused: 'unreadable' as const }
    : null;
  if (/<!DOCTYPE|<!ENTITY/i.test(xml)) return failed;
  // Tief verschachtelt oder mit sehr vielen Elementen: Das Einlesen dauerte
  // Minuten. Ein echter Auszug bleibt darunter.
  if (!xmlWithinLimits(xml, { elements: MAX_CAMT_ELEMENTS })) return failed;
  let root: XmlNode;
  try {
    root = create(xml).root().node as unknown as XmlNode;
  } catch {
    return failed;
  }
  const camt = /camt\.(05[234])/.exec(root.namespaceURI ?? '')?.[1] as BankStatementRead['camt'];
  if (root.localName !== 'Document' || !camt) return failed;
  const statements = [
    ...children(at(root, 'BkToCstmrStmt'), 'Stmt'),
    ...children(at(root, 'BkToCstmrAcctRpt'), 'Rpt'),
    ...children(at(root, 'BkToCstmrDbtCdtNtfctn'), 'Ntfctn'),
  ];
  const lines: BankLine[] = [];
  const accounts = accountCollector();
  let skipped = 0;
  for (const statement of statements) {
    const account = at(statement, 'Acct', 'Id');
    const stated = textOf(account, 'IBAN');
    const own = ibanIn(stated);
    const before = lines.length;
    for (const entry of children(statement, 'Ntry')) {
      const amountNode = at(entry, 'Amt');
      const value = camtAmountOf(amountNode?.textContent ?? '');
      const currency = amountNode?.getAttribute?.('Ccy') ?? 'EUR';
      const bookingDate = bankDateOf(
        textOf(entry, 'BookgDt', 'Dt') || textOf(entry, 'BookgDt', 'DtTm'),
      );
      const direction = textOf(entry, 'CdtDbtInd');
      // Nur gebuchte Umsätze (BOOK). Vorgemerkt (PDNG), künftig (FUTR), nur zur
      // Information (INFO) oder ohne Status ist nichts, was schon auf dem Konto war.
      const booked = entryStatus(entry) === 'BOOK';
      if (
        value === null ||
        value === 0 ||
        !bookingDate ||
        currency !== 'EUR' ||
        !booked ||
        !['CRDT', 'DBIT'].includes(direction)
      ) {
        skipped += 1;
        continue;
      }
      // CdtDbtInd nennt schon die Richtung der Buchung selbst, auch bei einer
      // Rückbuchung: Ein zurückgerufener Geldeingang steht als DBIT da.
      const amountCents = direction === 'CRDT' ? value : -value;
      const reversal = xmlTrue(textOf(entry, 'RvslInd'));
      const valueDate = bankDateOf(textOf(entry, 'ValDt', 'Dt') || textOf(entry, 'ValDt', 'DtTm'));
      const base = {
        bookingDate,
        ...(valueDate ? { valueDate } : {}),
      };
      /** Was hinter den Angaben steht: Rückbuchung, eigenes Konto, Kennung der Bank. */
      const marks = (details?: XmlNode) => {
        const bankRef = bankRefOf(details, entry);
        return {
          ...(reversal ? { reversal: true as const } : {}),
          ...(own ? { accountIban: own } : {}),
          ...(bankRef ? { bankRef } : {}),
        };
      };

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
              ...marks(part.node),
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
            ...marks(),
          });
        }
      } else {
        lines.push({
          ...base,
          amountCents,
          ...describe(items[0], amountCents > 0),
          ...marks(items[0]),
        });
      }
      if (lines.length > MAX_STATEMENT_LINES) return { refused: 'lines' };
    }
    accounts.add(own, stated || textOf(account, 'Othr', 'Id'), lines.length - before);
  }
  return { format: 'camt', camt, ...accounts.found(), lines, skipped };
}

/** Sieht der Anfang nach einem Auszug aus: CAMT-Namensraum oder die Überschriften einer Umsatzliste? */
function looksLikeStatement(head: Uint8Array): boolean {
  // Nie am letzten Zeilenende gekürzt: Eine XML in einer Zeile hat ihres hinter der Deklaration.
  const text = decodeText(head, true);
  if (text.includes('\u0000')) return false;
  // Auch einer, den taxone nicht läse (DOCTYPE, zu tief): Er bleibt ein Auszug.
  if (/^\s*</.test(text)) return CAMT_NAMESPACE.test(text.slice(0, 4096));
  return CSV_DELIMITERS.some((delimiter) => readTable(text, delimiter) !== null);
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
 * vielleicht ein Beleg und geht ihren üblichen Weg. Ein Auszug, den taxone nicht
 * übernimmt, kommt mit dem Grund als `{ refused }` zurück. Über 5 MB sieht taxone
 * nur den Anfang an: Ein großes Foto oder PDF bleibt so ein Beleg.
 *
 * Format und eigene Konten (`accounts`, je Buchung `accountIban`) stehen im
 * Ergebnis. Eine Host-Anwendung, die beides vor dem Übernehmen prüft, liest die
 * Datei damit nur einmal und gibt das Gelesene an `importBankRead` weiter.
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
  if (/^\s*</.test(text)) return readCamt(text);
  return readCsv(text) ?? (isUnknownList(text) ? { refused: 'format' } : null);
}

/**
 * Liest einen Kontoauszug. `null`, wenn die Datei keiner ist oder taxone ihn
 * nicht übernimmt; den Unterschied nennt `inspectBankStatement`.
 */
export function readBankStatement(bytes: Uint8Array): BankStatementRead | null {
  const read = inspectBankStatement(bytes);
  return read && 'lines' in read ? read : null;
}

// ----- Zuordnen ------------------------------------------------------------------

const compact = (text: string) => text.toUpperCase().replace(/[^A-Z0-9]/g, '');

/**
 * Steht die Rechnungsnummer im Verwendungszweck? Trennzeichen spielen keine
 * Rolle. Beginnt oder endet sie mit einer Ziffer, darf dort keine weitere
 * anschließen: „RG-1234" nennt nicht RG-123. Eine reine Ziffernfolge muss für
 * sich stehen, damit „1234" nicht in einer Kontonummer gefunden wird. Zwischen ihren Ziffernblöcken darf im Zweck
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
  // Zwischen den Zeichen darf jedes Trennzeichen stehen. An eine Ziffer am Rand darf keine
  // weitere anschließen: „RG-1234" nennt nicht RG-123. Eine neue Zahl nach einem Leerzeichen
  // („RG-123 2027-02-19") gehört nicht dazu; darum entscheidet der Text, nicht `compact`.
  const before = /^[0-9]/.test(wanted) ? '(?<![0-9])' : '';
  const after = /[0-9]$/.test(wanted) ? '(?![0-9])' : '';
  const pattern = new RegExp(`${before}${[...wanted].join('[^A-Z0-9]*')}${after}`);
  return (purpose) => purpose.compact.includes(wanted) && pattern.test(purpose.text.toUpperCase());
}

/**
 * `mentionsNumber` für viele Nummern auf einmal: Gibt zu einem Zweck die Einträge,
 * deren Nummer er nennt, in der Reihenfolge von `items`. Nachgeschlagen wird jedes
 * Stück des Zwecks, das so lang ist wie eine der Nummern; so kostet ein Zweck nicht
 * je Rechnung eine Suche.
 */
export function numberIndex<T>(
  items: readonly T[],
  numbersOf: (item: T) => readonly (string | null | undefined)[],
): (purpose: PurposeKey) => T[] {
  /** Die Stellen in `items`, an denen diese Nummer steht, aufsteigend. */
  interface Entry {
    finds: (purpose: PurposeKey) => boolean;
    places: number[];
  }
  const byNumber = new Map<string, Entry>();
  const byLength = new Map<number, Map<string, Entry[]>>();
  items.forEach((item, place) => {
    for (const number of new Set(numbersOf(item))) {
      if (!number) continue;
      const known = byNumber.get(number);
      if (known) {
        known.places.push(place);
        continue;
      }
      const finds = numberFinder(number);
      if (!finds) continue;
      const entry: Entry = { finds, places: [place] };
      byNumber.set(number, entry);
      const key = compact(number);
      let keys = byLength.get(key.length);
      if (!keys) byLength.set(key.length, (keys = new Map()));
      const same = keys.get(key);
      if (same) same.push(entry);
      else keys.set(key, [entry]);
    }
  });
  return (purpose) => {
    const found = new Set<Entry>();
    for (const [length, keys] of byLength) {
      for (let start = 0; start + length <= purpose.compact.length; start += 1) {
        for (const entry of keys.get(purpose.compact.slice(start, start + length)) ?? [])
          if (!found.has(entry) && entry.finds(purpose)) found.add(entry);
      }
    }
    if (found.size === 0) return [];
    const places = [...found].flatMap((entry) => entry.places);
    const ordered = found.size === 1 ? places : [...new Set(places)].sort((a, b) => a - b);
    return ordered.map((place) => items[place]!);
  };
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

/** Die Wörter, an denen `namesMatch` einen Namen erkennt: ohne kurze und ohne Füllwörter. */
export function nameWords(name: string): string[] {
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
