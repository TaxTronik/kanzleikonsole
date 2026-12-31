// Eine Abfrage mit fester Obergrenze (`take`, `LIMIT`) schneidet still ab, wenn niemand
// erfährt, dass es mehr gibt. Erlaubt ist sie nur, wenn dieselbe Funktion
//   - weiterblättert (`skip`, `cursor`, `OFFSET`),
//   - eine Zeile mehr liest, als sie zeigt (`take: GRENZE + 1`), oder
//   - dasselbe Modell zählt (`count`, `aggregate`, `groupBy`).
// Alles andere steht mit Grund in begrenzte-listen.ausnahmen.ts. Diese Liste wird nur
// kürzer: Eine neue Liste nennt ihre Gesamtzahl, blättert oder sagt, dass es weitere gibt.
//
// Grenzen: Ob die Oberfläche die Zahl auch zeigt, sieht der Test nicht, ebenso wenig ein
// `slice` nach dem Laden. `take: 1` holt den neuesten Eintrag und ist keine Liste. Der
// Worker und die Pakete arbeiten ihren Bestand in Stapeln ab und zeigen keine Listen.
import { readFileSync } from 'node:fs';
import { relative } from 'node:path';
import * as ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { AUSNAHMEN, HOECHSTZAHL } from './begrenzte-listen.ausnahmen';
import { SRC_DIR } from './mandantenzugriff-projekt';
import { parseSource, walkProductSources } from './use-server-sources';

/** Äußerste benannte Funktion um den Fundort; Rückrufe darin gehören zu ihr. */
function umgebung(fund: ts.Node): { name: string; rumpf: ts.Node } {
  let ergebnis: { name: string; rumpf: ts.Node } = {
    name: '(Modul)',
    rumpf: fund.getSourceFile(),
  };
  for (let n = fund; !ts.isSourceFile(n); n = n.parent) {
    if (!ts.isFunctionLike(n)) continue;
    const traeger = ts.isVariableDeclaration(n.parent) || ts.isPropertyAssignment(n.parent);
    const name = n.name ?? (traeger ? (n.parent as ts.VariableDeclaration).name : undefined);
    if (name) ergebnis = { name: name.getText(), rumpf: n };
  }
  return ergebnis;
}

const kommtVor = (n: ts.Node, passt: (n: ts.Node) => boolean): boolean =>
  passt(n) || !!ts.forEachChild(n, (kind) => kommtVor(kind, passt) || undefined);

/** `tx.request.findMany(…)` ergibt `['request', 'findMany']`. */
function abfrage(n: ts.Node): [modell: string, methode: string] | null {
  if (!ts.isCallExpression(n) || !ts.isPropertyAccessExpression(n.expression)) return null;
  const ziel = n.expression.expression;
  return ts.isPropertyAccessExpression(ziel) ? [ziel.name.text, n.expression.name.text] : null;
}

const istEins = (n: ts.Node): boolean => ts.isNumericLiteral(n) && n.text === '1';
const eineMehr = (n: ts.Node): boolean =>
  ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.PlusToken && istEins(n.right);

function takeSchneidetAb(feld: ts.PropertyAssignment | ts.ShorthandPropertyAssignment): boolean {
  const wert = ts.isPropertyAssignment(feld) ? feld.initializer : feld.name;
  if (istEins(wert) || eineMehr(wert)) return false;
  const angaben = feld.parent.properties.map((p) => p.name?.getText());
  if (angaben.includes('skip') || angaben.includes('cursor')) return false;
  const aufruf = feld.parent.parent;
  // Weitergereicht wird die Grenze nur; begrenzt ist die Abfrage, die sie bekommt.
  if (ts.isCallExpression(aufruf) && abfrage(aufruf)?.[1] !== 'findMany') return false;
  const modell = abfrage(aufruf)?.[0];
  return !kommtVor(umgebung(feld).rumpf, (n) => {
    const [m, methode] = abfrage(n) ?? [];
    return (
      modell !== undefined && m === modell && /^(?:count|aggregate|groupBy)$/.test(methode ?? '')
    );
  });
}

const SQL_GRENZE = /\bLIMIT\s+(?:\$\{([^}]*)\}|([^\s`'"]+))(?:::int)?(\s+OFFSET\b)?/g;
const sqlSchneidetAb = (sql: string): boolean =>
  [...sql.matchAll(SQL_GRENZE)].some(
    ([, eingesetzt = '', fest, offset]) =>
      !offset && fest !== '1' && !/\+\s*1$/.test(eingesetzt.trim()),
  );

/** Namen der Funktionen, deren Abfragen still abschneiden können. */
function funde(source: ts.SourceFile): Set<string> {
  const namen = new Set<string>();
  const suche = (n: ts.Node) => {
    const istTake =
      (ts.isPropertyAssignment(n) || ts.isShorthandPropertyAssignment(n)) &&
      n.name.getText() === 'take' &&
      takeSchneidetAb(n);
    const istSql =
      (ts.isTemplateLiteral(n) || ts.isStringLiteral(n)) && sqlSchneidetAb(n.getText());
    if (istTake || istSql) namen.add(umgebung(n).name);
    ts.forEachChild(n, suche);
  };
  suche(source);
  return namen;
}

describe('Begrenzte Listen', () => {
  const erkannt = (rumpf: string) =>
    [...funde(parseSource('beispiel.ts', `async function liste(tx, seite) { ${rumpf} }`))].length >
    0;

  it.each([
    ['feste Grenze', 'return tx.request.findMany({ take: 20 });'],
    [
      'Zähler eines anderen Modells',
      'tx.client.count(); return tx.request.findMany({ take: 20 });',
    ],
    ['Grenze als Kurzform', 'const take = 20; return tx.request.findMany({ take });'],
    ['Grenze in Kindzeilen', 'return tx.a.findMany({ include: { b: { take: 5 } } });'],
    ['Rückgabe einer Abfragebedingung', 'return { where: {}, take: seite };'],
    ['SQL', 'return tx.$queryRaw`SELECT id FROM request LIMIT 20`;'],
    ['SQL mit eingesetzter Grenze', 'return tx.$queryRaw`SELECT id FROM request LIMIT ${seite}`;'],
  ])('erkennt: %s', (_fall, rumpf) => expect(erkannt(rumpf)).toBe(true));

  it.each([
    ['ohne Grenze', 'return tx.request.findMany({ where: {} });'],
    ['neuester Eintrag', 'return tx.request.findMany({ take: 1 });'],
    ['eine Zeile mehr', 'return tx.request.findMany({ take: seite + 1 });'],
    ['Blättern', 'return tx.request.findMany({ skip: seite, take: 20 });'],
    ['Gesamtzahl', 'await tx.request.count(); return tx.request.findMany({ take: 20 });'],
    ['SQL, eine Zeile mehr', 'return tx.$queryRaw`SELECT id FROM request LIMIT ${seite + 1}`;'],
    ['SQL mit Blättern', 'return tx.$queryRaw`SELECT 1 LIMIT ${seite} OFFSET ${seite}`;'],
  ])('lässt zu: %s', (_fall, rumpf) => expect(erkannt(rumpf)).toBe(false));

  it('jede begrenzte Abfrage zählt, blättert, nennt weitere oder ist begründet', () => {
    const bestand = walkProductSources(SRC_DIR).flatMap((datei) => {
      const text = readFileSync(datei, 'utf8');
      if (!/\btake\b|\bLIMIT\b/.test(text)) return [];
      const pfad = relative(SRC_DIR, datei).replaceAll('\\', '/');
      return [...funde(parseSource(datei, text))].map((name) => `${pfad}::${name}`);
    });
    const ausnahmen = AUSNAHMEN.flatMap(({ einstiege }) => einstiege);
    // „-“ steht nur in der Ausnahmeliste und entfällt dort, „+“ ist neu.
    expect(bestand.sort()).toEqual([...ausnahmen].sort());
    // Mit jeder entfallenen Ausnahme sinkt die Höchstzahl; sie steigt nie.
    expect(ausnahmen).toHaveLength(HOECHSTZAHL);
  });
});
