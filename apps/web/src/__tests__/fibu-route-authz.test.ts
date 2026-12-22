// =============================================================================
// Struktur-Guardrail (F6, Muster: tcms-route-authz.test.ts): Route Handler der
// Finanzbuchführung (Datei-Abrufe, JSON für Client-Komponenten, Upload in den
// taxone-Eingang) beginnen mit dem gemeinsamen Einstieg aus
// server/fibu/route.ts.
//
// Jede `route.ts` unter einem Verzeichnis `fibu` oder `taxone` im App-Router
//   1. liegt unter `app/api/staff/` oder `app/api/portal/` (dort greift
//      zusätzlich api-route-authz.test.ts),
//   2. exportiert nur `GET`; Schreiben läuft über Server Actions mit
//      fibuKanzleiAktion/fibuPortalAktion. Ausnahmen stehen begründet in
//      SCHREIBENDE_ROUTEN; ihr Handler prüft als ERSTES die Herkunft
//      (`assertSameOrigin`, vor dem Puffern) und bricht sofort ab,
//   3. ruft in jedem Handler nach dem Auflösen der Route-Params als ERSTES
//      `await fibuMandantRoute(<id aus params>)` (Staff) bzw.
//      `await fibuPortalRoute(<mandantId aus params>)` (Portal), importiert
//      nur aus `@/server/fibu/route`. Im Portal ist die ID der angezeigte
//      Mandant und dient nur dem Vergleich mit der Sitzung (K-N01); jede
//      Portalroute liegt deshalb unter `api/portal/taxone/[mandantId]/`,
//   4. greift nicht selbst auf Client, Akteur, Dienst, Seiten-/Aktions-Helfer
//      oder Sitzung zu (nur über den Einstieg).
// Zusätzlich prüft der Test die Reihenfolge im Einstieg selbst: Sitzung
// zuerst, Modulbereich `fibu`, Mandantenzugriff (canAccessClientTx) vor der
// Akteursbestätigung. Die Semantik prüft server/fibu/__tests__/route.test.ts.
// Die Download-Routen der Prüferansicht (/staff/pruefer, außerhalb von
// app/api) prüft fibu-pruefer-page-authz.test.ts.
//
// Statischer Check über den TS-AST, ohne DB.
// Fachkatalog: FIBU-AKTEUR-001, ACCESS-CLIENT-MODE-001
// =============================================================================

import { readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as ts from 'typescript';
import { describe, expect, it } from 'vitest';

const SRC = join(dirname(fileURLToPath(import.meta.url)), '..');
const APP_DIR = join(SRC, 'app');
const ROUTE_HELFER = join(SRC, 'server', 'fibu', 'route.ts');
const ROUTE_MODUL = '@/server/fibu/route';
const HERKUNFT_MODUL = '@/server/http/assert-same-origin';

/** Direkte Zugänge, die ein fibu-Route-Handler nicht selbst nutzen darf. */
const VERBOTENE_IMPORTE = [
  '@taxtronik/fibu-client',
  '@/server/fibu/dienst',
  '@/server/fibu/akteur',
  '@/server/fibu/seite',
  '@/server/fibu/aktion',
  '@/server/auth/staff',
  '@/server/auth/portal',
] as const;

/** Portalrouten nennen den angezeigten Mandanten im Pfad (K-N01). */
const PORTAL_WURZEL = 'api/portal/taxone/[mandantId]/';

/**
 * Begründete Ausnahmen von „nur GET“ (relativer Pfad unter app/ → Methoden und
 * Grund). Jede weitere schreibende Route braucht hier eine Entscheidung.
 */
const SCHREIBENDE_ROUTEN: Readonly<Record<string, { methoden: string[]; grund: string }>> = {
  'api/portal/taxone/[mandantId]/eingang/route.ts': {
    methoden: ['POST'],
    grund:
      'Upload in den taxone-Eingang: Dateien größer als Server Actions annehmen (paths.inboundUpload)',
  },
};

const HTTP_METHODEN = new Set(['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS']);

type Funktion = ts.FunctionDeclaration | ts.FunctionExpression | ts.ArrowFunction;
type Handler = Funktion & { body: ts.Block };

function walk(directory: string): string[] {
  const files: string[] = [];
  for (const entry of readdirSync(directory)) {
    const path = join(directory, entry);
    if (statSync(path).isDirectory()) files.push(...walk(path));
    else if (entry === 'route.ts') files.push(path);
  }
  return files;
}

/** Relativer Pfad unter app/ mit `/`. */
function rel(file: string): string {
  return relative(APP_DIR, file).replaceAll('\\', '/');
}

function istFibuRoute(relPfad: string): boolean {
  const ordner = relPfad.split('/').slice(0, -1);
  return ordner.includes('fibu') || ordner.includes('taxone');
}

function parse(name: string, text: string): ts.SourceFile {
  return ts.createSourceFile(name, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
}

function hatModifier(node: ts.Node, kind: ts.SyntaxKind): boolean {
  return ts.canHaveModifiers(node) && (ts.getModifiers(node) ?? []).some((m) => m.kind === kind);
}

function istFunktionswert(
  node: ts.Node | undefined,
): node is ts.FunctionExpression | ts.ArrowFunction {
  return !!node && (ts.isFunctionExpression(node) || ts.isArrowFunction(node));
}

/** Exportierte Namen mit ihrer Funktion (falls eine). */
function exporte(source: ts.SourceFile): Map<string, Funktion | null> {
  const ergebnis = new Map<string, Funktion | null>();
  for (const statement of source.statements) {
    if (
      ts.isFunctionDeclaration(statement) &&
      hatModifier(statement, ts.SyntaxKind.ExportKeyword)
    ) {
      ergebnis.set(statement.name?.text ?? 'default', statement);
    } else if (
      ts.isVariableStatement(statement) &&
      hatModifier(statement, ts.SyntaxKind.ExportKeyword)
    ) {
      for (const d of statement.declarationList.declarations) {
        if (ts.isIdentifier(d.name)) {
          ergebnis.set(d.name.text, istFunktionswert(d.initializer) ? d.initializer : null);
        }
      }
    } else if (ts.isExportDeclaration(statement)) {
      // `export { GET } from …` / `export { x as POST }` – nicht statisch prüfbar.
      if (statement.exportClause && ts.isNamedExports(statement.exportClause)) {
        for (const e of statement.exportClause.elements) ergebnis.set(e.name.text, null);
      } else {
        ergebnis.set('*', null);
      }
    } else if (ts.isExportAssignment(statement)) {
      ergebnis.set('default', null);
    }
  }
  return ergebnis;
}

/** Importierte Module und lokale Namen für `name` aus `modul` (nur Wert-Importe). */
function importe(source: ts.SourceFile): {
  module_: string[];
  lokal: (modul: string, name: string) => Set<string>;
} {
  const deklarationen = source.statements.filter(
    (s): s is ts.ImportDeclaration =>
      ts.isImportDeclaration(s) && ts.isStringLiteral(s.moduleSpecifier),
  );
  return {
    module_: deklarationen.map((d) => (d.moduleSpecifier as ts.StringLiteral).text),
    lokal(modul, name) {
      const namen = new Set<string>();
      for (const d of deklarationen) {
        if ((d.moduleSpecifier as ts.StringLiteral).text !== modul) continue;
        const clause = d.importClause;
        if (!clause || clause.isTypeOnly || !clause.namedBindings) continue;
        if (!ts.isNamedImports(clause.namedBindings)) continue;
        for (const e of clause.namedBindings.elements) {
          if (!e.isTypeOnly && (e.propertyName ?? e.name).text === name) namen.add(e.name.text);
        }
      }
      return namen;
    },
  };
}

/** Aufrufe und awaits in Quelltext-Reihenfolge; verschachtelte Funktionen laufen später. */
function ausgefuehrt(body: ts.Node): ts.Node[] {
  const nodes: ts.Node[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isFunctionLike(node)) return;
    if (ts.isCallExpression(node) || ts.isAwaitExpression(node)) nodes.push(node);
    ts.forEachChild(node, visit);
  };
  ts.forEachChild(body, visit);
  return nodes.sort((a, b) => a.getStart() - b.getStart());
}

/** Alle Aufrufe in Quelltext-Reihenfolge, auch in verschachtelten Funktionen (Einstieg). */
function alleAufrufe(body: ts.Node): ts.CallExpression[] {
  const aufrufe: ts.CallExpression[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isCallExpression(node)) aufrufe.push(node);
    ts.forEachChild(node, visit);
  };
  ts.forEachChild(body, visit);
  return aufrufe.sort((a, b) => a.getStart() - b.getStart());
}

function aufrufName(node: ts.Node): string | null {
  return ts.isCallExpression(node) && ts.isIdentifier(node.expression)
    ? node.expression.text
    : null;
}

/** Name des zweiten Parameters (`{ params }`) bzw. `ctx` für `ctx.params`. */
function paramsAusdruecke(fn: Funktion): Set<string> {
  const namen = new Set<string>();
  const zweiter = fn.parameters[1];
  if (!zweiter) return namen;
  if (ts.isObjectBindingPattern(zweiter.name)) {
    for (const e of zweiter.name.elements) {
      const property = e.propertyName ?? e.name;
      if (ts.isIdentifier(property) && property.text === 'params' && ts.isIdentifier(e.name)) {
        namen.add(e.name.text);
      }
    }
  } else if (ts.isIdentifier(zweiter.name)) {
    namen.add(`${zweiter.name.text}.params`);
  }
  return namen;
}

/** Namen, die aus `await params` destrukturiert werden. */
function paramNamen(fn: Funktion, params: ReadonlySet<string>): Set<string> {
  const namen = new Set<string>();
  const visit = (node: ts.Node) => {
    if (
      ts.isVariableDeclaration(node) &&
      node.initializer &&
      ts.isAwaitExpression(node.initializer) &&
      params.has(node.initializer.expression.getText()) &&
      ts.isObjectBindingPattern(node.name)
    ) {
      for (const e of node.name.elements) if (ts.isIdentifier(e.name)) namen.add(e.name.text);
    }
    if (!ts.isFunctionLike(node)) ts.forEachChild(node, visit);
  };
  if (fn.body) ts.forEachChild(fn.body, visit);
  return namen;
}

function istObersteEbene(call: ts.CallExpression, body: ts.Node): boolean {
  const awaited = call.parent;
  if (!ts.isAwaitExpression(awaited)) return false;
  const halter = awaited.parent;
  if (ts.isExpressionStatement(halter)) return halter.parent === body;
  return (
    ts.isVariableDeclaration(halter) &&
    halter.initializer === awaited &&
    ts.isVariableDeclarationList(halter.parent) &&
    ts.isVariableStatement(halter.parent.parent) &&
    halter.parent.parent.parent === body
  );
}

/** Importe und Exporte: keine direkten Zugänge, nur GET (außer begründete Ausnahmen). */
function dateiVerstoesse(relPfad: string, source: ts.SourceFile): string[] {
  const verstoesse: string[] = [];
  for (const modul of importe(source).module_) {
    if ((VERBOTENE_IMPORTE as readonly string[]).includes(modul)) {
      verstoesse.push(`${relPfad}: direkter Import von ${modul} (nur über ${ROUTE_MODUL})`);
    }
  }
  const erlaubt = new Set(['GET', ...(SCHREIBENDE_ROUTEN[relPfad]?.methoden ?? [])]);
  for (const name of exporte(source).keys()) {
    if ((HTTP_METHODEN.has(name) && !erlaubt.has(name)) || name === '*' || name === 'default') {
      verstoesse.push(`${relPfad}: exportiert ${name} (fibu-Routen nur GET)`);
    }
  }
  return verstoesse;
}

/**
 * Schreibende Handler: erster Aufruf `const x = assertSameOrigin(…)` aus dem
 * kanonischen Modul. Liefert die Namen des Ergebnisses (für den Abbruch) oder
 * null, wenn die Herkunft nicht zuerst geprüft wird.
 */
function herkunftZuerst(source: ts.SourceFile, handler: Handler): Set<string> | null {
  const pruefer = importe(source).lokal(HERKUNFT_MODUL, 'assertSameOrigin');
  const [erster] = ausgefuehrt(handler.body);
  const halter = erster?.parent;
  if (
    !erster ||
    !pruefer.has(aufrufName(erster) ?? '') ||
    !halter ||
    !ts.isVariableDeclaration(halter) ||
    !ts.isIdentifier(halter.name) ||
    halter.parent.parent.parent !== handler.body
  ) {
    return null;
  }
  return new Set([halter.name.text]);
}

/** Liegt `node` in `if (<ergebnis der Herkunftsprüfung>) return …;`? */
function imHerkunftsAbbruch(node: ts.Node, ergebnis: ReadonlySet<string>, body: ts.Node): boolean {
  for (let aktuell: ts.Node = node; aktuell !== body; aktuell = aktuell.parent) {
    const eltern = aktuell.parent;
    if (
      ts.isIfStatement(eltern) &&
      eltern.thenStatement === aktuell &&
      ts.isReturnStatement(aktuell) &&
      ts.isIdentifier(eltern.expression) &&
      ergebnis.has(eltern.expression.text) &&
      eltern.parent === body
    ) {
      return true;
    }
  }
  return false;
}

/** Der Einstieg ist der erste ausgeführte Aufruf, unbedingt awaited, mit passender ID. */
function einstiegVerstoesse(
  ort: string,
  source: ts.SourceFile,
  handler: Handler,
  staff: boolean,
  vorab: (node: ts.Node) => boolean,
): string[] {
  const einstieg = staff ? 'fibuMandantRoute' : 'fibuPortalRoute';
  const erlaubt = importe(source).lokal(ROUTE_MODUL, einstieg);
  const params = paramsAusdruecke(handler);
  const nodes = ausgefuehrt(handler.body);
  const aufruf = nodes.find(
    (n): n is ts.CallExpression => erlaubt.has(aufrufName(n) ?? '') && ts.isCallExpression(n),
  );
  if (!aufruf) return [`${ort}: ruft ${einstieg} aus ${ROUTE_MODUL} nicht`];
  const verstoesse: string[] = [];
  const istAufloesung = (n: ts.Node) =>
    ts.isAwaitExpression(n) && params.has(n.expression.getText());
  const davor = nodes.find(
    (n) =>
      n.getStart() < aufruf.getStart() && n !== aufruf.parent && !istAufloesung(n) && !vorab(n),
  );
  if (davor) {
    verstoesse.push(`${ort}: ruft vor ${einstieg}: ${davor.getText().split('\n')[0]}`);
  }
  if (!istObersteEbene(aufruf, handler.body)) {
    verstoesse.push(`${ort}: ${einstieg} nicht unbedingt auf oberster Ebene awaited`);
  }
  const [id] = aufruf.arguments;
  const ausParams =
    !!id &&
    ts.isIdentifier(id) &&
    paramNamen(handler, params).has(id.text) &&
    (staff || id.text === 'mandantId');
  if (!ausParams) {
    verstoesse.push(`${ort}: ${einstieg} nicht mit der Mandanten-ID aus params gerufen`);
  }
  return verstoesse;
}

/** Verstöße eines Handlers (GET oder begründete schreibende Methode). */
function handlerVerstoesse(
  relPfad: string,
  source: ts.SourceFile,
  methode: string,
  fn: Funktion | null,
): string[] {
  if (!fn) return [`${relPfad}: kein statisch prüfbares ${methode}`];
  if (!fn.body || !ts.isBlock(fn.body)) return [`${relPfad}#${methode}: kein Funktionsrumpf`];
  const handler = fn as Handler;
  const staff = relPfad.startsWith('api/staff/');
  const ort = `${relPfad}#${methode}`;
  if (methode === 'GET') return einstiegVerstoesse(ort, source, handler, staff, () => false);
  const herkunft = herkunftZuerst(source, handler);
  if (!herkunft) return [`${ort}: prüft nicht als Erstes die Herkunft (assertSameOrigin)`];
  const [pruefung] = ausgefuehrt(handler.body);
  return einstiegVerstoesse(
    ort,
    source,
    handler,
    staff,
    (n) => n === pruefung || imHerkunftsAbbruch(n, herkunft, handler.body),
  );
}

/** Verstöße einer fibu-Route-Datei (relativer Pfad unter app/, Quelltext). */
function routeVerstoesse(relPfad: string, text: string): string[] {
  if (!relPfad.startsWith('api/staff/') && !relPfad.startsWith('api/portal/')) {
    return [`${relPfad}: fibu-Route außerhalb von app/api/staff bzw. app/api/portal`];
  }
  if (relPfad.startsWith('api/portal/') && !relPfad.startsWith(PORTAL_WURZEL)) {
    return [`${relPfad}: Portalroute ohne angezeigten Mandanten im Pfad (${PORTAL_WURZEL})`];
  }
  const source = parse(relPfad, text);
  const export_ = exporte(source);
  // GET ist Pflicht, außer eine begründete schreibende Route exportiert nur ihre Methode.
  const schreibend = (SCHREIBENDE_ROUTEN[relPfad]?.methoden ?? []).filter((m) => export_.has(m));
  const methoden =
    export_.has('GET') || schreibend.length === 0 ? ['GET', ...schreibend] : schreibend;
  return [
    ...dateiVerstoesse(relPfad, source),
    ...methoden.flatMap((m) => handlerVerstoesse(relPfad, source, m, export_.get(m) ?? null)),
  ];
}

/** Reihenfolge im Einstieg server/fibu/route.ts. */
function helferVerstoesse(text: string): string[] {
  const source = parse('route.ts', text);
  const export_ = exporte(source);
  const verstoesse: string[] = [];
  const pruefe = (
    name: string,
    sitzung: string,
    vorAkteur: string | null,
    akteur: string,
  ): void => {
    const fn = export_.get(name);
    if (!fn || !fn.body) {
      verstoesse.push(`${name} fehlt`);
      return;
    }
    const aufrufe = alleAufrufe(fn.body);
    const erster = aufrufe[0];
    if (!erster || aufrufName(erster) !== sitzung || !ts.isAwaitExpression(erster.parent)) {
      verstoesse.push(`${name}: erster Aufruf ist nicht await ${sitzung}()`);
    }
    const modul = aufrufe.find(
      (c) =>
        aufrufName(c) === 'isModuleAreaEnabled' &&
        c.arguments[1] !== undefined &&
        ts.isStringLiteral(c.arguments[1]) &&
        c.arguments[1].text === 'fibu',
    );
    if (!modul) verstoesse.push(`${name}: prüft den Modulbereich fibu nicht`);
    const akteurAufruf = aufrufe.find((c) => aufrufName(c) === akteur);
    if (!akteurAufruf) {
      verstoesse.push(`${name}: ruft ${akteur} nicht`);
      return;
    }
    if (modul && modul.getStart() > akteurAufruf.getStart()) {
      verstoesse.push(`${name}: Modulprüfung erst nach ${akteur}`);
    }
    if (vorAkteur) {
      const zugriff = aufrufe.find((c) => aufrufName(c) === vorAkteur);
      if (!zugriff || zugriff.getStart() > akteurAufruf.getStart()) {
        verstoesse.push(`${name}: ${vorAkteur} nicht vor ${akteur}`);
      }
    }
  };
  pruefe('fibuMandantRoute', 'staffAuth', 'canAccessClientTx', 'kanzleiAkteurTx');
  pruefe('fibuPortalRoute', 'portalAuth', null, 'portalAkteurTx');
  return verstoesse;
}

const FIBU_ROUTEN = walk(APP_DIR).filter((file) => istFibuRoute(rel(file)));

describe('Route Handler von fibu beginnen mit dem gemeinsamen Einstieg', () => {
  it('Einstieg: Sitzung zuerst, Modul fibu, Zugriff vor der Akteursbestätigung', () => {
    expect(helferVerstoesse(readFileSync(ROUTE_HELFER, 'utf8'))).toEqual([]);
  });

  it('findet die Routen von taxone im Portal', () => {
    expect(FIBU_ROUTEN.map(rel)).toContain('api/portal/taxone/[mandantId]/eingang/route.ts');
  });

  it('jede Ausnahme von „nur GET“ ist begründet und existiert', () => {
    for (const [pfad, { methoden, grund }] of Object.entries(SCHREIBENDE_ROUTEN)) {
      expect(grund.trim().length, pfad).toBeGreaterThan(20);
      expect(FIBU_ROUTEN.map(rel), pfad).toContain(pfad);
      const export_ = exporte(parse(pfad, readFileSync(join(APP_DIR, pfad), 'utf8')));
      for (const methode of methoden) expect(export_.has(methode), `${pfad}#${methode}`).toBe(true);
    }
  });

  for (const file of FIBU_ROUTEN) {
    it(`${rel(file)}: ${rel(file).startsWith('api/portal/') ? 'fibuPortalRoute' : 'fibuMandantRoute'} zuerst`, () => {
      expect(routeVerstoesse(rel(file), readFileSync(file, 'utf8'))).toEqual([]);
    });
  }
});

describe('Guard erkennt Verstöße (Selbsttest)', () => {
  const STAFF = 'api/staff/clients/[id]/fibu/dateien/[dateiId]/route.ts';
  const PORTAL = 'api/portal/taxone/[mandantId]/belege/[id]/route.ts';
  const UPLOAD = 'api/portal/taxone/[mandantId]/eingang/route.ts';
  const importStaff = `import { fibuMandantRoute } from '${ROUTE_MODUL}';\n`;
  const importPortal = `import { fibuPortalRoute } from '${ROUTE_MODUL}';\n`;
  const importHerkunft = `import { assertSameOrigin } from '${HERKUNFT_MODUL}';\n`;
  const get = (rumpf: string) =>
    `export async function GET(req: Request, { params }: { params: Promise<{ id: string; dateiId: string }> }) {\n${rumpf}\n}\n`;
  const post = (rumpf: string) =>
    `export async function POST(request: Request, { params }: { params: Promise<{ mandantId: string }> }) {\n${rumpf}\n}\n`;
  const gut =
    'const { id, dateiId } = await params;\nconst route = await fibuMandantRoute(id);\nif (!route.ok) return route.antwort;\nreturn liefere(req, route, dateiId);';
  const gutPortal =
    'const { mandantId, id } = await params;\nconst route = await fibuPortalRoute(mandantId);\nif (!route.ok) return route.antwort;\nreturn liefere(req, route, id);';
  const gutUpload =
    "const csrf = assertSameOrigin(request, basis);\nif (csrf) return fehler(csrf.status, 'x');\nconst { mandantId } = await params;\nconst route = await fibuPortalRoute(mandantId);\nif (!route.ok) return route.antwort;\nreturn annehmen(route, request);";

  it('akzeptiert den vorgesehenen Aufbau', () => {
    expect(routeVerstoesse(STAFF, importStaff + get(gut))).toEqual([]);
    expect(routeVerstoesse(PORTAL, importPortal + get(gutPortal))).toEqual([]);
    expect(routeVerstoesse(UPLOAD, importPortal + importHerkunft + post(gutUpload))).toEqual([]);
  });

  it('findet fehlenden oder späten Einstieg, falschen Import und falsche ID', () => {
    expect(routeVerstoesse(STAFF, get(gut))).toEqual([
      `${STAFF}#GET: ruft fibuMandantRoute aus ${ROUTE_MODUL} nicht`,
    ]);
    for (const kopf of [
      "import { fibuMandantRoute } from './eigen';\n",
      "import { fibuMandantRoute } from '@/server/tcms/route';\n",
      `import type { fibuMandantRoute } from '${ROUTE_MODUL}';\n`,
      `import { fibuPortalRoute as fibuMandantRoute } from '${ROUTE_MODUL}';\n`,
    ]) {
      expect(routeVerstoesse(STAFF, kopf + get(gut)), kopf).toEqual([
        `${STAFF}#GET: ruft fibuMandantRoute aus ${ROUTE_MODUL} nicht`,
      ]);
    }
    expect(
      routeVerstoesse(
        STAFF,
        importStaff +
          get(
            'const { id } = await params;\nconst d = await ladeBeleg(id);\nconst route = await fibuMandantRoute(id);\nreturn d;',
          ),
      ),
    ).toEqual([`${STAFF}#GET: ruft vor fibuMandantRoute: await ladeBeleg(id)`]);
    expect(
      routeVerstoesse(
        STAFF,
        importStaff +
          get("const { id } = await params;\nconst route = await fibuMandantRoute('fest');"),
      ),
    ).toEqual([`${STAFF}#GET: fibuMandantRoute nicht mit der Mandanten-ID aus params gerufen`]);
    expect(
      routeVerstoesse(
        STAFF,
        importStaff + get('const { id } = await params;\nif (id) { await fibuMandantRoute(id); }'),
      ),
    ).toEqual([`${STAFF}#GET: fibuMandantRoute nicht unbedingt auf oberster Ebene awaited`]);
    // Portal: der angezeigte Mandant kommt aus dem Pfad, nicht aus einer anderen
    // Kennung, der Abfrage oder einem festen Wert; ohne ihn fehlt der Abgleich.
    for (const rumpf of [
      'const route = await fibuPortalRoute();',
      'const route = await fibuPortalRoute(MANDANT);',
      'const { id } = await params;\nconst route = await fibuPortalRoute(id);',
      'const { mandantId } = req.query;\nconst route = await fibuPortalRoute(mandantId);',
    ]) {
      expect(routeVerstoesse(PORTAL, importPortal + get(rumpf)), rumpf).toEqual([
        `${PORTAL}#GET: fibuPortalRoute nicht mit der Mandanten-ID aus params gerufen`,
      ]);
    }
    expect(
      routeVerstoesse('api/portal/taxone/neu/route.ts', importPortal + get(gutPortal)),
    ).toEqual([
      `api/portal/taxone/neu/route.ts: Portalroute ohne angezeigten Mandanten im Pfad (${PORTAL_WURZEL})`,
    ]);
  });

  it('findet Schreib-Exporte, direkte Zugänge und falsche Orte', () => {
    const quelle =
      importStaff +
      "import { fibuClient } from '@/server/fibu/dienst';\n" +
      "import { staffAuth } from '@/server/auth/staff';\n" +
      get(gut) +
      'export async function POST() { return null; }\nexport { GET as HEAD };\n';
    expect(routeVerstoesse(STAFF, quelle)).toEqual([
      `${STAFF}: direkter Import von @/server/fibu/dienst (nur über ${ROUTE_MODUL})`,
      `${STAFF}: direkter Import von @/server/auth/staff (nur über ${ROUTE_MODUL})`,
      `${STAFF}: exportiert POST (fibu-Routen nur GET)`,
      `${STAFF}: exportiert HEAD (fibu-Routen nur GET)`,
    ]);
    expect(
      routeVerstoesse('staff/(protected)/clients/[id]/fibu/x/route.ts', importStaff + get(gut)),
    ).toEqual([
      'staff/(protected)/clients/[id]/fibu/x/route.ts: fibu-Route außerhalb von app/api/staff bzw. app/api/portal',
    ]);
    // Dieselbe Upload-Route an einem nicht begründeten Ort: POST ist dort nicht erlaubt.
    expect(
      routeVerstoesse(
        'api/portal/taxone/[mandantId]/anderer-upload/route.ts',
        importPortal + importHerkunft + post(gutUpload),
      ),
    ).toEqual([
      'api/portal/taxone/[mandantId]/anderer-upload/route.ts: exportiert POST (fibu-Routen nur GET)',
      'api/portal/taxone/[mandantId]/anderer-upload/route.ts: kein statisch prüfbares GET',
    ]);
  });

  it('verlangt in schreibenden Routen die Herkunftsprüfung zuerst und nur den sofortigen Abbruch', () => {
    const ohneHerkunft = importPortal + post(gutUpload.split('\n').slice(2).join('\n'));
    expect(routeVerstoesse(UPLOAD, ohneHerkunft)).toEqual([
      `${UPLOAD}#POST: prüft nicht als Erstes die Herkunft (assertSameOrigin)`,
    ]);
    // Herkunftsprüfung aus einem fremden Modul zählt nicht.
    expect(
      routeVerstoesse(
        UPLOAD,
        importPortal + "import { assertSameOrigin } from './eigen';\n" + post(gutUpload),
      ),
    ).toEqual([`${UPLOAD}#POST: prüft nicht als Erstes die Herkunft (assertSameOrigin)`]);
    // Puffern vor dem Einstieg bleibt verboten, auch nach der Herkunftsprüfung.
    const puffert = gutUpload.replace(
      'const route = await fibuPortalRoute(mandantId);',
      'const form = await request.formData();\nconst route = await fibuPortalRoute(mandantId);',
    );
    expect(routeVerstoesse(UPLOAD, importPortal + importHerkunft + post(puffert))).toEqual([
      `${UPLOAD}#POST: ruft vor fibuPortalRoute: await request.formData()`,
    ]);
    // Nur ein sofortiger Abbruch mit dem Ergebnis der Prüfung ist vor dem Einstieg erlaubt.
    const anderesIf = gutUpload.replace(
      "if (csrf) return fehler(csrf.status, 'x');",
      "if (zuGross(request)) return fehler(413, 'x');",
    );
    expect(routeVerstoesse(UPLOAD, importPortal + importHerkunft + post(anderesIf))).toEqual([
      `${UPLOAD}#POST: ruft vor fibuPortalRoute: zuGross(request)`,
    ]);
  });

  it('findet eine falsche Reihenfolge im Einstieg', () => {
    // Zeilenenden wie im Repository (Windows-Checkouts liefern CRLF).
    const helfer = readFileSync(ROUTE_HELFER, 'utf8').replaceAll('\r\n', '\n');
    const ohneZugriff = helfer.replace(
      /if \(!\(await canAccessClientTx\(tx, session, mandantId\)\)\) return abbruch\('NICHT_GEFUNDEN'\);/,
      '',
    );
    expect(ohneZugriff).not.toBe(helfer);
    expect(helferVerstoesse(ohneZugriff)).toEqual([
      'fibuMandantRoute: canAccessClientTx nicht vor kanzleiAkteurTx',
    ]);
    const modulAus = helfer.replaceAll("'fibu')) return abbruch", "'tcms')) return abbruch");
    expect(helferVerstoesse(modulAus)).toEqual([
      'fibuMandantRoute: prüft den Modulbereich fibu nicht',
      'fibuPortalRoute: prüft den Modulbereich fibu nicht',
    ]);
    const sitzungSpaet = helfer.replace(
      'const session = await staffAuth();',
      'await readModules(null as never);\n  const session = await staffAuth();',
    );
    expect(helferVerstoesse(sitzungSpaet)).toEqual([
      'fibuMandantRoute: erster Aufruf ist nicht await staffAuth()',
    ]);
  });
});
