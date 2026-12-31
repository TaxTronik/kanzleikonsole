import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import yaml from 'js-yaml';
import { latestPlausibleCalendarDate } from './lib.mjs';

/** Eine Datei je Ausnahme; der Dateiname ist die ID. */
export const EXCEPTION_DIR = 'docs/fachkatalog/ausnahmen/';
/** Früherer Ort: YAML-Kopf dieser Datei. Er wird weiter gelesen, weil ältere Commits ihn haben. */
export const EXCEPTION_LOG = 'docs/fachkatalog/AENDERUNGEN.md';

const EXCEPTION_KEYS = ['id', 'date', 'paths', 'rule_ids', 'reason', 'tests', 'reviewer'];
const EXCEPTION_ID_PATTERN = /^FK-EXC-\d{8}-\d{3}$/;
const ISO_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const RULE_ID_PATTERN = /^[A-Z][A-Z0-9]*(?:-[A-Z0-9]+)+-\d{3}$/;
const TEST_PATH_PATTERN =
  /^(?:apps|packages|scripts)\/.+(?:\/__tests__\/[^/]+|\.(?:test|spec))\.(?:[cm]?[jt]sx?)$/;
const FRONTMATTER_PATTERN = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/;

/** Testdatei, die eine Regel unter `test_refs` nennen könnte (keine Fixtures, keine Shell-Tests). */
export function isTestFile(path) {
  return TEST_PATH_PATTERN.test(path) && !/\.d\.[cm]?[jt]sx?$/.test(path);
}

function isCanonicalPath(path) {
  return (
    !path.startsWith('/') &&
    !path.includes('\\') &&
    !path.includes(':') &&
    path.split('/').every((part) => part && part !== '.' && part !== '..')
  );
}

function isPastOrPresentDate(date) {
  if (typeof date !== 'string' || !ISO_DATE_PATTERN.test(date)) return false;
  const parsed = new Date(`${date}T00:00:00.000Z`);
  return (
    !Number.isNaN(parsed.valueOf()) &&
    parsed.toISOString().slice(0, 10) === date &&
    date <= latestPlausibleCalendarDate()
  );
}

function validateException(entry, label) {
  if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) {
    throw new Error(`${label} muss ein Objekt sein.`);
  }
  const unknown = Object.keys(entry).filter((key) => !EXCEPTION_KEYS.includes(key));
  const missing = EXCEPTION_KEYS.filter((key) => !(key in entry));
  if (unknown.length || missing.length) {
    throw new Error(
      `${label} hat ungültige Felder (fehlend: ${missing.join(', ') || 'keine'}; unbekannt: ${unknown.join(', ') || 'keine'}).`,
    );
  }
  if (typeof entry.id !== 'string' || !EXCEPTION_ID_PATTERN.test(entry.id)) {
    throw new Error(`${label}.id muss FK-EXC-YYYYMMDD-001 entsprechen.`);
  }
  if (!isPastOrPresentDate(entry.date)) {
    throw new Error(`${label}.date muss ein heutiges oder früheres ISO-Datum sein.`);
  }
  for (const key of ['paths', 'rule_ids', 'tests']) {
    if (
      !Array.isArray(entry[key]) ||
      entry[key].length === 0 ||
      entry[key].some((value) => typeof value !== 'string' || value.length === 0)
    ) {
      throw new Error(`${label}.${key} muss eine nicht leere String-Liste sein.`);
    }
  }
  if (!entry.paths.every(isCanonicalPath)) {
    throw new Error(`${label}.paths muss kanonische relative Repository-Pfade enthalten.`);
  }
  if (entry.rule_ids.some((id) => !RULE_ID_PATTERN.test(id))) {
    throw new Error(`${label}.rule_ids enthält keine gültige Regel-ID.`);
  }
  if (!entry.tests.every(isTestFile)) {
    throw new Error(`${label}.tests darf nur ausführbare Repository-Testdateien nennen.`);
  }
  if (typeof entry.reason !== 'string' || entry.reason.trim().length < 30) {
    throw new Error(`${label}.reason muss die Verhaltensneutralität konkret begründen.`);
  }
  if (typeof entry.reviewer !== 'string' || entry.reviewer.trim().length < 3) {
    throw new Error(`${label}.reviewer muss die prüfende Person nennen.`);
  }
  return entry;
}

function loadYaml(source, label) {
  try {
    return yaml.load(source, { schema: yaml.JSON_SCHEMA, json: false });
  } catch (error) {
    throw new Error(`${label}: ungültiges YAML: ${error.message}`, { cause: error });
  }
}

export function parseExceptionFile(source, path) {
  const entry = validateException(loadYaml(source, path), path);
  if (path !== `${EXCEPTION_DIR}${entry.id}.yml`) {
    throw new Error(`${path}: Der Dateiname muss ${entry.id}.yml lauten.`);
  }
  return entry;
}

/** Ausnahmen im YAML-Kopf von AENDERUNGEN.md; ohne Kopf keine. */
export function parseExceptionLedger(source, label = EXCEPTION_LOG) {
  const match = source.match(FRONTMATTER_PATTERN);
  if (!match) return [];
  const metadata = loadYaml(match[1], label);
  if (
    metadata === null ||
    typeof metadata !== 'object' ||
    !Array.isArray(metadata.exceptions) ||
    Object.keys(metadata).some((key) => key !== 'exceptions')
  ) {
    throw new Error(`${label}: Kopfdaten müssen ausschließlich exceptions als Liste enthalten.`);
  }
  return metadata.exceptions.map((entry, index) =>
    validateException(entry, `${label}: exceptions[${index}]`),
  );
}

/** Alle Ausnahmen eines Stands aus `{ path, source }` des Ordners und von AENDERUNGEN.md. */
export function collectExceptions(files) {
  const pathById = new Map();
  return files.flatMap(({ path, source }) => {
    const entries =
      path === EXCEPTION_LOG ? parseExceptionLedger(source) : [parseExceptionFile(source, path)];
    for (const { id } of entries) {
      if (pathById.has(id)) {
        throw new Error(`${path}: ${id} ist doppelt; zuerst in ${pathById.get(id)}.`);
      }
      pathById.set(id, path);
    }
    return entries;
  });
}

function exceptionFiles(rootDir) {
  const directory = join(rootDir, EXCEPTION_DIR);
  if (!existsSync(directory)) return [];
  return readdirSync(directory, { withFileTypes: true }).map((entry) => {
    const path = `${EXCEPTION_DIR}${entry.name}`;
    if (!entry.isFile()) throw new Error(`${path}: Hier sind nur Dateien FK-EXC-….yml erlaubt.`);
    return { path, source: readFileSync(join(rootDir, path), 'utf8') };
  });
}

export function loadExceptions(rootDir) {
  const log = join(rootDir, EXCEPTION_LOG);
  return collectExceptions([
    ...exceptionFiles(rootDir),
    ...(existsSync(log) ? [{ path: EXCEPTION_LOG, source: readFileSync(log, 'utf8') }] : []),
  ]);
}

export function sameException(left, right) {
  return JSON.stringify(left) === JSON.stringify(right);
}

/**
 * Legt die Ausnahmen aus dem YAML-Kopf von `sourceFile` als einzelne Dateien
 * an, Zeile für Zeile und nur ausgerückt. Aus AENDERUNGEN.md selbst entfällt
 * der Kopf danach. Eine schon vorhandene gleiche Ausnahme wird übergangen, eine
 * ID mit anderem Inhalt bricht vor dem ersten Schreiben ab.
 */
export function splitExceptions(rootDir, sourceFile = join(rootDir, EXCEPTION_LOG)) {
  const source = readFileSync(sourceFile, 'utf8').replace(/\r\n/g, '\n');
  const entries = collectExceptions([{ path: EXCEPTION_LOG, source }]);
  const known = new Map(
    collectExceptions(exceptionFiles(rootDir)).map((entry) => [entry.id, entry]),
  );
  const conflicts = entries.filter(
    (entry) => known.has(entry.id) && !sameException(known.get(entry.id), entry),
  );
  if (conflicts.length > 0) {
    throw new Error(
      `Diese IDs sind schon mit anderem Inhalt vergeben, bitte neu nummerieren: ${conflicts.map((entry) => entry.id).join(', ')}.`,
    );
  }
  const [header = '', frontmatter = ''] = source.match(FRONTMATTER_PATTERN) ?? [];
  const texts = frontmatter.split(/^ {2}- (?=id:)/m).slice(1);
  const added = entries
    .map((entry, index) => {
      const path = `${EXCEPTION_DIR}${entry.id}.yml`;
      const text = `${(texts[index] ?? '').replace(/^ {4}/gm, '').trimEnd()}\n`;
      if (!sameException(parseExceptionFile(text, path), entry)) {
        throw new Error(`${entry.id} lässt sich nicht unverändert ausrücken.`);
      }
      return { id: entry.id, path, text };
    })
    .filter(({ id }) => !known.has(id));
  mkdirSync(join(rootDir, EXCEPTION_DIR), { recursive: true });
  for (const { path, text } of added) {
    writeFileSync(join(rootDir, path), text, { encoding: 'utf8', flag: 'wx' });
  }
  if (resolve(sourceFile) === resolve(rootDir, EXCEPTION_LOG)) {
    writeFileSync(sourceFile, source.slice(header.length).trimStart(), 'utf8');
  }
  return added.length;
}
