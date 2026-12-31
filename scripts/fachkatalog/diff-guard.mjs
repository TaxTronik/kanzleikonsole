#!/usr/bin/env node

import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { pathToFileURL, URL } from 'node:url';
import {
  collectExceptions,
  EXCEPTION_DIR,
  EXCEPTION_LOG,
  isTestFile,
  loadExceptions,
  sameException,
} from './ausnahmen.mjs';
import { assertRepositoryFile, loadCatalog, parseRuleSource } from './lib.mjs';

const PATHS_CONFIG = 'docs/fachkatalog/pfade.json';
const PATHS_CONFIG_KEYS = ['beschreibung', 'praefixe', 'dateien', 'hinweise'];

function isSafeRepositoryPath(value) {
  return (
    typeof value === 'string' &&
    value.length > 0 &&
    value === value.trim() &&
    !value.startsWith('/') &&
    !value.includes('\\') &&
    !value.split('/').some((segment) => segment === '..' || segment === '.')
  );
}

/**
 * Liest die repo-spezifischen Fachpfade aus `docs/fachkatalog/pfade.json`.
 * Das Werkzeug selbst bleibt für alle Repositories gleich (der Dienst fibu
 * übernimmt es als vendorte Kopie); nur die Pfadliste unterscheidet sich.
 */
export function parsePathConfig(source, label = PATHS_CONFIG) {
  let config;
  try {
    config = JSON.parse(source);
  } catch (error) {
    throw new Error(`${label}: kein gültiges JSON (${error.message}).`, { cause: error });
  }
  if (config === null || typeof config !== 'object' || Array.isArray(config)) {
    throw new Error(`${label}: Ein Objekt mit praefixe und dateien ist erforderlich.`);
  }
  const unknown = Object.keys(config).filter((key) => !PATHS_CONFIG_KEYS.includes(key));
  if (unknown.length > 0) {
    throw new Error(`${label}: unbekannte Felder ${unknown.join(', ')}.`);
  }
  if (typeof config.beschreibung !== 'string' || config.beschreibung.trim().length < 10) {
    throw new Error(`${label}: beschreibung fehlt.`);
  }
  const readList = (key, nonempty) => {
    const values = config[key];
    if (!Array.isArray(values) || (nonempty && values.length === 0)) {
      throw new Error(`${label}: ${key} muss eine${nonempty ? ' nicht leere' : ''} Liste sein.`);
    }
    const invalid = values.filter((value) => !isSafeRepositoryPath(value));
    if (invalid.length > 0) {
      throw new Error(
        `${label}: ${key} enthält ungültige Pfade: ${invalid.map(String).join(', ')}.`,
      );
    }
    if (new Set(values).size !== values.length) {
      throw new Error(`${label}: ${key} enthält doppelte Einträge.`);
    }
    return values;
  };
  const prefixes = readList('praefixe', true);
  const files = readList('dateien', false);
  if (config.hinweise !== undefined) {
    if (
      config.hinweise === null ||
      typeof config.hinweise !== 'object' ||
      Array.isArray(config.hinweise) ||
      Object.values(config.hinweise).some((value) => typeof value !== 'string')
    ) {
      throw new Error(`${label}: hinweise muss Pfade auf Texte abbilden.`);
    }
    const known = new Set([...prefixes, ...files]);
    const orphaned = Object.keys(config.hinweise).filter((key) => !known.has(key));
    if (orphaned.length > 0) {
      throw new Error(`${label}: hinweise zu unbekannten Pfaden: ${orphaned.join(', ')}.`);
    }
  }
  return { prefixes: Object.freeze([...prefixes]), files: new Set(files) };
}

function loadPathConfig() {
  const file = new URL(`../../${PATHS_CONFIG}`, import.meta.url);
  if (!existsSync(file)) {
    throw new Error(
      `${PATHS_CONFIG} fehlt. Das Diff-Gate braucht die Fachpfade dieses Repositorys (siehe docs/fachkatalog/README.md).`,
    );
  }
  return parsePathConfig(readFileSync(file, 'utf8'));
}

const { prefixes: FACH_PREFIXES, files: FACH_FILES } = loadPathConfig();
const CATALOG_RULE_PREFIX = 'docs/fachkatalog/regeln/';

export function isFachPath(file) {
  return FACH_FILES.has(file) || FACH_PREFIXES.some((prefix) => file.startsWith(prefix));
}

function changePaths(change) {
  return [change.oldPath, change.path].filter((file) => typeof file === 'string');
}

/**
 * Reine Teständerung: Kein Fachpfad außer Testdateien ist betroffen, und keine
 * geänderte Datei ist Nachweis einer Regel. Fixtures und Shell-Tests zählen
 * nicht dazu, weil eine Regel sie nicht als Nachweis nennen kann.
 */
function isUnreferencedTestChange(changes, fachChanges, ruleEvidencePaths) {
  if (ruleEvidencePaths === null) return false;
  const evidence = new Set(ruleEvidencePaths);
  return (
    fachChanges.every(isTestFile) &&
    !changes.flatMap(changePaths).some((file) => evidence.has(file))
  );
}

export function evaluateCatalogDiff(
  changes,
  {
    baseRuleIds = [],
    headRuleIds = [],
    documentedFachPaths = [],
    newExceptionPaths = [],
    catalogFachPaths = [],
    ruleEvidencePaths = null,
    extraFindings = [],
  } = {},
) {
  const deletedRules = changes
    .filter(
      (change) =>
        (change.status.startsWith('D') && change.path.startsWith(CATALOG_RULE_PREFIX)) ||
        (change.status.startsWith('R') &&
          change.oldPath?.startsWith(CATALOG_RULE_PREFIX) &&
          !change.path.startsWith(CATALOG_RULE_PREFIX)),
    )
    .map((change) => change.oldPath ?? change.path);
  const catalogPaths = new Set(catalogFachPaths);
  const fachChanges = [
    ...new Set(
      changes.flatMap(changePaths).filter((file) => isFachPath(file) || catalogPaths.has(file)),
    ),
  ];
  const removedRuleIds = baseRuleIds.filter((id) => !headRuleIds.includes(id));
  const documented = new Set([...documentedFachPaths, ...newExceptionPaths]);
  const unreferencedTestsOnly = isUnreferencedTestChange(changes, fachChanges, ruleEvidencePaths);
  const undocumentedFachChanges = unreferencedTestsOnly
    ? []
    : fachChanges.filter((file) => !documented.has(file));
  const findings = [...extraFindings];

  if (deletedRules.length > 0) {
    findings.push(
      `Fachregeln dürfen nicht gelöscht werden; als superseded erhalten: ${deletedRules.join(', ')}`,
    );
  }
  if (removedRuleIds.length > 0) {
    findings.push(
      `Historische Regel-IDs müssen erhalten bleiben und bei Ablösung superseded werden: ${removedRuleIds.join(', ')}`,
    );
  }
  if (undocumentedFachChanges.length > 0) {
    findings.push(
      `Fachpfade geändert, aber keiner geänderten Regel oder neuen strukturierten Ausnahme zugeordnet: ${undocumentedFachChanges.join(', ')}`,
    );
  }
  return {
    findings,
    fachChanges,
    unreferencedTestsOnly,
    undocumentedFachChanges,
    removedRuleIds,
  };
}

export function parseNameStatus(output) {
  if (output.length === 0) return [];
  if (!output.includes('\0')) {
    throw new Error('git-diff-Ausgabe muss NUL-getrennt sein.');
  }
  const fields = output.split('\0');
  if (fields.at(-1) === '') fields.pop();
  const changes = [];
  for (let index = 0; index < fields.length;) {
    const status = fields[index++];
    const firstPath = fields[index++];
    if (!status || !firstPath) throw new Error('Unerwartete NUL-getrennte git-diff-Ausgabe.');
    if (status.startsWith('R')) {
      const secondPath = fields[index++];
      if (!secondPath) throw new Error('Unerwartete NUL-getrennte git-rename-Ausgabe.');
      changes.push({ status, oldPath: firstPath, path: secondPath });
    } else {
      changes.push({ status, path: firstPath });
    }
  }
  return changes;
}

function git(args, options = {}) {
  const output = execFileSync('git', args, {
    cwd: process.cwd(),
    encoding: 'utf8',
    input: options.input,
    stdio: ['pipe', 'pipe', options.ignoreErrors ? 'ignore' : 'pipe'],
  });
  return options.raw ? output : output.trim();
}

function commitExists(candidate) {
  if (!candidate || !/^[0-9a-f]{7,64}$/i.test(candidate) || /^0+$/.test(candidate)) return false;
  try {
    git(['cat-file', '-e', `${candidate}^{commit}`], { ignoreErrors: true });
    return true;
  } catch {
    return false;
  }
}

function hasCommit(candidate) {
  try {
    git(['rev-parse', '--verify', candidate], { ignoreErrors: true });
    return true;
  } catch {
    return false;
  }
}

function emptyTree() {
  return git(['mktree'], { input: '' });
}

function worktreeChanges() {
  const tracked = parseNameStatus(
    git(['diff', '--name-status', '-z', '--find-renames', 'HEAD'], { raw: true }),
  );
  const untracked = git(['ls-files', '-z', '--others', '--exclude-standard'], { raw: true })
    .split('\0')
    .filter(Boolean)
    .map((path) => ({ status: 'A', path }));
  return [...tracked, ...untracked];
}

function resolveDiffContext() {
  const prBase = (process.env['FACHKATALOG_PR_BASE'] ?? '').trim();
  const pushBase = (process.env['FACHKATALOG_PUSH_BASE'] ?? '').trim();
  const requestedBase = prBase || pushBase;
  if (requestedBase) {
    if (/^0+$/.test(requestedBase)) {
      const defaultBranch = (process.env['FACHKATALOG_DEFAULT_BRANCH'] ?? '').trim();
      const defaultRef = defaultBranch ? `refs/remotes/origin/${defaultBranch}` : '';
      if (defaultRef && hasCommit(defaultRef)) {
        const mergeBase = git(['merge-base', defaultRef, 'HEAD']);
        return {
          base: mergeBase,
          target: 'HEAD',
          changes: parseNameStatus(
            git(['diff', '--name-status', '-z', '--find-renames', `${mergeBase}...HEAD`], {
              raw: true,
            }),
          ),
        };
      }
      return {
        base: null,
        target: 'HEAD',
        changes: parseNameStatus(
          git(['diff', '--name-status', '-z', '--find-renames', emptyTree(), 'HEAD'], {
            raw: true,
          }),
        ),
      };
    }
    if (!commitExists(requestedBase)) {
      throw new Error(
        `Angeforderter CI-Basis-Commit ${requestedBase} ist nicht verfügbar; Diff-Gate bricht sicher ab.`,
      );
    }
    return {
      base: requestedBase,
      target: 'HEAD',
      changes: parseNameStatus(
        git(
          [
            'diff',
            '--name-status',
            '-z',
            '--find-renames',
            prBase ? `${requestedBase}...HEAD` : `${requestedBase}..HEAD`,
          ],
          { raw: true },
        ),
      ),
    };
  }

  const localChanges = worktreeChanges();
  if (localChanges.length > 0) {
    return { base: 'HEAD', target: 'WORKTREE', changes: localChanges };
  }
  if (hasCommit('HEAD^')) {
    return {
      base: 'HEAD^',
      target: 'HEAD',
      changes: parseNameStatus(
        git(['diff', '--name-status', '-z', '--find-renames', 'HEAD^', 'HEAD'], {
          raw: true,
        }),
      ),
    };
  }
  return {
    base: null,
    target: 'HEAD',
    changes: parseNameStatus(
      git(['diff', '--name-status', '-z', '--find-renames', emptyTree(), 'HEAD'], { raw: true }),
    ),
  };
}

/** Dateien unter den Pfaden in einem Commit, in einem Aufruf statt einem Prozess je Datei. */
function filesAtCommit(commit, paths) {
  if (!commit) return [];
  const entries = git(['ls-tree', '-r', '-z', commit, '--', ...paths], { raw: true })
    .split('\0')
    .filter(Boolean)
    .map((line) => {
      const [meta, path] = line.split('\t');
      return { path, object: meta.split(' ')[2] };
    });
  const output = execFileSync('git', ['cat-file', '--batch'], {
    input: entries.map(({ object }) => `${object}\n`).join(''),
    maxBuffer: 256 * 1024 * 1024,
  });
  let offset = 0;
  return entries.map(({ path }) => {
    const headerEnd = output.indexOf('\n', offset);
    const size = Number(output.toString('utf8', offset, headerEnd).split(' ')[2]);
    offset = headerEnd + 1 + size + 1;
    return { path, source: output.toString('utf8', headerEnd + 1, headerEnd + 1 + size) };
  });
}

function catalogRecordsAtCommit(commit) {
  return filesAtCommit(commit, [CATALOG_RULE_PREFIX])
    .filter(({ path }) => path.endsWith('.md'))
    .map(({ path, source }) => {
      const { metadata } = parseRuleSource(source, `${commit}:${path}`);
      if (typeof metadata.id !== 'string') {
        throw new Error(`${commit}:${path}: Regel-ID fehlt.`);
      }
      return { ...metadata, path };
    });
}

function catalogRecordsAtTarget(target) {
  return target === 'WORKTREE' ? loadCatalog(process.cwd()) : catalogRecordsAtCommit(target);
}

function ruleEvidence(rules) {
  return rules.flatMap((rule) =>
    [rule.code_refs, rule.test_refs].filter((refs) => Array.isArray(refs)).flat(),
  );
}

function exceptionsAtCommit(commit) {
  return collectExceptions(filesAtCommit(commit, [EXCEPTION_DIR, EXCEPTION_LOG]));
}

export function newExceptions(baseEntries, headEntries, headRuleIds, catalogFachPaths = []) {
  const headById = new Map(headEntries.map((entry) => [entry.id, entry]));
  const findings = [];
  for (const baseEntry of baseEntries) {
    const headEntry = headById.get(baseEntry.id);
    if (!headEntry || !sameException(headEntry, baseEntry)) {
      findings.push(
        `Bestehende Fachkatalog-Ausnahme darf nicht gelöscht oder verändert werden: ${baseEntry.id}`,
      );
    }
  }
  const baseIds = new Set(baseEntries.map((entry) => entry.id));
  const added = headEntries.filter((entry) => !baseIds.has(entry.id));
  const catalogPaths = new Set(catalogFachPaths);
  for (const entry of added) {
    // Historical entries stay immutable even after code references are retired.
    // New exceptions must match exactly the paths monitored by the diff gate.
    const unmonitored = entry.paths.filter((path) => !isFachPath(path) && !catalogPaths.has(path));
    if (unmonitored.length > 0) {
      findings.push(
        `${entry.id}.paths darf nur überwachte Fachpfade enthalten: ${unmonitored.join(', ')}`,
      );
    }
    const unknownRuleIds = entry.rule_ids.filter((id) => !headRuleIds.includes(id));
    if (unknownRuleIds.length > 0) {
      findings.push(`${entry.id} verweist auf unbekannte Regel-IDs: ${unknownRuleIds.join(', ')}`);
    }
    const referenceErrors = [];
    entry.tests.forEach((path, index) =>
      assertRepositoryFile(process.cwd(), path, `tests[${index}]`, referenceErrors, entry.id),
    );
    findings.push(...referenceErrors);
  }
  return {
    findings,
    paths: added.flatMap((entry) => entry.paths),
  };
}

export function runDiffGuard() {
  const context = resolveDiffContext();
  const baseRules = catalogRecordsAtCommit(context.base);
  const headRules = catalogRecordsAtTarget(context.target);
  const rules = [...baseRules, ...headRules];
  const changedPaths = new Set(context.changes.flatMap(changePaths));
  const baseRuleIds = baseRules.map((rule) => rule.id);
  const headRuleIds = headRules.map((rule) => rule.id);
  const catalogFachPaths = rules.flatMap((rule) =>
    Array.isArray(rule.code_refs) ? rule.code_refs : [],
  );
  const exceptions = newExceptions(
    exceptionsAtCommit(context.base),
    context.target === 'WORKTREE'
      ? loadExceptions(process.cwd())
      : exceptionsAtCommit(context.target),
    headRuleIds,
    catalogFachPaths,
  );
  const result = evaluateCatalogDiff(context.changes, {
    baseRuleIds,
    headRuleIds,
    documentedFachPaths: ruleEvidence(rules.filter((rule) => changedPaths.has(rule.path))),
    newExceptionPaths: exceptions.paths,
    catalogFachPaths,
    ruleEvidencePaths: ruleEvidence(rules),
    extraFindings: exceptions.findings,
  });
  if (result.findings.length > 0) {
    throw new Error(`Fachkatalog-Diff-Gate fehlgeschlagen:\n- ${result.findings.join('\n- ')}`);
  }
  return result;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const { fachChanges, unreferencedTestsOnly } = runDiffGuard();
    const scope = unreferencedTestsOnly
      ? 'nur Tests ohne Regelverweis geändert'
      : `${fachChanges.length} Fachpfad-Änderungen konkret zugeordnet`;
    console.log(
      `Fachkatalog-Diff-Gate erfüllt: ${fachChanges.length > 0 ? scope : 'keine Fachpfad-Änderungen'}.`,
    );
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  }
}
