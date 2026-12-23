// N123: Beschriftungen zu Enum-Werten standen wortgleich auf mehreren Seiten.
// Ein neuer Enum-Wert oder eine geänderte Bezeichnung kam dann nur auf einem
// Teil der Seiten an. Gemeinsame Tabellen stehen in lib/domain-labels.ts.
// Worker und Pakete zählen mit: Dieselbe Bezeichnung steht dort in Mails.

import { readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { relative } from 'node:path';
import * as ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { parseSource, walkProductSources } from './use-server-sources';

const ROOT = fileURLToPath(new URL('../../../../', import.meta.url));
const SOURCES = [
  'apps/web/src',
  'apps/worker/src',
  ...readdirSync(`${ROOT}packages`).map((name) => `packages/${name}/src`),
];

/** Übernommene Pakete mit eigenem Stand; Tabellen nur dort sind hier nicht zu ändern. */
const VENDORED = /^packages\/(?:(?:fibu|tcms)-contract|tcms-domain|taxone-(?:core|ui))\//;

function isEnumKey(name: ts.PropertyName): name is ts.Identifier | ts.StringLiteral {
  return (ts.isIdentifier(name) || ts.isStringLiteral(name)) && /^[A-Z][A-Z0-9_]+$/.test(name.text);
}

/** Inhalt eines Objekts, das nur Enum-Werte auf Texte abbildet; sonst null. */
function labelTable(node: ts.ObjectLiteralExpression): string | null {
  const entries: string[] = [];
  for (const property of node.properties) {
    if (
      !ts.isPropertyAssignment(property) ||
      !isEnumKey(property.name) ||
      !ts.isStringLiteralLike(property.initializer)
    ) {
      return null;
    }
    entries.push(`${property.name.text}=${property.initializer.text}`);
  }
  return entries.length >= 3 ? entries.sort().join('|') : null;
}

function duplicateLabelTables(files: readonly { name: string; text?: string }[]): string[] {
  const places = new Map<string, string[]>();
  for (const { name, text } of files) {
    const source = text === undefined ? parseSource(name) : parseSource(name, text);
    const visit = (node: ts.Node): void => {
      const table = ts.isObjectLiteralExpression(node) ? labelTable(node) : null;
      if (table) {
        const line = source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1;
        const place = `${relative(ROOT, name).replaceAll('\\', '/')}:${line}`;
        places.set(table, [...(places.get(table) ?? []), place]);
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
  }
  return [...places.values()]
    .filter((found) => found.length > 1 && found.some((place) => !VENDORED.test(place)))
    .map((found) => found.join(', '));
}

describe('Beschriftungstabellen', () => {
  it('erkennt eine Kopie auch bei anderer Reihenfolge und Schreibweise', () => {
    const a = "const a = { OPEN: 'Offen', DONE: 'Erledigt', SKIPPED: 'Übersprungen' };";
    const b = `const b = { 'DONE': "Erledigt", SKIPPED: 'Übersprungen', OPEN: 'Offen' } as const;`;
    const c = "const c = { OPEN: 'Offen', DONE: 'Fertig', SKIPPED: 'Übersprungen' };";
    expect(
      duplicateLabelTables([
        { name: 'a.ts', text: a },
        { name: 'b.ts', text: b },
      ]),
    ).toHaveLength(1);
    expect(
      duplicateLabelTables([
        { name: 'a.ts', text: a },
        { name: 'c.ts', text: c },
      ]),
    ).toEqual([]);
  });

  it('meldet auch die Kopie einer übernommenen Tabelle, nicht aber Kopien unter Paketen', () => {
    const text = "const t = { OPEN: 'Offen', DONE: 'Erledigt', SKIPPED: 'Übersprungen' };";
    const domain = { name: `${ROOT}packages/tcms-domain/src/a.ts`, text };
    const contract = { name: `${ROOT}packages/tcms-contract/src/b.ts`, text };
    const page = { name: `${ROOT}apps/web/src/c.ts`, text };
    expect(duplicateLabelTables([domain, contract])).toEqual([]);
    expect(duplicateLabelTables([domain, page])).toHaveLength(1);
  });

  it('führt keine Tabelle wortgleich an zwei Stellen', () => {
    const files = SOURCES.flatMap((dir) => walkProductSources(`${ROOT}${dir}`));
    expect(duplicateLabelTables(files.map((name) => ({ name })))).toEqual([]);
  }, 60_000);
});
