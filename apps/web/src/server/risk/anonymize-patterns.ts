// =============================================================================
// Schreibweisen für die Anonymisierungsschicht (anonymize.ts).
//
// Oben: aus einem bekannten Stammdatum (Name, Straße, Kennnummer, Telefon) wird
// ein Muster, das auch Beugung, Gruppierung und Umschrift trifft.
// Unten: Muster für unbekannte Kennnummern, Beträge und Daten.
// Alle Muster setzen `normalizeText` voraus und laufen mit dem Flag `u`.
// =============================================================================

import { joinHyphenation } from './reflow';

/** Wortzeichen: Ein Original wird nur als ganzes Wort ersetzt („Au" nicht in „auch"). */
const TOKEN = '[\\p{L}\\p{N}]';
const WORD_START = `(?<!${TOKEN})`;
const WORD_END = `(?!${TOKEN})`;
/** Wortende, vor dem „-s" oder „-sche" stehen darf; die Endung bleibt im Text. */
const INFLECTED_END = `(?=(?:s|sche[nrms]?)?${WORD_END})`;

/** Bindestrich, Gedankenstriche und Minus zwischen Zifferngruppen (in Zeichenklassen am Ende). */
const DASHES = '–—−-';

const NON_BREAKING_HYPHENS = new RegExp(`[${String.fromCharCode(0x2010, 0x2011)}]`, 'g');

/** Gerade, typografisch und ersatzweise als Strich, Akzent oder Gravis getippt (für Zeichenklassen). */
const APOSTROPHES = "'\\u2018\\u2019\\u2032\\u00B4`";
const APOSTROPHE = new RegExp(`[${APOSTROPHES}]`, 'gu');
/** U+02BC zählt in Unicode als Buchstabe und verdeckte sonst das Wortende. */
const LETTER_APOSTROPHE = new RegExp(String.fromCharCode(0x02bc), 'g');

/** NFC, ohne unsichtbare Zeichen und Silbentrennung, mit einfachen Leerzeichen und Bindestrichen. */
export function normalizeText(text: string): string {
  return joinHyphenation(
    text
      .normalize('NFC')
      .replace(/\p{Cf}/gu, '')
      .replace(/\p{Zs}/gu, ' ')
      .replace(NON_BREAKING_HYPHENS, '-')
      .replace(LETTER_APOSTROPHE, '’'),
  );
}

/** Vergleichsform: „O’Brien" und „O'Brien" sind derselbe Wert. */
export function unifyApostrophes(value: string): string {
  return value.replace(APOSTROPHE, "'");
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

const UMLAUTS = ['ä|ae', 'ö|oe', 'ü|ue', 'Ä|Ae|AE', 'Ö|Oe|OE', 'Ü|Ue|UE', 'ß|ss|SS'];

/** Beliebiger Leerraum zwischen den Wörtern, jeder Apostroph; Umlaute auch als „ue" und umgekehrt. */
function words(value: string): string {
  return escapeRegExp(value)
    .replace(/\s+/g, '\\s+')
    .replace(APOSTROPHE, `[${APOSTROPHES}]`)
    .replace(
      new RegExp(UMLAUTS.join('|'), 'g'),
      (letter) => `(?:${UMLAUTS.find((group) => group.split('|').includes(letter))})`,
    );
}

/** Kurze Werte ohne Beugung: „Au" soll „aus" nicht treffen. */
const wordEnd = (value: string) => (value.length >= 4 ? INFLECTED_END : WORD_END);

/** Ganzes Wort oder ganze Wortgruppe, Groß-/Kleinschreibung egal. */
export function wordPattern(value: string): RegExp {
  return new RegExp(`${WORD_START}${words(value)}${wordEnd(value)}`, 'giu');
}

const letterCount = (value: string) => value.replace(/[^\p{L}]/gu, '').length;

/**
 * Eigenname oder Namensteil: großgeschrieben oder ganz in Großbuchstaben. Zwei
 * Buchstaben („Xu", „Au") gelten nur hinter einer Anrede als Name.
 */
export function properNamePattern(value: string): RegExp {
  const spellings = `(?:${words(value)}|${words(value.toLocaleUpperCase('de-DE'))})`;
  const start =
    letterCount(value) < 3 ? '(?<=(?:Herrn?|Frau|Familie|Dr\\.|Prof\\.)\\s)' : WORD_START;
  return new RegExp(`${start}${spellings}${wordEnd(value)}`, 'gu');
}

/** Hausnummernzusatz mit und ohne Leerraum: „12a" und „12 a". */
const HOUSE_NUMBER_SUFFIX = new RegExp(`(?<=\\d)\\s*(?=\\p{L}${WORD_END})`, 'u');
const addressWords = (value: string) => value.split(HOUSE_NUMBER_SUFFIX).map(words).join('\\s*');

/** Straße mit „straße", „strasse" oder „str." in jeder Schreibweise. */
export function streetPattern(value: string): RegExp {
  const [name = '', ...rest] = value.split(/stra(?:ß|ss)e|str\.|str(?=\s|$)/i);
  const suffix = rest.length > 0 ? '(?:stra(?:ß|ss)e|str\\.?)' : '';
  const number = rest.map((part) => `\\s*${addressWords(part.trimStart())}`).join(suffix);
  return new RegExp(`${WORD_START}${addressWords(name)}${suffix}${number}${WORD_END}`, 'giu');
}

const STREET_NAME =
  /(?:stra(?:ß|ss)e|str\.?|allee|platz|chaussee|\p{L}{3}(?:weg|gasse|ring|damm|ufer|steig|pfad))$/iu;

/** Straßenname ohne Hausnummer; „Am Markt" wäre als Wortfolge zu unscharf. */
export function streetName(street: string): string | null {
  const name = street.replace(/\s+\d.*$/u, '').trim();
  return name !== street.trim() && STREET_NAME.test(name) ? name : null;
}

/** Exakte Zeichenfolge, für kurze Kennungen mit Groß-/Kleinschreibung. */
export function exactPattern(value: string): RegExp {
  return new RegExp(`${WORD_START}${escapeRegExp(value)}${WORD_END}`, 'gu');
}

/** Kennnummer in beliebiger Gruppierung (Leerzeichen, Schrägstrich, Punkt, Strich). */
export function numberPattern(value: string): RegExp {
  const characters = [...value.replace(/[^\p{L}\p{N}]/gu, '')].map(escapeRegExp);
  const gap = `[\\s/.${DASHES}]{0,3}`;
  return new RegExp(`(?<![\\p{L}\\p{N}/])${characters.join(gap)}${WORD_END}`, 'giu');
}

/** Telefonnummer mit Landes- oder Ortsvorwahl in beliebiger Gruppierung. */
export function phonePattern(value: string): RegExp {
  const gap = `[\\s()/.${DASHES}]*`;
  const digits = value.replace(/\(0\)/g, '').replace(/[^\d+]/g, '');
  const national = /^(?:(?:\+|00)49)?0?([1-9]\d*)$/.exec(digits);
  const hasPrefix = /^(?:\+|0)/.test(digits);
  const prefix = national && hasPrefix ? `\\(?(?:(?:\\+|00)49${gap}(?:0${gap})?|0)${gap}` : '';
  const rest = national && hasPrefix ? national[1]! : digits.replace(/^\+|^00/, '');
  const foreign = !national && hasPrefix ? '(?:\\+|00)' : '';
  return new RegExp(`(?<![\\d+])${prefix}${foreign}${[...rest].join(gap)}(?!\\d)`, 'gu');
}

// --- Namen -------------------------------------------------------------------

const LEGAL_FORM =
  'gGmbH|GmbH|GMBH|AG|KGaA|KG|OHG|oHG|eGbR|GbR|UG|mbH|SE|PartGmbB|PartG(?:\\s?mbB)?|eG|eV|eK|' +
  'e\\.\\s?[GKV]\\.|Ltd\\.?|Inc\\.?|LLC';
const SOLE_TRADER = /\s+e\.?\s?K(?:fm|fr|ffr)?\.?$/u;
const LEGAL_FORM_TAIL = new RegExp(
  `[\\s-]+(?:Gesellschaft\\s+)?(?:${LEGAL_FORM}|mit beschränkter Haftung)` +
    `(?:\\s*&\\s*Co\\.?(?:\\s*(?:${LEGAL_FORM}))?)?(?:\\s*\\(haftungsbeschränkt\\))?` +
    '(?:,?\\s*(?:i\\.\\s?(?:L|G|Gr|I)\\.|in (?:Liquidation|Gründung)))?$',
  'u',
);

/** Funktionsbezeichnungen in Namensfeldern; sie kommen im Sachverhalt als Wort vor. */
const GENERIC_WORDS = new Set(
  (
    'abteilung ansprechpartner assistenz buchhaltung büro controlling direktion einkauf empfang ' +
    'filiale finanzen finanzbuchhaltung firma geschäftsführung geschäftsleitung handel info kanzlei ' +
    'lager leitung lohnbuchhaltung personal personalabteilung praxis produktion rechnungswesen ' +
    'sekretariat service steuern team verein vertrieb verwaltung vorstand werk zentrale'
  ).split(' '),
);
const isGeneric = (word: string) => GENERIC_WORDS.has(word.toLocaleLowerCase('de-DE'));

const TITLES = new Set(
  (
    'herr herrn frau eheleute familie erben dr prof mag ing med jur rer pol nat oec phil hc h c ' +
    'stb wp ra mba llm'
  ).split(' '),
);
const isTitle = (word: string) => {
  const plain = word.toLowerCase().replace(/[^\p{L}]/gu, '');
  return TITLES.has(plain) || plain.startsWith('dipl');
};
const PARTICLES = new Set(
  'von van vom zu zum zur de del der den dem di da la le el al ten ter'.split(' '),
);

export interface PersonName {
  /** Titel, Vor- und Nachname getrennt; bei „Herr Muster" bleibt `given` leer. */
  title: string;
  given: string[];
  surname: string;
}

/** Zerlegt „Dr. Anna von der Heide" und „Heide, Anna"; `null` bei Funktion oder Firma. */
export function parsePersonName(fullName: string): PersonName | null {
  const plain = fullName
    .replace(/\([^)]*\)/g, ' ')
    .trim()
    .replace(SOLE_TRADER, '');
  if (LEGAL_FORM_TAIL.test(plain)) return null;
  const [first = '', ...afterComma] = plain.split(',').map((part) => part.trim());
  // „Muster, Anna" wird umgestellt, „Anna Muster, MBA" verliert nur den Titel.
  const reordered = afterComma.every(isTitle) ? [first] : [...afterComma, first];
  const tokens = reordered.join(' ').split(/\s+/).filter(Boolean);
  if (tokens.some(isGeneric)) return null;
  while (tokens.length > 0 && isTitle(tokens.at(-1)!)) tokens.pop();
  const titles: string[] = [];
  while (tokens.length > 0 && isTitle(tokens[0]!)) titles.push(tokens.shift()!);
  // Ein einzelnes Wort ist nur nach Titel oder Anrede sicher ein Nachname.
  if (tokens.length < (titles.length > 0 ? 1 : 2)) return null;
  let surnameAt = tokens.length - 1;
  while (surnameAt > 1 && PARTICLES.has(tokens[surnameAt - 1]!.toLowerCase())) surnameAt -= 1;
  return {
    title: titles.join(' '),
    given: tokens.slice(0, surnameAt),
    surname: tokens.slice(surnameAt).join(' '),
  };
}

/** Voller Name wie gepflegt oder ohne Titel und Zusätze. */
export function personPattern(fullName: string, name: PersonName): RegExp {
  if (name.given.length === 0) return wordPattern(fullName);
  const title = name.title ? `(?:${words(name.title)}\\s+)?` : '';
  const plain = [...name.given, name.surname].join(' ');
  return new RegExp(
    `${WORD_START}(?:${words(fullName)}|${title}${words(plain)})${wordEnd(plain)}`,
    'giu',
  );
}

/** Einzeln verwendete Namensteile, auch die Hälften von Doppelnamen; Kürzel wären zu unscharf. */
export function nameParts(
  name: PersonName,
): Array<{ kind: 'NACHNAME' | 'VORNAME'; value: string }> {
  const core = name.surname.split(' ').at(-1)!;
  const parts = [
    ...[name.surname, core, ...core.split('-')].map((value) => ({
      kind: 'NACHNAME' as const,
      value,
    })),
    ...name.given
      .flatMap((value) => [value, ...value.split('-')])
      .map((value) => ({ kind: 'VORNAME' as const, value })),
  ];
  return parts.filter(
    ({ value }, index) =>
      letterCount(value) >= 2 &&
      // Bindewörter („Anna und Max Muster") sind keine Namen.
      /\p{Lu}/u.test(value) &&
      parts.findIndex((other) => other.value === value) === index,
  );
}

/** Firmenname ohne Rechtsform („Beispiel Handels" zu „Beispiel Handels GmbH & Co. KG"). */
export function companyCore(name: string): string | null {
  const core = name.replace(LEGAL_FORM_TAIL, '').trim();
  if (core === name.trim() || core.length < 4 || isGeneric(core)) return null;
  return core;
}

// --- Unbekannte Angaben (Heuristik) -------------------------------------------

/** Begrenzt, sonst wäre die Suche in langen Ketten wie „A.B.C.…" quadratisch. */
const NAME_WORD = `[\\p{L}\\p{N}_&.${APOSTROPHES}-]{0,60}`;
/** Ganze Zahl in jeder Gruppierung, auch „1500.-" und „1500,--". */
const NUMBER = `\\d+(?:[.,'’]\\d+| \\d{3}(?!\\d))*(?:[.,]?[${DASHES}]{1,2})?`;
/** Betrag oder Spanne: „1500–2000", „1500 bis 2000", „zwischen 1500 und 2000". */
const AMOUNT =
  `(?:(?<=[Zz]wischen )${NUMBER} und |${NUMBER}(?:\\s?[${DASHES}]\\s?|\\sbis(?: zu)?\\s))?` +
  NUMBER;
const MAGNITUDE = `(?:[Tt](?:sd\\.?|ausend)|[Mm]io\\.?|[Mm]illionen?|[Mm]rd\\.?|[Mm]illiarden?)${WORD_END}`;
const CURRENCY =
  `(?:(?:[TkK]\\s?)?(?:€|[Ee][Uu][Rr](?:[Oo][Ss]?)?${WORD_END})|(?:US-?)?\\$|£|` +
  `(?:CHF|USD|GBP|DM|Franken|(?:US-)?Dollar)${WORD_END})`;
const MONTH =
  '(?:Jan(?:uar|\\.)?|Feb(?:ruar|\\.)?|März|Mrz\\.?|Apr(?:il|\\.)?|Mai|Juni?\\.?|Juli?\\.?|' +
  'Aug(?:ust|\\.)?|Sept?(?:ember|\\.)?|Okt(?:ober|\\.)?|Nov(?:ember|\\.)?|Dez(?:ember|\\.)?)';
const TAX_NUMBER_LABEL =
  '(?:Steuernummer|Steuer-?Nr\\.?|St\\.?\\s?-?\\s?Nr\\.?)[\\s:]*(?:(?:ist|lautet)\\s+)?';
const TAX_ID_LABEL =
  `${WORD_START}(?:Steuer-?ID|(?:Steuer-?)?Id\\.?-?\\s?Nr|(?:Steuer)?Identifikationsnummer)` +
  '[.\\s:]{0,3}';
const PHONE_LABEL =
  `${WORD_START}(?:Tele(?:fon|fax)|Tel|Fax|Mobil(?:telefon)?|Handy|Rufnummer|Durchwahl)` +
  '(?:[ -]?(?:nummer|Nr))?[.\\s:]{0,3}';

/** Reihenfolge zählt: Eindeutigere Muster vor unscharfen (Telefon zuletzt). */
export const HEURISTICS: Array<[RegExp, string]> = [
  // E-Mail-Adressen Dritter (Lieferanten, Gegenseite, Behörden). Kontakt-Mails
  // sind dann bereits deterministisch ersetzt; beide teilen sich [EMAIL_n].
  [
    /(?<![\p{L}\p{N}._%+-])[\p{L}\p{N}._%+-]+@[\p{L}\p{N}.-]+\.\p{L}{2,}(?![\p{L}\p{N}])/gu,
    'EMAIL',
  ],
  // Bindestrich-Firmen wie „M-GmbH", „T-GmbH".
  [new RegExp(`${WORD_START}\\p{Lu}[\\p{L}\\p{N}_]*-(?:${LEGAL_FORM})${WORD_END}`, 'gu'), 'FIRMA'],
  // Mehrwort-Firmen wie „Mustermann GmbH", „Beispiel & Co. KG".
  [
    new RegExp(
      `${WORD_START}\\p{Lu}${NAME_WORD}(?:\\s+[\\p{Lu}&]${NAME_WORD}){0,4}\\s+` +
        `(?:${LEGAL_FORM})(?:\\s*&\\s*Co\\.?\\s*KG)?${WORD_END}`,
      'gu',
    ),
    'FIRMA',
  ],
  // IBAN: groß geschrieben auch mit Buchstaben (NL, GB, FR …), sonst nur mit Ziffern.
  [
    new RegExp(
      `\\b(?=[A-Z]{2}(?:[A-Z\\s-]*\\d){10})[A-Z]{2}\\d{2}[\\s-]?[A-Z\\d]{4}` +
        '(?:[\\s-]?(?=[A-Z]*\\d)[A-Z\\d]{4}){1,6}(?:[\\s-]?(?=[A-Z]*\\d)[A-Z\\d]{1,3})?\\b',
      'gu',
    ),
    'IBAN',
  ],
  [/\b[A-Za-z]{2}\d{2}(?:\s?\d){11,30}\b/gu, 'IBAN'],
  [/\b[a-z]{2}\d{2}(?=[a-z\d]{0,24}\d{6})[a-z\d]{11,30}\b/giu, 'IBAN'],
  // Beträge mit nach- oder vorangestellter Währung, Millionen auch ohne.
  [
    new RegExp(
      `(?<!\\d)(?<!\\d[.,'’])${AMOUNT}\\s?(?:${MAGNITUDE}(?:\\s?${CURRENCY})?|${CURRENCY})`,
      'gu',
    ),
    'BETRAG',
  ],
  [new RegExp(`${WORD_START}${CURRENCY}\\s?${AMOUNT}(?:\\s?${MAGNITUDE})?(?!\\d)`, 'gu'), 'BETRAG'],
  // Datum numerisch (1.4.2026, 01/04/2026, 2026-04-01) und mit Monatsname.
  [/\b\d{1,2}\.\s?\d{1,2}\.\s?\d{2,4}\b/gu, 'DATUM'],
  [/(?<![\d/-])\d{1,2}([/-])\d{1,2}\1\d{4}(?![\d/-])/gu, 'DATUM'],
  [/(?<![\d/-])\d{4}([/-])\d{2}\1\d{2}(?![\d/-])/gu, 'DATUM'],
  [new RegExp(`\\b\\d{1,2}\\.?\\s?${MONTH}\\s?\\d{2,4}\\b`, 'giu'), 'DATUM'],
  [/\b(?:DE(?:\s?\d){9}|ATU\s?\d{8})\b/giu, 'USTID'],
  [
    new RegExp(`${WORD_START}(?:HR\\s?[AB]|GnR)(?:-?\\s?Nr\\.?)?\\s?\\d{2,7}${WORD_END}`, 'gu'),
    'REGISTER',
  ],
  // Steuernummer: mit Bezeichnung in jeder Gruppierung, sonst die Länderformate
  // (12/345/67890, 123/4567/8901, 12/345/6789/0, 12345/67890) oder das
  // 13-stellige Bundesformat.
  [
    new RegExp(`(?<=${TAX_NUMBER_LABEL})\\d(?:[\\s/.${DASHES}]{0,3}\\d){9,12}(?!\\d)`, 'giu'),
    'STNR',
  ],
  [/(?<![\d/])\d{2,3}\/\d{3,4}\/(?:\d{4}\/\d|\d{4,5})(?![\d/])/gu, 'STNR'],
  [/(?<![\d/])\d{5}\/\d{5}(?![\d/])/gu, 'STNR'],
  [/(?<![\d+/.,] ?)(?:\d{2,3} \d{3} \d{5}|\d{3} \d{4} \d{4})(?! ?\d)/gu, 'STNR'],
  [/\b\d{4}0\d{8}\b/gu, 'STNR'],
  // Steuerliche Identifikationsnummer (11 Ziffern, auch 2-3-3-3 gruppiert), mit
  // Bezeichnung in jeder Gruppierung.
  [new RegExp(`(?<=${TAX_ID_LABEL})[1-9](?:[ /.${DASHES}]?\\d){10}(?!\\d)`, 'giu'), 'IDNR'],
  [/(?<![\d+])[1-9]\d ?\d{3} ?\d{3} ?\d{3}(?!\d)/gu, 'IDNR'],
  // Telefon mit Bezeichnung in jeder Schreibweise, sonst mit Landes- oder Ortsvorwahl.
  [new RegExp(`(?<=${PHONE_LABEL})\\d(?:[ ()/.${DASHES}]{0,3}\\d){4,14}(?!\\d)`, 'giu'), 'TEL'],
  [
    new RegExp(
      `(?<![\\d+/])(?:\\+|00)[1-9]\\d{0,2}[ ()/.${DASHES}]{0,3}` +
        `(?:\\d[ ()/.${DASHES}]{0,3}){6,12}(?<=\\d)(?!\\d)`,
      'gu',
    ),
    'TEL',
  ],
  [
    new RegExp(
      `(?<![\\d+/])\\(?0[1-9]\\d{1,4}\\)?[ /${DASHES}]{0,3}\\d(?:[ /${DASHES}]?\\d){4,9}(?!\\d)`,
      'gu',
    ),
    'TEL',
  ],
];
