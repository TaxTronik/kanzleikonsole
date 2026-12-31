// B-02: Jede PostgreSQL-Suite (*-db.test.ts/tsx) laeuft im db-CI-Job.
//
// Der db-Job findet die Suiten je Paket per Glob (scripts/ci/db-suites.mjs);
// dieser Test listet die gefundenen Dateien und prueft fuer jede: genau ein
// Schritt fuehrt sie nach den Migrationen ohne Bedingung aus, ihr Protokoll
// wird archiviert, und die Datei scheitert in CI ohne Opt-in, statt still
// uebersprungen zu werden. Eine neue Suite braucht dafuer keine
// Workflow-Aenderung; fehlt ihr die Wache, schlaegt dieser Test fehl.
import assert from 'node:assert/strict';
import { existsSync, globSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import yaml from 'js-yaml';
import {
  DB_SUITE_GLOB,
  DB_SUITE_PACKAGES,
  checkDbSuitePackages,
  checkDbSuiteWiring,
  dbJobStepFor,
  dbSuiteLauf,
  dbWorkerCount,
  findDbSuites,
  repositoryReader,
  unstableNodeWarning,
} from '../ci/db-suites.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const workflowText = readFileSync(join(root, '.forgejo/workflows/ci.yml'), 'utf8');
const read = repositoryReader(root);
const files = findDbSuites(root);

const freshWorkflow = () => yaml.load(workflowText);
const webGlobStep = (workflow) =>
  workflow.jobs.db.steps.find((step) =>
    (step.run ?? '').includes('pnpm --filter @taxtronik/web run test:db'),
  );
const GUARDED_SUITE = [
  "import { dbSuite } from '@taxtronik/db/testing/db-suite';",
  "dbSuite('neu', () => {});",
].join('\n');

test('listet alle DB-Suiten und findet fuer jede genau einen db-Schritt', (t) => {
  t.diagnostic(`${files.length} DB-Suiten per Glob gefunden:\n${files.join('\n')}`);
  for (const pkg of DB_SUITE_PACKAGES) {
    assert.ok(
      files.some((file) => file.startsWith(`${pkg.dir}/`)),
      `${pkg.dir} ohne DB-Suite`,
    );
  }
  const workflow = freshWorkflow();
  assert.deepEqual(checkDbSuiteWiring({ workflow, files, read }), []);
  for (const file of files) {
    const step = dbJobStepFor(workflow, file);
    t.diagnostic(`${file} -> ${step.name}`);
  }
});

test('nennt unter Windows die Node-Version, deren Testprozess abstürzen kann', () => {
  assert.match(unstableNodeWarning('win32', '1.51.0'), /Worker exited unexpectedly.*\.nvmrc/s);
  assert.equal(unstableNodeWarning('win32', '1.52.1'), null);
  assert.equal(unstableNodeWarning('win32', '2.0.0'), null);
  assert.equal(unstableNodeWarning('linux', '1.51.0'), null);
});

test('Paket-Skripte trennen Unit- und Glob-Lauf, die Configs nutzen denselben Glob', () => {
  assert.deepEqual(checkDbSuitePackages({ read }), []);
  for (const pkg of DB_SUITE_PACKAGES) {
    const included = globSync(DB_SUITE_GLOB, { cwd: join(root, pkg.dir) })
      .map((file) => `${pkg.dir}/${file.split('\\').join('/')}`)
      .sort();
    const expected = files.filter((file) => file.startsWith(`${pkg.dir}/`));
    assert.deepEqual(included, expected, pkg.dir);
  }
});

test('eine neue Suite mit Wache laeuft ohne Workflow-Aenderung im Glob-Schritt', () => {
  const workflow = freshWorkflow();
  const added = 'apps/web/src/server/new-feature/__tests__/new-feature-db.test.ts';
  const reader = (file) => (file === added ? GUARDED_SUITE : read(file));
  assert.deepEqual(checkDbSuiteWiring({ workflow, files: [...files, added], read: reader }), []);
  assert.equal(dbJobStepFor(workflow, added), webGlobStep(workflow));
});

test('meldet Suiten ohne dbSuite() und in Paketen ohne Glob-Lauf', () => {
  const workflow = freshWorkflow();
  const unguarded = 'apps/web/src/server/new-feature/__tests__/unguarded-db.test.ts';
  const foreign = 'packages/crypto/src/__tests__/keyring-db.test.ts';
  const reader = (file) =>
    file === unguarded
      ? "import { describe } from 'vitest';\ndescribe('ohne Schalter', () => {});"
      : file === foreign
        ? GUARDED_SUITE
        : read(file);
  const problems = checkDbSuiteWiring({
    workflow,
    files: [...files, unguarded, foreign],
    read: reader,
  });
  assert.equal(problems.length, 2, problems.join('\n'));
  assert.match(problems.join('\n'), /unguarded-db\.test\.ts: beginnt nicht mit dbSuite\(\)/);
  assert.match(
    problems.join('\n'),
    /keyring-db\.test\.ts: Paket packages\/crypto hat keinen Glob-Lauf/,
  );
});

test('Zugriffsfaelle beginnen ueber pruefeZugriff() mit dbSuite()', () => {
  const workflow = freshWorkflow();
  const dir = 'apps/web/src/__tests__/zugriffsfaelle';
  const file = `${dir}/neu-db.test.ts`;
  const fall =
    "import { fall, pruefeZugriff } from './pruefe';\n\npruefeZugriff('Neu', [fall(neu)({})]);\n";
  const problems = (text, wrapper = read(`${dir}/pruefe.ts`), pfad = file) =>
    checkDbSuiteWiring({
      workflow,
      files: [...files, pfad],
      read: (f) => (f === pfad ? text : f === `${dir}/pruefe.ts` ? wrapper : read(f)),
    });
  assert.deepEqual(problems(fall), []);
  assert.equal(problems(fall.replace('pruefeZugriff(', '// pruefeZugriff(')).length, 1);
  assert.equal(problems(fall, undefined, 'apps/web/src/server/neu-db.test.ts').length, 1);
  const ohneWache = read(`${dir}/pruefe.ts`).replace('  dbSuite(', '  describe(');
  assert.match(problems(fall, ohneWache).join('\n'), /neu-db\.test\.ts: beginnt nicht mit dbSuite/);
});

test('meldet einen Glob-Schritt ohne DB_TESTS, mit Bedingung, vor den Migrationen oder ohne Protokoll', () => {
  const cases = [
    [(step) => delete step.env.DB_TESTS, /setzt DB_TESTS=1 nicht/],
    [(step) => (step.if = "github.event_name == 'push'"), /bedingt oder continue-on-error/],
    [(step) => (step['continue-on-error'] = true), /bedingt oder continue-on-error/],
    [
      (step) => (step.run = 'pnpm --filter @taxtronik/web run test:db'),
      /protokolliert nicht mit pipefail und tee/,
    ],
  ];
  for (const [mutate, pattern] of cases) {
    const workflow = freshWorkflow();
    mutate(webGlobStep(workflow));
    const problems = checkDbSuiteWiring({ workflow, files, read });
    assert.match(problems.join('\n'), pattern);
  }

  const early = freshWorkflow();
  const steps = early.jobs.db.steps;
  steps.unshift(...steps.splice(steps.indexOf(webGlobStep(early)), 1));
  assert.match(
    checkDbSuiteWiring({ workflow: early, files, read }).join('\n'),
    /laeuft vor den Migrationen/,
  );

  const unarchived = freshWorkflow();
  const upload = unarchived.jobs.db.steps.find((step) => step.with?.name === 'testbericht-db');
  upload.with.path = upload.with.path.replace('testbericht-web-db.log', '');
  assert.match(
    checkDbSuiteWiring({ workflow: unarchived, files, read }).join('\n'),
    /testbericht-web-db\.log fehlt im Artefakt testbericht-db/,
  );
});

test('meldet einen db-Job, dessen Commits auf die Platte des Runners warten', () => {
  const fsyncStep = (workflow) =>
    workflow.jobs.db.steps.find((step) => (step.run ?? '').includes('SET fsync = off'));
  const cases = [
    (workflow, step) => workflow.jobs.db.steps.splice(workflow.jobs.db.steps.indexOf(step), 1),
    (workflow, step) => {
      const { steps } = workflow.jobs.db;
      steps.push(...steps.splice(steps.indexOf(step), 1));
    },
    (_, step) => (step.if = "github.event_name == 'push'"),
    (_, step) => (step['continue-on-error'] = true),
    (_, step) => (step.run = step.run.replace(" -c 'SELECT pg_reload_conf()'", '')),
    (_, step) => (step.run = `# ${step.run}`),
    (_, step) => (step.run = `${step.run.trim()} || true`),
    (_, step) => (step.run = `if false; then\n${step.run}fi\n`),
    (_, step) => (step.env = { PGPORT: '15434' }),
  ];
  for (const mutate of cases) {
    const workflow = freshWorkflow();
    mutate(workflow, fsyncStep(workflow));
    const problems = checkDbSuiteWiring({ workflow, files, read });
    assert.equal(problems.length, 1, problems.join('\n'));
    assert.match(problems[0], /vor den Migrationen ohne Bedingung .*SET fsync = off/);
  }
});

test('meldet DB_TESTS ausserhalb des db-Jobs', () => {
  const unitJob = freshWorkflow();
  unitJob.jobs['unit-tests'].env = { ...unitJob.jobs['unit-tests'].env, DB_TESTS: '1' };
  assert.match(
    checkDbSuiteWiring({ workflow: unitJob, files, read }).join('\n'),
    /DB_TESTS gehoert nur in den db-Job/,
  );
  const unitStep = freshWorkflow();
  const run = unitStep.jobs['unit-tests'].steps.find((step) =>
    (step.run ?? '').includes('turbo run test'),
  );
  run.env = { DB_TESTS: '1' };
  assert.match(
    checkDbSuiteWiring({ workflow: unitStep, files, read }).join('\n'),
    /DB_TESTS gehoert nur in den db-Job/,
  );
  assert.equal(
    checkDbSuiteWiring({ workflow: freshWorkflow(), files, read }).some((problem) =>
      problem.includes('gehoert nur in den db-Job'),
    ),
    false,
  );
});

test('meldet Unit-Laeufe ohne Ausschluss und Laeufe ohne eigene Datenbank je Prozess', () => {
  const reader = (file) => {
    if (file === 'apps/worker/package.json') {
      return JSON.stringify({ scripts: { test: 'vitest run', 'test:db': 'vitest run' } });
    }
    if (file === 'packages/evidence/vitest.db.config.ts') {
      return read(file).replace('...dbSuiteLauf()', 'fileParallelism: true');
    }
    if (file === 'packages/db/vitest.config.ts') {
      return read(file).replace(/\.\.\.dbSuiteLauf\(.*\),/, 'fileParallelism: false,');
    }
    return read(file);
  };
  const problems = checkDbSuitePackages({ read: reader }).join('\n');
  assert.match(problems, /apps\/worker: "test" muss/);
  assert.match(problems, /apps\/worker: "test:db" muss/);
  assert.match(
    problems,
    /packages\/evidence\/vitest\.db\.config\.ts: "\.\.\.dbSuiteLauf\(\)" fehlt/,
  );
  assert.match(
    problems,
    /packages\/db\/vitest\.config\.ts: "\.\.\.dbSuiteLauf\(process\.env, .*" fehlt/,
  );
});

test('Prozesszahl der DB-Suiten: Vorgabe nach Kernen, DB_TEST_WORKERS geht vor', () => {
  assert.deepEqual(
    [1, 4, 12, 16, 72].map((cores) => dbWorkerCount({}, cores)),
    [2, 2, 3, 4, 8],
  );
  assert.equal(dbWorkerCount({ DB_TEST_WORKERS: '1' }, 72), 1);
  assert.equal(dbWorkerCount({ DB_TEST_WORKERS: '12' }, 2), 12);
  for (const wert of ['0', '-1', 'vier', '4.5', '100']) {
    assert.throws(() => dbWorkerCount({ DB_TEST_WORKERS: wert }), /DB_TEST_WORKERS/);
  }
});

test('ohne Schalter oder mit einem Prozess entsteht keine Kopie', () => {
  const einzeln = { fileParallelism: false };
  assert.deepEqual(dbSuiteLauf({ DB_TESTS: '1', DB_TEST_WORKERS: '1' }), einzeln);
  assert.deepEqual(dbSuiteLauf({ DB_TEST_WORKERS: '3' }), einzeln);
  const lauf = dbSuiteLauf({ DB_TESTS: '1', DB_TEST_WORKERS: '3' });
  assert.equal(lauf.maxWorkers, 3);
  for (const file of [...lauf.globalSetup, ...lauf.setupFiles]) assert.ok(existsSync(file), file);
});

test('DB_SICHTEN haengt den Vergleich zweier Policy-Staende an jeden Lauf', () => {
  const env = { DB_TESTS: '1', DB_TEST_WORKERS: '2', DB_SICHTEN: 'vergleich' };
  const dateien = (lauf) => [...lauf.globalSetup, ...lauf.setupFiles];
  const zusaetzlich = dateien(dbSuiteLauf(env)).filter(
    (file) => !dateien(dbSuiteLauf({ ...env, DB_SICHTEN: '' })).includes(file),
  );
  assert.deepEqual(
    zusaetzlich.map((file) => file.split(/[\\/]/).slice(-2).join('/')),
    ['sichten/aufbau.ts', 'sichten/einhaengen.setup.ts'],
  );
  for (const file of zusaetzlich) assert.ok(existsSync(file), file);
  // Ohne Kopie je Prozess träfe der Umbau der Policies die angegebene Datenbank.
  assert.throws(() => dbSuiteLauf({ ...env, DB_TEST_WORKERS: '1' }), /DB_SICHTEN/);
});

test('der Schalter fuer Policy-Staende steht in keiner Migration und keiner Quelle', () => {
  // Die App-Rolle darf jede Einstellung mit Punkt selbst setzen: In einer Policy waere
  // current_setting('test.…') ein Weg an der Zugriffsgrenze vorbei.
  const sql = globSync('packages/db/prisma/{migrations,sql}/**/*.sql', { cwd: root });
  assert.ok(sql.length > 300);
  assert.deepEqual(
    sql.filter((file) => /['"]test\./.test(read(file))),
    [],
  );
  const quellen = globSync('{apps,packages}/*/src/**/*.{ts,tsx}', { cwd: root }).map((file) =>
    file.replaceAll('\\', '/'),
  );
  assert.deepEqual(
    quellen.filter(
      (file) =>
        !file.startsWith('packages/db/src/testing/sichten/') && read(file).includes('test.sicht'),
    ),
    [],
  );
});

test('der db-Job gibt die Zahl der Prozesse vor', () => {
  // Ohne Angabe zaehlt der Runner alle Kerne des Rechners, auch die der anderen Jobs.
  assert.match(freshWorkflow().jobs.db.env.DB_TEST_WORKERS, /^[2-8]$/);
});
