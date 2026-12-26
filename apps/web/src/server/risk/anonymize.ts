// =============================================================================
// Anonymisierungsschicht (§ 203 StGB) — bevor irgendetwas TaxTronik Richtung
// n8n verlässt.
//
// Drei Stufen, jeweils auf dem normalisierten Text (NFC, einfacher Leerraum):
//  1. DETERMINISTISCH: bekannte Personen, Adressen und Kennnummern aus den
//     Stammdaten werden durch stabile Platzhalter ersetzt, auch gebeugt,
//     anders gruppiert oder umschrieben.
//  2. HEURISTISCH (best-effort): Firmen-Suffixe, IBAN, Steuernummern, Beträge,
//     Datumsangaben, Telefonnummern Dritter.
//  3. NAMENSTEILE: einzeln stehende Nach- und Vornamen bekannter Personen und
//     der Firmenname ohne Rechtsform. Sie können auch ein gewöhnliches Wort sein.
// Stufe 2 und 3 sind unsicher → die UI hebt diese Treffer in der Vorschau
// hervor und der Berater prüft/schwärzt vor dem Senden.
//
// `mapping` (Platzhalter→Original) verlässt TaxTronik NIE — es dient nur der
// De-Anonymisierung der n8n-Antwort (`deanonymize`) und wird RLS-geschützt am
// RiskResearchRequest gespeichert. Es enthält nur verwendete Platzhalter.
// =============================================================================

import {
  companyCore,
  exactPattern,
  HEURISTICS,
  nameParts,
  normalizeText,
  numberPattern,
  parsePersonName,
  personPattern,
  phonePattern,
  properNamePattern,
  streetName,
  streetPattern,
  unifyApostrophes,
  wordPattern,
} from './anonymize-patterns';

export interface AnonymizeClient {
  name: string;
  /** Bei natürlichen Personen werden auch Vor- und Nachname einzeln ersetzt. */
  kind?: 'NATPERS' | 'JURPERS' | 'PERSGES';
  datevNo?: string | null;
  addisonNo?: string | null;
  vatId?: string | null;
  /** Registernummern aus den GwG-Prüfungen. */
  registerNumbers?: Array<string | null>;
  /** Je Steuernummer alle bekannten Schreibweisen (Bundes- und Länderformat). */
  taxNumbers?: string[][];
  email?: string | null;
  street?: string | null;
  postalCode?: string | null;
  city?: string | null;
}

/** Bekannte Person zum Mandanten: Kontakt, Vertretung, Unterzeichnung. */
export interface AnonymizeContact {
  fullName: string;
  email?: string | null;
  phone?: string | null;
}

export interface AnonymizeResult {
  /** Anonymisierter Text. */
  text: string;
  /** Platzhalter→Original. NIE an n8n senden. */
  mapping: Record<string, string>;
  /** Platzhalter, die heuristisch (unsicher) eingefügt wurden — UI hebt sie hervor. */
  heuristicHits: string[];
}

/** Ersetzungsregel: jeder Treffer wird zum Platzhalter aus `placeholder`. */
interface Rule {
  pattern: RegExp;
  placeholder: (match: string) => string;
  uncertain: boolean;
}

/** „-" oder „unbekannt" im Telefonfeld ergäben ein Muster, das überall trifft. */
const LETTERS_AND_DIGITS = /[\p{L}\p{N}]/gu;
const DIGITS = /\d/g;

/** Gesetzte Platzhalter sind feste Abschnitte; keine Regel sieht ihren Text. */
type Segment = string | { placeholder: string };

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function splitAtPlaceholders(text: string, placeholders: Iterable<string>): Segment[] {
  const known = [...placeholders];
  if (known.length === 0) return [text];
  const pattern = new RegExp(`(${known.map(escapeRegExp).join('|')})`);
  // split() mit Gruppe liefert Text und Platzhalter abwechselnd.
  return text.split(pattern).map((part, i) => (i % 2 === 1 ? { placeholder: part } : part));
}

function applyRule(segment: Segment, rule: Rule): Segment[] {
  if (typeof segment !== 'string') return [segment];
  const out: Segment[] = [];
  let end = 0;
  for (const match of segment.matchAll(rule.pattern)) {
    out.push(segment.slice(end, match.index), { placeholder: rule.placeholder(match[0]) });
    end = match.index + match[0].length;
  }
  return end === 0 ? [segment] : [...out, segment.slice(end)];
}

/** Gleiche Werte in anderer Groß-/Kleinschreibung oder mit anderem Apostroph. */
const sameValueKey = (value: string) => unifyApostrophes(value).toLowerCase();

/** Bekannte Werte mit ihren Platzhaltern; gleiche Werte teilen sich einen. */
function knownValues(input: { client: AnonymizeClient; contacts: AnonymizeContact[] }) {
  /** Platzhalter → Original in der gepflegten Schreibweise. */
  const originals = new Map<string, string>();
  const rules: Array<Rule & { length: number }> = [];
  const seen = new Set<string>();
  const counts: Record<string, number> = {};
  /** Namensteil → gepflegte Schreibweise, Platzhalter, zu denen er gehört, und sein Muster. */
  const parts = new Map<string, { value: string; owners: Set<string>; pattern: RegExp }>();

  const numbered = (category: string) => {
    counts[category] = (counts[category] ?? 0) + 1;
    return `[${category}_${counts[category]}]`;
  };
  const add = (
    values: Array<string | null | undefined>,
    placeholder: () => string,
    toPattern: (value: string) => RegExp,
    minLength = 1,
    counted = LETTERS_AND_DIGITS,
  ): string | null => {
    const spellings = values
      .map((value) => normalizeText(value ?? '').trim())
      .filter(
        (value) =>
          (value.match(counted)?.length ?? 0) >= minLength && !seen.has(sameValueKey(value)),
      );
    if (spellings.length === 0) return null;
    const name = placeholder();
    originals.set(name, spellings[0]!);
    for (const value of spellings) {
      seen.add(sameValueKey(value));
      rules.push({
        pattern: toPattern(value),
        placeholder: () => name,
        uncertain: false,
        length: value.length,
      });
    }
    return name;
  };
  const addPart = (value: string, partOf: string, toPattern = properNamePattern) => {
    if (seen.has(sameValueKey(value))) return;
    const key = unifyApostrophes(value);
    const part = parts.get(key) ?? { value, owners: new Set(), pattern: toPattern(value) };
    parts.set(key, { ...part, owners: part.owners.add(partOf) });
  };
  const addPerson = (fullName: string, placeholder: () => string) => {
    const person = parsePersonName(normalizeText(fullName));
    const name = add([fullName], placeholder, (value) =>
      person ? personPattern(value, person) : wordPattern(value),
    );
    if (!name || !person) return;
    for (const { kind, value } of nameParts(person)) addPart(value, name.replace(']', `_${kind}]`));
  };

  const { client } = input;
  if (client.kind === 'NATPERS') addPerson(client.name, () => '[MANDANT]');
  else add([client.name], () => '[MANDANT]', wordPattern);
  for (const contact of input.contacts) {
    addPerson(contact.fullName, () => numbered('PERSON'));
    add([contact.email], () => numbered('EMAIL'), wordPattern);
    add([contact.phone], () => numbered('TEL'), phonePattern, 5, DIGITS);
  }
  add([client.email], () => numbered('EMAIL'), wordPattern);
  add([client.vatId], () => '[USTID]', numberPattern, 5);
  for (const number of client.registerNumbers ?? []) {
    add([number], () => numbered('REGISTER'), numberPattern, 4);
  }
  for (const spellings of client.taxNumbers ?? []) {
    add(spellings, () => numbered('STNR'), numberPattern, 8, DIGITS);
  }
  // Kurze Zahlen nicht blind ersetzen (würden harmlose Zahlen im Text treffen).
  add([client.datevNo], () => '[DATEV_NR]', exactPattern, 4);
  add([client.addisonNo], () => '[ADDISON_NR]', exactPattern, 4);
  add([client.street], () => '[STRASSE]', streetPattern);
  add([client.city], () => '[ORT]', wordPattern);
  add([client.postalCode], () => '[PLZ]', exactPattern, 4);
  const core = companyCore(normalizeText(client.name));
  if (core) addPart(core, '[MANDANT_KURZ]');
  const street = streetName(normalizeText(client.street ?? ''));
  if (street) addPart(street, '[STRASSE_KURZ]', streetPattern);

  const partRules: typeof rules = [];
  for (const { value, owners, pattern } of parts.values()) {
    // Ein gemeinsamer Nachname (Eheleute, Firma und Inhaber) gehört niemandem allein.
    const name = owners.size === 1 ? [...owners][0]! : numbered('NAME');
    // Zwei Vornamen einer Person brauchen eigene Platzhalter.
    const unique = originals.has(name) ? numbered('NAME') : name;
    originals.set(unique, value);
    partRules.push({
      pattern,
      placeholder: () => unique,
      uncertain: true,
      length: value.length,
    });
  }
  // Längste Originale zuerst, damit Teilstücke (z. B. der Mandantenname in einem
  // Kontaktnamen) nicht zuerst greifen.
  const longestFirst = (a: { length: number }, b: { length: number }) => b.length - a.length;
  return {
    originals,
    counts,
    rules: rules.sort(longestFirst),
    partRules: partRules.sort(longestFirst),
  };
}

/** RISK-EXTERNAL-ANONYMIZATION-001: One namespace for all fields of one request. */
export function createAnonymizer(input: {
  client: AnonymizeClient;
  contacts: AnonymizeContact[];
}): (text: string) => AnonymizeResult {
  // Heuristische Treffer setzen die Nummerierung der bekannten Werte fort, sonst
  // stünden zwei Originale unter einem Platzhalter.
  const { originals, counts, rules, partRules } = knownValues(input);
  const heuristicUsed = new Map<string, string>();
  const heuristicRules = HEURISTICS.map(([pattern, category]): Rule => ({
    pattern,
    uncertain: true,
    placeholder: (match) => {
      const token = match.trim();
      const key = `${category}::${token}`;
      let name = heuristicUsed.get(key);
      if (!name) {
        counts[category] = (counts[category] ?? 0) + 1;
        name = `[${category}_${counts[category]}]`;
        heuristicUsed.set(key, name);
        originals.set(name, token);
      }
      return name;
    },
  }));
  const mapping: Record<string, string> = {};

  return (text) => {
    const heuristicHits = new Set<string>();
    let segments = splitAtPlaceholders(normalizeText(text), originals.keys());
    for (const rule of [...rules, ...heuristicRules, ...partRules]) {
      segments = segments.flatMap((segment) => {
        const next = applyRule(segment, rule);
        if (rule.uncertain && next.length > 1) {
          for (const part of next)
            if (typeof part !== 'string') heuristicHits.add(part.placeholder);
        }
        return next;
      });
    }
    const out = segments.map((segment) => {
      if (typeof segment === 'string') return segment;
      mapping[segment.placeholder] = originals.get(segment.placeholder)!;
      return segment.placeholder;
    });
    return { text: out.join(''), mapping: { ...mapping }, heuristicHits: [...heuristicHits] };
  };
}

/** Macht die Anonymisierung rückgängig (für die n8n-Antwort). */
export function deanonymize(text: string, mapping: Record<string, string>): string {
  const placeholders = Object.keys(mapping)
    .filter(Boolean)
    .sort((a, b) => b.length - a.length);
  if (placeholders.length === 0) return text;
  // Replace only tokens in the response, never token-shaped text in originals.
  return text.replace(
    new RegExp(placeholders.map(escapeRegExp).join('|'), 'g'),
    (ph) => mapping[ph]!,
  );
}
