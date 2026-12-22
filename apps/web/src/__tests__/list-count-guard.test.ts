// Prismas `_count` in `findMany` zählt bei jedem Aufruf die ganze Kindtabelle der
// Kanzlei: Es wird zu einer gruppierten Unterabfrage ohne Einschränkung auf die
// geladenen Zeilen. Listen laden zuerst ihre Zeilen und zählen danach per `groupBy`
// nur für deren IDs (server/db/counts-by.ts). Bei `findUnique` ist `_count` unbedenklich.
import { readFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import * as ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { countsBy } from '@/server/db/counts-by';
import { parseSource, walkProductSources } from './use-server-sources';

const WURZEL = resolve(process.cwd(), '../..');

function zaehlerInListen(source: ts.SourceFile): number[] {
  const zeilen: number[] = [];
  const suche = (node: ts.Node, inListe: boolean) => {
    if (inListe && ts.isPropertyAssignment(node) && node.name.getText() === '_count') {
      zeilen.push(source.getLineAndCharacterOfPosition(node.getStart()).line + 1);
    }
    let liste = inListe;
    if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)) {
      liste = node.expression.name.text === 'findMany';
    }
    ts.forEachChild(node, (kind) => suche(kind, liste));
  };
  suche(source, false);
  return zeilen;
}

describe('Zähler in Listen', () => {
  it('countsBy liefert je Elternzeile den Zähler, sonst 0', () => {
    const zaehler = countsBy(
      [
        { clientId: 'a', _count: { _all: 3 } },
        { clientId: null, _count: { _all: 9 } },
      ],
      'clientId',
    );
    expect([zaehler('a'), zaehler('b')]).toEqual([3, 0]);
  });

  it('erkennt _count in findMany, nicht in findUnique und groupBy', () => {
    const zeilen = (text: string) => zaehlerInListen(parseSource('beispiel.ts', text));
    expect(
      zeilen('tx.client.findMany({ select: { _count: { select: { requests: true } } } })'),
    ).toEqual([1]);
    expect(zeilen('tx.client.findMany({ include: { a: { include: { _count: true } } } })')).toEqual(
      [1],
    );
    expect(zeilen('tx.client.findUnique({ select: { _count: { select: {} } } })')).toEqual([]);
    expect(zeilen("tx.request.groupBy({ by: ['clientId'], _count: { _all: true } })")).toEqual([]);
  });

  it('kein findMany zählt Kindzeilen über _count', () => {
    const funde = ['apps/web/src', 'apps/worker/src', 'packages']
      .flatMap((ordner) => walkProductSources(join(WURZEL, ordner)))
      .flatMap((datei) => {
        const text = readFileSync(datei, 'utf8');
        if (!text.includes('_count')) return [];
        return zaehlerInListen(parseSource(datei, text)).map(
          (zeile) => `${relative(WURZEL, datei).replaceAll('\\', '/')}:${zeile}`,
        );
      });
    expect(funde).toEqual([]);
  });
});
