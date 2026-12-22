// Fachkatalog: ACCESS-SEARCH-SCOPE-001
//
// Prisma maskiert die LIKE-Metazeichen „%“, „_“ und „\“ nicht. Textfilter
// entstehen deshalb nur über @taxtronik/db/like-pattern (containsIgnoringCase,
// equalsIgnoringCase); dort steht die einzige Maskierung.
import { readFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import * as ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { parseSource, walkProductSources } from './use-server-sources';

const WURZEL = resolve(process.cwd(), '../..');
const HELFER = 'packages/db/src/like-pattern.ts';
const TEXTFILTER = new Set(['contains', 'startsWith', 'endsWith']);

function eigeneTextfilter(source: ts.SourceFile): number[] {
  const zeilen: number[] = [];
  const suche = (node: ts.Node) => {
    if (ts.isPropertyAssignment(node) && ts.isIdentifier(node.name)) {
      const ohneGrossschreibung =
        node.name.text === 'mode' && /^'insensitive'/.test(node.initializer.getText(source));
      if (TEXTFILTER.has(node.name.text) || ohneGrossschreibung) {
        zeilen.push(source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1);
      }
    }
    ts.forEachChild(node, suche);
  };
  suche(source);
  return zeilen;
}

/**
 * Zeilen, in denen ein Suchbegriff aus der Adresse ohne `searchTerm` gekürzt
 * wird. Next liefert einen doppelten Parameter als Feld ohne `trim`, und an
 * einem Nullbyte (%00) bricht PostgreSQL mit einem Fehler ab.
 */
function roheSuchbegriffe(text: string): number[] {
  return text.split('\n').flatMap((zeile, index) => {
    const roh = /\b\w+\??\.q\b(?: \?\? '')?\)?\??\.trim\(/.test(zeile);
    return roh ? [index + 1] : [];
  });
}

describe('Suchbegriffe', () => {
  it('erkennt selbst gebaute Textfilter, nicht die Helfer', () => {
    const zeilen = (text: string) => eigeneTextfilter(parseSource('beispiel.ts', text));
    expect(zeilen("const w = { name: { contains: q, mode: 'insensitive' } };")).toEqual([1, 1]);
    expect(zeilen("const w = { name: { equals: q, mode: 'insensitive' as const } };")).toEqual([1]);
    expect(zeilen('const w = { name: containsIgnoringCase(q) };')).toEqual([]);
    expect(zeilen("if (text.startsWith('a')) weiter();")).toEqual([]);
  });

  it('kein Datenbankfilter reicht Suchtext unmaskiert weiter', () => {
    const funde = ['apps/web/src', 'apps/worker/src', 'packages']
      .flatMap((ordner) => walkProductSources(join(WURZEL, ordner)))
      .flatMap((datei) => {
        const pfad = relative(WURZEL, datei).replaceAll('\\', '/');
        const text = readFileSync(datei, 'utf8');
        if (pfad === HELFER || !/contains|startsWith|endsWith|insensitive/.test(text)) return [];
        return eigeneTextfilter(parseSource(datei, text)).map((zeile) => `${pfad}:${zeile}`);
      });
    expect(funde).toEqual([]);
  });

  it('liest den Suchbegriff einer Adresse nur über searchTerm', () => {
    expect(roheSuchbegriffe("const q = (sp.q ?? '').trim();\nconst p = sp.q?.trim();")).toEqual([
      1, 2,
    ]);
    expect(roheSuchbegriffe('const q = searchTerm(sp.q);')).toEqual([]);
    const funde = walkProductSources(join(WURZEL, 'apps/web/src')).flatMap((datei) =>
      roheSuchbegriffe(readFileSync(datei, 'utf8')).map(
        (zeile) => `${relative(WURZEL, datei).replaceAll('\\', '/')}:${zeile}`,
      ),
    );
    expect(funde).toEqual([]);
  });
});
