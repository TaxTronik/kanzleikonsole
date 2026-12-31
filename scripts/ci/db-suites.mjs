// =============================================================================
// PostgreSQL-Suiten im db-CI-Job (Review-Befund B-02).
//
// Jede Datei `*-db.test.ts(x)` unter `src/` eines Pakets ist eine DB-Suite. Der
// db-Job findet sie je Paket per Glob (`pnpm --filter <paket> run test:db` mit
// vitest.db.config.ts) statt ueber eine gepflegte Dateiliste; die Unit-Laeufe
// (`test`, Quality-Job) schliessen dieselben Dateien aus. DB_TESTS=1 schaltet
// sie ein. Mit CI=true scheitert eine Suite ohne den Schalter, statt still
// uebersprungen zu werden (packages/db/src/testing/db-suite.ts).
//
// Einzige Quelle fuer die Vitest-Konfigurationen der Pakete und die
// Strukturpruefung (scripts/tests/db-suites-ci.test.mjs, Quality-Job).
// =============================================================================

import { existsSync, globSync, readFileSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { dirname, join, sep } from 'node:path';
import { fileURLToPath, URL } from 'node:url';

/** Glob der DB-Suiten relativ zum Paketverzeichnis. */
export const DB_SUITE_GLOB = 'src/**/*-db.test.{ts,tsx}';

/** Ausschluss derselben Dateien in den Unit-Laeufen (`test`-Skript der Pakete). */
export const UNIT_EXCLUDE_ARGUMENT = '--exclude "**/*-db.test.{ts,tsx}"';

/** Schaltet die DB-Suiten ein, im db-Job wie lokal. */
export const DB_SUITES_SWITCH = 'DB_TESTS';

/**
 * Pakete mit Glob-Lauf im db-Job. @taxtronik/db fehlt bewusst: dessen ganze
 * Suite ist datenbankgebunden und laeuft im db-Job vollstaendig
 * (`pnpm --filter @taxtronik/db test`); ohne Datenbank scheitert schon ihre
 * Vitest-Konfiguration.
 */
export const DB_SUITE_PACKAGES = [
  { name: '@taxtronik/web', dir: 'apps/web', log: 'testbericht-web-db.log' },
  { name: '@taxtronik/worker', dir: 'apps/worker', log: 'testbericht-worker-db.log' },
  { name: '@taxtronik/evidence', dir: 'packages/evidence', log: 'testbericht-evidence-db.log' },
  { name: '@taxtronik/mail', dir: 'packages/mail', log: 'testbericht-mail-db.log' },
];

/** Paket, dessen gesamte Suite der db-Job ausfuehrt. */
export const DB_PACKAGE = { name: '@taxtronik/db', dir: 'packages/db', log: 'testbericht-db.log' };

/**
 * Node mit libuv vor 1.52 (gemessen an 24.15.0 mit libuv 1.51.0) beendet unter
 * Windows gelegentlich den Prozess, sobald er viele PostgreSQL-Verbindungen
 * aufbaut: Abbruch 0xC0000409 in `uv_tcp_connect`, ohne Ausgabe. Vitest meldet
 * dann nur "Worker exited unexpectedly". Mit libuv 1.52.1 trat das nicht auf.
 */
export function unstableNodeWarning(platform = process.platform, libuv = process.versions.uv) {
  const [major, minor] = libuv.split('.').map(Number);
  if (platform !== 'win32' || major > 1 || minor >= 52) return null;
  return (
    `Node ${process.version} (libuv ${libuv}) kann unter Windows beim Verbindungsaufbau abstürzen ` +
    '("Worker exited unexpectedly"). Bitte die Node-Version aus .nvmrc verwenden.'
  );
}

/** Aufruf in den Vitest-Konfigurationen der DB-Suiten. */
export function warnUnstableNode() {
  const warning = unstableNodeWarning();
  if (warning) console.warn(warning);
}

/** Prozesse je Lauf der DB-Suiten; 1 = nacheinander direkt auf der angegebenen Datenbank. */
export const DB_WORKERS_VARIABLE = 'DB_TEST_WORKERS';

/**
 * Lauf mit zwei Policy-Staenden: `vergleich`, `alt` oder `neu`
 * (packages/db/src/testing/sichten, docs/development/testkonzept.md).
 */
export const DB_VIEWS_VARIABLE = 'DB_SICHTEN';

/**
 * Vorgabe: ein Viertel der Kerne, zwei bis acht. Jeder Prozess hat zwei Pools zu je
 * zehn Verbindungen; mehr als acht passen nicht in die 100 Verbindungen der
 * PostgreSQL-Vorgabe, und auf dem Runner laufen andere Jobs mit.
 */
export function dbWorkerCount(env = process.env, cores = availableParallelism()) {
  const value = env[DB_WORKERS_VARIABLE];
  if (value === undefined || value === '') return Math.min(8, Math.max(2, Math.floor(cores / 4)));
  if (!/^[1-9][0-9]?$/.test(value)) {
    throw new Error(`${DB_WORKERS_VARIABLE} muss eine Zahl von 1 bis 99 sein: ${value}`);
  }
  return Number(value);
}

/**
 * Vitest-Einstellungen eines DB-Laufs: je Prozess eine eigene Kopie der Datenbank.
 * Ohne DB_TESTS=1 ueberspringen sich die Suiten; dann entsteht auch keine Kopie.
 * packages/db hat den Schalter nicht; seine Konfiguration verlangt DATABASE_URL.
 */
export function dbSuiteLauf(env = process.env, aktiv = env[DB_SUITES_SWITCH] === '1') {
  const maxWorkers = dbWorkerCount(env);
  const sichten = Boolean(env[DB_VIEWS_VARIABLE]);
  if (sichten && aktiv && maxWorkers === 1) {
    throw new Error(
      `${DB_VIEWS_VARIABLE} aendert Policies und braucht eigene Kopien: ${DB_WORKERS_VARIABLE} ab 2.`,
    );
  }
  if (maxWorkers === 1 || !aktiv) return { fileParallelism: false };
  const testing = (files) =>
    files.map((file) =>
      fileURLToPath(new URL(`../../packages/db/src/testing/${file}`, import.meta.url)),
    );
  return {
    maxWorkers,
    globalSetup: testing(['prozess-datenbanken.ts', ...(sichten ? ['sichten/aufbau.ts'] : [])]),
    setupFiles: testing([
      'prozess-datenbank.setup.ts',
      ...(sichten ? ['sichten/einhaengen.setup.ts'] : []),
    ]),
  };
}

const posix = (path) => path.split(sep).join('/');

/** Alle DB-Suiten unter apps/* und packages/* (Pfade relativ zum Repository, sortiert). */
export function findDbSuites(root) {
  return globSync(`{apps,packages}/*/${DB_SUITE_GLOB}`, { cwd: root }).map(posix).sort();
}

/** Paketverzeichnis (apps/<x> bzw. packages/<x>) einer Datei. */
export function packageDirOf(file) {
  return file.split('/').slice(0, 2).join('/');
}

const MIGRATION_STEP = 'pnpm db:migrate:deploy';

function stepIndex(steps, predicate) {
  return steps.findIndex((step) => predicate(step));
}

/** Schritte des db-Jobs, deren `run` den Text (bzw. das Muster) enthaelt. */
function stepsRunning(job, pattern) {
  return (job?.steps ?? []).filter((step) =>
    typeof pattern === 'string' ? (step.run ?? '').includes(pattern) : pattern.test(step.run ?? ''),
  );
}

const DB_PACKAGE_RUN = /^pnpm --filter @taxtronik\/db test(?: |$)/m;

/** `run` des Glob-Laufs eines Pakets (mit Protokoll). */
export function globRunOf(pkg) {
  return `set -o pipefail\npnpm --filter ${pkg.name} run test:db 2>&1 | tee ${pkg.log}`;
}

/**
 * Der Schritt des db-Jobs, der `file` ausfuehrt: der Glob-Lauf seines Pakets.
 * `null`, wenn keiner (oder mehr als einer) passt.
 */
export function dbJobStepFor(workflow, file) {
  const db = workflow?.jobs?.db;
  const dir = packageDirOf(file);
  if (dir === DB_PACKAGE.dir) {
    const steps = stepsRunning(db, DB_PACKAGE_RUN);
    return steps.length === 1 ? steps[0] : null;
  }
  const pkg = DB_SUITE_PACKAGES.find((candidate) => candidate.dir === dir);
  if (!pkg) return null;
  const steps = stepsRunning(db, `pnpm --filter ${pkg.name} run test:db`);
  return steps.length === 1 ? steps[0] : null;
}

/** Hochgeladene Testprotokolle des db-Jobs (Artefakt testbericht-db). */
export function uploadedDbLogs(workflow) {
  const upload = (workflow?.jobs?.db?.steps ?? []).find(
    (step) =>
      (step.uses ?? '').startsWith('actions/upload-artifact@') &&
      step.with?.name === 'testbericht-db',
  );
  if (!upload || upload.if !== 'always()') return [];
  return String(upload.with?.path ?? '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
}

/** Eine Suite der Apps und Pakete beginnt mit dbSuite(); der Helfer wirft in CI ohne Opt-in. */
const DB_SUITE_IMPORT =
  /^import \{ dbSuite \} from '(?:@taxtronik\/db\/testing\/db-suite|\.\.\/testing\/db-suite)';$/m;
const DB_SUITE_CALL = /^dbSuite(?:\.each)?\(/m;
/** Zugriffsfälle: pruefeZugriff() legt die dbSuite() an; pruefe.ts prüft der Aufruf mit. */
const ACCESS_CASES = {
  dir: 'apps/web/src/__tests__/zugriffsfaelle',
  import: /^import \{[^}]*\bpruefeZugriff\b[^}]*\} from '\.\/pruefe';$/m,
  call: /^pruefeZugriff\(/m,
  wrapper: /^export function pruefeZugriff\([^)]*\): void \{\n {2}dbSuite\(/m,
};

function startsWithDbSuite(file, read) {
  const source = read(file) ?? '';
  if (DB_SUITE_IMPORT.test(source) && DB_SUITE_CALL.test(source)) return true;
  if (dirname(file) !== ACCESS_CASES.dir) return false;
  const wrapper = read(`${ACCESS_CASES.dir}/pruefe.ts`) ?? '';
  return (
    ACCESS_CASES.import.test(source) &&
    ACCESS_CASES.call.test(source) &&
    DB_SUITE_IMPORT.test(wrapper) &&
    ACCESS_CASES.wrapper.test(wrapper)
  );
}
/** @taxtronik/db: ohne Datenbank in CI werfen (Muster rls-resource-uuid-lookup.test.ts). */
const DATABASE_GUARD = /process\.env\['CI'\] === 'true' && !hasDatabase/;

function migrationIndex(workflow) {
  return stepIndex(
    workflow?.jobs?.db?.steps ?? [],
    (step) => (step.run ?? '').trim() === MIGRATION_STEP,
  );
}

/**
 * Befehl des Schritts, der fsync am Wegwerf-Server des db-Jobs abschaltet.
 * Sonst wartet jeder Commit auf die Platte des Runners, und Suiten mit vielen
 * kleinen Transaktionen brechen unter Last an ihrer Zeitgrenze ab.
 */
const FSYNC_OFF_STEP =
  "psql -X -q -d postgres -v ON_ERROR_STOP=1 -c 'ALTER SYSTEM SET fsync = off' -c 'SELECT pg_reload_conf()'";

/** Laeuft genau dieser Befehl vor den Migrationen, ohne Bedingung und am Server des Jobs? */
function fsyncOffBeforeMigrations(workflow) {
  const steps = workflow?.jobs?.db?.steps ?? [];
  return steps
    .slice(0, Math.max(migrationIndex(workflow), 0))
    .some(
      (step) =>
        step.if === undefined &&
        !step['continue-on-error'] &&
        step.env === undefined &&
        step.run?.trim() === FSYNC_OFF_STEP,
    );
}

/**
 * Prueft eine DB-Suite: Wache in der Datei und genau ein Schritt des db-Jobs,
 * der sie nach den Migrationen ohne Bedingung ausfuehrt und protokolliert.
 * `read(pfad)` liefert Dateiinhalte relativ zum Repository.
 */
export function checkDbSuiteFile({ workflow, file, read }) {
  const problems = [];
  const dir = packageDirOf(file);
  const known = [...DB_SUITE_PACKAGES.map((pkg) => pkg.dir), DB_PACKAGE.dir];
  if (!known.includes(dir)) {
    return [
      `${file}: Paket ${dir} hat keinen Glob-Lauf im db-Job (DB_SUITE_PACKAGES in scripts/ci/db-suites.mjs)`,
    ];
  }
  if (dir === DB_PACKAGE.dir) {
    if (!DATABASE_GUARD.test(read(file) ?? '')) {
      problems.push(`${file}: scheitert in CI ohne Datenbank nicht (hasDatabase-Wache)`);
    }
  } else {
    if (!startsWithDbSuite(file, read)) {
      problems.push(
        `${file}: beginnt nicht mit dbSuite() aus @taxtronik/db/testing/db-suite und liefe ohne ${DB_SUITES_SWITCH}=1 ungeprüft oder ohne Datenbank`,
      );
    }
  }
  const step = dbJobStepFor(workflow, file);
  if (!step) {
    problems.push(`${file}: kein (eindeutiger) Schritt im db-Job fuehrt die Suite aus`);
    return problems;
  }
  if (step.if !== undefined || step['continue-on-error']) {
    problems.push(`${file}: Schritt "${step.name}" ist bedingt oder continue-on-error`);
  }
  if (workflow.jobs.db.steps.indexOf(step) < migrationIndex(workflow)) {
    problems.push(`${file}: Schritt "${step.name}" laeuft vor den Migrationen`);
  }
  const log = /\| tee (\S+)\s*$/m.exec(step.run ?? '')?.[1];
  if (!/^set -euo pipefail$|^set -o pipefail$/m.test(step.run ?? '') || !log) {
    problems.push(`${file}: Schritt "${step.name}" protokolliert nicht mit pipefail und tee`);
  } else if (!uploadedDbLogs(workflow).includes(log)) {
    problems.push(`${file}: Protokoll ${log} fehlt im Artefakt testbericht-db`);
  }
  if (dir !== DB_PACKAGE.dir && step.env?.[DB_SUITES_SWITCH] !== '1') {
    problems.push(`${file}: Glob-Schritt "${step.name}" setzt ${DB_SUITES_SWITCH}=1 nicht`);
  }
  return problems;
}

/**
 * Ob ein anderer Job als db (oder der ganze Workflow) DB-Suiten einschaltet,
 * vor allem der Unit-Job unit-tests.
 */
export function dbSwitchOutsideDbJob(workflow) {
  const others = Object.entries(workflow?.jobs ?? {})
    .filter(([id]) => id !== 'db')
    .map(([, job]) => job);
  return [
    workflow?.env?.[DB_SUITES_SWITCH],
    ...others.flatMap((job) => [
      job?.env?.[DB_SUITES_SWITCH],
      ...(job?.steps ?? []).map((step) => step.env?.[DB_SUITES_SWITCH]),
    ]),
  ].some((value) => value !== undefined);
}

/**
 * Prueft die Verdrahtung aller DB-Suiten (`files`, z. B. aus findDbSuites) im
 * geparsten Workflow: je Datei checkDbSuiteFile, dazu Job, Glob-Schritte
 * und Artefakt. Rueckgabe: Befunde (leer = in Ordnung).
 */
export function checkDbSuiteWiring({ workflow, files, read }) {
  const problems = [];
  const db = workflow?.jobs?.db;
  if (!db) return ['ci.yml: Job db fehlt'];
  if (db.if !== undefined || db['continue-on-error']) {
    problems.push('ci.yml: Job db darf weder bedingt noch continue-on-error sein');
  }
  if (migrationIndex(workflow) < 0) {
    problems.push(`ci.yml: db-Job ohne Schritt "${MIGRATION_STEP}"`);
  }
  if (!fsyncOffBeforeMigrations(workflow)) {
    problems.push(
      `ci.yml: db-Job braucht vor den Migrationen ohne Bedingung den Schritt "${FSYNC_OFF_STEP}"`,
    );
  }
  if (uploadedDbLogs(workflow).length === 0) {
    problems.push('ci.yml: db-Job laedt testbericht-db nicht mit if: always() hoch');
  }
  if (dbSwitchOutsideDbJob(workflow)) {
    problems.push(`ci.yml: ${DB_SUITES_SWITCH} gehoert nur in den db-Job, in keinen anderen Job`);
  }
  for (const file of files) problems.push(...checkDbSuiteFile({ workflow, file, read }));
  for (const pkg of DB_SUITE_PACKAGES) {
    if (!files.some((file) => packageDirOf(file) === pkg.dir)) {
      problems.push(`${pkg.dir}: keine DB-Suite mehr, Eintrag in DB_SUITE_PACKAGES entfernen`);
    }
    const steps = stepsRunning(db, `pnpm --filter ${pkg.name} run test:db`);
    if (steps.length !== 1 || steps[0].run?.trim() !== globRunOf(pkg)) {
      problems.push(`ci.yml: db-Job braucht genau einen Schritt "${globRunOf(pkg)}"`);
    }
  }
  return problems;
}

/**
 * Prueft die Paket-Skripte und Vitest-Konfigurationen des Glob-Laufs.
 * `read(pfad)` liefert Dateiinhalte relativ zum Repository oder `null`.
 */
export function checkDbSuitePackages({ read }) {
  const problems = [];
  // Auch packages/db laeuft je Prozess auf einer eigenen Kopie der Datenbank.
  const dbLauf = '...dbSuiteLauf(process.env, true)';
  if (!(read(`${DB_PACKAGE.dir}/vitest.config.ts`) ?? '').includes(dbLauf)) {
    problems.push(`${DB_PACKAGE.dir}/vitest.config.ts: "${dbLauf}" fehlt`);
  }
  for (const pkg of DB_SUITE_PACKAGES) {
    const scripts = JSON.parse(read(`${pkg.dir}/package.json`) ?? '{}').scripts ?? {};
    if (scripts.test !== `vitest run ${UNIT_EXCLUDE_ARGUMENT}`) {
      problems.push(`${pkg.dir}: "test" muss "vitest run ${UNIT_EXCLUDE_ARGUMENT}" sein`);
    }
    if (scripts['test:db'] !== 'vitest run --config vitest.db.config.ts') {
      problems.push(`${pkg.dir}: "test:db" muss "vitest run --config vitest.db.config.ts" sein`);
    }
    const config = read(`${pkg.dir}/vitest.db.config.ts`);
    if (config === null) {
      problems.push(`${pkg.dir}: vitest.db.config.ts fehlt`);
      continue;
    }
    for (const fragment of [
      "from '../../scripts/ci/db-suites.mjs'",
      'include: [DB_SUITE_GLOB]',
      '...dbSuiteLauf()',
    ]) {
      if (!config.includes(fragment)) {
        problems.push(`${pkg.dir}/vitest.db.config.ts: "${fragment}" fehlt`);
      }
    }
  }
  const dbScripts = JSON.parse(read(`${DB_PACKAGE.dir}/package.json`) ?? '{}').scripts ?? {};
  if (/--exclude/.test(dbScripts.test ?? '')) {
    problems.push(`${DB_PACKAGE.dir}: "test" darf keine DB-Suiten ausschliessen`);
  }
  return problems;
}

/** Dateileser relativ zum Repository (`null`, wenn die Datei fehlt). */
export function repositoryReader(root) {
  return (file) => {
    const path = join(root, file);
    return existsSync(path) ? readFileSync(path, 'utf8') : null;
  };
}
