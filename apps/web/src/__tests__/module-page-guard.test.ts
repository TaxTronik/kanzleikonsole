// =============================================================================
// Struktur-Guardrail: JEDE Seite unter einem Pfad der Modul-Registry prüft ihr
// Modul selbst (requireStaffModulePage bzw. requirePortalModulePage), nicht nur
// das Layout-Gate.
//
// Layouts rendern bei Navigation zwischen Unterseiten nicht erneut, und ein
// gezielt gebauter RSC-Request kann das Layout überspringen. Die Seite muss
// deshalb in ihrer Default-Export-Funktion das Gate ihrer Oberfläche mit genau
// dem Registry-Bereich ihres Pfads aufrufen — oder einen der geprüften Wrapper (Mandatsorganisation, Subsumtion, Seiten-Helfer des
// Tax-CMS und von fibu), der das tut. Die Seiten-Helfer zählen nur als Import
// aus ihrem kanonischen Modul; ihren Modulbereich prüft der Test im Helfer
// selbst. Portalseiten stehen in der Hülle `portalPage(Seite)`
// (components/portal-page.tsx); geprüft wird die übergebene Seitenfunktion.
//
// Geprüft werden alle Seiten unter app/staff und app/portal, auch außerhalb
// von `(protected)`: Die Prüferansicht /staff/pruefer (F6) ist ein Registry-
// Pfad mit eigener Sitzung. Ihr Einstieg `fibuPrueferSeite` kann
// requireStaffModulePage nicht rufen (das liest die Staff-Sitzung, die
// Prüferkonten nie bekommen, und leitete zur Anmeldung um). Er prüft das Modul
// über `prueferAkteurTx` → `fibuAktivTx` (Modul `fibu` des Tenants und Dienst
// konfiguriert), bevor ein Akteur entsteht; ohne Akteur liest die Seite
// nichts. Der Test hält diese Kette fest und dass der Registry-Bereich `fibu`
// genau das Modul `fibu` verlangt.
//
// Statischer Check über den TS-AST, ohne DB. Die Semantik des Helpers prüft
// server/settings/__tests__/module-page.test.ts.
// =============================================================================

import { readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as ts from 'typescript';
import { describe, expect, it } from 'vitest';
import {
  MODULE_AREAS,
  moduleAreaForPath,
  type ModuleAreaKey,
  type ModuleSurface,
} from '@/lib/module-registry';

const APP_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'app');
const SURFACES: ModuleSurface[] = ['staff', 'portal'];
const EXPANSION_COMMON = join(APP_DIR, 'staff', '(protected)', 'mandate-expansion', 'common.tsx');
const SUBSUMTION_GUARD = join(
  APP_DIR,
  'staff',
  '(protected)',
  'clients',
  '[id]',
  'subsumtion',
  '_guard.ts',
);
const SERVER_DIR = join(APP_DIR, '..', 'server');
/** Module der Seiten-Helfer: `seite` für die Kanzlei, `portal-seite` für das Portal. */
const HELFER_MODUL: Readonly<Record<ModuleSurface, string>> = {
  staff: 'seite',
  portal: 'portal-seite',
};
const FIBU_SEITE = join(SERVER_DIR, 'fibu', 'seite.ts');
const FIBU_PORTAL_SEITE = join(SERVER_DIR, 'fibu', 'portal-seite.ts');
const FIBU_AKTEUR = join(SERVER_DIR, 'fibu', 'akteur.ts');
const FIBU_DIENST = join(SERVER_DIR, 'fibu', 'dienst.ts');
/** Seiten-Helfer des Tax-CMS (TCMS Stufe 3) → Oberfläche, für die sie den Bereich `tcms` prüfen. */
const TCMS_WRAPPER: Readonly<Record<string, ModuleSurface>> = {
  tcmsMandantSeite: 'staff',
  tcmsKanzleiSeite: 'staff',
  tcmsAdminSeite: 'staff',
  tcmsPortalSeite: 'portal',
};
/**
 * Seiten-Helfer von fibu (F6) → Oberfläche, für die sie den Bereich `fibu`
 * prüfen. `fibuPrueferSeite` prüft das Modul über prueferAkteurTx (Kopf).
 */
const FIBU_WRAPPER: Readonly<Record<string, ModuleSurface>> = {
  fibuMandantSeite: 'staff',
  fibuKanzleiSeite: 'staff',
  fibuPortalSeite: 'portal',
  fibuPrueferSeite: 'staff',
};

/** Gate der Seite → Oberfläche, deren Sitzung es liest. */
const SEITEN_GATE: Readonly<Record<string, ModuleSurface>> = {
  requireStaffModulePage: 'staff',
  requirePortalModulePage: 'portal',
};

interface SeitenWrapper {
  modul: string;
  surface: ModuleSurface;
  area: ModuleAreaKey;
}

/** Geprüfte Seiten-Helfer mit kanonischem Modul, Oberfläche und Registry-Bereich. */
const SEITEN_WRAPPER: ReadonlyMap<string, SeitenWrapper> = new Map<string, SeitenWrapper>([
  ...Object.entries(TCMS_WRAPPER).map(([name, surface]): [string, SeitenWrapper] => [
    name,
    { modul: `@/server/tcms/${HELFER_MODUL[surface]}`, surface, area: 'tcms' },
  ]),
  ...Object.entries(FIBU_WRAPPER).map(([name, surface]): [string, SeitenWrapper] => [
    name,
    { modul: `@/server/fibu/${HELFER_MODUL[surface]}`, surface, area: 'fibu' },
  ]),
]);

function walkPages(directory: string): string[] {
  const files: string[] = [];
  for (const entry of readdirSync(directory)) {
    const path = join(directory, entry);
    if (statSync(path).isDirectory()) files.push(...walkPages(path));
    else if (entry === 'page.tsx') files.push(path);
  }
  return files;
}

function routeOf(file: string): string {
  const segments = relative(APP_DIR, dirname(file))
    .split(/[\\/]/)
    .filter((segment) => !/^\(.*\)$/.test(segment));
  return `/${segments.join('/')}`;
}

function parseText(file: string, text: string): ts.SourceFile {
  const kind = file.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  return ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, kind);
}

function parse(file: string): ts.SourceFile {
  return parseText(file, readFileSync(file, 'utf8'));
}

function isExportDefault(node: ts.Node): boolean {
  return (
    ts.canHaveModifiers(node) &&
    (ts.getModifiers(node) ?? []).some((m) => m.kind === ts.SyntaxKind.ExportKeyword) &&
    (ts.getModifiers(node) ?? []).some((m) => m.kind === ts.SyntaxKind.DefaultKeyword)
  );
}

/** Name der Seitenfunktion in `export default portalPage(Seite)`, sonst null. */
function wrappedPageName(source: ts.SourceFile): string | null {
  for (const statement of source.statements) {
    if (!ts.isExportAssignment(statement) || !ts.isCallExpression(statement.expression)) continue;
    const [page, ...rest] = statement.expression.arguments;
    if (callName(statement.expression) === 'portalPage' && page && rest.length === 0) {
      return ts.isIdentifier(page) ? page.text : null;
    }
  }
  return null;
}

/** Aufrufe im Rumpf der Default-Export-Seite (ohne verschachtelte Funktionen). */
function pageCalls(source: ts.SourceFile): ts.CallExpression[] {
  const wrapped = wrappedPageName(source);
  const page = source.statements.find(
    (statement): statement is ts.FunctionDeclaration =>
      ts.isFunctionDeclaration(statement) &&
      (isExportDefault(statement) || (wrapped !== null && statement.name?.text === wrapped)),
  );
  if (!page?.body) return [];
  const calls: ts.CallExpression[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isFunctionLike(node)) return;
    if (ts.isCallExpression(node)) calls.push(node);
    ts.forEachChild(node, visit);
  };
  page.body.statements.forEach(visit);
  return calls;
}

function callName(call: ts.CallExpression): string | null {
  return ts.isIdentifier(call.expression) ? call.expression.text : null;
}

function literalArgs(call: ts.CallExpression): string[] {
  return call.arguments.map((arg) => (ts.isStringLiteral(arg) ? arg.text : '<expr>'));
}

/** Lokale Namen der Seiten-Helfer, die die Datei aus ihrem kanonischen Modul importiert. */
function wrapperImports(source: ts.SourceFile): Map<string, SeitenWrapper> {
  const names = new Map<string, SeitenWrapper>();
  for (const statement of source.statements) {
    if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier)) {
      continue;
    }
    const clause = statement.importClause;
    if (!clause || clause.isTypeOnly || !clause.namedBindings) continue;
    if (!ts.isNamedImports(clause.namedBindings)) continue;
    for (const element of clause.namedBindings.elements) {
      const wrapper = SEITEN_WRAPPER.get((element.propertyName ?? element.name).text);
      if (!element.isTypeOnly && wrapper?.modul === statement.moduleSpecifier.text) {
        names.set(element.name.text, wrapper);
      }
    }
  }
  return names;
}

/** Registry-Bereiche, die eine Seite prüft (direkt oder über geprüfte Wrapper). */
function checkedAreasOf(source: ts.SourceFile, surface: ModuleSurface): string[] {
  const areas: string[] = [];
  const wrappers = wrapperImports(source);
  for (const call of pageCalls(source)) {
    const name = callName(call);
    const args = literalArgs(call);
    if (name && SEITEN_GATE[name] === surface) areas.push(args[0]!);
    if (name === 'expansionPage') areas.push(args[0]!);
    if (name === 'guardSubsumtionPage') areas.push('risk');
    const wrapper = name ? wrappers.get(name) : undefined;
    if (wrapper?.surface === surface) areas.push(wrapper.area);
  }
  return areas;
}

function checkedAreas(file: string, surface: ModuleSurface): string[] {
  return checkedAreasOf(parse(file), surface);
}

/** Je Helfer das Gate in seinem Rumpf als `<oberfläche>:<bereich>`. */
function wrapperAreas(
  source: ts.SourceFile,
  helfer: Readonly<Record<string, ModuleSurface>>,
): Record<string, string[]> {
  const result: Record<string, string[]> = {};
  const visit = (node: ts.Node, owner: string | null): void => {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name)) {
      const name = node.name.text;
      if (Object.hasOwn(helfer, name)) {
        result[name] = [];
        if (node.initializer) visit(node.initializer, name);
        return;
      }
    }
    const gate = owner && ts.isCallExpression(node) ? SEITEN_GATE[callName(node) ?? ''] : undefined;
    if (owner && gate && ts.isCallExpression(node)) {
      result[owner]!.push([gate, ...literalArgs(node)].join(':'));
    }
    ts.forEachChild(node, (child) => visit(child, owner));
  };
  visit(source, null);
  return result;
}

/** Gates aller Helfer eines Dienstes aus ihren beiden Modulen. */
function dienstWrapperAreas(
  dienst: 'tcms' | 'fibu',
  helfer: Readonly<Record<string, ModuleSurface>>,
): Record<string, string[]> {
  return Object.assign(
    {},
    ...SURFACES.map((surface) => {
      const eigene = Object.entries(helfer).filter(([, s]) => s === surface);
      return wrapperAreas(
        parse(join(SERVER_DIR, dienst, `${HELFER_MODUL[surface]}.ts`)),
        Object.fromEntries(eigene),
      );
    }),
  );
}

/** Aufrufe `name(…)` im Initialisierer bzw. Rumpf der Deklaration `owner` (auch verschachtelt). */
function callsIn(source: ts.SourceFile, owner: string, name: string): ts.CallExpression[] {
  const calls: ts.CallExpression[] = [];
  const collect = (node: ts.Node): void => {
    if (ts.isCallExpression(node) && callName(node) === name) calls.push(node);
    ts.forEachChild(node, collect);
  };
  const find = (node: ts.Node): void => {
    const declared =
      (ts.isVariableDeclaration(node) || ts.isFunctionDeclaration(node)) &&
      node.name &&
      ts.isIdentifier(node.name) &&
      node.name.text === owner;
    if (declared) collect(node);
    else ts.forEachChild(node, find);
  };
  find(source);
  return calls;
}

/** `return`-Anweisungen eines Funktionsrumpfs ohne verschachtelte Funktionen. */
function returnsIn(body: ts.Node): ts.ReturnStatement[] {
  const found: ts.ReturnStatement[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isFunctionLike(node)) return;
    if (ts.isReturnStatement(node)) found.push(node);
    ts.forEachChild(node, visit);
  };
  ts.forEachChild(body, visit);
  return found;
}

/** Elternknoten von `(await x)` ohne Klammern und `await`: der Zugriff auf das Ergebnis. */
function ausserhalbKlammern(node: ts.Node): ts.Node {
  let aktuell = node.parent;
  while (ts.isAwaitExpression(aktuell) || ts.isParenthesizedExpression(aktuell)) {
    aktuell = aktuell.parent;
  }
  return aktuell;
}

interface PrueferQuellen {
  seite: string;
  akteur: string;
  dienst: string;
}

/**
 * Modulprüfung der Prüferansicht ohne requireStaffModulePage: fibuPrueferSeite
 * ruft prueferAkteurTx (aus ./akteur; Präsenz, keine Datenflussanalyse), das
 * vor jedem `return` fibuAktivTx ruft; fibuAktivTx liest den Modulschalter
 * `fibu`.
 */
function prueferModulVerstoesse(quellen: PrueferQuellen): string[] {
  const verstoesse: string[] = [];
  const seite = parseText(FIBU_SEITE, quellen.seite);
  if (callsIn(seite, 'fibuPrueferSeite', 'prueferAkteurTx').length === 0) {
    verstoesse.push('fibuPrueferSeite: bildet den Akteur nicht mit prueferAkteurTx');
  }
  const importiert = seite.statements.some(
    (s) =>
      ts.isImportDeclaration(s) &&
      ts.isStringLiteral(s.moduleSpecifier) &&
      s.moduleSpecifier.text === './akteur' &&
      /\bprueferAkteurTx\b/.test(s.importClause?.getText(seite) ?? ''),
  );
  if (!importiert) verstoesse.push('fibuPrueferSeite: prueferAkteurTx nicht aus ./akteur');
  const akteur = parseText(FIBU_AKTEUR, quellen.akteur);
  const fn = akteur.statements.find(
    (s): s is ts.FunctionDeclaration =>
      ts.isFunctionDeclaration(s) && s.name?.text === 'prueferAkteurTx',
  );
  const modul = fn ? callsIn(akteur, 'prueferAkteurTx', 'fibuAktivTx')[0] : undefined;
  if (!fn?.body || !modul) {
    verstoesse.push('prueferAkteurTx: ruft fibuAktivTx nicht');
  } else if (returnsIn(fn.body).some((r) => r.getStart() < modul.getStart())) {
    verstoesse.push('prueferAkteurTx: Akteur vor fibuAktivTx');
  }
  const dienst = parseText(FIBU_DIENST, quellen.dienst);
  const leser = callsIn(dienst, 'fibuAktivTx', 'readModulesTx').map(ausserhalbKlammern);
  if (
    !leser.some((zugriff) => ts.isPropertyAccessExpression(zugriff) && zugriff.name.text === 'fibu')
  ) {
    verstoesse.push('fibuAktivTx: liest den Modulschalter fibu nicht');
  }
  return verstoesse;
}

function prueferQuellen(): PrueferQuellen {
  return {
    seite: readFileSync(FIBU_SEITE, 'utf8'),
    akteur: readFileSync(FIBU_AKTEUR, 'utf8'),
    dienst: readFileSync(FIBU_DIENST, 'utf8'),
  };
}

const PAGES = SURFACES.flatMap((surface) =>
  walkPages(join(APP_DIR, surface)).map((file) => ({
    surface,
    file,
    route: routeOf(file),
    area: moduleAreaForPath(surface, routeOf(file)),
  })),
);

describe('Modulseiten prüfen ihr Modul selbst', () => {
  it('findet die Modulseiten der Registry', () => {
    expect(PAGES.filter((page) => page.area).length).toBeGreaterThanOrEqual(70);
  });

  it.each(PAGES.filter((page) => page.area).map((page) => [page.route, page] as const))(
    '%s',
    (_route, page) => {
      expect(checkedAreas(page.file, page.surface)).toEqual([page.area]);
    },
  );

  it('Seiten ohne Registry-Pfad rufen das Gate nicht mit fremdem Bereich', () => {
    for (const page of PAGES.filter((candidate) => !candidate.area)) {
      expect(checkedAreas(page.file, page.surface), page.route).toEqual([]);
    }
  });

  it('die Wrapper reichen den Bereich an das Gate der Kanzlei durch', () => {
    const expansion = readFileSync(EXPANSION_COMMON, 'utf8');
    expect(expansion).toContain('await requireStaffModulePage(area)');
    const subsumtion = readFileSync(SUBSUMTION_GUARD, 'utf8');
    expect(subsumtion).toContain("await requireStaffModulePage('risk')");
  });

  it('die Tax-CMS-Helfer prüfen genau den Bereich tcms ihrer Oberfläche', () => {
    expect(dienstWrapperAreas('tcms', TCMS_WRAPPER)).toEqual({
      tcmsMandantSeite: ['staff:tcms'],
      tcmsKanzleiSeite: ['staff:tcms'],
      tcmsAdminSeite: ['staff:tcms'],
      tcmsPortalSeite: ['portal:tcms'],
    });
  });

  it('die fibu-Helfer prüfen genau den Bereich fibu ihrer Oberfläche (F6)', () => {
    expect(dienstWrapperAreas('fibu', FIBU_WRAPPER)).toEqual({
      fibuMandantSeite: ['staff:fibu'],
      fibuKanzleiSeite: ['staff:fibu'],
      fibuPortalSeite: ['portal:fibu'],
      // Prüferkonten haben keine Staff-Sitzung: Modulprüfung über prueferAkteurTx.
      fibuPrueferSeite: [],
    });
  });

  it('die Prüferansicht prüft das Modul fibu über prueferAkteurTx (F6)', () => {
    expect(prueferModulVerstoesse(prueferQuellen())).toEqual([]);
    // fibuAktivTx liest nur den Schalter `fibu`: Der Registry-Bereich darf nicht mehr verlangen.
    expect(MODULE_AREAS.fibu.requires).toEqual({ all: ['fibu'] });
    expect(moduleAreaForPath('staff', '/staff/pruefer/x')).toBe('fibu');
  });
});

describe('Prüflogik des Guardrails (Gegenproben)', () => {
  const seite = (kopf: string, rumpf: string) =>
    parseText('page.tsx', `${kopf}\nexport default async function Page() {\n${rumpf}\n}\n`);
  const FIBU = [
    "import { fibuMandantSeite, fibuPrueferSeite } from '@/server/fibu/seite';",
    "import { fibuPortalSeite } from '@/server/fibu/portal-seite';",
  ].join('\n');

  it('erkennt die fibu-Helfer nur aus dem kanonischen Modul und für ihre Oberfläche', () => {
    expect(checkedAreasOf(seite(FIBU, 'await fibuMandantSeite(id);'), 'staff')).toEqual(['fibu']);
    expect(checkedAreasOf(seite(FIBU, 'await fibuPortalSeite();'), 'portal')).toEqual(['fibu']);
    expect(checkedAreasOf(seite(FIBU, 'await fibuPrueferSeite(id);'), 'staff')).toEqual(['fibu']);
    expect(checkedAreasOf(seite(FIBU, 'await fibuPortalSeite();'), 'staff')).toEqual([]);
    expect(checkedAreasOf(seite(FIBU, 'await fibuMandantSeite(id);'), 'portal')).toEqual([]);
    for (const kopf of [
      "import { fibuMandantSeite } from './eigene-seite';",
      "import { fibuMandantSeite } from '@/server/tcms/seite';",
      "import type { fibuMandantSeite } from '@/server/fibu/seite';",
      "import { fibuLesen as fibuMandantSeite } from '@/server/fibu/seite';",
    ]) {
      expect(checkedAreasOf(seite(kopf, 'await fibuMandantSeite(id);'), 'staff'), kopf).toEqual([]);
    }
    // Ohne Helfer kein Bereich; ein Aufruf nur in einer verschachtelten Funktion zählt nicht.
    expect(checkedAreasOf(seite(FIBU, 'return lade();'), 'staff')).toEqual([]);
    expect(
      checkedAreasOf(
        seite(FIBU, 'const f = async () => fibuMandantSeite(id);\nreturn f;'),
        'staff',
      ),
    ).toEqual([]);
  });

  it('prüft in der Hülle portalPage die übergebene Seitenfunktion', () => {
    const huelle = (rumpf: string, ende = 'export default portalPage(Seite);') =>
      parseText('page.tsx', `async function Seite() {\n${rumpf}\n}\n\n${ende}\n`);
    const modul = "await requirePortalModulePage('forms');";
    expect(checkedAreasOf(huelle(modul), 'portal')).toEqual(['forms']);
    expect(checkedAreasOf(huelle('return null;'), 'portal')).toEqual([]);
    // Das Gate der anderen Oberfläche zählt nicht.
    expect(checkedAreasOf(huelle("await requireStaffModulePage('forms');"), 'portal')).toEqual([]);
    // Die Prüfung steht in einer anderen Funktion als der Seite, oder die Hülle ist fremd.
    expect(checkedAreasOf(huelle(modul, 'export default portalPage(Andere);'), 'portal')).toEqual(
      [],
    );
    expect(checkedAreasOf(huelle(modul, 'export default umhuellt(Seite);'), 'portal')).toEqual([]);
  });

  it('meldet einen fibu-Helfer ohne oder mit falscher Modulprüfung', () => {
    const quelle = readFileSync(FIBU_SEITE, 'utf8');
    const ohne = quelle.replace("await requireStaffModulePage('fibu');", '');
    expect(ohne).not.toBe(quelle);
    expect(wrapperAreas(parseText(FIBU_SEITE, ohne), FIBU_WRAPPER)).toMatchObject({
      fibuMandantSeite: [],
    });
    const portal = readFileSync(FIBU_PORTAL_SEITE, 'utf8');
    const fremd = portal.replace(
      "await requirePortalModulePage('fibu')",
      "await requirePortalModulePage('tcms')",
    );
    expect(fremd).not.toBe(portal);
    expect(wrapperAreas(parseText(FIBU_PORTAL_SEITE, fremd), FIBU_WRAPPER)).toMatchObject({
      fibuPortalSeite: ['portal:tcms'],
    });
  });

  it('meldet eine gebrochene Modulprüfung der Prüferansicht', () => {
    const echt = prueferQuellen();
    const ohneAktiv = echt.akteur.replace(
      "if (!(await fibuAktivTx(tx, daten.tenantId))) throw verweigert('NICHT_AKTIV');",
      '',
    );
    expect(ohneAktiv).not.toBe(echt.akteur);
    expect(prueferModulVerstoesse({ ...echt, akteur: ohneAktiv })).toEqual([
      'prueferAkteurTx: ruft fibuAktivTx nicht',
    ]);
    const spaet = ohneAktiv.replace(
      'if (opts.freigabeId === undefined) return angaben;',
      'if (opts.freigabeId === undefined) return angaben;\n  await fibuAktivTx(tx, daten.tenantId);',
    );
    expect(prueferModulVerstoesse({ ...echt, akteur: spaet })).toEqual([
      'prueferAkteurTx: Akteur vor fibuAktivTx',
    ]);
    const fremdesModul = echt.dienst.replace(
      '(await readModulesTx(tx, tenantId)).fibu',
      '(await readModulesTx(tx, tenantId)).tcms',
    );
    expect(fremdesModul).not.toBe(echt.dienst);
    expect(prueferModulVerstoesse({ ...echt, dienst: fremdesModul })).toEqual([
      'fibuAktivTx: liest den Modulschalter fibu nicht',
    ]);
    const ohneAkteur = echt.seite.replaceAll(
      'prueferAkteurTx(tx, session',
      'eigenerAkteurTx(tx, session',
    );
    expect(ohneAkteur).not.toBe(echt.seite);
    expect(prueferModulVerstoesse({ ...echt, seite: ohneAkteur })).toEqual([
      'fibuPrueferSeite: bildet den Akteur nicht mit prueferAkteurTx',
    ]);
  });
});
