// Dieselbe Buchung aus zwei Auszügen (TX1-BNK-001).
//
// Auszüge überschneiden sich, und dieselbe Buchung kommt aus CSV und CAMT nicht
// gleich an. Umgekehrt gibt es zwei echte Buchungen, die gleich aussehen. Dieser
// Baustein vergleicht einen Auszug mit den gespeicherten Buchungen seines Zeitraums
// und teilt jede Zeile ein: schon bekannt, neu, oder neu mit der Frage, ob es
// dieselbe ist. Still verworfen wird nur, was der Auszug sicher wiederholt.
//
// Viele Umsatzlisten nennen ihr Konto nicht. Ob zwei Auszüge vom selben Konto sind,
// zeigt dann nur ihr Inhalt; deshalb vergleicht er mit jedem früheren Auszug für sich.
//
// Zeilen derselben Datei vergleicht er nie miteinander: Zwei gleiche in einer
// Datei sind zwei Buchungen.

import {
  ibanKey,
  nameWords,
  type BankLine,
  type BankTransaction,
  type StatementKind,
} from './bank';

/** Eine Zeile des Auszugs mit dem Fingerabdruck ihrer Angaben. */
export interface Arrival {
  line: BankLine;
  base: string;
}

/** Was aus einer Zeile wird; ohne `known` legt der Dienst sie an. */
export interface Sorted extends Arrival {
  /** Diese gespeicherte Buchung ist es schon. */
  known?: BankTransaction;
  /** Neu, aber vielleicht dieselbe wie diese gespeicherte: Die Nutzerin entscheidet. */
  suspect?: BankTransaction;
}

/** Was der neue Auszug für einer ist. */
interface Statement {
  kind: StatementKind;
  /**
   * Er enthält alle Buchungen seiner Tage (Umsatzliste, Tagesauszug, Abruf bei
   * der Bank), nicht nur einzelne (Avis, untertägiger Auszug).
   */
  wholeDays: boolean;
}

/**
 * Ob die gespeicherte Buchung aus einem anderen Format kam oder das niemand mehr
 * weiß: Dann beweisen verschiedene Kennungen der Bank keine zweite Buchung.
 */
const otherKind = ({ statementKind }: BankTransaction, { kind }: Statement) =>
  statementKind !== kind;

/**
 * Warum eine Zeile und eine gespeicherte Buchung dieselbe sein können:
 * - `same`: Die Bank nennt dieselbe Kennung (`bankRef`).
 * - `equal`: Alle Angaben sind gleich, und keine Kennung spricht dagegen.
 * - `renumbered`: Alle Angaben sind gleich, die Kennungen der Bank verschieden.
 * - `text`: Tag, Betrag und Gegenseite passen, der eine Zweck steckt im anderen.
 * - `similar`: Tag, Betrag und Gegenseite passen, und die Angaben kommen erkennbar
 *   aus zwei Formaten. Zweck oder Kennung sagen dann nichts darüber.
 */
type Why = 'same' | 'equal' | 'renumbered' | 'text' | 'similar';

interface Pair {
  arrival: Arrival;
  stored: BankTransaction;
  why: Why;
}

/** Der Fingerabdruck der Angaben ohne die laufende Nummer dahinter. */
export const fingerprintBase = (fingerprint: string): string =>
  fingerprint.slice(0, Math.max(0, fingerprint.lastIndexOf('#')));

/** Beide genannt und verschieden. Fehlt eine Angabe, spricht sie nicht dagegen. */
const differ = (a: string | undefined, b: string | undefined) => !!a && !!b && a !== b;

/** Die Wörter eines Textes zum Vergleichen: klein, ohne Umlaute und Satzzeichen. */
const wordsOf = (text: string): string[] =>
  text
    .toLowerCase()
    .replace(/ä/g, 'ae')
    .replace(/ö/g, 'oe')
    .replace(/ü/g, 'ue')
    .replace(/ß/g, 'ss')
    .split(/[^a-z0-9]+/)
    .filter(Boolean);

interface Words {
  list: string[];
  set: ReadonlySet<string>;
  joined: string;
}

function wordsIn(text: string): Words {
  const list = wordsOf(text);
  return { list, set: new Set(list), joined: list.join('') };
}

/** Ob der eine Text im anderen steckt, gleich wo Leerzeichen und Satzzeichen stehen. */
function sameText(a: Words, b: Words): boolean {
  if (a.joined === b.joined) return true;
  const [short, long] = a.list.length <= b.list.length ? [a, b] : [b, a];
  return short.list.length > 0 && short.list.every((word) => long.set.has(word));
}

/** So viele Zeichen braucht der Anfang eines Textes, um ihn wiederzuerkennen. */
const CUT_LENGTH = 12;

/**
 * Ob der eine Text der Anfang des anderen ist: Manche Banken kürzen den Zweck,
 * mitten im Wort, und brechen ihn an anderer Stelle um.
 */
function cutText(a: Words, b: Words): boolean {
  const [short, long] = a.joined.length <= b.joined.length ? [a, b] : [b, a];
  return short.joined.length >= CUT_LENGTH && long.joined.startsWith(short.joined);
}

/** Eine Buchung, einmal für viele Vergleiche aufbereitet. */
interface Facts {
  party: Words;
  /** Die Wörter der Gegenseite, die einen Namen ausmachen (`namesMatch`). */
  names: readonly string[];
  purpose: Words;
  iban: string;
  account: string;
  bankRef: string;
}

const factsOf = (line: BankLine): Facts => ({
  party: wordsIn(line.counterparty),
  names: nameWords(line.counterparty),
  purpose: wordsIn(line.purpose),
  iban: ibanKey(line.counterpartyIban),
  account: ibanKey(line.accountIban),
  bankRef: line.bankRef ?? '',
});

const bothNamed = (a: Facts, b: Facts) => a.party.list.length > 0 && b.party.list.length > 0;

/** Dasselbe eigene Konto und dieselbe Gegenseite, soweit beide sie nennen. */
const sameSides = (a: Facts, b: Facts): boolean =>
  !differ(a.iban, b.iban) &&
  !differ(a.account, b.account) &&
  (!bothNamed(a, b) ||
    sameText(a.party, b.party) ||
    a.names.some((word) => b.names.includes(word)));

/** Ob eine Angabe nur auf einer Seite steht, wie zwischen zwei Dateiformaten üblich. */
const otherFormat = (a: BankLine, b: BankLine) =>
  !a.counterpartyIban !== !b.counterpartyIban ||
  !a.bankRef !== !b.bankRef ||
  !a.accountIban !== !b.accountIban;

/** Ob beide dasselbe eigene Konto nennen. */
const sameAccount = (a: BankLine, b: BankLine) =>
  !!a.accountIban && ibanKey(a.accountIban) === ibanKey(b.accountIban);

function groupBy<T>(items: readonly T[], keyOf: (item: T) => string): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const item of items) {
    const key = keyOf(item);
    const group = groups.get(key);
    if (group) group.push(item);
    else groups.set(key, [item]);
  }
  return groups;
}

interface Entry {
  entry: BankTransaction;
  facts: Facts;
}

/**
 * Buchungen nach den Wörtern eines ihrer Texte geordnet: So vergleicht ein langer
 * Auszug mit vielen gleichen Beträgen nicht jede Zeile mit jeder Buchung.
 */
interface TextIndex {
  textOf(facts: Facts): Words;
  byWord: Map<string, Entry[]>;
  /** Jede Buchung nur unter dem seltensten Wort ihres Textes; ohne Text unter „". */
  byRarest: Map<string, Entry[]>;
}

function byWords(entries: readonly Entry[], wordsFor: (facts: Facts) => Iterable<string>) {
  const index = new Map<string, Entry[]>();
  for (const item of entries)
    for (const word of wordsFor(item.facts)) {
      const list = index.get(word);
      if (list) list.push(item);
      else index.set(word, [item]);
    }
  return index;
}

function textIndex(entries: readonly Entry[], textOf: (facts: Facts) => Words): TextIndex {
  const byWord = byWords(entries, (facts) => textOf(facts).set);
  const byRarest = groupBy(entries, ({ facts }) => rarestOf(textOf(facts), byWord) ?? '');
  return { textOf, byWord, byRarest };
}

/** Das Wort, das in den wenigsten Buchungen steht; `undefined`, wenn eines in keiner steht. */
function rarestOf(text: Words, byWord: ReadonlyMap<string, Entry[]>): string | undefined {
  let best: string | undefined;
  let count = Infinity;
  for (const word of text.set) {
    const size = byWord.get(word)?.length ?? 0;
    if (size < count) [best, count] = [word, size];
  }
  return count === 0 ? undefined : best;
}

/** Die erste passende Buchung, deren Text in `text` steckt oder ihn enthält (`sameText`). */
function sameTextIn(
  { textOf, byWord, byRarest }: TextIndex,
  text: Words,
  fits: (item: Entry) => boolean,
): Entry | undefined {
  const find = (list: readonly Entry[] | undefined) =>
    list?.find((item) => fits(item) && sameText(textOf(item.facts), text));
  if (text.list.length === 0) return find(byRarest.get(''));
  // Wer alle Wörter enthält, enthält das seltenste; wer ganz darin steckt, steht unter einem davon.
  const around = rarestOf(text, byWord);
  const hit = around === undefined ? undefined : find(byWord.get(around));
  if (hit) return hit;
  for (const word of text.set) {
    const inside = find(byRarest.get(word));
    if (inside) return inside;
  }
  return undefined;
}

/**
 * Bildet Paare, das Sicherste zuerst. Eine gespeicherte Buchung steht für
 * höchstens eine Zeile: Die zweite gleiche ist eine weitere Buchung.
 */
function pairsOf(
  arrivals: readonly Arrival[],
  stored: readonly BankTransaction[],
  statement: Statement,
): Pair[] {
  const pairs: Pair[] = [];
  const taken = new Set<unknown>();
  const pairUp = (arrival: Arrival, entry: BankTransaction, why: Why) => {
    taken.add(arrival).add(entry);
    pairs.push({ arrival, stored: entry, why });
  };
  /** Geht beide Listen einmal durch und paart die noch freien der Reihe nach. */
  const zip = (from: readonly Arrival[], to: readonly BankTransaction[], why: Why) => {
    let next = 0;
    for (const arrival of from) {
      if (taken.has(arrival)) continue;
      while (next < to.length && taken.has(to[next])) next += 1;
      if (next >= to.length) return;
      pairUp(arrival, to[next]!, why);
    }
  };

  // Eine schon als doppelt gefragte Buchung kommt zuletzt: Die Frage nennt so die erste.
  const ordered = [...stored].sort((a, b) => Number(!!a.duplicateOf) - Number(!!b.duplicateOf));

  // Gleiche Angaben, je Konto: erst dieselbe Kennung der Bank, dann ohne Kennung, dann verschiedene.
  const sameFacts = groupBy(ordered, ({ fingerprint }) => fingerprintBase(fingerprint));
  for (const [base, group] of groupBy(arrivals, (arrival) => arrival.base)) {
    const twins = sameFacts.get(base);
    if (!twins) continue;
    const byRef = groupBy(twins, ({ bankRef }) => bankRef ?? '');
    for (const [account, lines] of groupBy(group, ({ line }) => ibanKey(line.accountIban))) {
      // Die mit demselben Konto zuerst, danach die ohne Kontoangabe.
      const own = (entries: readonly BankTransaction[] | undefined) =>
        (entries ?? [])
          .filter(({ accountIban }) => !differ(account, ibanKey(accountIban)))
          .sort((a, b) => Number(!!b.accountIban) - Number(!!a.accountIban));
      for (const [ref, same] of groupBy(lines, ({ line }) => line.bankRef ?? ''))
        if (ref) zip(same, own(byRef.get(ref)), 'same');
      const entries = own(twins);
      const unmarked = lines.filter(({ line }) => !line.bankRef);
      zip(unmarked, entries, 'equal');
      zip(lines, own(byRef.get('')), 'equal');
      zip(lines, entries, 'renumbered');
    }
  }

  // Andere Angaben: Tag und Betrag müssen passen, dann entscheiden Seiten und Zweck.
  const dayOf = ({ bookingDate, amountCents }: BankLine) => `${bookingDate} ${amountCents}`;
  const storedDays = new Set(ordered.filter((entry) => !taken.has(entry)).map(dayOf));
  const left = arrivals
    .filter((arrival) => !taken.has(arrival) && storedDays.has(dayOf(arrival.line)))
    .map((arrival) => ({ arrival, facts: factsOf(arrival.line) }));
  const wantedDays = new Set(left.map(({ arrival }) => dayOf(arrival.line)));
  const rest = ordered
    .filter((entry) => !taken.has(entry) && wantedDays.has(dayOf(entry)))
    .map((entry): Entry => ({ entry, facts: factsOf(entry) }));
  const free = (item: Entry) => !taken.has(item.entry);

  /** Bildet ein Paar mit der ersten freien Buchung aus `find`. */
  const pick = (
    why: Why,
    find: (
      facts: Facts,
      day: string,
      fits: (item: Entry) => boolean,
      line: BankLine,
    ) => Entry | undefined,
  ) => {
    for (const { arrival, facts } of left) {
      if (taken.has(arrival)) continue;
      const fits = (item: Entry) => free(item) && sameSides(facts, item.facts);
      const fit = find(facts, dayOf(arrival.line), fits, arrival.line);
      if (fit) pairUp(arrival, fit.entry, why);
    }
  };
  const byRef = groupBy(rest, ({ entry }) => `${dayOf(entry)} ${entry.bankRef ?? ''}`);
  pick('same', ({ bankRef }, day, fits) =>
    bankRef ? byRef.get(`${day} ${bankRef}`)?.find(fits) : undefined,
  );

  // Ab hier trennen zwei verschiedene Kennungen: Die Bank führt sie als zwei Buchungen. Zwischen
  // zwei Formaten ist das nicht sicher; dort bleibt es bei der Frage (`similar`).
  const oneRef = (facts: Facts, item: Entry) => !facts.bankRef || !item.facts.bankRef;
  // Zwei leere Zwecke sagen nur etwas, wenn beide die Gegenseite nennen.
  const told = (facts: Facts, item: Entry) =>
    facts.purpose.list.length > 0 || bothNamed(facts, item.facts);
  const textKey = (facts: Facts, day: string) =>
    `${day} ${facts.party.joined} ${facts.purpose.joined}`;
  const exact = groupBy(rest.filter(free), ({ entry, facts }) => textKey(facts, dayOf(entry)));
  pick('text', (facts, day, fits) =>
    exact
      .get(textKey(facts, day))
      ?.find((item) => oneRef(facts, item) && told(facts, item) && fits(item)),
  );
  const days = groupBy(rest.filter(free), ({ entry }) => dayOf(entry));
  const byPurpose = new Map(
    [...days].map(([day, items]) => [day, textIndex(items, (facts) => facts.purpose)]),
  );
  pick('text', (facts, day, fits) => {
    const index = byPurpose.get(day);
    return (
      index &&
      sameTextIn(
        index,
        facts.purpose,
        (item) => oneRef(facts, item) && told(facts, item) && fits(item),
      )
    );
  });
  // Ein gekürzter Zweck: Beide Texte beginnen gleich, die Wörter gleichen sich nicht.
  const startOf = (facts: Facts, day: string) =>
    `${day} ${facts.purpose.joined.slice(0, CUT_LENGTH)}`;
  const byStart = groupBy(rest.filter(free), ({ entry, facts }) => startOf(facts, dayOf(entry)));
  pick('text', (facts, day, fits) =>
    byStart
      .get(startOf(facts, day))
      ?.find(
        (item) =>
          free(item) &&
          oneRef(facts, item) &&
          cutText(facts.purpose, item.facts.purpose) &&
          fits(item),
      ),
  );

  // Fehlt der Zweck auf einer Seite, sagt er nichts. Steht auf beiden etwas anderes, ist es
  // vielleicht doch dieselbe: Die Formate nennen Verschiedenes, oder ein Auszug mit allen
  // Buchungen seiner Tage lässt die gespeicherte desselben Kontos aus. Mit zwei Kennungen
  // bleibt ein Zweck übrig, der im anderen steckt.
  const silent = (facts: Facts, item: Entry, line: BankLine) =>
    facts.purpose.list.length === 0 ||
    item.facts.purpose.list.length === 0 ||
    otherFormat(line, item.entry) ||
    (statement.wholeDays && sameAccount(line, item.entry)) ||
    (!oneRef(facts, item) &&
      (sameText(facts.purpose, item.facts.purpose) || cutText(facts.purpose, item.facts.purpose)));
  const byParty = new Map(
    [...groupBy(rest.filter(free), ({ entry }) => dayOf(entry))].map(([day, items]) => [
      day,
      {
        items,
        text: textIndex(items, (facts) => facts.party),
        names: byWords(items, (facts) => new Set(facts.names)),
      },
    ]),
  );
  pick('similar', (facts, day, fits, line) => {
    const index = byParty.get(day);
    if (!index) return undefined;
    const wanted = (item: Entry) =>
      (oneRef(facts, item) || otherKind(item.entry, statement)) &&
      silent(facts, item, line) &&
      fits(item);
    if (facts.party.list.length === 0) return index.items.find(wanted);
    const hit = sameTextIn(index.text, facts.party, wanted);
    if (hit) return hit;
    for (const word of facts.names) {
      const named = index.names.get(word)?.find(wanted);
      if (named) return named;
    }
    // Buchungen ohne Gegenseite: Nichts spricht dagegen.
    return index.text.byRarest.get('')?.find(wanted);
  });
  return pairs;
}

/** Liegt mehr Zeit zwischen zwei älteren Buchungen, kamen sie nicht aus demselben Auszug. */
const PAUSE_MS = 1000;

/**
 * Die Kennung der Auszüge, aus denen eine Buchung stammt: Auszüge, die sich
 * überschneiden, tragen dieselbe, denn sie sind vom selben Konto. Buchungen aus
 * STORE_VERSION 7 und davor haben keine, nur jede ihren eigenen Zeitpunkt,
 * Millisekunden nach der vorigen. Für sie gilt als ein Auszug, was ohne Pause
 * hereinkam; ein neuer, der ihn fortsetzt, trägt einen dieser Zeitpunkte.
 */
function sourcesIn(stored: readonly BankTransaction[]): (entry: BankTransaction) => string {
  const keyOf = ({ sourceId, importedAt }: BankTransaction) => sourceId ?? importedAt;
  const times = [...new Set(stored.map(keyOf))].filter((key) => /^\d{4}-\d\d-\d\dT/.test(key));
  const starts = new Map<string, string>();
  let start = '';
  let before = -Infinity;
  for (const time of times.sort()) {
    const at = Date.parse(time);
    if (at - before > PAUSE_MS) start = time;
    before = at;
    starts.set(time, start);
  }
  return (entry) => starts.get(keyOf(entry)) ?? keyOf(entry);
}

const SURE: ReadonlySet<Why> = new Set(['same', 'equal', 'text']);

/** Ein früherer Auszug, verglichen mit dem neuen. */
interface Source {
  id: string;
  entries: readonly BankTransaction[];
  pairs: readonly Pair[];
  /** Welche Paare als dieselbe Buchung zählen. */
  counted: ReadonlySet<Why>;
}

function sourcesOf(
  arrivals: readonly Arrival[],
  stored: readonly BankTransaction[],
  sourceOf: (entry: BankTransaction) => string,
  statement: Statement,
): Source[] {
  const byDay = groupBy(arrivals, ({ line }) => line.bookingDate);
  return [...groupBy(stored, sourceOf)].map(([id, entries]) => {
    const days = new Set(entries.map(({ bookingDate }) => bookingDate));
    const near = [...days].flatMap((day) => byDay.get(day) ?? []);
    const pairs = pairsOf(near, entries, statement);
    // Manche Banken vergeben die Kennung je Auszug neu. Eine einzelne mit anderer Kennung ist
    // eine eigene Buchung; kommen mehrere genau so wieder und keine mit ihrer alten, sind es dieselben.
    const renumbered =
      !pairs.some(({ why }) => why === 'same') &&
      pairs.filter(({ why }) => why === 'renumbered').length > 1;
    return { id, entries, pairs, counted: renumbered ? new Set([...SURE, 'renumbered']) : SURE };
  });
}

const BANK_NAMES = /bank|sparkasse|raiffeisen/;
const FEE_WORDS =
  /entgelt|gebuehr|kontofuehrung|buchungsposten|buchungskosten|kartenpreis|zins|abschluss|provision|porto|ueberziehung/;

/**
 * Ob die Bank selbst abgebucht oder gutgeschrieben haben kann, etwa ein Entgelt:
 * Beide Seiten nennen keine Gegenseite, oder Name oder Zweck klingen danach.
 */
function byBank(line: BankLine, stored: BankLine): boolean {
  const joined = (text: string) => wordsOf(text).join('');
  const party = joined(line.counterparty || stored.counterparty);
  return (
    !party ||
    BANK_NAMES.test(party) ||
    FEE_WORDS.test(party + joined(line.purpose + stored.purpose))
  );
}

/**
 * Wie viele verschiedene Buchungen die Paare belegen. Ein Entgelt oder ein Zins
 * kommt jeden Monat gleich und auf jedem Konto derselben Bank: Eine Abbuchung
 * ohne Bankverbindung der Gegenseite zählt deshalb nur einmal, gleich an wie
 * vielen Tagen, ebenso eine Buchung ohne jede Gegenseite. `feesOnly`: Alle
 * können von der Bank selbst sein (`byBank`).
 */
function evidenceOf(pairs: readonly Pair[]): { count: number; feesOnly: boolean } {
  const seen = new Set<string>();
  let feesOnly = true;
  const perDay = new Map<string, number>();
  for (const { arrival, stored } of pairs) {
    const { bookingDate, amountCents, counterparty, counterpartyIban } = arrival.line;
    const recurring =
      !counterpartyIban &&
      !stored.counterpartyIban &&
      (amountCents < 0 || (!counterparty && !stored.counterparty));
    const party = recurring ? wordsOf(counterparty || stored.counterparty).join('') : '';
    if (!recurring || !byBank(arrival.line, stored)) feesOnly = false;
    const kind = `${amountCents} ${party}`;
    const nth = (perDay.get(`${bookingDate} ${kind}`) ?? 0) + 1;
    perDay.set(`${bookingDate} ${kind}`, nth);
    seen.add(recurring ? `${kind} ${nth}` : `${bookingDate} ${kind} ${nth}`);
  }
  return { count: seen.size, feesOnly };
}

const spanOf = (days: readonly string[]) => ({
  first: days.reduce((a, b) => (a < b ? a : b), days[0] ?? ''),
  last: days.reduce((a, b) => (a > b ? a : b), ''),
});

/**
 * Wie sicher der neue Auszug diesen früheren wiederholt: die Zahl der Belege
 * dafür, 0, wenn er es nicht sicher tut. Beide kennen dann im selben Zeitraum
 * dieselben Buchungen. Tage, an denen einem eine Buchung des anderen fehlt,
 * sprechen dagegen; der letzte Tag eines Auszugs nicht, denn er mag mitten darin
 * abgerufen sein. Ein Auszug mit nur einzelnen Buchungen lässt zu Recht welche
 * aus: Dort zählt nur ein Tag, an dem beiden etwas fehlt.
 *
 * Ein einzelnes Paar genügt nie: Das Entgelt des Monats sieht auf zwei Konten
 * gleich aus. Fehlt nichts, genügen zwei verschiedene. Fehlt nur einem etwas,
 * braucht es drei, und je Tag, an dem beiden etwas fehlt, drei mehr. Gleichen sich
 * nur Entgelte (`feesOnly`), braucht es ebenso drei mehr: Zwei davon nimmt
 * dieselbe Bank am selben Tag auf jedem Konto.
 */
function repetition(
  { entries, pairs, counted }: Source,
  arrivals: readonly Arrival[],
  known: ReadonlySet<Arrival>,
  wholeDays: boolean,
): number {
  // Buchungen eines anderen eigenen Kontos fehlen zu Recht.
  const accounts = new Set(arrivals.map(({ line }) => ibanKey(line.accountIban)));
  const theirs = new Set(entries.map(({ accountIban }) => ibanKey(accountIban)));
  const comparable = (account: string, others: ReadonlySet<string>) =>
    !account || others.has('') || others.has(account);

  const paired = new Set(pairs.map(({ stored }) => stored));
  const absent = entries
    .filter((entry) => !paired.has(entry) && comparable(ibanKey(entry.accountIban), accounts))
    .map(({ bookingDate }) => bookingDate);
  const added = arrivals
    .filter(
      (arrival) => !known.has(arrival) && comparable(ibanKey(arrival.line.accountIban), theirs),
    )
    .map(({ line }) => line.bookingDate);
  const [absentDays, addedDays] = [new Set(absent), new Set(added)];
  const inside = (days: ReadonlySet<string>, others: ReadonlySet<string>, all: string[]) => {
    const { first, last } = spanOf(all);
    return [...days].filter((day) => others.has(day) || (wholeDays && day >= first && day < last))
      .length;
  };
  const missing = inside(
    absentDays,
    addedDays,
    arrivals.map(({ line }) => line.bookingDate),
  );
  const extra = inside(
    addedDays,
    absentDays,
    entries.map(({ bookingDate }) => bookingDate),
  );
  const { count, feesOnly } = evidenceOf(pairs.filter(({ why }) => counted.has(why)));
  const needed =
    (missing + extra === 0 ? 2 : 3 * (1 + Math.min(missing, extra))) + (feesOnly ? 3 : 0);
  return count >= needed ? count : 0;
}

/**
 * Teilt die Zeilen eines Auszugs ein. `stored` sind die gespeicherten Buchungen
 * seines ganzen Zeitraums, nicht nur seiner Tage: Sonst fiele nicht auf, dass ihm
 * welche fehlen.
 *
 * Schon bekannt ist eine Zeile mit derselben Kennung der Bank. Bei gleichen
 * Angaben ohne Kennung ist sie es, wenn beide dasselbe Konto nennen und der
 * Auszug alle Buchungen des Tages enthält, oder wenn er den früheren Auszug
 * wiederholt, aus dem die gespeicherte stammt (`repetition`). Sonst fragt taxone.
 *
 * `sourceId` nennt den früheren Auszug, den dieser fortsetzt; fehlt sie, setzt er keinen fort.
 */
export function sortArrivals(
  arrivals: readonly Arrival[],
  stored: readonly BankTransaction[],
  statement: Statement,
): { lines: Sorted[]; sourceId?: string } {
  const { wholeDays } = statement;
  const sourceOf = sourcesIn(stored);
  const sources = sourcesOf(arrivals, stored, sourceOf, statement);
  const known = new Set(sources.flatMap(({ pairs }) => pairs.map(({ arrival }) => arrival)));
  const repeated = sources
    .map((source) => ({ source, evidence: repetition(source, arrivals, known, wholeDays) }))
    .filter(({ evidence }) => evidence > 0)
    .sort((a, b) => b.evidence - a.evidence)
    .map(({ source }) => source);

  // Erst die Paare mit den wiederholten Auszügen, dann der Rest mit allem, was noch frei ist.
  const byArrival = new Map<Arrival, Pair>();
  const taken = new Set<BankTransaction>();
  const accept = (pairs: readonly Pair[]) => {
    for (const pair of pairs) {
      if (byArrival.has(pair.arrival) || taken.has(pair.stored)) continue;
      byArrival.set(pair.arrival, pair);
      taken.add(pair.stored);
    }
  };
  for (const { pairs, counted } of repeated) accept(pairs.filter(({ why }) => counted.has(why)));
  accept(
    pairsOf(
      arrivals.filter((arrival) => !byArrival.has(arrival)),
      stored.filter((entry) => !taken.has(entry)),
      statement,
    ),
  );

  const countedIn = new Map(repeated.map(({ id, counted }) => [id, counted]));
  const renumbers = sources.some(({ counted }) => counted.has('renumbered'));
  /** Dazu ist schon gefragt: Dieselbe Datei noch einmal stellt die Frage nicht noch einmal, auch nach dem Nein. */
  const asked = new Set(
    stored.flatMap(({ duplicateOf, distinctFrom }) => duplicateOf ?? distinctFrom ?? []),
  );

  const lines = arrivals.map((arrival): Sorted => {
    const pair = byArrival.get(arrival);
    if (!pair) return arrival;
    const { stored: entry, why } = pair;
    const counts = countedIn.get(sourceOf(entry))?.has(why) ?? false;
    // Ein Auszug mit allen Buchungen des Tages nennt auch die schon bekannte desselben Kontos.
    const certain = wholeDays && sameAccount(arrival.line, entry);
    const isKnown: Record<Why, boolean> = {
      same: true,
      equal:
        counts || certain || asked.has(entry.id) || !!entry.duplicateOf || !!entry.distinctFrom,
      renumbered: counts && wholeDays,
      text: (counts && (certain || otherFormat(arrival.line, entry))) || !!entry.duplicateOf,
      similar: !!entry.duplicateOf,
    };
    if (isKnown[why]) return { ...arrival, known: entry };
    // Zwei Kennungen im selben Format: Die Bank führt sie als zwei Buchungen.
    if (why === 'renumbered' && !renumbers && !otherKind(entry, statement)) return arrival;
    return { ...arrival, suspect: entry };
  });
  return { lines, ...(repeated[0] ? { sourceId: repeated[0].id } : {}) };
}
