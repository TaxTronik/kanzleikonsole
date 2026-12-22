// Kleine Hilfen, die mehrere Teile des Service teilen.

import type { z } from 'zod';
import { TaxoneError } from './errors';
import { fmtEUR, fmtQuantity } from './money';

export function newId(): string {
  return crypto.randomUUID();
}

/** Entfernt leere und nicht gesetzte Felder, damit gespeicherte Objekte schlank bleiben. */
export function clean<T extends Record<string, unknown>>(value: T): T {
  return Object.fromEntries(
    Object.entries(value).filter(([, entry]) => entry !== undefined && entry !== ''),
  ) as T;
}

/** „RE-2027-0001" */
export function formatNumber(prefix: string, year: number, no: number): string {
  return `${prefix}-${year}-${String(no).padStart(4, '0')}`;
}

/**
 * Prüft eine Eingabe und meldet den ersten Fehler in einfacher Sprache. Eigene
 * Meldungen im Schema gehen vor; für alle anderen Prüfungen setzt
 * `issueMessage` einen deutschen Satz mit dem Feld ein, nur für diesen Aufruf.
 * Ein globales `z.config` bleibt bewusst aus: Es gälte auch in der Host-Anwendung.
 */
export function parse<T>(schema: z.ZodType<T>, input: unknown): T {
  const result = schema.safeParse(input, { error: issueMessage });
  if (!result.success) {
    throw new TaxoneError(result.error.issues[0]?.message ?? 'Die Eingabe ist unvollständig.');
  }
  return result.data;
}

// ----- Deutsche Prüfmeldungen ---------------------------------------------------

interface FieldName {
  /** Im Akkusativ mit Artikel: „das Zahlungsziel". */
  what: string;
  /** Einheit hinter einer Zahlengrenze, Einzahl und Mehrzahl. */
  unit?: readonly [string, string];
  /** Betrag in Cent: Grenzen stehen als Euro da. */
  cents?: true;
  /** Grenzen nicht nennen, sie sagen der Nutzerin nichts. */
  plain?: true;
}

const DAYS = ['Tag', 'Tage'] as const;
const DATE: FieldName = { what: 'das Datum' };
const PLACE: FieldName = { what: 'den Standort', plain: true };

/** Felder, die in Formularen frei getippt werden, nach dem Namen im Schema. */
const FIELDS = new Map<string, FieldName>([
  // Betrieb und Kunden
  ['name', { what: 'den Namen' }],
  ['ownerName', { what: 'Ihren Namen' }],
  ['contactName', { what: 'die Ansprechperson' }],
  ['street', { what: 'Straße und Hausnummer' }],
  ['postalCode', { what: 'die PLZ' }],
  ['city', { what: 'den Ort' }],
  ['countryIso', { what: 'das Länderkürzel' }],
  ['address', { what: 'die Anschrift' }],
  ['taxNumber', { what: 'die Steuernummer' }],
  ['vatId', { what: 'die USt-IdNr.' }],
  ['email', { what: 'die E-Mail-Adresse' }],
  ['phone', { what: 'die Telefonnummer' }],
  ['iban', { what: 'die IBAN' }],
  ['counterpartyIban', { what: 'die IBAN' }],
  ['bic', { what: 'die BIC' }],
  ['bankName', { what: 'den Namen der Bank' }],
  ['greetingName', { what: 'die Anrede' }],
  ['buyerReference', { what: 'die Leitweg-ID' }],
  ['paymentTermDays', { what: 'das Zahlungsziel', unit: DAYS }],
  ['offerValidDays', { what: 'die Gültigkeit der Angebote', unit: DAYS }],
  ['label', { what: 'die Bezeichnung' }],
  ['advisorLabel', { what: 'die Bezeichnung' }],
  ['shortName', { what: 'die Kurzform' }],
  ['reference', { what: 'das Aktenzeichen' }],
  ['budgetHours', { what: 'die bewilligten Stunden' }],
  ['fiscalYearStartMonth', { what: 'den Beginn des Wirtschaftsjahrs' }],
  // Belege und Leistungen
  ['lines', { what: 'die Positionen' }],
  ['projects', { what: 'die Projekte' }],
  ['quantity', { what: 'die Menge' }],
  ['unitPriceCents', { what: 'den Preis', cents: true }],
  ['cents', { what: 'den Preis', cents: true }],
  ['grossCents', { what: 'den Betrag', cents: true }],
  ['vatCents', { what: 'die Umsatzsteuer', cents: true }],
  ['mileageRateCents', { what: 'den Kilometersatz', cents: true }],
  ['vat', { what: 'die Umsatzsteuer' }],
  ['ratePercent', { what: 'den Steuersatz', unit: ['%', '%'] }],
  ['sortOrder', { what: 'die Reihenfolge' }],
  ['reason', { what: 'den Hinweis auf dem Beleg' }],
  ['ustg4No', { what: 'die Nr. in § 4 UStG' }],
  ['unit', { what: 'die Einheit' }],
  ['description', { what: 'die Beschreibung' }],
  ['notes', { what: 'den Text unter dem Beleg' }],
  ['note', { what: 'die Notiz' }],
  ['revenueAccount', { what: 'das Erlöskonto' }],
  ['invoiceNumber', { what: 'die Rechnungsnummer' }],
  ['supplierName', { what: 'den Absender' }],
  ['purpose', { what: 'den Zweck' }],
  ['hour', { what: 'die Uhrzeit', unit: ['Uhr', 'Uhr'] }],
  ['weekday', { what: 'den Wochentag' }],
  ['date', DATE],
  ['issueDate', DATE],
  ['serviceDate', DATE],
  ['invoiceDate', DATE],
  ['dueDate', DATE],
  ['paidAt', DATE],
  ['until', DATE],
  ['servicePeriod', { what: 'den Leistungszeitraum' }],
  ['position', PLACE],
  ['lat', PLACE],
  ['lon', PLACE],
  ['accuracy', PLACE],
]);

/** Listen, deren Einträge die Meldung beim Namen nennt: „in Position 2". */
const ITEMS = new Map<string, string>([
  ['lines', 'Position'],
  ['projects', 'Projekt'],
]);

function limitText(field: FieldName | undefined, value: number | bigint): string {
  const n = Number(value);
  if (field?.cents) return fmtEUR(n);
  const unit = field?.unit ? ` ${n === 1 ? field.unit[0] : field.unit[1]}` : '';
  return `${fmtQuantity(n)}${unit}`;
}

function countText(n: number | bigint, one: string, many: string): string {
  return `${fmtQuantity(Number(n))} ${Number(n) === 1 ? one : many}`;
}

/**
 * Deutscher Satz für eine Prüfung, die im Schema keine eigene Meldung trägt:
 * welches Feld, und was dort gilt. „Bitte das Zahlungsziel prüfen: höchstens
 * 120 Tage." statt „Too big: expected number to be <=120".
 */
export function issueMessage(issue: z.core.$ZodRawIssue): string {
  const path = issue.path ?? [];
  // Das nächste bekannte Feld von hinten, etwa „vat" für [lines, 0, vat, kind];
  // nicht aber die Liste, in der der fehlerhafte Eintrag steht.
  let field: FieldName | undefined;
  for (let at = path.length - 1; at >= 0 && !field; at -= 1) {
    const part = path[at];
    if (typeof part !== 'string') continue;
    if (typeof path[at + 1] === 'number') break;
    field = FIELDS.get(part);
  }
  let where = '';
  for (let at = 0; at + 2 < path.length; at += 1) {
    const segment = path[at];
    const index = path[at + 1];
    const noun = typeof segment === 'string' ? ITEMS.get(segment) : undefined;
    if (noun && typeof index === 'number') where = ` in ${noun} ${index + 1}`;
  }
  const lead = `Bitte ${field?.what ?? 'die Eingabe'}${where}`;
  const check = (detail: string) =>
    field?.plain ? `${lead} prüfen.` : `${lead} prüfen: ${detail}.`;

  switch (issue.code) {
    case 'invalid_type':
      if (issue.input === undefined || issue.input === null) return `${lead} angeben.`;
      if (issue.expected === 'int') {
        return field?.cents
          ? `${lead} in Euro und Cent angeben.`
          : `${lead} als ganze Zahl angeben.`;
      }
      if (issue.expected === 'number') return `${lead} als Zahl angeben.`;
      return `${lead} prüfen.`;
    case 'too_big':
      switch (issue.origin) {
        case 'number':
        case 'int':
        case 'bigint':
          return check(
            `${issue.inclusive === false ? 'weniger als' : 'höchstens'} ${limitText(field, issue.maximum)}`,
          );
        case 'string':
          return check(
            `${issue.exact ? 'genau' : 'höchstens'} ${countText(issue.maximum, 'Zeichen', 'Zeichen')}`,
          );
        case 'array':
        case 'set':
          return check(`höchstens ${countText(issue.maximum, 'Eintrag', 'Einträge')}`);
        default:
          return `${lead} prüfen.`;
      }
    case 'too_small':
      switch (issue.origin) {
        case 'number':
        case 'int':
        case 'bigint':
          return check(
            `${issue.inclusive === false ? 'mehr als' : 'mindestens'} ${limitText(field, issue.minimum)}`,
          );
        case 'string':
          if (!issue.exact && Number(issue.minimum) <= 1) return `${lead} angeben.`;
          return check(
            `${issue.exact ? 'genau' : 'mindestens'} ${countText(issue.minimum, 'Zeichen', 'Zeichen')}`,
          );
        case 'array':
        case 'set':
          return check(`mindestens ${countText(issue.minimum, 'Eintrag', 'Einträge')}`);
        default:
          return `${lead} prüfen.`;
      }
    case 'invalid_format':
      return `${lead} prüfen, die Schreibweise passt nicht.`;
    case 'invalid_value':
      return `${lead} aus der Auswahl wählen.`;
    case 'not_multiple_of':
      return check(`nur in Schritten von ${limitText(field, issue.divisor)}`);
    default:
      return `${lead} prüfen.`;
  }
}
