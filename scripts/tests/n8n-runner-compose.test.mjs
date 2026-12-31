// Externer n8n-Task-Runner (Dienst n8n-runner in docker-compose.app.yml und
// docker-compose.dev.yml).
//
// Maschinell gelten hier:
// - Version: n8nio/runners trägt exakt die n8n-Version (Vorgabe von n8n) und
//   ist in Produktion und Entwicklung mit demselben Digest gepinnt.
// - Netztrennung: Das Netz n8n-runner ist intern und enthält nur n8n und den
//   Runner. Der Runner hängt in keinem weiteren Netz, veröffentlicht keinen
//   Port und bindet kein Volume (weder n8n-Daten noch Workflows).
// - Härtung: read_only mit tmpfs, no-new-privileges, cap_drop ALL, kein
//   eigener Benutzer (das distroless-Image läuft als 65532), nur JavaScript.
// - Token: n8n und Runner beziehen dasselbe Secret; in Produktion nur als
//   Pflicht-Interpolation aus der .env.
//
// Der dynamische Teil braucht nur den Docker-Client (wie tcms-compose.test.mjs):
// lokal ohne Client übersprungen, in CI (CI=true) Pflicht.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import yaml from 'js-yaml';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const BASE = join(ROOT, 'infra/compose/docker-compose.yml');
const APP = join(ROOT, 'infra/compose/docker-compose.app.yml');
const DEV = join(ROOT, 'infra/compose/docker-compose.dev.yml');
const CI = join(ROOT, 'infra/compose/docker-compose.ci.yml');
const TOKEN_REQUIRED = '${N8N_RUNNERS_AUTH_TOKEN:?N8N_RUNNERS_AUTH_TOKEN nicht gesetzt}';

const load = (file) => yaml.load(readFileSync(file, 'utf8'));
const networkNames = (service) => {
  const nets = service.networks ?? { default: null };
  return (Array.isArray(nets) ? nets : Object.keys(nets)).sort();
};
const n8nVersion = (image) => /^n8nio\/n8n:(\d+\.\d+\.\d+)@sha256:[0-9a-f]{64}$/.exec(image)?.[1];
const runnerVersion = (image) =>
  /^n8nio\/runners:(\d+\.\d+\.\d+)-distroless@sha256:[0-9a-f]{64}$/.exec(image)?.[1];

// ---------------------------------------------------------------------------
// Statisch: Rohdateien
// ---------------------------------------------------------------------------

test('Runner-Image passt in Produktion, Entwicklung und CI exakt zur n8n-Version', () => {
  const app = load(APP).services;
  const dev = load(DEV).services;
  const ciFrom = /^\s*FROM\s+(n8nio\/n8n:\S+)\s*$/m.exec(readFileSync(CI, 'utf8'))?.[1];
  const version = n8nVersion(app.n8n.image);
  assert.ok(version, `n8n-Pin ohne Version/Digest: ${app.n8n.image}`);
  assert.equal(n8nVersion(dev.n8n.image), version, 'Entwicklung');
  assert.equal(n8nVersion(ciFrom), version, 'CI-Smoke');
  assert.equal(runnerVersion(app['n8n-runner'].image), version, app['n8n-runner'].image);
  assert.equal(dev['n8n-runner'].image, app['n8n-runner'].image, 'Runner-Digest Entwicklung');
});

for (const [label, file, n8nNetze] of [
  ['Produktion', APP, ['intern-n8n', 'n8n-runner', 'proxy']],
  ['Entwicklung', DEV, ['intern-n8n', 'n8n-runner']],
]) {
  test(`${label}: Runner gehärtet, nur im internen Netz mit n8n`, () => {
    const doc = load(file);
    const runner = doc.services['n8n-runner'];
    const n8n = doc.services.n8n;
    assert.equal(doc.networks['n8n-runner'].internal, true);
    assert.equal(doc.networks['n8n-runner'].name, 'taxtronik-n8n-runner');
    const members = Object.entries(doc.services)
      .filter(([, service]) => networkNames(service).includes('n8n-runner'))
      .map(([name]) => name)
      .sort();
    assert.deepEqual(members, ['n8n', 'n8n-runner']);
    assert.deepEqual(networkNames(runner), ['n8n-runner']);
    // Bewusst ohne `default`: dort stehen SeaweedFS und Redis (netztrennung-compose.test.mjs).
    assert.deepEqual(networkNames(n8n), n8nNetze);

    assert.equal(runner.read_only, true);
    assert.ok(
      (runner.tmpfs ?? []).some((entry) => entry.startsWith('/tmp:')),
      'tmpfs /tmp',
    );
    assert.deepEqual(runner.cap_drop, ['ALL']);
    assert.deepEqual(runner.security_opt, ['no-new-privileges:true']);
    for (const key of ['cap_add', 'ports', 'volumes', 'user', 'privileged', 'network_mode']) {
      assert.equal(runner[key], undefined, `Runner ohne ${key}`);
    }
    assert.deepEqual(runner.command, ['javascript'], 'nur der JavaScript-Runner');
    assert.equal(runner.environment.N8N_RUNNERS_TASK_BROKER_URI, 'http://n8n:5679');

    assert.equal(n8n.environment.N8N_RUNNERS_MODE, 'external');
    assert.equal(n8n.environment.N8N_RUNNERS_BROKER_LISTEN_ADDRESS, '0.0.0.0');
    assert.equal(n8n.environment.N8N_RUNNERS_AUTH_TOKEN, runner.environment.N8N_RUNNERS_AUTH_TOKEN);
    assert.equal(n8n.depends_on['n8n-runner'].condition, 'service_started');
    // Der Broker-Port bleibt im Container; veröffentlicht wird nur die UI.
    assert.ok(
      !JSON.stringify(n8n.ports ?? []).includes('5679'),
      'Broker-Port nicht veröffentlicht',
    );
  });
}

test('Produktion: Runner-Token nur als Pflicht-Interpolation, Healthcheck ohne Shell', () => {
  const services = load(APP).services;
  assert.equal(services.n8n.environment.N8N_RUNNERS_AUTH_TOKEN, TOKEN_REQUIRED);
  assert.equal(services['n8n-runner'].environment.N8N_RUNNERS_AUTH_TOKEN, TOKEN_REQUIRED);
  assert.ok(Number.parseInt(String(services['n8n-runner'].mem_limit).replace(/\D/g, ''), 10) > 0);
  const check = services['n8n-runner'].healthcheck.test;
  assert.equal(check[0], 'CMD', 'distroless-Image hat keine Shell');
  assert.equal(check[1], '/usr/local/bin/node');
  assert.match(check.at(-1), /127\.0\.0\.1:5680\/healthz/);
  assert.doesNotMatch(JSON.stringify(check), /N8N_RUNNERS_AUTH_TOKEN/);
});

// ---------------------------------------------------------------------------
// Dynamisch: tatsächliches Compose-Modell
// ---------------------------------------------------------------------------

const composeAvailable =
  spawnSync('docker', ['compose', 'version'], { encoding: 'utf8' }).status === 0;
const requireCompose =
  process.env.TAXTRONIK_REQUIRE_DOCKER_COMPOSE === '1' || process.env.CI === 'true';
const dynamic = {
  skip: composeAvailable || requireCompose ? false : 'docker compose fehlt (in CI Pflicht)',
};

// Wegwerfwerte; jeder Wert ist eindeutig, damit Lecks am Wert erkennbar sind.
const BASE_ENV = {
  POSTGRES_PASSWORD: 'wegwerf-pg-superuser',
  TAXTRONIK_APP_PASSWORD: 'wegwerf-kk-app',
  TAXTRONIK_OWNER_PASSWORD: 'wegwerf-kk-owner',
  TAXTRONIK_DRILL_PASSWORD: 'wegwerf-kk-drill',
  AUTH_SECRET: 'wegwerf-auth-secret',
  SECRET_BOX_KEY: 'wegwerf-box-key',
  NEXTAUTH_TRUST_HOST: 'true',
  TRUST_PROXY_REQUIRED: 'false',
  SMTP_HOST: 'smtp.example.test',
  SMTP_PORT: '587',
  SMTP_FROM: 'noreply@example.test',
  PORTAL_PUBLIC_URL: 'https://portal.example.test',
  PORTAL_AUTH_SECRET: 'wegwerf-portal-auth-secret',
  TAXTRONIK_PORTAL_PASSWORD: 'wegwerf-kk-portal',
  S3_ACCESS_KEY: 'wegwerfak',
  S3_SECRET_KEY: 'wegwerfsk',
  S3_SECRET_KEY_WEB: 'wegwerfsk-web',
  S3_SECRET_KEY_PORTAL: 'wegwerfsk-portal',
  S3_SECRET_KEY_WORKER: 'wegwerfsk-worker',
  S3_SECRET_KEY_INIT: 'wegwerfsk-init',
  REDIS_PASSWORD: 'wegwerf-redis-betrieb',
  REDIS_PASSWORD_WEB: 'wegwerf-redis-web',
  REDIS_PASSWORD_PORTAL: 'wegwerf-redis-portal',
  REDIS_PASSWORD_WORKER: 'wegwerf-redis-worker',
  REDIS_PASSWORD_PORTAL_WORKER: 'wegwerf-redis-portal-worker',
  N8N_ENCRYPTION_KEY: 'wegwerf-n8n-key',
  N8N_RUNNERS_AUTH_TOKEN: 'wegwerf-n8n-runner-token',
  N8N_DB_PASSWORD: 'wegwerf-n8n-db',
};

const withoutRunnerToken = () =>
  Object.fromEntries(Object.entries(BASE_ENV).filter(([key]) => key !== 'N8N_RUNNERS_AUTH_TOKEN'));

function composeConfig(files, values) {
  const dir = mkdtempSync(join(tmpdir(), 'n8n-runner-compose-'));
  const envFile = join(dir, 'test.env');
  writeFileSync(
    envFile,
    Object.entries(values)
      .map(([key, value]) => `${key}=${value}`)
      .join('\n') + '\n',
    { mode: 0o600 },
  );
  const args = ['compose', ...files.flatMap((file) => ['-f', file]), '--env-file', envFile];
  args.push('config', '--format', 'json');
  // Hermetisch: keine geerbten Compose-/Secret-Werte aus der Shell des Testlaufs.
  const env = Object.fromEntries(
    Object.entries(process.env).filter(
      ([key]) => !key.startsWith('COMPOSE_') && !key.startsWith('N8N_') && !(key in BASE_ENV),
    ),
  );
  return spawnSync('docker', args, { encoding: 'utf8', env });
}

test('Produktion: nur n8n und Runner im internen Netz, Token aus der .env', dynamic, () => {
  const result = composeConfig([BASE, APP], BASE_ENV);
  assert.equal(result.status, 0, result.stderr);
  const model = JSON.parse(result.stdout);
  const members = Object.entries(model.services)
    .filter(([, service]) => networkNames(service).includes('n8n-runner'))
    .map(([name]) => name)
    .sort();
  assert.deepEqual(members, ['n8n', 'n8n-runner']);
  assert.deepEqual(networkNames(model.services['n8n-runner']), ['n8n-runner']);
  assert.equal(model.networks['n8n-runner'].internal, true);
  assert.equal(model.services['n8n-runner'].ports, undefined);
  const runnerEnv = model.services['n8n-runner'].environment;
  assert.equal(runnerEnv.N8N_RUNNERS_AUTH_TOKEN, BASE_ENV.N8N_RUNNERS_AUTH_TOKEN);
  assert.equal(
    model.services.n8n.environment.N8N_RUNNERS_AUTH_TOKEN,
    BASE_ENV.N8N_RUNNERS_AUTH_TOKEN,
  );
  // Kein anderes Secret gelangt in den Runner (die Wegwerfwerte sind eindeutig).
  for (const [key, value] of Object.entries(BASE_ENV)) {
    if (key === 'N8N_RUNNERS_AUTH_TOKEN' || !/PASSWORD|SECRET|KEY/.test(key)) continue;
    assert.ok(!JSON.stringify(model.services['n8n-runner']).includes(value), `${key} im Runner`);
  }
});

test('Produktion: fehlendes Runner-Token bricht Compose ab', dynamic, () => {
  const withoutToken = withoutRunnerToken();
  const result = composeConfig([BASE, APP], withoutToken);
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /N8N_RUNNERS_AUTH_TOKEN nicht gesetzt/);
});

test('Entwicklung: Runner startet auch ohne .env-Token mit Dev-Default', dynamic, () => {
  const withoutToken = withoutRunnerToken();
  const result = composeConfig([BASE, DEV], withoutToken);
  assert.equal(result.status, 0, result.stderr);
  const model = JSON.parse(result.stdout);
  assert.equal(
    model.services['n8n-runner'].environment.N8N_RUNNERS_AUTH_TOKEN,
    model.services.n8n.environment.N8N_RUNNERS_AUTH_TOKEN,
  );
  assert.deepEqual(networkNames(model.services['n8n-runner']), ['n8n-runner']);
});
