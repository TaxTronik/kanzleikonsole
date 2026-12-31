// =============================================================================
// Struktur-Guardrail: jede exportierte Server-Action MUSS eine Autorisierung
// referenzieren (direkt ein Auth-Primitiv ODER einen auth-tragenden Helfer
// derselben Datei). Fängt die „versehentlich gelöschte Authz-Zeile" über ALLE
// ~225 Actions ab — ohne DB, statisch über den TS-AST.
//
// Das ist ein PRÄSENZ-Check, kein Korrektheits-Beweis (richtiger Tenant/Owner
// prüfen die RLS-/Action-Tests). Aber er verhindert die häufigste Regression:
// eine Action, die gar nicht mehr autorisiert. Ob sie den Zugriff auf den
// bearbeiteten Mandanten prüft, sagt mandantenzugriff-authz.test.ts.
//
// Geprüft wird JEDE Datei unter src/, deren Direktiven-Prolog 'use server'
// enthält (gemeinsame Erkennung mit action-result-contract.test.ts), und darin
// JEDE exportierte Funktion: Next.js macht beides unabhängig von Datei- und
// Funktionsnamen per POST aufrufbar.
// =============================================================================

import { describe, it, expect } from 'vitest';
import { readFileSync, statSync } from 'node:fs';
import { join, dirname, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as ts from 'typescript';
import { pfadZuEintrag, prozessFuer } from '@/lib/prozess-routen';
import {
  bezeichner,
  hasUseServerDirective,
  parseSource,
  serverActionSourceFiles,
} from './use-server-sources';

const SRC_DIR = join(dirname(fileURLToPath(import.meta.url)), '..');

// Bewusste Ausnahmen (Datei-Ebene): Auth-Eintrittspunkte etablieren erst
// Identität (Login / öffentlicher Token), haben also KEINE Session zu prüfen.
const ALLOWLIST_FILES = [
  'app/gwg-onboarding/actions.ts', // öffentlicher GwG-Onboarding-Token (Magic-Link)
  'app/portal/(auth)/login/actions.ts', // Magic-Link-Login
  'app/staff/(auth)/login/actions.ts', // Passwort/TOTP-Login
];

// Bewusste Ausnahmen (Funktions-Ebene): öffentliche Actions, die über den Besitz eines
// Tokens autorisieren.
const ALLOWLIST_FNS = new Set([
  // öffentlicher PoA-Signatur-Flow per rawToken (+ OTP) — keine vorgelagerte
  // Session; autorisiert über Token-Besitz (elektronischer PoA-Bestätigungsprozess).
  'app/poa/sign/actions.ts::signPoaAction',
  'app/poa/sign/actions.ts::requestSigningOtpAction',
  // Lädt die Signaturansicht desselben öffentlichen Flows: Lookup über den Hash
  // des rawToken (Ablauf, Status), rate-limitiert, ebenfalls ohne Session.
  'app/poa/sign/actions.ts::loadPoaForSigning',
]);

// Bekannte Autorisierungs-Primitive (Session/Tenant/Ownership) inkl. der
// zentralen Staff- UND Portal-Helfer (kapseln staffAuth/portalAuth + Kontext).
// staffAction/portalAction (K-02) laufen immer zuerst durch dasselbe Gate.
const PRIMITIVE =
  /\b(staffAuth|portalAuth|requireStaffSession|requireClientAccess|requireSubsumtionAccess|canAccessClient|staffActionGuard|withStaff|staffAction|portalActionGuard|withPortalContext|portalAction)\b/;

// Diese beiden Fabriken liefern gebundene Wrapper, die bei JEDEM Aufruf erst
// Session, Tenant-Kontext und Modulstatus pruefen. Nur Importe aus den beiden
// kanonischen Action-Modulen duerfen ein solches Binding autorisierend machen;
// ein lokales, zufaellig gleich benanntes `withStaffModule` ist kein Freipass.
const TRUSTED_MODULE_WRAPPER_FACTORIES = new Map<string, ReadonlySet<string>>([
  ['@/server/actions/staff-action', new Set(['withStaffModule'])],
  ['@/server/actions/portal-action', new Set(['withPortalModule'])],
]);

// Tax-CMS (TCMS Stufe 3) und fibu (F6): tcmsKanzleiAktion/tcmsPortalAktion bzw.
// fibuKanzleiAktion/fibuPortalAktion laufen über staffAction/portalAction mit
// Modul-Gate tcms bzw. fibu (Test „Bausteine“ unten). Autorisierend nur als
// Import aus dem kanonischen Modul, nie als gleichnamige lokale Funktion. Dasselbe
// gilt für die Aktionen auf einem Datensatz.
const TRUSTED_GUARD_IMPORTS = new Map<string, ReadonlySet<string>>([
  ['@/server/actions/datensatz-aktion', new Set(['datensatzAktion', 'neuanlageAktion'])],
  ['@/server/tcms/aktion', new Set(['tcmsKanzleiAktion'])],
  ['@/server/tcms/portal-aktion', new Set(['tcmsPortalAktion'])],
  ['@/server/fibu/aktion', new Set(['fibuKanzleiAktion'])],
  ['@/server/fibu/portal-aktion', new Set(['fibuPortalAktion'])],
]);

/** Baustein → Datei, Gate-Funktion und Modul (Quelltext), mit dem er das Gate ruft. */
const BAUSTEINE: ReadonlyArray<{ datei: string; name: string; gate: string; modul: string }> = [
  {
    datei: 'server/tcms/aktion.ts',
    name: 'tcmsKanzleiAktion',
    gate: 'staffAction',
    modul: "'tcms'",
  },
  {
    datei: 'server/tcms/portal-aktion.ts',
    name: 'tcmsPortalAktion',
    gate: 'portalAction',
    modul: "'tcms'",
  },
  {
    datei: 'server/fibu/aktion.ts',
    name: 'fibuKanzleiAktion',
    gate: 'staffAction',
    modul: "'fibu'",
  },
  {
    datei: 'server/fibu/portal-aktion.ts',
    name: 'fibuPortalAktion',
    gate: 'portalAction',
    modul: "'fibu'",
  },
  // Das Modul nennt die Datensatzart als Pflichtfeld.
  ...['datensatzAktion', 'neuanlageAktion'].map((name) => ({
    datei: 'server/actions/datensatz-aktion.ts',
    name,
    gate: 'staffAction',
    modul: 'art.modul',
  })),
];

/** Kanonisches Modul der Gate-Funktionen. */
const GATE_MODULE: Readonly<Record<string, string>> = {
  staffAction: '@/server/actions/staff-action',
  portalAction: '@/server/actions/portal-action',
};

/**
 * Der exportierte Baustein `name` gibt als ERSTES `return <gate>({ guard: {
 * module: <modul>, … }, … })` zurück; `gate` stammt aus seinem kanonischen
 * Modul. So fällt auf, wenn ein Baustein das Gate verliert oder ein anderes
 * Modul prüft.
 */
function bausteinVerstoesse(
  src: ts.SourceFile,
  baustein: { name: string; gate: string; modul: string },
): string[] {
  const { name, gate, modul } = baustein;
  const fn = src.statements.find(
    (s): s is ts.FunctionDeclaration =>
      ts.isFunctionDeclaration(s) && s.name?.text === name && isExported(s),
  );
  if (!fn?.body) return [`${name} fehlt`];
  const importiert = src.statements.some(
    (s) =>
      ts.isImportDeclaration(s) &&
      ts.isStringLiteral(s.moduleSpecifier) &&
      s.moduleSpecifier.text === GATE_MODULE[gate] &&
      !s.importClause?.isTypeOnly &&
      s.importClause?.namedBindings !== undefined &&
      ts.isNamedImports(s.importClause.namedBindings) &&
      s.importClause.namedBindings.elements.some(
        (e) => !e.isTypeOnly && !e.propertyName && e.name.text === gate,
      ),
  );
  const rueckgabe = fn.body.statements.find(ts.isReturnStatement);
  const aufruf = rueckgabe?.expression;
  if (
    !importiert ||
    !aufruf ||
    !ts.isCallExpression(aufruf) ||
    !ts.isIdentifier(aufruf.expression) ||
    aufruf.expression.text !== gate
  ) {
    return [`${name}: gibt nicht ${gate}(…) aus ${GATE_MODULE[gate]} zurück`];
  }
  const optionen = aufruf.arguments[0];
  const guard =
    optionen && ts.isObjectLiteralExpression(optionen)
      ? optionen.properties.find(
          (p): p is ts.PropertyAssignment =>
            ts.isPropertyAssignment(p) && p.name.getText(src) === 'guard',
        )?.initializer
      : undefined;
  const modulWert =
    guard && ts.isObjectLiteralExpression(guard)
      ? guard.properties.find(
          (p): p is ts.PropertyAssignment =>
            ts.isPropertyAssignment(p) && p.name.getText(src) === 'module',
        )?.initializer
      : undefined;
  if (modulWert?.getText(src) !== modul) {
    return [`${name}: Gate ohne module: ${modul}`];
  }
  return [];
}

function trustedGuardImports(src: ts.SourceFile): Set<string> {
  const names = new Set<string>();
  src.forEachChild((node) => {
    if (
      !ts.isImportDeclaration(node) ||
      !ts.isStringLiteral(node.moduleSpecifier) ||
      node.importClause?.isTypeOnly
    )
      return;
    const trusted = TRUSTED_GUARD_IMPORTS.get(node.moduleSpecifier.text);
    const bindings = node.importClause?.namedBindings;
    if (!trusted || !bindings || !ts.isNamedImports(bindings)) return;
    for (const binding of bindings.elements) {
      if (!binding.isTypeOnly && trusted.has(binding.propertyName?.text ?? binding.name.text))
        names.add(binding.name.text);
    }
  });
  return names;
}

// Payroll uses a separate, narrowly scoped capability session. Trust the
// reviewed exports only when imported from the canonical capability module.
function payrollCapabilityImports(src: ts.SourceFile): Set<string> {
  const names = new Set<string>();
  const trusted = new Set([
    'guardPayrollEmployeeEntry',
    'guardPayrollEmployee',
    'guardPayrollEmployeeLogout',
  ]);
  src.forEachChild((node) => {
    if (
      !ts.isImportDeclaration(node) ||
      !ts.isStringLiteral(node.moduleSpecifier) ||
      node.moduleSpecifier.text !== '@/server/payroll/capability' ||
      node.importClause?.isTypeOnly
    )
      return;
    const bindings = node.importClause?.namedBindings;
    if (!bindings || !ts.isNamedImports(bindings)) return;
    for (const binding of bindings.elements) {
      if (!binding.isTypeOnly && trusted.has(binding.propertyName?.text ?? binding.name.text))
        names.add(binding.name.text);
    }
  });
  return names;
}

// Delegation: ruft die Action eine ANDERE *Action auf, ist die Autorisierung dort
// garantiert (jene Action wird von diesem Guardrail selbst geprüft → Transitivität).
// Zählt NUR, wenn das Ziel in der Menge der gesammelten exportierten Action-Namen
// liegt — ein beliebiger lokaler `fooAction(`-Aufruf wäre sonst ein Freifahrtschein.
const DELEGATION_CALL = /\b(\w+Action)\s*\(/g;

interface Fn {
  name: string;
  exported: boolean;
  body: string;
}

function isExported(node: ts.Node): boolean {
  return (ts.canHaveModifiers(node) ? (ts.getModifiers(node) ?? []) : []).some(
    (m) => m.kind === ts.SyntaxKind.ExportKeyword,
  );
}

/** Top-Level-Funktionen (Declarations + arrow/function-consts) mit den Bezeichnern ihres Rumpfs. */
function topLevelFns(src: ts.SourceFile): Fn[] {
  const fns: Fn[] = [];
  src.forEachChild((node) => {
    if (ts.isFunctionDeclaration(node) && node.name && node.body) {
      fns.push({ name: node.name.text, exported: isExported(node), body: bezeichner(node.body) });
    } else if (ts.isVariableStatement(node)) {
      const exported = isExported(node);
      for (const d of node.declarationList.declarations) {
        if (
          ts.isIdentifier(d.name) &&
          d.initializer &&
          (ts.isArrowFunction(d.initializer) || ts.isFunctionExpression(d.initializer))
        ) {
          fns.push({ name: d.name.text, exported, body: bezeichner(d.initializer) });
        }
      }
    }
  });
  return fns;
}

const files = serverActionSourceFiles(SRC_DIR);
const srcRelative = (file: string) => relative(SRC_DIR, file).replace(/\\/g, '/');

// ---------------------------------------------------------------------------
// Import-Aufloesung fuer geteilte Guards: Beim Aufteilen grosser Action-Dateien
// wandern auth-tragende Helfer (guard*, claimCheckMutation, …) in ein
// gemeinsames Modul OHNE 'use server'. Der Praesenz-Check muss solche Helfer
// weiter erkennen — sonst waere jede aufgeteilte Datei faelschlich rot und die
// Aufteilung wuerde bestraft. Aufgeloest werden NUR relative Importe (./ ../),
// rekursiv mit Zyklus-Schutz; Aliase (@/server/…) bleiben bewusst aussen vor:
// zentrale Module sind schon ueber PRIMITIVE abgedeckt.
// ---------------------------------------------------------------------------

/** Auth-tragende Top-Level-Funktionen einer Datei (transitiv innerhalb der
 *  Datei UND ueber deren relative Importe). Gecacht + zyklusfest. */
const authFnCache = new Map<string, Set<string>>();

function resolveRelative(fromFile: string, spec: string): string | null {
  if (!spec.startsWith('.')) return null;
  const base = join(dirname(fromFile), spec);
  for (const cand of [base + '.ts', base + '.tsx', join(base, 'index.ts')]) {
    try {
      if (statSync(cand).isFile()) return cand;
    } catch {
      /* nicht vorhanden */
    }
  }
  return null;
}

function importedFnsBySource(src: ts.SourceFile): Map<string, string[]> {
  const bySpec = new Map<string, string[]>();
  src.forEachChild((node) => {
    if (!ts.isImportDeclaration(node) || !ts.isStringLiteral(node.moduleSpecifier)) return;
    const clause = node.importClause;
    if (!clause || clause.isTypeOnly) return;
    const names: string[] = [];
    if (clause.namedBindings && ts.isNamedImports(clause.namedBindings)) {
      for (const el of clause.namedBindings.elements) {
        if (!el.isTypeOnly) names.push(el.name.text);
      }
    }
    if (names.length > 0) bySpec.set(node.moduleSpecifier.text, names);
  });
  return bySpec;
}

/**
 * Findet `const withX = withStaffModule('x')`/`withPortalModule('x')`, aber
 * ausschliesslich wenn die Fabrik als benannter Import aus dem kanonischen
 * Auth-Modul stammt. Das Ergebnis ist selbst ein auth-tragendes Callable.
 */
function boundModuleAuthWrappers(src: ts.SourceFile): Set<string> {
  const trustedFactoryLocals = new Set<string>();
  src.forEachChild((node) => {
    if (!ts.isImportDeclaration(node) || !ts.isStringLiteral(node.moduleSpecifier)) return;
    const trustedExports = TRUSTED_MODULE_WRAPPER_FACTORIES.get(node.moduleSpecifier.text);
    const bindings = node.importClause?.namedBindings;
    if (!trustedExports || !bindings || !ts.isNamedImports(bindings)) return;
    for (const element of bindings.elements) {
      if (element.isTypeOnly) continue;
      const importedName = element.propertyName?.text ?? element.name.text;
      if (trustedExports.has(importedName)) trustedFactoryLocals.add(element.name.text);
    }
  });

  const wrappers = new Set<string>();
  src.forEachChild((node) => {
    if (!ts.isVariableStatement(node)) return;
    for (const declaration of node.declarationList.declarations) {
      if (
        !ts.isIdentifier(declaration.name) ||
        !declaration.initializer ||
        !ts.isCallExpression(declaration.initializer) ||
        !ts.isIdentifier(declaration.initializer.expression) ||
        !trustedFactoryLocals.has(declaration.initializer.expression.text)
      ) {
        continue;
      }
      wrappers.add(declaration.name.text);
    }
  });
  return wrappers;
}

function authCarryingFns(file: string, seen: Set<string> = new Set()): Set<string> {
  const cached = authFnCache.get(file);
  if (cached) return cached;
  if (seen.has(file)) return new Set(); // Zyklus → keine neuen Erkenntnisse
  seen.add(file);

  let src: ts.SourceFile;
  try {
    src = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true);
  } catch {
    return new Set();
  }
  const fns = topLevelFns(src);

  // Basis: direkte Primitive + auth-tragende Importe aus relativen Modulen.
  const auth = new Set<string>([
    ...fns.filter((f) => PRIMITIVE.test(f.body)).map((f) => f.name),
    ...boundModuleAuthWrappers(src),
    ...payrollCapabilityImports(src),
    ...trustedGuardImports(src),
  ]);
  for (const [spec, names] of importedFnsBySource(src)) {
    const target = resolveRelative(file, spec);
    if (!target) continue;
    const targetAuth = authCarryingFns(target, seen);
    for (const n of names) if (targetAuth.has(n)) auth.add(n);
  }

  // Fixpunkt: Helfer, die auth-tragende Helfer aufrufen, tragen selbst.
  for (let davor = -1; davor !== auth.size;) {
    davor = auth.size;
    for (const f of fns) {
      if (auth.has(f.name)) continue;
      if ([...auth].some((h) => new RegExp(`\\b${h}\\b`).test(f.body))) auth.add(f.name);
    }
  }

  authFnCache.set(file, auth);
  return auth;
}

// Erster Pass: Surface sammeln (alle Top-Level-Funktionen je Datei) + Menge
// der exportierten Action-Namen — das Delegations-Ziel muss darin liegen.
const parsedFiles = files.map((file) => {
  const src = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true);
  return { file, fns: topLevelFns(src) };
});
const exportedActionNames = new Set(
  parsedFiles.flatMap(({ fns }) =>
    fns.filter((f) => f.exported && /Action$/.test(f.name)).map((f) => f.name),
  ),
);

/** True, wenn der Body eine ANDERE gesammelte exportierte Action aufruft. */
function delegatesToKnownAction(body: string, self: string): boolean {
  for (const m of body.matchAll(DELEGATION_CALL)) {
    const target = m[1]!;
    if (target !== self && exportedActionNames.has(target)) return true;
  }
  return false;
}

/** Erste Anweisung der Funktion ist `requireProzess('<prozess>')` aus lib/prozess.ts. */
function beginntMitProzess(src: ts.SourceFile, name: string, prozess: string): boolean {
  const importiert = src.statements.some(
    (s) =>
      ts.isImportDeclaration(s) &&
      ts.isStringLiteral(s.moduleSpecifier) &&
      s.moduleSpecifier.text === '@/lib/prozess' &&
      /\brequireProzess\b/.test(s.importClause?.getText(src) ?? ''),
  );
  const fn = src.statements.find(
    (s): s is ts.FunctionDeclaration => ts.isFunctionDeclaration(s) && s.name?.text === name,
  );
  return importiert && fn?.body?.statements[0]?.getText(src) === `requireProzess('${prozess}');`;
}

// Ohne Sitzung gibt es kein Gate, das den Prozess prüft (lib/prozess.ts); diese Actions
// tun es selbst, noch vor jeder Eingabe.
describe('Prozessrolle vor jeder Server-Action', () => {
  it('Einstiege ohne Sitzung beginnen mit requireProzess', () => {
    const ohneSitzung = parsedFiles.flatMap(({ file, fns }) => {
      const rel = srcRelative(file);
      return fns
        .filter((f) => f.exported)
        .filter((f) => ALLOWLIST_FILES.includes(rel) || ALLOWLIST_FNS.has(`${rel}::${f.name}`))
        .map((f) => ({ file, rel, name: f.name }));
    });
    expect(ohneSitzung.length).toBeGreaterThanOrEqual(17);
    const ohneProzess = ohneSitzung.filter(({ file, rel, name }) => {
      const prozess = prozessFuer(pfadZuEintrag(rel.replace(/^app/u, '')));
      return !beginntMitProzess(parseSource(file, readFileSync(file, 'utf8')), name, prozess!);
    });
    expect(ohneProzess.map(({ rel, name }) => `${rel}::${name}`)).toEqual([]);
  });

  it('meldet fehlende, späte und fremde Prüfung (Gegenprobe)', () => {
    const kopf = "import { requireProzess } from '@/lib/prozess';\n";
    const pruefe = (rumpf: string, imp = kopf) =>
      beginntMitProzess(
        parseSource('a.ts', `${imp}export async function a() { ${rumpf} }`),
        'a',
        'portal',
      );
    expect(pruefe("requireProzess('portal'); lies();")).toBe(true);
    expect(pruefe('lies();')).toBe(false);
    expect(pruefe("lies(); requireProzess('portal');")).toBe(false);
    expect(pruefe("requireProzess('kanzlei'); lies();")).toBe(false);
    expect(pruefe("requireProzess('portal');", "import { requireProzess } from './x';\n")).toBe(
      false,
    );
  });
});

describe('Server-Actions sind autorisiert (Struktur-Guardrail)', () => {
  it('recognizes only canonical payroll capability imports, including aliases', () => {
    const parse = (source: string) =>
      ts.createSourceFile('fixture.ts', source, ts.ScriptTarget.Latest, true);
    expect([
      ...payrollCapabilityImports(
        parse("import { guardPayrollEmployee as guard } from '@/server/payroll/capability';"),
      ),
    ]).toEqual(['guard']);
    expect([
      ...payrollCapabilityImports(
        parse(
          "import { guardPayrollEmployee } from './untrusted'; const guardPayrollEmployeeLogout = () => {};",
        ),
      ),
    ]).toEqual([]);
    expect([
      ...payrollCapabilityImports(
        parse("import type { guardPayrollEmployee } from '@/server/payroll/capability';"),
      ),
    ]).toEqual([]);
  });
  it('erkennt die Tax-CMS-Aktionshelfer nur als Import aus dem kanonischen Modul', () => {
    const parse = (source: string) =>
      ts.createSourceFile('fixture.ts', source, ts.ScriptTarget.Latest, true);
    expect([
      ...trustedGuardImports(
        parse(
          "import { tcmsKanzleiAktion } from '@/server/tcms/aktion'; import { tcmsPortalAktion as p } from '@/server/tcms/portal-aktion';",
        ),
      ),
    ]).toEqual(['tcmsKanzleiAktion', 'p']);
    expect([
      ...trustedGuardImports(parse("import { tcmsKanzleiAktion } from './eigene-aktion';")),
    ]).toEqual([]);
    expect([
      ...trustedGuardImports(
        parse("import type { tcmsKanzleiAktion } from '@/server/tcms/aktion';"),
      ),
    ]).toEqual([]);
    expect([
      ...trustedGuardImports(parse("import { ohneSchutz } from '@/server/tcms/aktion';")),
    ]).toEqual([]);
    expect(PRIMITIVE.test('return tcmsKanzleiAktion({ mandantId, aufruf });')).toBe(false);
  });

  it('erkennt die fibu-Aktionshelfer nur als Import aus dem kanonischen Modul (F6)', () => {
    const parse = (source: string) =>
      ts.createSourceFile('fixture.ts', source, ts.ScriptTarget.Latest, true);
    expect([
      ...trustedGuardImports(
        parse(
          "import { fibuKanzleiAktion } from '@/server/fibu/aktion'; import { fibuPortalAktion as p } from '@/server/fibu/portal-aktion';",
        ),
      ),
    ]).toEqual(['fibuKanzleiAktion', 'p']);
    for (const quelle of [
      "import { fibuKanzleiAktion } from './eigene-aktion';",
      "import { fibuKanzleiAktion } from '@/server/tcms/aktion';",
      "import { fibuPortalAktion } from '@/server/fibu/aktion';",
      "import type { fibuPortalAktion } from '@/server/fibu/portal-aktion';",
      "import { type fibuPortalAktion } from '@/server/fibu/portal-aktion';",
      "import { revalidiereFibuMandant } from '@/server/fibu/aktion';",
      "import { fibuPortalAktion } from '@/server/fibu/taxone/aktion';",
    ]) {
      expect([...trustedGuardImports(parse(quelle))], quelle).toEqual([]);
    }
    expect(PRIMITIVE.test('return fibuKanzleiAktion({ mandantId, aufruf });')).toBe(false);
  });

  it('Bausteine laufen über das Gate mit ihrem Modul', () => {
    for (const baustein of BAUSTEINE) {
      const datei = join(SRC_DIR, baustein.datei);
      const src = ts.createSourceFile(
        datei,
        readFileSync(datei, 'utf8'),
        ts.ScriptTarget.Latest,
        true,
      );
      expect(bausteinVerstoesse(src, baustein), baustein.name).toEqual([]);
    }
  });

  it('meldet einen Baustein ohne Gate oder mit fremdem Modul (Gegenprobe)', () => {
    const datei = join(SRC_DIR, 'server', 'fibu', 'aktion.ts');
    // Zeilenenden wie im Repository (Windows-Checkouts liefern CRLF).
    const echt = readFileSync(datei, 'utf8').replaceAll('\r\n', '\n');
    const pruefe = (text: string) =>
      bausteinVerstoesse(ts.createSourceFile(datei, text, ts.ScriptTarget.Latest, true), {
        name: 'fibuKanzleiAktion',
        gate: 'staffAction',
        modul: "'fibu'",
      });
    expect(pruefe(echt)).toEqual([]);
    const fremd = echt.replace(
      "return staffAction<TRun, TData>({\n    guard: { module: 'fibu' },",
      "return staffAction<TRun, TData>({\n    guard: { module: 'tcms' },",
    );
    expect(fremd).not.toBe(echt);
    expect(pruefe(fremd)).toEqual(["fibuKanzleiAktion: Gate ohne module: 'fibu'"]);
    const ohneGate = echt.replace(
      "return staffAction<TRun, TData>({\n    guard: { module: 'fibu' },",
      'return eigeneAktion<TRun, TData>({',
    );
    expect(ohneGate).not.toBe(echt);
    expect(pruefe(ohneGate)).toEqual([
      'fibuKanzleiAktion: gibt nicht staffAction(…) aus @/server/actions/staff-action zurück',
    ]);
    const fremderImport = echt.replace(
      "from '@/server/actions/staff-action';",
      "from './eigene-staff-action';",
    );
    expect(fremderImport).not.toBe(echt);
    expect(pruefe(fremderImport)).toEqual([
      'fibuKanzleiAktion: gibt nicht staffAction(…) aus @/server/actions/staff-action zurück',
    ]);
  });

  it('zählt Namen in Kommentaren und Strings nicht', () => {
    const quelle = parseSource(
      'a.ts',
      "const a = () => { /* staffAuth() */ return 'staffAuth()'; };",
    );
    expect(PRIMITIVE.test(topLevelFns(quelle)[0]!.body)).toBe(false);
  });

  it('findet die Server-Action-Fläche', () => {
    expect(files.length).toBeGreaterThan(40);
  });

  it('erkennt die mehrphasigen Bausteine staffAction/portalAction als Autorisierung', () => {
    expect(PRIMITIVE.test('return staffAction({ parse, run });')).toBe(true);
    expect(PRIMITIVE.test('return portalAction({ run });')).toBe(true);
    // Wortgrenzen: ein ähnlich benannter Bezeichner ist kein Freipass.
    expect(PRIMITIVE.test('return staffActionResult({ ok: true });')).toBe(false);
    expect(PRIMITIVE.test('return myPortalActionHelper();')).toBe(false);
  });

  it('erkennt Server-Action-Module an der Direktive, nicht am Dateinamen', () => {
    const parse = (source: string) =>
      ts.createSourceFile('fixture.ts', source, ts.ScriptTarget.Latest, true);
    expect(hasUseServerDirective(parse("'use server';\nexport async function a() {}"))).toBe(true);
    expect(hasUseServerDirective(parse('\uFEFF"use server";\nexport const b = 1;'))).toBe(true);
    expect(hasUseServerDirective(parse("'use strict';\n'use server';\nlet c;"))).toBe(true);
    // Kommentar oder Direktive im Funktionskörper machen die Datei nicht zum Modul.
    expect(hasUseServerDirective(parse("// Bewusst OHNE 'use server'.\nexport const d = 1;"))).toBe(
      false,
    );
    expect(
      hasUseServerDirective(parse("import x from 'y';\n'use server';\nexport const e = x;")),
    ).toBe(false);
    expect(hasUseServerDirective(parse("export async function f() { 'use server'; }"))).toBe(false);

    const rels = files.map(srcRelative);
    // Ausserhalb von app/ und ohne *actions.ts-Namen — vor der Umstellung ungeprüft.
    expect(rels).toContain('server/actions/accessible-display-staff.ts');
    expect(rels).toContain('server/actions/accessible-display-portal.ts');
    // Helfer, die 'use server' nur im Kommentar nennen, und das Barrel ohne Direktive.
    expect(rels).not.toContain('app/staff/(protected)/clients/[id]/gwg/_action-helpers.ts');
    expect(rels).not.toContain('app/staff/(protected)/admin/settings/actions.ts');
  });

  for (const { file, fns } of parsedFiles) {
    const rel = srcRelative(file);
    if (ALLOWLIST_FILES.some((a) => rel === a || rel.endsWith('/' + a))) continue;

    // Auth-tragende Helfer derselben Datei (z. B. `guard`, `sessionCtx`): ihr
    // Body enthält selbst ein Primitiv → ein Aufruf gilt als Autorisierung.
    //
    // Transitiv aufgelöst: Ein Helfer, der einen auth-tragenden Helfer aufruft,
    // trägt die Autorisierung ebenfalls (z. B. `guardAnalysisWrite` → ruft
    // `sessionCtx` → enthält `requireStaffSession`). Ohne diese Auflösung
    // erzwingt der Guard flache Helfer und bestraft genau die Schichtung, die
    // Schreib- von Leserechten trennt. Seit der Aufteilung der grossen
    // Action-Dateien loest `authCarryingFns` zusaetzlich ueber relative
    // Importe auf (geteilte Guard-Module ohne 'use server').
    const authHelpers = [...authCarryingFns(file)];
    const authorized = (fn: Fn) =>
      PRIMITIVE.test(fn.body) ||
      delegatesToKnownAction(fn.body, fn.name) ||
      authHelpers.some((h) => new RegExp(`\\b${h}\\b`).test(fn.body));

    // Jede exportierte Funktion ist eine Server-Action — auch ohne `Action`-Suffix
    // (z. B. saveMailbox, searchArticles).
    const actions = fns.filter((f) => f.exported && !ALLOWLIST_FNS.has(`${rel}::${f.name}`));

    it(`${rel}: alle Actions referenzieren eine Autorisierung`, () => {
      const missing = actions.filter((a) => !authorized(a)).map((a) => a.name);
      expect(
        missing,
        `Ohne Auth-Referenz (staffAuth/portalAuth/guard*/require*/canAccessClient): ${missing.join(', ')}`,
      ).toEqual([]);
    });
  }
});
