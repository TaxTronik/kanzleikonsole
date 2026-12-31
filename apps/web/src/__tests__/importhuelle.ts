// =============================================================================
// Importhülle: alle Dateien, die ein Einstieg zur Laufzeit lädt, auch über
// Zwischenmodule und die Pakete unter packages/.
//
// Reine Typimporte fallen beim Übersetzen weg und zählen nicht; `import()`,
// `export … from`, `require()` und Dateien hinter `new URL(…, import.meta.url)`
// (Web Worker) zählen, auch in JavaScript-Modulen. Ein Ziel, das sich nicht
// auflösen lässt, ist ein Fehler: Eine Lücke in der Hülle sähe sonst aus wie eine
// Grenze, die hält.
// =============================================================================

import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as ts from 'typescript';
import { parseSource } from './use-server-sources';

export const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..');
export const WEB_SRC = join(REPO, 'apps/web/src');
const QUELLE = /\.(?:[jt]sx|[cm]?[jt]s)$/;

/** Pfad ab dem Repository, mit / getrennt; Pakete von npm behalten ihren Namen. */
export const kurz = (datei: string): string =>
  datei.startsWith(REPO) ? relative(REPO, datei).split(sep).join('/') : datei;

/** Einstiege der Pakete unter packages/: `@taxtronik/db/uuid` → Datei. */
const PAKETE = new Map(
  readdirSync(join(REPO, 'packages'))
    .map((name) => join(REPO, 'packages', name))
    .filter((ordner) => existsSync(join(ordner, 'package.json')))
    .flatMap((ordner) => {
      const { name, exports } = JSON.parse(readFileSync(join(ordner, 'package.json'), 'utf8')) as {
        name: string;
        exports?: Record<string, string>;
      };
      return Object.entries(exports ?? {}).map(
        ([pfad, ziel]) => [name + pfad.slice(1), join(ordner, ziel)] as const,
      );
    }),
);

/** Muster wie `./bereiche/*` stehen in PAKETE mit Stern; der Rest des Namens ersetzt ihn. */
function paketdatei(text: string): string | undefined {
  const genau = PAKETE.get(text);
  if (genau) return genau;
  for (const [name, muster] of PAKETE) {
    const [vorne, hinten] = name.split('*') as [string, string?];
    if (hinten !== undefined && text.startsWith(vorne) && text.endsWith(hinten)) {
      return datei(muster.replace('*', text.slice(vorne.length, text.length - hinten.length)));
    }
  }
  return undefined;
}

function datei(basis: string): string | undefined {
  return [basis, `${basis}.ts`, `${basis}.tsx`, join(basis, 'index.ts'), join(basis, 'index.tsx')]
    .concat(basis.replace(/\.js$/, '.ts'))
    .find((pfad) => statSync(pfad, { throwIfNoEntry: false })?.isFile());
}

function ziel(von: string, text: string): string {
  const eigenes = text.startsWith('@/')
    ? datei(join(WEB_SRC, text.slice(2)))
    : text.startsWith('.')
      ? datei(resolve(dirname(von), text))
      : text.startsWith('@taxtronik/')
        ? paketdatei(text)
        : text;
  if (!eigenes) throw new Error(`${kurz(von)}: Import '${text}' lässt sich nicht auflösen`);
  return eigenes;
}

const nurTypen = (liste: ts.NodeArray<ts.ImportSpecifier | ts.ExportSpecifier>): boolean =>
  liste.length > 0 && liste.every((eintrag) => eintrag.isTypeOnly);

function importModul(n: ts.ImportDeclaration): ts.Expression | undefined {
  const klausel = n.importClause;
  const namen = klausel?.namedBindings;
  const entfaellt =
    klausel?.isTypeOnly ||
    (klausel && !klausel.name && namen && ts.isNamedImports(namen) && nurTypen(namen.elements));
  return entfaellt ? undefined : n.moduleSpecifier;
}

function exportModul(n: ts.ExportDeclaration): ts.Expression | undefined {
  const namen = n.exportClause;
  const entfaellt = n.isTypeOnly || (namen && ts.isNamedExports(namen) && nurTypen(namen.elements));
  return entfaellt ? undefined : n.moduleSpecifier;
}

/** `createRequire(…)` lädt über einen Namen, den die Hülle nicht verfolgt: berechnetes Ziel. */
const laedt = (n: ts.Expression): boolean =>
  n.kind === ts.SyntaxKind.ImportKeyword ||
  (ts.isIdentifier(n) && ['require', 'createRequire'].includes(n.text));

/** Quelldatei neben dem Modul, etwa der Code eines Web Workers; Bilder und Schriften nicht. */
function urlModul(n: ts.NewExpression): ts.Expression | undefined {
  const [pfad, basis] = n.arguments ?? [];
  const daneben =
    n.expression.getText() === 'URL' && basis?.getText() === 'import.meta.url' && pfad;
  return daneben && ts.isStringLiteralLike(pfad) && QUELLE.test(pfad.text) ? pfad : undefined;
}

function modulVon(n: ts.Node): ts.Expression | undefined {
  if (ts.isImportDeclaration(n)) return importModul(n);
  if (ts.isExportDeclaration(n)) return exportModul(n);
  if (ts.isExternalModuleReference(n)) return n.expression;
  if (ts.isNewExpression(n)) return urlModul(n);
  if (ts.isCallExpression(n) && laedt(n.expression)) return n.arguments[0];
  return undefined;
}

/** Modulnamen, die eine Quelle zur Laufzeit lädt, in jeder Schreibweise. */
export function geladeneModule(quelle: ts.SourceFile): string[] {
  const texte = new Set<string>();
  const besuche = (n: ts.Node): void => {
    const modul = modulVon(n);
    if (modul) {
      if (!ts.isStringLiteralLike(modul)) {
        throw new Error(`${kurz(quelle.fileName)}: Import mit berechnetem Ziel`);
      }
      texte.add(modul.text);
    }
    ts.forEachChild(n, besuche);
  };
  besuche(quelle);
  return [...texte];
}

const gelesen = new Map<string, string[]>();

/** Dateien und npm-Pakete, die `von` zur Laufzeit lädt. */
export function laufzeitImporte(von: string): string[] {
  const bekannt = gelesen.get(von);
  if (bekannt) return bekannt;
  const liste = [...new Set(geladeneModule(parseSource(von)).map((text) => ziel(von, text)))];
  gelesen.set(von, liste);
  return liste;
}

/** Hülle der Einstiege: Datei → Datei, über die sie zuerst erreicht wurde. */
export type Huelle = Map<string, string | null>;

/** `weiter` hält an Dateien an, deren Importe nicht mehr zählen sollen. */
export function importhuelle(
  einstiege: string[],
  weiter: (datei: string) => boolean = () => true,
): Huelle {
  const huelle: Huelle = new Map(einstiege.map((einstieg) => [einstieg, null]));
  for (const [von] of huelle) {
    if (!von.startsWith(REPO) || !QUELLE.test(von) || !weiter(von)) continue;
    for (const nach of laufzeitImporte(von)) if (!huelle.has(nach)) huelle.set(nach, von);
  }
  return huelle;
}

/** Dateien der Hülle, die `nach` selbst importieren. */
export const importeure = (huelle: Huelle, nach: string): string[] =>
  [...huelle.keys()].filter(
    (von) => von.startsWith(REPO) && QUELLE.test(von) && laufzeitImporte(von).includes(nach),
  );

/** Weg vom Einstieg bis `nach`, für die Fehlermeldung. */
export function importweg(huelle: Huelle, nach: string): string {
  const weg: string[] = [];
  for (let n: string | null | undefined = nach; n; n = huelle.get(n)) weg.unshift(kurz(n));
  return weg.join(' → ');
}
