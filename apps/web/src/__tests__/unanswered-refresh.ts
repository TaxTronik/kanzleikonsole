// =============================================================================
// Findet `router.refresh()`, das auch ohne Antwort des Servers läuft
// (Regel 5 in action-form-contract.test.ts).
//
// Ebenso zählen eine Funktion der Datei, die `router.refresh()` ohne eigene Prüfung ausführt,
// und ein übernommenes `refresh` (`const { refresh } = useX()`, Props). Heißt eine anderswo
// geschriebene Funktion anders, etwa `onChanged`, erkennt die Prüfung nur deren eigene Datei.
//
// Verfolgt wird je Codeweg, ob ein Aufruf unbeantwortet sein kann („offen“). Offen wird
// er durch `callAction`, eine Hilfsfunktion der Datei, die ihn enthält, einen
// Ergebnisrückruf (`onResult`, `onDone`, `.then`), den Zustand einer Formularaktion in
// `useEffect` oder das Auffangen eines gescheiterten Aufrufs. Geschlossen wird er durch eine
// Bedingung, die nur mit Antwort gilt: `serverAnswered`, `serverReachable`, `.ok`, ein
// Fehlercode oder ein anderes Feld des Ergebnisses. Ohne Antwort nennt es nur
// `ok: false` und `error`.
// =============================================================================

import * as ts from 'typescript';

/** Kann der Weg nach der Anweisung ohne Antwort weiterlaufen? `null`: Er endet hier. */
type Open = boolean | null;

interface Scan {
  source: ts.SourceFile;
  names: Names;
  lines: Set<number>;
}

interface Names {
  /** Variablen mit dem Router. */
  routers: Set<string>;
  /** Funktionen der Datei, die nachladen, ohne selbst die Antwort zu prüfen. */
  refreshers: Set<string>;
  /** Funktionen der Datei, die `callAction` ausführen. */
  helpers: Set<string>;
  /** Davon jene, die sagen, ob der Server geantwortet hat. */
  confirming: Set<string>;
  /** Zustände von Formularaktionen; auch ein Ergebnis ohne Antwort steht darin. */
  states: Set<string>;
  /** Variablen mit dem Ergebnis eines Aufrufs. */
  results: Set<string>;
  /** Variablen, die sagen, ob der Server geantwortet hat. */
  confirmed: Set<string>;
}

const ANSWER_CHECKS = new Set(['serverAnswered', 'serverReachable']);
const FORM_STATE_HOOK = /^use\w*Action(?:Form|State)$/u;
const RESULT_CALLBACKS = new Set(['onDone', 'onResult']);

function name(node: ts.Node | undefined): string {
  if (!node) return '';
  if (ts.isIdentifier(node)) return node.text;
  return ts.isPropertyAccessExpression(node) ? node.name.text : '';
}

function unwrap(node: ts.Expression): ts.Expression {
  if (ts.isParenthesizedExpression(node) || ts.isAwaitExpression(node))
    return unwrap(node.expression);
  return node;
}

/** Gilt die Bedingung nur mit Antwort, wenn sie wahr (`yes`) bzw. falsch (`no`) ist? */
function answered(names: Names, condition: ts.Expression): { yes: boolean; no: boolean } {
  const node = unwrap(condition);
  if (ts.isPrefixUnaryExpression(node) && node.operator === ts.SyntaxKind.ExclamationToken) {
    const inner = answered(names, node.operand);
    return { yes: inner.no, no: inner.yes };
  }
  if (ts.isBinaryExpression(node)) return answeredBinary(names, node);
  if (ts.isCallExpression(node)) {
    return { yes: ANSWER_CHECKS.has(name(node.expression)), no: false };
  }
  if (!ts.isPropertyAccessExpression(node)) {
    return { yes: names.confirmed.has(name(node)), no: false };
  }
  const ofResult = names.results.has(name(node.expression));
  const isError = node.name.text === 'error';
  return { yes: node.name.text === 'ok' || (ofResult && !isError), no: ofResult && isError };
}

function answeredBinary(names: Names, node: ts.BinaryExpression): { yes: boolean; no: boolean } {
  const operator = node.operatorToken.kind;
  const and = operator === ts.SyntaxKind.AmpersandAmpersandToken;
  if (and || operator === ts.SyntaxKind.BarBarToken) {
    const [left, right] = [answered(names, node.left), answered(names, node.right)];
    return and
      ? { yes: left.yes || right.yes, no: left.no && right.no }
      : { yes: left.yes && right.yes, no: left.no || right.no };
  }
  const equal = operator === ts.SyntaxKind.EqualsEqualsEqualsToken;
  if (!equal && operator !== ts.SyntaxKind.ExclamationEqualsEqualsToken)
    return { yes: false, no: false };
  const field = name(unwrap(node.left));
  // Fehlercodes vergibt nur der Server.
  const matches =
    (field === 'errorCode' && ts.isStringLiteral(node.right)) ||
    (field === 'ok' && node.right.kind === ts.SyntaxKind.TrueKeyword);
  const differs = field === 'ok' && node.right.kind === ts.SyntaxKind.FalseKeyword;
  return equal ? { yes: matches, no: differs } : { yes: differs, no: matches };
}

/** Der Weg ist offen, sobald ihn einer der Zweige offen weiterlaufen lässt. */
function join(left: Open, right: Open): Open {
  if (left === null) return right;
  return right === null ? left : left || right;
}

function scanFunction(scan: Scan, node: ts.Node, open: boolean): void {
  if (!ts.isFunctionLike(node) || !('body' in node) || !node.body) return;
  if (ts.isBlock(node.body)) scanStatements(scan, node.body.statements, open);
  else scanExpression(scan, node.body as ts.Expression, open);
}

/** `router.refresh` oder der Name einer Funktion, die es ausführt. */
function isRefresh({ names }: Scan, node: ts.Node): boolean {
  if (ts.isIdentifier(node)) return names.refreshers.has(node.text);
  return (
    ts.isPropertyAccessExpression(node) &&
    node.name.text === 'refresh' &&
    names.routers.has(name(node.expression))
  );
}

function report(scan: Scan, node: ts.Node): void {
  const { line } = scan.source.getLineAndCharacterOfPosition(node.getStart(scan.source));
  scan.lines.add(line + 1);
}

/** Rückrufe laufen im Zustand ihres Aufrufs; Ergebnisrückrufe kennen die Antwort noch nicht. */
function scanCall(scan: Scan, node: ts.CallExpression, open: boolean): boolean {
  const callee = name(node.expression);
  if (isRefresh(scan, node.expression)) {
    if (open) report(scan, node);
    return open || scan.names.helpers.has(callee);
  }
  let after = open;
  if (ts.isPropertyAccessExpression(node.expression)) {
    after = scanExpression(scan, node.expression.expression, after);
  }
  const calls = callee === 'callAction' || scan.names.helpers.has(callee);
  for (const argument of node.arguments) {
    const runsOpen = !calls && (after || readsOpenState(scan, node));
    if (isRefresh(scan, argument)) {
      if (runsOpen) report(scan, argument);
    } else if (!ts.isFunctionLike(argument)) after = scanExpression(scan, argument, after);
    else if (!calls) scanFunction(scan, argument, runsOpen);
  }
  return after || calls;
}

/** `useEffect(…, [state])` läuft auch für ein Ergebnis ohne Antwort. */
function readsOpenState(scan: Scan, node: ts.CallExpression): boolean {
  const dependencies = node.arguments[1];
  if (name(node.expression) !== 'useEffect' || !dependencies) return false;
  if (!ts.isArrayLiteralExpression(dependencies)) return false;
  return dependencies.elements.some((entry) =>
    scan.names.states.has(entry.getText(scan.source).split(/[?.]/u, 1)[0]!),
  );
}

function scanExpression(scan: Scan, node: ts.Node, open: boolean): boolean {
  if (ts.isFunctionLike(node)) {
    scanFunction(scan, node, isResultCallback(node));
    return open;
  }
  if (isRefresh(scan, node) && isResultCallback(node)) report(scan, node);
  // Etwa die Zweige eines `switch`.
  if (ts.isStatement(node)) return scanStatement(scan, node, open) ?? open;
  if (ts.isCallExpression(node)) return scanCall(scan, node, open);
  if (ts.isConditionalExpression(node)) {
    const before = scanExpression(scan, node.condition, open);
    const { yes, no } = answered(scan.names, node.condition);
    const whenTrue = scanExpression(scan, node.whenTrue, before && !yes);
    return scanExpression(scan, node.whenFalse, before && !no) || whenTrue;
  }
  if (ts.isBinaryExpression(node) && ts.isBinaryOperatorToken(node.operatorToken)) {
    const { kind } = node.operatorToken;
    const before = scanExpression(scan, node.left, open);
    const { yes, no } = answered(scan.names, node.left);
    if (kind === ts.SyntaxKind.AmpersandAmpersandToken)
      return scanExpression(scan, node.right, before && !yes) || before;
    if (kind === ts.SyntaxKind.BarBarToken)
      return scanExpression(scan, node.right, before && !no) || before;
    return scanExpression(scan, node.right, before);
  }
  let after = open;
  ts.forEachChild(node, (child) => {
    after = scanExpression(scan, child, after);
  });
  return after;
}

function isResultCallback(node: ts.Node): boolean {
  if (ts.isMethodDeclaration(node)) return RESULT_CALLBACKS.has(name(node.name));
  const parent = ts.isJsxExpression(node.parent) ? node.parent.parent : node.parent;
  return (
    (ts.isPropertyAssignment(parent) || ts.isJsxAttribute(parent)) &&
    RESULT_CALLBACKS.has(name(parent.name))
  );
}

function scanBranch(scan: Scan, node: ts.Statement, open: boolean): Open {
  return ts.isBlock(node)
    ? scanStatements(scan, node.statements, open)
    : scanStatement(scan, node, open);
}

function scanIf(scan: Scan, node: ts.IfStatement, open: boolean): Open {
  const before = scanExpression(scan, node.expression, open);
  const { yes, no } = answered(scan.names, node.expression);
  const whenTrue = scanBranch(scan, node.thenStatement, before && !yes);
  const otherwise = before && !no;
  const whenFalse = node.elseStatement
    ? scanBranch(scan, node.elseStatement, otherwise)
    : otherwise;
  // Nach einem Zweig, der weiterläuft, ist wieder offen, was vorher offen war.
  return join(whenTrue === null ? null : before, whenFalse);
}

function scanTry(scan: Scan, node: ts.TryStatement, open: boolean): Open {
  const done = scanBranch(scan, node.tryBlock, open);
  // Aufgefangen wird auch ein Aufruf, der gar keine Antwort bekam.
  const failed = open || /\bawait\b/u.test(node.tryBlock.getText(scan.source));
  const caught = node.catchClause ? scanBranch(scan, node.catchClause.block, failed) : null;
  const after = join(done, caught);
  if (!node.finallyBlock) return after;
  const last = scanBranch(scan, node.finallyBlock, failed || after === true);
  return last === null || after === null ? null : after;
}

function scanStatement(scan: Scan, node: ts.Statement, open: boolean): Open {
  if (ts.isIfStatement(node)) return scanIf(scan, node, open);
  if (ts.isTryStatement(node)) return scanTry(scan, node, open);
  if (ts.isBlock(node)) return scanStatements(scan, node.statements, open);
  if (ts.isFunctionDeclaration(node)) {
    scanFunction(scan, node, false);
    return open;
  }
  if (ts.isReturnStatement(node) || ts.isThrowStatement(node)) {
    if (node.expression) scanExpression(scan, node.expression, open);
    return null;
  }
  let after = open;
  ts.forEachChild(node, (child) => {
    after = ts.isStatement(child)
      ? (scanStatement(scan, child, after) ?? after)
      : scanExpression(scan, child, after);
  });
  return after;
}

function scanStatements(scan: Scan, statements: readonly ts.Statement[], open: boolean): Open {
  let after: Open = open;
  for (const statement of statements) {
    after = scanStatement(scan, statement, after);
    if (after === null) return null;
  }
  return after;
}

function declaredFunction(node: ts.Node): { name: string; body: ts.Node } | null {
  if (ts.isFunctionDeclaration(node) && node.name && node.body) {
    return { name: node.name.text, body: node.body };
  }
  if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer) {
    const { initializer } = node;
    const wrapped = ts.isCallExpression(initializer) ? initializer.arguments[0] : initializer;
    if (wrapped && (ts.isArrowFunction(wrapped) || ts.isFunctionExpression(wrapped)))
      return { name: node.name.text, body: wrapped.body };
  }
  return null;
}

/** Ruft die Funktion selbst `callAction` auf, nicht erst in einem ihrer Rückrufe? */
function callsAction(body: ts.Node): boolean {
  let found = false;
  const visit = (node: ts.Node): void => {
    if (ts.isFunctionLike(node)) return;
    if (ts.isCallExpression(node) && name(node.expression) === 'callAction') found = true;
    ts.forEachChild(node, visit);
  };
  visit(body);
  return found;
}

/**
 * Router aus `const router = useRouter()` und jedes herausgelöste `refresh`: Ob ein Hook oder
 * eine Prop es ungeprüft weiterreicht, steht in einer anderen Datei.
 */
function collectRouter(names: Names, node: ts.Node): void {
  if (ts.isBindingElement(node) && ts.isObjectBindingPattern(node.parent)) {
    if (name(node.propertyName ?? node.name) === 'refresh') names.refreshers.add(name(node.name));
  }
  if (!ts.isVariableDeclaration(node) || !node.initializer) return;
  if (!ts.isCallExpression(node.initializer) || !ts.isIdentifier(node.name)) return;
  if (name(node.initializer.expression) === 'useRouter') names.routers.add(node.name.text);
}

/** Eine Funktion, die im offenen Zustand nachlädt, zählt an ihrem Aufruf wie `router.refresh()`. */
function collectRefreshers(source: ts.SourceFile, names: Names): void {
  const functions: Array<{ name: string; body: ts.Node }> = [];
  const visit = (node: ts.Node): void => {
    const declared = declaredFunction(node);
    if (declared) functions.push(declared);
    ts.forEachChild(node, visit);
  };
  visit(source);
  for (let known = -1; known < names.refreshers.size;) {
    known = names.refreshers.size;
    for (const { name: declared, body } of functions) {
      const scan: Scan = { source, names, lines: new Set() };
      if (ts.isBlock(body)) scanStatements(scan, body.statements, true);
      else scanExpression(scan, body, true);
      if (scan.lines.size > 0) names.refreshers.add(declared);
    }
  }
}

function collectFunctions(names: Names, node: ts.Node): void {
  collectRouter(names, node);
  const declared = declaredFunction(node);
  if (declared && callsAction(declared.body)) {
    names.helpers.add(declared.name);
    if (/\breturn serverAnswered\(/u.test(declared.body.getText())) {
      names.confirming.add(declared.name);
    }
  }
  const state = formState(node);
  if (state) names.states.add(state);
  ts.forEachChild(node, (child) => collectFunctions(names, child));
}

/** Variablen mit einem Ergebnis: `const r = await callAction(…)` und Parameter der Rückrufe. */
function collectVariables(names: Names, node: ts.Node): void {
  if (ts.isVariableDeclaration(node) && node.initializer) {
    const call = unwrap(node.initializer);
    const callee = ts.isCallExpression(call) ? name(call.expression) : '';
    if (names.confirming.has(callee)) names.confirmed.add(name(node.name));
    else if (callee === 'callAction' || names.helpers.has(callee)) {
      names.results.add(name(node.name));
    }
  }
  if (ts.isFunctionLike(node) && isResultCallback(node) && node.parameters[0]) {
    names.results.add(name(node.parameters[0].name));
  }
  ts.forEachChild(node, (child) => collectVariables(names, child));
}

/** Name des Zustands aus `const [state] = use…ActionState(…)` oder `const { state } = …`. */
function formState(node: ts.Node): string | null {
  if (!ts.isVariableDeclaration(node) || !node.initializer) return null;
  if (!ts.isCallExpression(node.initializer)) return null;
  if (!FORM_STATE_HOOK.test(name(node.initializer.expression))) return null;
  const { name: target } = node;
  if (ts.isIdentifier(target)) return null;
  const element = ts.isArrayBindingPattern(target)
    ? target.elements[0]
    : target.elements.find((entry) => name(entry.propertyName ?? entry.name) === 'state');
  return element && ts.isBindingElement(element) ? name(element.name) : null;
}

/** Zeilen mit `router.refresh()`, das auch nach einem Aufruf ohne Antwort vom Server läuft. */
export function refreshesWithoutAnswer(source: ts.SourceFile): number[] {
  const names: Names = {
    routers: new Set(['router']),
    refreshers: new Set(),
    helpers: new Set(),
    confirming: new Set(),
    states: new Set(),
    results: new Set(),
    confirmed: new Set(),
  };
  collectFunctions(names, source);
  collectVariables(names, source);
  collectRefreshers(source, names);
  const scan: Scan = { source, names, lines: new Set() };
  scanStatements(scan, source.statements, false);
  return [...scan.lines].sort((left, right) => left - right);
}
