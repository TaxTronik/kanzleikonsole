import { readFileSync, readdirSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * Zeitpunkte erscheinen überall in Kanzleizeit. Ohne feste Zone formatiert der
 * Server in UTC: Ein Abruf um 00:30 Uhr trägt dann das Datum des Vortags.
 */
const root = fileURLToPath(new URL('../../../../', import.meta.url));
const SOURCES = [
  'apps/web/src',
  'apps/worker/src',
  ...readdirSync(join(root, 'packages')).map((name) => `packages/${name}/src`),
];

/** Eigene Zone gewollt: Anzeige in der Zeit des Geräts, an dem gearbeitet wird. */
const ALLOWED = new Set(['apps/web/src/app/gwg-onboarding/draft-sync.tsx']);
/** Übernommene Pakete mit eigenem Stand; Befunde dort meldet ihre Quelle. */
const VENDORED = /^packages\/(?:(?:fibu|tcms)-contract|tcms-domain|taxone-(?:core|ui))\//;

const FORMATTER = /Intl\.DateTimeFormat\(|\.toLocale(?:Date|Time)String\(/g;
const DATE_TO_LOCALE =
  /(?:new Date\((?:[^()]|\([^()]*\))*\)|\b\w*(?:At|[dD]ate))\??\.toLocaleString\(/g;
/** Stunde oder Minute in der Zone des Servers; Rechnungen mit Tagen bleiben erlaubt. */
const LOCAL_TIME = /\.get(?:Hours|Minutes)\(\)/g;

/** Felder, die im Schema nur als Zeitpunkt vorkommen, nie als `@db.Date`. */
const schema = readFileSync(join(root, 'packages/db/prisma/schema.prisma'), 'utf8');
const dateTimeFields = [...schema.matchAll(/^\s+(\w+)\s+DateTime\b.*$/gm)];
const calendarFields = new Set(
  dateTimeFields.filter(([line]) => line.includes('@db.Date')).map(([, name]) => name),
);
const instantFields = new Set(
  dateTimeFields.map(([, name]) => name).filter((name) => !calendarFields.has(name)),
);

/** Zeilen, die aus einem gespeicherten Zeitpunkt den UTC-Tag bilden. */
function utcDaysOfInstants(source: string): number[] {
  return [...source.matchAll(/\.(\w+)[!?]?\.toISOString\(\)\s*\.slice\(0, ?10\)/g)]
    .filter((match) => instantFields.has(match[1]))
    .map((match) => source.slice(0, match.index).split('\n').length);
}

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    if (entry.name === '__tests__' || entry.name === 'node_modules') return [];
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(path);
    return /\.tsx?$/.test(entry.name) ? [path] : [];
  });
}

/** Argumente des Aufrufs, dessen öffnende Klammer vor `start` steht. */
function callArguments(source: string, start: number): string {
  let depth = 1;
  let end = start;
  while (end < source.length && depth > 0) {
    if (source[end] === '(') depth += 1;
    if (source[end] === ')') depth -= 1;
    end += 1;
  }
  return source.slice(start, end - 1);
}

function callsWithoutZone(source: string): number[] {
  const code = source.replace(/^\s*(?:\/\/|\*).*$/gm, '');
  const formatted = [FORMATTER, DATE_TO_LOCALE].flatMap((pattern) =>
    [...code.matchAll(pattern)].filter(
      (match) => !/\btimeZone\b/.test(callArguments(code, match.index + match[0].length)),
    ),
  );
  return [...formatted, ...code.matchAll(LOCAL_TIME)].map(
    (match) => code.slice(0, match.index).split('\n').length,
  );
}

describe('Datumsausgaben nennen ihre Zeitzone', () => {
  it('erkennt Aufrufe ohne Zone und lässt Zahlen und feste Zonen durch', () => {
    expect(
      callsWithoutZone(
        [
          "run.createdAt.toLocaleString('de-DE')",
          "a.lastSuccessAt?.toLocaleString('de-DE')",
          "new Date(iso).toLocaleString('de-DE', { dateStyle: 'short' })",
          "x.publishedAt.toLocaleDateString('de-DE')",
          "new Intl.DateTimeFormat('de-DE').format(d)",
          "count.toLocaleString('de-DE')",
          "new Date(iso).toLocaleString('de-DE', { timeZone: 'Europe/Berlin' })",
          "new Intl.DateTimeFormat('de-DE', { timeZone: TIME_ZONE })",
          'd.getHours()',
          'd.getUTCHours()',
        ].join('\n'),
      ).sort((a, b) => a - b),
    ).toEqual([1, 2, 3, 4, 5, 9]);
  });

  it('erkennt den UTC-Tag eines Zeitpunkts, nicht den eines Kalendertags', () => {
    expect(
      utcDaysOfInstants(
        'r.recordedAt.toISOString().slice(0, 10)\nr.dueDate.toISOString().slice(0, 10)',
      ),
    ).toEqual([1]);
  });

  it('kein Zeitpunkt wird in der Zone des Servers ausgegeben', () => {
    const found = SOURCES.flatMap((dir) => sourceFiles(join(root, dir))).flatMap((path) => {
      const file = relative(root, path).split(sep).join('/');
      if (ALLOWED.has(file) || VENDORED.test(file)) return [];
      const source = readFileSync(path, 'utf8');
      return [...callsWithoutZone(source), ...utcDaysOfInstants(source)].map(
        (line) => `${file}:${line}`,
      );
    });
    expect(found).toEqual([]);
  });
});
