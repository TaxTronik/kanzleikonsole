// =============================================================================
// Struktur-Guardrail zur Gegenseite von action-result-contract: Wie Client-
// Komponenten Server-Actions aufrufen.
//
// Fünf Fehler, die einzeln unauffällig sind und Eingaben oder Ergebnisse kosten:
//   1. `useActionState` neben der gemeinsamen Hülle: React setzt das Formular
//      auch nach einer Ablehnung zurück, ein Verbindungsabbruch landet in der
//      Fehlergrenze (components/action-form.tsx).
//   2. `<form action={fn}>` im Client ohne die Hülle: dasselbe. Ebenso
//      `<form {...formProps} onSubmit={…}>`: Der eigene Handler ersetzt den der
//      Hülle, solange er ihn nicht selbst aufruft.
//   3. Aufruf einer Server-Action ohne Auffangen einer Ablehnung des Promise
//      (`callAction`, try/catch oder `.catch`) oder mit verworfenem Ergebnis:
//      Die Oberfläche meldet Erfolg, obwohl der Server abgelehnt hat. Ebenso
//      `if (await callAction(…))`: Auch das Fehlerergebnis ist ein Objekt.
//   4. ungesichertes `await` in einer Transition: React reicht den Fehler an die
//      Fehlergrenze, der Seiteninhalt samt Eingaben verschwindet.
//   5. `router.refresh()` nach einem Aufruf ohne Antwort vom Server: Auch dieser
//      Abruf scheitert, und Next lädt die ganze Seite neu. Nach einer Ablehnung
//      lädt nur `refreshAfterAnswer` (lib/call-action.ts) nach.
//
// Geprüft wird syntaktisch. Ausnahmen stehen mit Begründung in den Listen.
// =============================================================================

import { existsSync, statSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { refreshesWithoutAnswer } from './unanswered-refresh';
import {
  hasUseClientDirective,
  hasUseServerDirective,
  parseSource,
  walkProductSources,
} from './use-server-sources';

const SRC_DIR = join(dirname(fileURLToPath(import.meta.url)), '..');
const FORM_MODULE = 'components/action-form.tsx';

/** Native `<form action={…}>` im Client (`datei::ausdruck`) mit Begründung. */
const NATIVE_FORM_ACTION_ALLOWLIST: Readonly<Record<string, string>> = {
  'app/portal/(protected)/profile-switcher.tsx::switchPortalProfileAction':
    'Navigationsaktion ohne Eingaben: jeder Ausgang ist ein Redirect.',
  'app/portal/(protected)/requests/[id]/auto-profile-switch.tsx::switchPortalProfileAction':
    'Navigationsaktion ohne Eingaben: jeder Ausgang ist ein Redirect.',
  'components/settings-form-guard.tsx::action':
    'SettingsForm sendet selbst in einer Transition; die Action kommt aus useServerActionState.',
};

/** Aufrufe mit bewusst verworfenem Ergebnis (`datei::action`) mit Begründung. */
const DISCARDED_RESULT_ALLOWLIST: Readonly<Record<string, string>> = {};

/** Nehmen die Action selbst entgegen und sichern ihren Aufruf. */
const ACTION_HOOKS = new Set([
  'useActionForm',
  'useGwgActionForm',
  'useServerActionState',
  'useTcmsFormular',
]);
/** Komponenten, die ihren Rückruf über `callAction` ausführen und das Ergebnis zeigen. */
const CONFIRMING_COMPONENTS = new Set([
  'ActionForm',
  'ClientStatusFlowCard',
  'ConfirmModal',
  'InputModal',
]);
/** Hooks, die `action` aus ihrem Optionsobjekt über `callAction` ausführen. */
const CONFIRMING_HOOKS = new Set(['useConfirmedAction']);
/** Hooks, deren `run` seinen Rückruf über `callAction` ausführt und das Ergebnis zeigt. */
const RUNNING_HOOKS = ['useFibuAction'];
/** Lösen immer auf (components/ui/modal.tsx). */
const DIALOG_PROMISES = new Set(['noticeDialog', 'confirmDialog', 'promptDialog']);

function relativePath(file: string): string {
  return relative(SRC_DIR, file).split(sep).join('/');
}

function resolveModule(from: string, specifier: string): string | null {
  const base = specifier.startsWith('@/')
    ? join(SRC_DIR, specifier.slice(2))
    : specifier.startsWith('.')
      ? join(dirname(from), specifier)
      : null;
  if (!base) return null;
  for (const suffix of ['.ts', '.tsx', '/index.ts', '/index.tsx']) {
    const file = base + suffix;
    if (existsSync(file) && statSync(file).isFile()) return file;
  }
  return null;
}

function namedImports(source: ts.SourceFile): Array<{ local: string; name: string; from: string }> {
  return source.statements.flatMap((statement) => {
    if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier)) {
      return [];
    }
    const from = statement.moduleSpecifier.text;
    const bindings = statement.importClause?.namedBindings;
    if (statement.importClause?.isTypeOnly || !bindings || !ts.isNamedImports(bindings)) return [];
    return bindings.elements
      .filter((element) => !element.isTypeOnly)
      .map((element) => ({
        local: element.name.text,
        name: (element.propertyName ?? element.name).text,
        from,
      }));
  });
}

function line(source: ts.SourceFile, node: ts.Node): number {
  return source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1;
}

function calleeName(call: ts.CallExpression): string {
  return call.expression.getText().replace(/^React\./u, '');
}

export function usesReactActionState(source: ts.SourceFile): boolean {
  return (
    namedImports(source).some(({ name, from }) => name === 'useActionState' && from === 'react') ||
    /\bReact\.useActionState\b/u.test(source.text)
  );
}

/** `action`-Ausdrücke nativer Formulare, die keine URL sind und nicht aus `formProps` stammen. */
export function nativeFormActions(source: ts.SourceFile): string[] {
  const found: string[] = [];
  const visit = (node: ts.Node): void => {
    if (
      (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) &&
      node.tagName.getText() === 'form'
    ) {
      const attributes = node.attributes.properties.filter(ts.isJsxAttribute);
      const named = (name: string) =>
        attributes.find((attribute) => attribute.name.getText() === name)?.initializer;
      const action = named('action');
      if (
        action &&
        ts.isJsxExpression(action) &&
        action.expression &&
        !ts.isStringLiteralLike(action.expression) &&
        !ts.isTemplateExpression(action.expression) &&
        !named('method')
      ) {
        found.push(action.expression.getText().replace(/\s+/gu, ' ').slice(0, 60));
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}

/** Attribute, die hinter `{...formProps}` die Hülle außer Kraft setzen. */
export function overriddenFormProps(source: ts.SourceFile): string[] {
  const found: string[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isJsxAttributes(node)) {
      let spread = '';
      for (const property of node.properties) {
        if (ts.isJsxSpreadAttribute(property)) {
          const name = property.expression.getText();
          if (/formProps$/iu.test(name)) spread = name;
        } else if (spread) {
          const name = property.name.getText();
          const callsShell = source.text.includes(`${spread}.onSubmit(`);
          if (name === 'action' || (name === 'onSubmit' && !callsShell)) {
            found.push(name);
          }
        }
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}

/** Lokale Hilfsfunktion der Datei, die ihren Rückruf selbst absichert (`run`, `save` …). */
function isCatchingHelper(source: ts.SourceFile, name: string): boolean {
  let catching = false;
  const visit = (node: ts.Node): void => {
    const fn =
      ts.isFunctionDeclaration(node) && node.name?.text === name
        ? node
        : ts.isVariableDeclaration(node) && node.name.getText() === name
          ? node.initializer
          : undefined;
    if (fn && /\bcallAction\(|\bcatch\b/u.test(fn.getText())) catching = true;
    ts.forEachChild(node, visit);
  };
  visit(source);
  return catching;
}

/** `run` aus `const { run } = useFibuAction()` oder `pruefen.run` aus `const pruefen = …`. */
function isHookRun(source: ts.SourceFile, name: string): boolean {
  const [target, method] = name.split('.');
  const binding =
    method === undefined ? `\\{[^}]*\\b${target}\\b[^}]*\\}` : method === 'run' ? target : null;
  return (
    binding !== null &&
    new RegExp(`\\bconst ${binding} = (?:${RUNNING_HOOKS.join('|')})\\(`, 'u').test(source.text)
  );
}

/** Funktion als Argument: `callAction(() => …)`, `useActionForm((vorher, daten) => …)`. */
function passedToCatchingCall(fn: ts.Node, source: ts.SourceFile): boolean {
  const parent = fn.parent;
  // const aktion = useCallback(async (…) => …); useActionForm(aktion)
  const declared =
    ts.isCallExpression(parent) && calleeName(parent) === 'useCallback' ? parent.parent : parent;
  if (ts.isVariableDeclaration(declared)) {
    const hooks = [...ACTION_HOOKS].join('|');
    return new RegExp(`\\b(?:${hooks})(?:<[^()]*>)?\\(\\s*${declared.name.getText()}\\b`, 'u').test(
      source.text,
    );
  }
  if (ts.isCallExpression(parent) && parent.expression !== fn) {
    const name = calleeName(parent);
    return (
      name === 'callAction' ||
      ACTION_HOOKS.has(name) ||
      isHookRun(source, name) ||
      isCatchingHelper(source, name)
    );
  }
  // useConfirmedAction({ action: () => … })
  if (ts.isPropertyAssignment(parent) && ts.isCallExpression(parent.parent.parent)) {
    return CONFIRMING_HOOKS.has(calleeName(parent.parent.parent));
  }
  // <ConfirmModal onConfirm={() => …}>
  return (
    ts.isJsxExpression(parent) &&
    ts.isJsxAttribute(parent.parent) &&
    CONFIRMING_COMPONENTS.has(parent.parent.parent.parent.tagName.getText())
  );
}

function chainedCatch(node: ts.Node): boolean {
  let current = node;
  while (
    ts.isPropertyAccessExpression(current.parent) &&
    current.parent.expression === current &&
    ts.isCallExpression(current.parent.parent)
  ) {
    const call = current.parent.parent;
    const method = current.parent.name.text;
    if (method === 'catch' || (method === 'then' && call.arguments.length > 1)) return true;
    current = call;
  }
  return false;
}

function isCatchCall(call: ts.CallExpression): boolean {
  return ts.isPropertyAccessExpression(call.expression) && call.expression.name.text === 'catch';
}

/** Kommt eine Ablehnung des Promise in dieser Funktion oder ihrem Aufrufer an? */
function rejectionIsCaught(node: ts.Node, source: ts.SourceFile): boolean {
  if (chainedCatch(node) || (ts.isCallExpression(node) && isCatchCall(node))) return true;
  let awaited = false;
  for (let current = node; current.parent; current = current.parent) {
    const parent = current.parent;
    if (ts.isAwaitExpression(current)) awaited = true;
    if (awaited && ts.isTryStatement(parent) && parent.tryBlock === current && parent.catchClause) {
      return true;
    }
    if (ts.isFunctionLike(current)) return passedToCatchingCall(current, source);
    if (chainedCatch(current)) return true;
  }
  return false;
}

/** Ausdruck, dessen Wert das Ergebnis der Action ist, inkl. `callAction(() => …)`. */
function resultExpression(call: ts.CallExpression): ts.Node {
  let current: ts.Node = call;
  for (;;) {
    const parent = current.parent;
    const wrapper = ts.isArrowFunction(parent) && parent.body === current ? parent.parent : null;
    if (
      ts.isParenthesizedExpression(parent) ||
      ts.isAwaitExpression(parent) ||
      ts.isVoidExpression(parent)
    ) {
      current = parent;
    } else if (wrapper && ts.isCallExpression(wrapper) && calleeName(wrapper) === 'callAction') {
      current = wrapper;
    } else if (
      ts.isPropertyAccessExpression(parent) &&
      ['catch', 'finally'].includes(parent.name.text) &&
      ts.isCallExpression(parent.parent)
    ) {
      current = parent.parent;
    } else {
      return current;
    }
  }
}

export interface ClientCallFinding {
  action: string;
  line: number;
  problem: 'ungesichert' | 'verworfen';
}

/** Aufrufe der genannten Server-Actions, deren Scheitern oder Ergebnis verloren geht. */
export function clientCallFindings(
  source: ts.SourceFile,
  actions: ReadonlySet<string>,
): ClientCallFinding[] {
  const findings: ClientCallFinding[] = [];
  const visit = (node: ts.Node): void => {
    if (
      ts.isCallExpression(node) &&
      ts.isIdentifier(node.expression) &&
      actions.has(node.expression.text)
    ) {
      const action = node.expression.text;
      if (!rejectionIsCaught(node, source)) {
        findings.push({ action, line: line(source, node), problem: 'ungesichert' });
      }
      if (ts.isExpressionStatement(resultExpression(node).parent)) {
        findings.push({ action, line: line(source, node), problem: 'verworfen' });
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return findings;
}

/** `callAction(…)`, dessen Ergebnis verworfen oder nur als Wahrheitswert gelesen wird. */
export function unreadCallResults(source: ts.SourceFile): number[] {
  const lines: number[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isCallExpression(node) && calleeName(node) === 'callAction') {
      const result = resultExpression(node);
      const { parent } = result;
      const negated = ts.isPrefixUnaryExpression(parent);
      const tested =
        (ts.isIfStatement(parent) && parent.expression === result) ||
        (ts.isConditionalExpression(parent) && parent.condition === result) ||
        (ts.isBinaryExpression(parent) && parent.left === result);
      if (ts.isExpressionStatement(parent) || negated || tested) lines.push(line(source, node));
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return lines;
}

/** Auch als Prop weitergereichte Starter (`start`, `props.start`, `startMutation`). */
const PASSED_STARTER = /(?:^|\.)start(?:Transition|Mut(?:ation)?)?$/u;

function transitionStarters(source: ts.SourceFile): Set<string> {
  const names = new Set(['startTransition']);
  const visit = (node: ts.Node): void => {
    if (
      ts.isVariableDeclaration(node) &&
      node.initializer &&
      ts.isCallExpression(node.initializer) &&
      calleeName(node.initializer) === 'useTransition' &&
      ts.isArrayBindingPattern(node.name)
    ) {
      const start = node.name.elements[1];
      if (start && ts.isBindingElement(start)) names.add(start.name.getText());
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return names;
}

/** `await` direkt im Rückruf einer Transition, dessen Ablehnung React bekäme. */
export function unguardedTransitionAwaits(source: ts.SourceFile): Array<{
  line: number;
  code: string;
}> {
  const starters = transitionStarters(source);
  const findings: Array<{ line: number; code: string }> = [];
  const inTransition = (node: ts.Node, callback: ts.Node): void => {
    if (node !== callback && ts.isFunctionLike(node)) return;
    if (ts.isAwaitExpression(node)) {
      const awaited = node.expression;
      const name = ts.isCallExpression(awaited) ? calleeName(awaited) : '';
      if (
        name !== 'callAction' &&
        !DIALOG_PROMISES.has(name) &&
        !isCatchingHelper(source, name) &&
        !rejectionIsCaught(awaited, source)
      ) {
        findings.push({
          line: line(source, node),
          code: awaited.getText().replace(/\s+/gu, ' ').slice(0, 60),
        });
      }
    }
    ts.forEachChild(node, (child) => inTransition(child, callback));
  };
  const visit = (node: ts.Node): void => {
    if (
      ts.isCallExpression(node) &&
      (starters.has(calleeName(node)) || PASSED_STARTER.test(calleeName(node)))
    ) {
      const callback = node.arguments[0];
      if (callback && (ts.isArrowFunction(callback) || ts.isFunctionExpression(callback))) {
        inTransition(callback, callback);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return findings;
}

const clientSources = walkProductSources(SRC_DIR)
  .map((file) => ({ file, path: relativePath(file), source: parseSource(file) }))
  .filter(({ source }) => hasUseClientDirective(source));

const serverModules = new Map<string, boolean>();
function isServerActionModule(file: string): boolean {
  const known = serverModules.get(file);
  if (known !== undefined) return known;
  const result = hasUseServerDirective(parseSource(file));
  serverModules.set(file, result);
  return result;
}

function importedActions(file: string, source: ts.SourceFile): Set<string> {
  return new Set(
    namedImports(source)
      .filter(({ from }) => {
        const target = resolveModule(file, from);
        return target !== null && isServerActionModule(target);
      })
      .map(({ local }) => local),
  );
}

describe('Server-Actions in Client-Komponenten', () => {
  it('findet die Client-Dateien überhaupt', () => {
    expect(clientSources.length).toBeGreaterThan(200);
    expect(
      clientSources.filter(({ file, source }) => importedActions(file, source).size > 0).length,
    ).toBeGreaterThan(80);
  });

  it('useActionState steht nur in der gemeinsamen Formularhülle', () => {
    expect(
      walkProductSources(SRC_DIR)
        .filter((file) => usesReactActionState(parseSource(file)))
        .map(relativePath),
    ).toEqual([FORM_MODULE]);
  });

  it('native Formulare im Client laufen über die Hülle', () => {
    const found = clientSources.flatMap(({ path, source }) =>
      path === FORM_MODULE ? [] : nativeFormActions(source).map((action) => `${path}::${action}`),
    );
    expect(found.sort()).toEqual(Object.keys(NATIVE_FORM_ACTION_ALLOWLIST).sort());
  });

  it('eigene Attribute setzen die Hülle nicht außer Kraft', () => {
    expect(
      clientSources.flatMap(({ path, source }) =>
        overriddenFormProps(source).map((attribute) => `${path}::${attribute}`),
      ),
    ).toEqual([]);
  });

  it('jeder Aufruf fängt eine Ablehnung auf und wertet das Ergebnis aus', () => {
    const allowed = new Set(Object.keys(DISCARDED_RESULT_ALLOWLIST));
    const used = new Set<string>();
    const found = clientSources.flatMap(({ file, path, source }) =>
      clientCallFindings(source, importedActions(file, source)).flatMap((finding) => {
        const key = `${path}::${finding.action}`;
        if (finding.problem === 'verworfen' && allowed.has(key)) {
          used.add(key);
          return [];
        }
        return [`${path}:${finding.line} ${finding.action} ${finding.problem}`];
      }),
    );
    expect(found).toEqual([]);
    expect([...used].sort()).toEqual([...allowed].sort());
  });

  it('kein Ergebnis von callAction bleibt ungelesen', () => {
    expect(
      clientSources.flatMap(({ path, source }) =>
        unreadCallResults(source).map((number) => `${path}:${number}`),
      ),
    ).toEqual([]);
  });

  it('kein ungesichertes await in einer Transition', () => {
    const found = clientSources.flatMap(({ path, source }) =>
      unguardedTransitionAwaits(source).map((finding) => `${path}:${finding.line} ${finding.code}`),
    );
    expect(found).toEqual([]);
  });

  it('kein Nachladen nach einem Aufruf ohne Antwort', () => {
    expect(
      ownClientSources.flatMap(({ path, source }) =>
        refreshesWithoutAnswer(source).map((number) => `${path}:${number}`),
      ),
    ).toEqual([]);
  });
});

describe('Erkennung', () => {
  const client = (text: string) => parseSource('beispiel.tsx', `'use client';\n${text}`);
  const calls = (body: string) =>
    clientCallFindings(client(body), new Set(['saveAction'])).map(({ problem }) => problem);

  it('unterscheidet React-Import und gleichnamige eigene Funktionen', () => {
    expect(usesReactActionState(client(`import { useActionState as s } from 'react';`))).toBe(true);
    expect(usesReactActionState(client(`import { useActionState } from './eigenes';`))).toBe(false);
  });

  it('meldet Funktionen als Formularziel, URLs und formProps nicht', () => {
    expect(nativeFormActions(client('const a = <form action={formAction} />;'))).toEqual([
      'formAction',
    ]);
    expect(
      nativeFormActions(client('const a = <form action={async (d) => { await x(d); }} />;')),
    ).toHaveLength(1);
    expect(
      nativeFormActions(
        client(
          'const a = [<form {...formProps} />, <form action="/x" />, <form action={`/x/${id}`} />, <form action={ziel} method="get" />];',
        ),
      ),
    ).toEqual([]);
  });

  it('meldet Attribute, die den Submit-Handler der Hülle ersetzen', () => {
    const attributes = (text: string) => overriddenFormProps(client(text));
    expect(attributes('const a = <form {...formProps} onSubmit={merke} />;')).toEqual(['onSubmit']);
    expect(attributes('const a = <form {...removeFormProps} ref={r} action={x} />;')).toEqual([
      'action',
    ]);
    expect(
      attributes('const a = <form onSubmit={merke} {...formProps} aria-label="A" />;'),
    ).toEqual([]);
    expect(
      attributes(
        'function s(e) { merke(); formProps.onSubmit(e); }\nconst a = <form {...formProps} onSubmit={s} />;',
      ),
    ).toEqual([]);
  });

  it('verlangt das Auffangen und Auswerten des Ergebnisses', () => {
    expect(calls('async function f() { const r = await saveAction(1); return r; }')).toEqual([
      'ungesichert',
    ]);
    expect(calls('async function f() { await saveAction(1); }')).toEqual([
      'ungesichert',
      'verworfen',
    ]);
    expect(calls('async function f() { await callAction(() => saveAction(1)); }')).toEqual([
      'verworfen',
    ]);
    expect(calls('function f() { try { return saveAction(1); } catch { return null; } }')).toEqual([
      'ungesichert',
    ]);
    expect(
      calls('function f() { try { start(async () => { x(await saveAction(1)); }); } catch {} }'),
    ).toEqual(['ungesichert']);
  });

  it('erkennt die zulässigen Wege', () => {
    for (const body of [
      'async function f() { const r = await callAction(() => saveAction(1)); return r; }',
      'async function f() { try { const r = await saveAction(1); return r; } catch { return null; } }',
      'function f() { saveAction(1).then(setR).catch(setError); }',
      'function f() { saveAction(1).then(setR, setError); }',
      'const f = useActionForm((vorher, daten) => saveAction(1, vorher, daten));',
      'const a = useCallback(async () => saveAction(1), []);\nconst f = useActionForm<Ergebnis>(a, {});',
      'const d = <ConfirmModal onConfirm={async () => saveAction(1)} />;',
      'const d = useConfirmedAction({ action: () => saveAction(1), onResult: setR });',
      'function run(call) { return callAction(call); }\nfunction f() { return run(() => saveAction(1)); }',
      'const { run, busy } = useFibuAction();\nfunction f() { void run(() => saveAction(1), {}); }',
      "const pruefung = useFibuAction({ slot: 'a' });\nfunction f() { void pruefung.run(() => saveAction(1), {}); }",
    ]) {
      expect(calls(body), body).toEqual([]);
    }
    for (const body of [
      'const { run } = useEigenes();\nfunction f() { void run(() => saveAction(1)); }',
      'const pruefung = useFibuAction();\nfunction f() { void pruefung.spaeter(() => saveAction(1)); }',
    ]) {
      expect(calls(body), body).toEqual(['ungesichert']);
    }
  });

  it('meldet ein Fehlerergebnis, das als Wahrheitswert gelesen wird', () => {
    const unread = (body: string) => unreadCallResults(client(body)).length;
    expect(
      unread('async function f() { if (!(await callAction(() => bool(1)))) zurueck(); }'),
    ).toBe(1);
    expect(unread('async function f() { if (await callAction(() => bool(1))) weiter(); }')).toBe(1);
    expect(unread('async function f() { await callAction(() => hilfe(1)); }')).toBe(1);
    expect(
      unread('async function f() { if (!(await callAction(() => x(1))).ok) zurueck(); }'),
    ).toBe(0);
    expect(unread('void callAction(() => x(1)).then(setR);')).toBe(0);
  });

  it('meldet ungesichertes await nur im Rückruf der Transition', () => {
    const awaits = (body: string) => unguardedTransitionAwaits(client(body)).length;
    const hook = 'const [p, start] = useTransition();';
    expect(awaits(`${hook} start(async () => { const r = await save(); set(r); });`)).toBe(1);
    expect(awaits('startTransition(async () => { set(await save()); });')).toBe(1);
    expect(awaits('props.start(async () => { set(await save()); });')).toBe(1);
    expect(awaits(`${hook} start(async () => { set(await callAction(() => save())); });`)).toBe(0);
    expect(awaits(`${hook} start(async () => { try { await save(); } catch { set(1); } });`)).toBe(
      0,
    );
    expect(awaits(`${hook} start(async () => { await noticeDialog('x'); });`)).toBe(0);
    expect(awaits(`${hook} start(async () => { set(await save().catch(leer)); });`)).toBe(0);
    expect(awaits('async function f() { await save(); }')).toBe(0);
  });

  it('meldet Nachladen, das auch ohne Antwort liefe', () => {
    const found = (body: string) => refreshesWithoutAnswer(client(body)).length;
    const call = 'const r = await callAction(() => save());';
    const helper = `async function merke() { ${call} return serverAnswered(r); }\n`;
    const state = 'const { state } = useActionForm(save);';
    for (const body of [
      `async function f() { ${call} setError(r.error); router.refresh(); }`,
      `async function f() { ${call} if (!r.ok) router.refresh(); }`,
      `async function f() { ${call} if (r.ok) fertig(); else router.refresh(); }`,
      `async function f() { ${call} if (r.ok) fertig(); router.refresh(); }`,
      `async function f() { ${call} if (!r.ok && aktiv) return; router.refresh(); }`,
      `async function f() { ${call} if (mounted.current) router.refresh(); }`,
      `async function f() { ${call} r.ok ? fertig() : router.refresh(); }`,
      `async function f() { ${call} startTransition(() => router.refresh()); }`,
      `async function f() { try { ${call} set(r); } finally { router.refresh(); } }`,
      `async function f() { try { ${call} set(r); } catch { melde(); } router.refresh(); }`,
      'async function f() { try { await fetch(url); } catch { router.refresh(); } }',
      'callAction(() => save()).then(() => router.refresh());',
      `${helper}start(async () => { await merke(); if (href === hier) router.refresh(); });`,
      'useX({ onResult: (r) => { set(r); router.refresh(); } });',
      'useX({ onResult: () => router.refresh() });',
      'useX({ onResult(r) { set(r); router.refresh(); } });',
      'useX({ onResult: (r) => { if (r?.ok === false && aktiv) router.refresh(); } });',
      `${state} useEffect(() => { if (state) router.refresh(); }, [state, router]);`,
      'const [z] = useServerActionState(save); useEffect(() => router.refresh(), [z]);',
      `const refresh = useCallback(() => router.refresh(), [router]);\nasync function f() { ${call} setError(r.error); refresh(); }`,
      `const laden = () => router.refresh();\nasync function f() { ${call} laden(); }`,
      `function fertig() { set(null); router.refresh(); }\nasync function f() { ${call} fertig(); }`,
      `function innen() { router.refresh(); }\nfunction fertig() { innen(); }\nasync function f() { ${call} fertig(); }`,
      `const { refresh } = useRouter();\nasync function f() { ${call} refresh(); }`,
      `const { refresh: neu } = useRouter();\nasync function f() { ${call} neu(); }`,
      `const { refresh, laufend } = useKarte();\nasync function f() { ${call} refresh(); }`,
      `function Karte({ refresh }) { async function f() { ${call} refresh(); } }`,
      'function Karte({ refresh: neu }) { return <Feld onDone={(r) => { set(r); neu(); }} />; }',
      `const navigation = useRouter();\nasync function f() { ${call} navigation.refresh(); }`,
      `const laden = () => router.refresh();\nasync function f() { ${call} startTransition(laden); }`,
      'const laden = () => router.refresh();\ncallAction(() => save()).then(laden);',
      'const laden = () => router.refresh();\nuseX({ onResult: laden });',
      'const a = <Feld onDone={(r) => { set(r); router.refresh(); }} />;',
      'const laden = () => router.refresh();\nconst a = <Feld onDone={laden} />;',
    ]) {
      expect(found(body), body).toBe(1);
    }
    for (const body of [
      `async function f() { ${call} refreshAfterAnswer(router, r); }`,
      `async function f() { ${call} if (!r.ok) { setError(r.error); return; } router.refresh(); }`,
      `async function f() { ${call} if (!r.ok || !r.value) return r; router.refresh(); }`,
      `async function f() { ${call} if (r.error) melde(); else router.refresh(); }`,
      `async function f() { ${call} if (r.error) return; router.refresh(); }`,
      `async function f() { ${call} if (r.ok || r.pendingDocumentId) router.refresh(); }`,
      `async function f() { ${call} if (r.ok) router.refresh(); }`,
      `async function f() { ${call} if (r.ok && mounted.current) router.refresh(); }`,
      `async function f() { ${call} if (serverAnswered(r)) router.refresh(); }`,
      `async function f() { ${call} if (!r.ok) { if (r.errorCode === 'CONFLICT') router.refresh(); return; } }`,
      `async function f() { ${call} if (r.ok || r.errorCode === 'CONFLICT') router.refresh(); }`,
      'async function f() { try { await fetch(url); router.refresh(); } catch { melde(); } }',
      'async function f() { try { await fetch(url); } catch { if (await serverReachable(s)) router.refresh(); } }',
      'function f() { router.refresh(); }',
      'async function m() { const r = await callAction(() => save()); return serverAnswered(r); }\nstart(async () => { const da = await m(); if (da) router.refresh(); });',
      "useX({ onResult: (r) => { if (r?.errorCode === 'INCOMPLETE') router.refresh(); } });",
      'const { state } = useActionForm(save); useEffect(() => { if (state?.ok) router.refresh(); }, [state]);',
      `const refresh = useCallback(() => router.refresh(), [router]);\nasync function f() { ${call} if (r.ok) refresh(); }`,
      `const laden = () => router.refresh();\nasync function f() { ${call} if (serverAnswered(r)) laden(); }`,
      `async function speichern() { ${call} if (r.ok) router.refresh(); return r; }\nasync function f() { const r = await speichern(); set(r); await speichern(); }`,
      'const laden = () => router.refresh();\nuseX({ onSuccess: laden });',
      'const a = <Feld onDone={(r) => { set(r); if (r.ok) router.refresh(); }} />;',
      `const karte = useCard();\nasync function f() { ${call} karte.refresh(); }`,
      'function Karte({ refresh }) { return <Feld onDone={(r) => { if (r.ok) refresh(); }} />; }',
    ]) {
      expect(found(body), body).toBe(0);
    }
  });
});
