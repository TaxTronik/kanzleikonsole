// fibu (ADR 0016, F5): Compose-Profil `fibu` (infra/compose/docker-compose.fibu.yml)
// und der Zugang der Konsole (infra/compose/docker-compose.fibu-anbindung.yml).
//
// Sicherheitsregeln, die hier maschinell gelten:
// - Netztrennung: fibu-backend nur fibu-db/fibu-migrate/fibu-api/fibu-worker,
//   fibu-frontend nur fibu-api/app/worker, fibu-egress nur fibu-worker; backend
//   und frontend internal, keine Host-Ports; fibu erreicht weder die
//   Konsole-Datenbank noch Redis, den Object-Store, n8n oder die App.
// - Haertung wie die uebrigen Dienste, Nicht-root fuer alle fibu-Dienste.
// - Images: fibu-db per Digest (wie die Konsole-Datenbank), fibu-api/-worker/
//   -migrate nie implizit gezogen.
// - Geheimnisse nur als Dateien: Datenbankverbindungen und -passwoerter,
//   Dienst-Tokens, oeffentliche Akteursschluessel, Siegel-Schluesselring,
//   TSA-Anker, BillBee- und Shop-Material sowie Token und privater Schluessel
//   der Konsole erreichen die Container als Compose-Secrets (Quelle
//   `environment`, Modus 0400, Eigentuemer = UID des Images); kein Wert steht
//   in einer Container-Umgebung oder im gerenderten Modell. Die Images von
//   fibu brechen ab, wenn ein Geheimnis als Wert in der Umgebung steht
//   (fibu-Repository: packages/db/src/geheimnis.ts, image/migrate-start.sh).
// - Pflichtwerte brechen Compose nur ab, wenn die fibu-Dateien geladen sind.
//   Die Datenbankpasswoerter prueft der Wrapper (scripts/ops/fibu.sh,
//   fibu_export_compose_db; Tests in scripts/tests/ops-fibu.test.sh), weil
//   Compose sie nicht interpolieren darf, ohne den Wert ins Modell zu holen.
//
// Statischer Teil: Rohdateien. Dynamischer Teil: `docker compose config`
// (nur Docker-Client, kein Daemon); fehlt er, lokal uebersprungen, in CI
// (CI=true) oder mit TAXTRONIK_REQUIRE_DOCKER_COMPOSE=1 Pflicht.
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
const TCMS = join(ROOT, 'infra/compose/docker-compose.tcms.yml');
const FIBU = join(ROOT, 'infra/compose/docker-compose.fibu.yml');
const ANBINDUNG = join(ROOT, 'infra/compose/docker-compose.fibu-anbindung.yml');
const FIBU_SERVICES = ['fibu-api', 'fibu-db', 'fibu-migrate', 'fibu-worker'];
const BACKEND = ['fibu-api', 'fibu-db', 'fibu-migrate', 'fibu-worker'];
const FRONTEND = ['app', 'fibu-api', 'worker'];
const EGRESS = ['fibu-worker'];
const KONSOLE_DIENSTE = ['postgres', 'redis', 'seaweedfs', 'clamav', 'n8n', 'migrate'];

const load = (file) => yaml.load(readFileSync(file, 'utf8'));

// Wegwerfwerte; jeder Wert ist eindeutig, damit Lecks am Wert erkennbar sind.
const BASE_ENV = {
  POSTGRES_PASSWORD: 'wegwerf-pg-superuser',
  TAXTRONIK_APP_PASSWORD: 'wegwerf-kk-app',
  TAXTRONIK_OWNER_PASSWORD: 'wegwerf-kk-owner',
  TAXTRONIK_DRILL_PASSWORD: 'wegwerf-kk-drill',
  AUTH_SECRET: 'wegwerf-auth-secret',
  NEXTAUTH_TRUST_HOST: 'true',
  TRUST_PROXY_REQUIRED: 'false',
  SMTP_HOST: 'smtp.example.test',
  SMTP_PORT: '587',
  SMTP_FROM: 'noreply@example.test',
  S3_ACCESS_KEY: 'wegwerfak',
  S3_SECRET_KEY: 'wegwerfsk',
  N8N_ENCRYPTION_KEY: 'wegwerf-n8n-key',
  N8N_RUNNERS_AUTH_TOKEN: 'wegwerf-n8n-runner-token',
  N8N_DB_PASSWORD: 'wegwerf-n8n-db',
};
const SECRET = {
  super: 'wegwerf-fibu-superuser-pw',
  owner: 'wegwerf-fibu-owner-pw',
  app: 'wegwerf-fibu-app-pw',
  tokens: 'wegwerfFibuTokenAlt0123456789abcdefgh,wegwerfFibuTokenNeu0123456789abcdefgh',
  token: 'wegwerfFibuTokenNeu0123456789abcdefgh',
  publicKeys: 'kk-fibu-neu=MCowBQYDK2VwAyEAwegwerfOeffentlichFibu0123456789abcdefA=',
  // Form-Attrappe, zur Laufzeit zusammengesetzt (kein Schluesselliteral fuer den Secret-Scan).
  privateKey: ['MC4CAQAwBQYDK2VwBCIEI', 'wegwerfPrivatFibuSchluessel0123456789abcdef'].join(''),
};
// Was der Wrapper nur fuer den einen Aufruf setzt: mehrzeiliges Material aus
// .taxtronik/fibu-geheim/ und die aus den Passwoertern gebauten Verbindungen.
const DB_URL = {
  FIBU_COMPOSE_DB_SUPERUSER_URL: `postgresql://fibu:${SECRET.super}@fibu-db:5432/fibu`,
  FIBU_COMPOSE_DB_OWNER_URL: `postgresql://fibu_owner:${SECRET.owner}@fibu-db:5432/fibu`,
  FIBU_COMPOSE_DB_APP_URL: `postgresql://fibu_app:${SECRET.app}@fibu-db:5432/fibu`,
};
const MATERIAL = {
  ...DB_URL,
  FIBU_MATERIAL_SIEGEL_SCHLUESSELRING: '{\n  "aktiv": "wegwerf-ring",\n  "schluessel": {}\n}',
  FIBU_MATERIAL_TSA_CA: '-----BEGIN CERTIFICATE-----\nwegwerfTsaCa\n-----END CERTIFICATE-----',
  FIBU_MATERIAL_TSA_KETTE: '',
  FIBU_MATERIAL_BILLBEE_ZUGAENGE: '{"wegwerfBillbee": true}',
  FIBU_MATERIAL_SHOP_CLIENT_CERT: '',
  FIBU_MATERIAL_SHOP_CLIENT_KEY: '',
  FIBU_MATERIAL_SHOP_SERVER_CA: '',
  FIBU_MATERIAL_SHOP_HMAC_KEYS: 'wegwerf-hmac:00ff',
};
const FIBU_ENV = {
  FIBU_DEPLOYMENT: 'managed',
  FIBU_URL: 'http://fibu-api:3300',
  FIBU_SERVICE_TOKEN: SECRET.token,
  FIBU_ACTOR_PRIVATE_KEY: SECRET.privateKey,
  FIBU_ACTOR_KEY_ID: 'kk-fibu-neu',
  FIBU_SERVICE_TOKENS: SECRET.tokens,
  FIBU_ACTOR_PUBLIC_KEYS: SECRET.publicKeys,
  FIBU_DB_SUPERUSER_PASSWORD: SECRET.super,
  FIBU_DB_OWNER_PASSWORD: SECRET.owner,
  FIBU_DB_APP_PASSWORD: SECRET.app,
  FIBU_VERSION: '1.2.3',
  FIBU_API_DIGEST_SUFFIX: `@sha256:${'1'.repeat(64)}`,
  FIBU_WORKER_DIGEST_SUFFIX: `@sha256:${'3'.repeat(64)}`,
  FIBU_MIGRATE_DIGEST_SUFFIX: `@sha256:${'2'.repeat(64)}`,
  FIBU_TSA_URL: 'https://tsa.example.test/tsr',
};
const TCMS_ENV = {
  TCMS_SERVICE_TOKENS: 'wegwerfTcmsToken0123456789abcdefghijkl',
  TCMS_ACTOR_PUBLIC_KEYS: 'kk-tcms=MCowBQYDK2VwAyEAwegwerfOeffentlichTcms0123456789abcdefA=',
  TCMS_CODE_SCHLUESSEL: 'wegwerfTcmsCodeSchluessel0123456789abcdef',
  TCMS_DB_SUPERUSER_PASSWORD: 'wegwerf-tcms-su',
  TCMS_DB_OWNER_PASSWORD: 'wegwerf-tcms-owner',
  TCMS_DB_APP_PASSWORD: 'wegwerf-tcms-app',
  TCMS_VERSION: '1.0.0',
};
const ALLE_GEHEIMNISSE = [
  SECRET.super,
  SECRET.owner,
  SECRET.app,
  SECRET.token,
  SECRET.privateKey,
  'wegwerfFibuTokenAlt0123456789abcdefgh',
  'wegwerfOeffentlichFibu',
  'wegwerfTsaCa',
  'wegwerf-ring',
  'wegwerfBillbee',
  'wegwerf-hmac',
  '@fibu-db:5432',
];
// Dienste aus den fibu-Images und ihre Nutzer (fibu-Dockerfile, Stand F5).
const IMAGE_UID = { 'fibu-migrate': '70', 'fibu-api': '10003', 'fibu-worker': '10002' };
// Wertvariablen, bei denen die Images den Start abbrechen (auch leer).
const WERTVARIABLE =
  /^(DATABASE_URL|FIBU_DB_[A-Z_]*_(URL|PASSWORD)|FIBU_SERVICE_TOKENS|FIBU_ACTOR_PUBLIC_KEYS)$/;

const listMembers = (doc, network) =>
  Object.entries(doc.services)
    .filter(([, service]) => {
      const nets = service.networks ?? [];
      return Array.isArray(nets) ? nets.includes(network) : Object.hasOwn(nets, network);
    })
    .map(([name]) => name)
    .sort();

// ---------------------------------------------------------------------------
// Statisch: Rohdateien
// ---------------------------------------------------------------------------

test('fibu-Dienste, -Netze, -Secrets und -Pflichtwerte stehen nie in den immer geladenen Dateien', () => {
  for (const file of [BASE, APP]) {
    const doc = load(file);
    for (const name of FIBU_SERVICES)
      assert.equal(doc.services[name], undefined, `${file}: ${name}`);
    for (const net of ['fibu-backend', 'fibu-frontend', 'fibu-egress']) {
      assert.equal(doc.networks?.[net], undefined, `${file}: ${net}`);
    }
    const text = readFileSync(file, 'utf8');
    assert.doesNotMatch(text, /\$\{FIBU_[A-Z_]+:\?/, file);
    assert.doesNotMatch(text, /FIBU_/, `${file} kennt keine fibu-Werte`);
  }
});

test('Rohdatei: Netze, Mitgliedschaften und Ausgangsnetz getrennt, keine Ports', () => {
  const doc = load(FIBU);
  assert.equal(doc.networks['fibu-backend'].internal, true);
  assert.equal(doc.networks['fibu-frontend'].internal, true);
  // Ausgang (TSA, BillBee, Shop) braucht ein nicht-internes Netz; nur der Worker haengt darin.
  assert.notEqual(doc.networks['fibu-egress'].internal, true);
  assert.deepEqual(listMembers(doc, 'fibu-backend'), BACKEND);
  assert.deepEqual(listMembers(doc, 'fibu-frontend'), FRONTEND);
  assert.deepEqual(listMembers(doc, 'fibu-egress'), EGRESS);
  for (const name of ['app', 'worker']) {
    assert.ok(Object.hasOwn(doc.services[name].networks, 'default'), `${name} behaelt default`);
  }
  for (const name of FIBU_SERVICES) {
    assert.equal(doc.services[name].ports, undefined, `${name} veroeffentlicht keinen Port`);
    assert.equal(doc.services[name].network_mode, undefined, name);
    assert.equal(doc.services[name].build, undefined, `${name} baut kein Image`);
    assert.equal(doc.services[name].env_file, undefined, `${name} ohne env_file`);
  }
  const anbindung = load(ANBINDUNG);
  assert.deepEqual(Object.keys(anbindung.services).sort(), ['app', 'worker']);
  assert.equal(anbindung.networks, undefined, 'Anbindung definiert keine Netze');
});

test('Rohdatei: Secrets nur mit Quelle environment, nie als Datei-Bind oder Klartext', () => {
  for (const file of [FIBU, ANBINDUNG]) {
    const doc = load(file);
    for (const [name, secret] of Object.entries(doc.secrets)) {
      assert.deepEqual(Object.keys(secret), ['environment'], `${file}: ${name}`);
      assert.match(secret.environment, /^FIBU_[A-Z_]+$/, `${file}: ${name}`);
    }
    for (const [name, service] of Object.entries(doc.services)) {
      for (const ref of service.secrets ?? []) {
        assert.equal(typeof ref, 'object', `${name}: Secret mit uid/gid/mode`);
        // 0o400: eindeutig in YAML 1.2 (js-yaml) und in Compose; `0400` laese
        // js-yaml dezimal.
        assert.equal(ref.mode, 0o400, `${name}: ${ref.source} Modus 0o400`);
      }
    }
  }
  // Material-Variablen nur als Secret-Quelle bzw. im :+-Test, nie als Wert in environment.
  const text = readFileSync(FIBU, 'utf8');
  const zeilen = text.split('\n').filter((z) => !z.trim().startsWith('#'));
  for (const zeile of zeilen.filter((z) => /FIBU_MATERIAL_/.test(z))) {
    assert.match(
      zeile,
      /environment: FIBU_MATERIAL_|\$\{FIBU_MATERIAL_[A-Z_]+:\+\/run\/secrets\//,
      zeile,
    );
  }
  // Datenbankwerte werden nie interpoliert (das holte den Wert ins Modell und
  // in die Container-Umgebung); Passwoerter und Verbindungen nur als Quelle.
  for (const zeile of zeilen.filter((z) => /FIBU_DB_|FIBU_COMPOSE_|postgres(ql)?:\/\//.test(z))) {
    assert.match(
      zeile,
      /^\s+environment: FIBU_(DB_[A-Z]+_PASSWORD|COMPOSE_DB_[A-Z]+_URL)$|^\s+FIBU_DB_[A-Z_]+_DATEI: \/run\/secrets\/fibu_db_[a-z_]+$|^\s+mem_limit: \$\{FIBU_DB_MEM_LIMIT|^\s+- (shared_buffers|max_connections)=\$\{FIBU_DB_/,
      zeile,
    );
  }
  assert.doesNotMatch(text, /\$\{(FIBU_DB_[A-Z_]*_(PASSWORD|URL)|FIBU_COMPOSE_)/);
});

// ---------------------------------------------------------------------------
// Dynamisch: tatsaechliches Compose-Modell
// ---------------------------------------------------------------------------

const composeAvailable =
  spawnSync('docker', ['compose', 'version'], { encoding: 'utf8' }).status === 0;
const requireCompose =
  process.env.TAXTRONIK_REQUIRE_DOCKER_COMPOSE === '1' || process.env.CI === 'true';
const dynamic = {
  skip: composeAvailable || requireCompose ? false : 'docker compose fehlt (in CI Pflicht)',
};

function envFile(values) {
  const dir = mkdtempSync(join(tmpdir(), 'fibu-compose-'));
  const file = join(dir, 'test.env');
  writeFileSync(
    file,
    Object.entries(values)
      .map(([key, value]) => `${key}=${value}`)
      .join('\n') + '\n',
    { mode: 0o600 },
  );
  return file;
}

// Material geht wie im Wrapper ueber die Prozessumgebung (mehrzeilig), nie in die .env.
function composeConfig(files, values, { profiles = ['fibu'], material = MATERIAL } = {}) {
  const args = ['compose', ...files.flatMap((file) => ['-f', file]), '--env-file', envFile(values)];
  for (const profile of profiles) args.push('--profile', profile);
  args.push('config', '--format', 'json');
  const env = Object.fromEntries(
    Object.entries(process.env).filter(
      ([key]) =>
        !key.startsWith('FIBU_') &&
        !key.startsWith('TCMS_') &&
        !key.startsWith('COMPOSE_') &&
        !(key in BASE_ENV),
    ),
  );
  return spawnSync('docker', args, { encoding: 'utf8', env: { ...env, ...material } });
}

function managedModel(values = { ...BASE_ENV, ...FIBU_ENV }, files = [BASE, APP, ANBINDUNG, FIBU]) {
  const result = composeConfig(files, values);
  assert.equal(result.status, 0, result.stderr);
  return { model: JSON.parse(result.stdout), text: result.stdout };
}

const networksOf = (service) => Object.keys(service.networks ?? { default: null }).sort();
const membersOf = (model, network) =>
  Object.entries(model.services)
    .filter(([, service]) => networksOf(service).includes(network))
    .map(([name]) => name)
    .sort();

test('ohne fibu-Dateien: keine fibu-Dienste, keine fibu-Werte, keine Pflichtwerte', dynamic, () => {
  const result = composeConfig([BASE, APP], BASE_ENV, { profiles: [], material: {} });
  assert.equal(result.status, 0, result.stderr);
  const model = JSON.parse(result.stdout);
  for (const name of FIBU_SERVICES) assert.equal(model.services[name], undefined, name);
  for (const name of ['app', 'worker']) {
    assert.deepEqual(networksOf(model.services[name]), ['default'], name);
    assert.ok(
      !Object.keys(model.services[name].environment ?? {}).some((key) => key.startsWith('FIBU_')),
      name,
    );
    assert.equal(model.services[name].secrets, undefined, name);
  }
});

test('extern: nur der Zugang der Konsole, keine fibu-Dienste und -Netze', dynamic, () => {
  const values = {
    ...BASE_ENV,
    FIBU_DEPLOYMENT: 'external',
    FIBU_URL: 'https://fibu.example.test',
    FIBU_SERVICE_TOKEN: SECRET.token,
    FIBU_ACTOR_PRIVATE_KEY: SECRET.privateKey,
    FIBU_ACTOR_KEY_ID: 'kk-fibu-neu',
  };
  const result = composeConfig([BASE, APP, ANBINDUNG], values, { profiles: [], material: {} });
  assert.equal(result.status, 0, result.stderr);
  const model = JSON.parse(result.stdout);
  for (const name of FIBU_SERVICES) assert.equal(model.services[name], undefined, name);
  for (const name of ['app', 'worker']) {
    assert.deepEqual(networksOf(model.services[name]), ['default'], name);
    assert.equal(model.services[name].environment.FIBU_URL, 'https://fibu.example.test');
  }
  for (const secret of ALLE_GEHEIMNISSE)
    assert.ok(!result.stdout.includes(secret), 'kein Wert im Modell');
});

test(
  'verwaltet: Netztrennung, nur der Worker hat Ausgang, Konsole-Dienste ohne fibu-Netz',
  dynamic,
  () => {
    const { model } = managedModel();
    assert.deepEqual(membersOf(model, 'fibu-backend'), BACKEND);
    assert.deepEqual(membersOf(model, 'fibu-frontend'), FRONTEND);
    assert.deepEqual(membersOf(model, 'fibu-egress'), EGRESS);
    assert.deepEqual(networksOf(model.services['fibu-db']), ['fibu-backend']);
    assert.deepEqual(networksOf(model.services['fibu-migrate']), ['fibu-backend']);
    assert.deepEqual(networksOf(model.services['fibu-api']), ['fibu-backend', 'fibu-frontend']);
    assert.deepEqual(networksOf(model.services['fibu-worker']), ['fibu-backend', 'fibu-egress']);
    for (const name of FIBU_SERVICES) {
      assert.ok(
        !networksOf(model.services[name]).includes('default'),
        `${name} nicht im Konsole-Netz`,
      );
      assert.equal(model.services[name].ports, undefined, `${name} ohne Host-Port`);
    }
    for (const name of ['app', 'worker']) {
      assert.deepEqual(networksOf(model.services[name]), ['default', 'fibu-frontend'], name);
    }
    for (const name of KONSOLE_DIENSTE) {
      assert.ok(!networksOf(model.services[name]).some((n) => n.startsWith('fibu-')), name);
    }
    assert.equal(model.networks['fibu-backend'].internal, true);
    assert.equal(model.networks['fibu-frontend'].internal, true);
    assert.notEqual(model.networks['fibu-egress'].internal, true);
    assert.equal(model.networks['fibu-backend'].name, 'taxtronik-fibu-backend');
    assert.equal(model.networks['fibu-frontend'].name, 'taxtronik-fibu-frontend');
    assert.equal(model.networks['fibu-egress'].name, 'taxtronik-fibu-egress');
  },
);

test('verwaltet zusammen mit dem Tax-CMS: Netze bleiben je Dienst getrennt', dynamic, () => {
  const values = { ...BASE_ENV, ...FIBU_ENV, ...TCMS_ENV, TCMS_DEPLOYMENT: 'managed' };
  const result = composeConfig([BASE, APP, TCMS, ANBINDUNG, FIBU], values, {
    profiles: ['tcms', 'fibu'],
  });
  assert.equal(result.status, 0, result.stderr);
  const model = JSON.parse(result.stdout);
  for (const name of ['app', 'worker']) {
    assert.deepEqual(networksOf(model.services[name]), [
      'default',
      'fibu-frontend',
      'tcms-frontend',
    ]);
  }
  assert.deepEqual(networksOf(model.services['tcms-api']), ['tcms-backend', 'tcms-frontend']);
  for (const name of FIBU_SERVICES) {
    assert.ok(!networksOf(model.services[name]).some((n) => n.startsWith('tcms-')), name);
  }
});

test('verwaltet: Haertung, Nicht-root, Healthchecks und Startreihenfolge', dynamic, () => {
  const { model } = managedModel();
  for (const name of FIBU_SERVICES) {
    const service = model.services[name];
    assert.deepEqual(service.profiles, ['fibu'], name);
    assert.equal(service.read_only, true, `${name} read_only`);
    assert.deepEqual(service.cap_drop, ['ALL'], `${name} cap_drop`);
    assert.equal(service.cap_add, undefined, `${name} ohne cap_add`);
    assert.deepEqual(service.security_opt, ['no-new-privileges:true'], name);
    assert.equal(service.logging?.driver, 'json-file', name);
    assert.equal(service.logging?.options?.['max-size'], '10m', name);
    assert.ok(Number(service.mem_limit) > 0, `${name} mem_limit`);
    assert.ok(
      (service.tmpfs ?? []).some((entry) => entry.startsWith('/tmp:')),
      `${name} tmpfs`,
    );
    assert.equal(service.privileged, undefined, name);
  }
  assert.equal(model.services['fibu-db'].user, '70:70');
  assert.equal(model.services['fibu-migrate'].user, '70:70');
  // UIDs der Images (fibu-Dockerfile, Stand F5: USER der Ziele api, worker, migrate).
  for (const [name, uid] of Object.entries(IMAGE_UID)) {
    assert.equal(model.services[name].user, `${uid}:${uid}`, name);
  }
  assert.ok(
    (model.services['fibu-migrate'].tmpfs ?? []).some((e) => e.startsWith('/var/lib/postgresql:')),
    'fibu-migrate tmpfs /var/lib/postgresql',
  );
  // Gleicher Digest wie die Konsole-Datenbank.
  assert.equal(model.services['fibu-db'].image, model.services.postgres.image);
  assert.match(model.services['fibu-db'].image, /^postgres:18-alpine3\.23@sha256:[0-9a-f]{64}$/);
  assert.deepEqual(model.services['fibu-db'].healthcheck.test, [
    'CMD-SHELL',
    'pg_isready -U fibu -d fibu',
  ]);
  // fibu-api: Healthcheck wie im Image (HEALTHCHECK --interval=15s --timeout=5s
  // --start-period=20s --retries=5 CMD ["node","/app/healthcheck.mjs"]).
  // fibu-worker hat keinen Port und keinen Healthcheck (HEALTHCHECK NONE); die
  // CLI prueft den Laufzustand.
  assert.deepEqual(model.services['fibu-api'].healthcheck, {
    test: ['CMD', 'node', '/app/healthcheck.mjs'],
    interval: '15s',
    timeout: '5s',
    start_period: '20s',
    retries: 5,
  });
  assert.equal(model.services['fibu-worker'].healthcheck, undefined);
  assert.equal(model.services['fibu-worker'].stop_signal, 'SIGTERM');
  assert.ok(model.services['fibu-worker'].stop_grace_period, 'fibu-worker stop_grace_period');
  assert.equal(model.services['fibu-worker'].restart, 'unless-stopped');
  for (const [name, service] of Object.entries(model.services)) {
    for (const bedingung of Object.values(service.depends_on ?? {})) {
      assert.ok(
        !Object.hasOwn(service.depends_on, 'fibu-worker'),
        `${name} wartet nie auf fibu-worker`,
      );
      assert.ok(bedingung.condition, name);
    }
  }
  for (const name of ['fibu-api', 'fibu-worker']) {
    assert.equal(model.services[name].depends_on['fibu-db'].condition, 'service_healthy');
    assert.equal(
      model.services[name].depends_on['fibu-migrate'].condition,
      'service_completed_successfully',
    );
  }
  assert.equal(model.services['fibu-migrate'].restart, 'no');
  assert.equal(model.services['fibu-migrate'].depends_on['fibu-db'].condition, 'service_healthy');
  for (const name of ['fibu-migrate', 'fibu-api', 'fibu-worker']) {
    assert.equal(model.services[name].pull_policy, 'never', `${name} wird nie implizit gezogen`);
  }
  assert.equal(
    model.services['fibu-api'].image,
    `taxtronik/fibu-api:1.2.3@sha256:${'1'.repeat(64)}`,
  );
  assert.equal(
    model.services['fibu-worker'].image,
    `taxtronik/fibu-worker:1.2.3@sha256:${'3'.repeat(64)}`,
  );
  assert.equal(
    model.services['fibu-migrate'].image,
    `taxtronik/fibu-migrate:1.2.3@sha256:${'2'.repeat(64)}`,
  );
  const command = model.services['fibu-db'].command.join(' ');
  assert.match(command, /log_min_error_statement=panic/);
  assert.match(command, /log_error_verbosity=terse/);
});

test('verwaltet: Geheimnisse nur als Dateien, je Dienst nur die eigenen', dynamic, () => {
  const { model, text } = managedModel();
  const env = (name) => model.services[name].environment ?? {};
  const values = (name) => Object.values(env(name)).join('\n');
  const secretsOf = (name) =>
    Object.fromEntries((model.services[name].secrets ?? []).map((s) => [s.source, s]));

  // Kein Material, keine Verbindung, kein Passwort und kein Token/Schluessel
  // steht irgendwo im gerenderten Modell.
  for (const secret of [
    SECRET.super,
    SECRET.owner,
    SECRET.app,
    SECRET.token,
    SECRET.privateKey,
    '@fibu-db:5432',
    'wegwerfFibuTokenAlt',
    'wegwerfOeffentlichFibu',
    'wegwerfTsaCa',
    'wegwerf-ring',
    'wegwerfBillbee',
    'wegwerf-hmac',
  ]) {
    assert.ok(!text.includes(secret), `Modell ohne Klartext (${secret.slice(0, 12)}...)`);
  }

  // fibu-db: Superuser-Passwort nur als Datei.
  assert.deepEqual(Object.keys(env('fibu-db')).sort(), [
    'POSTGRES_DB',
    'POSTGRES_PASSWORD_FILE',
    'POSTGRES_USER',
  ]);
  assert.deepEqual(Object.keys(secretsOf('fibu-db')), ['fibu_db_superuser_passwort']);
  assert.equal(secretsOf('fibu-db').fibu_db_superuser_passwort.uid, '70');
  assert.ok(!values('fibu-db').includes(SECRET.super));

  // fibu-migrate: genau die Dateivariablen von migrate-start.sh, je ein Secret.
  assert.deepEqual(env('fibu-migrate'), {
    FIBU_DB_APP_PASSWORD_DATEI: '/run/secrets/fibu_db_app_passwort',
    FIBU_DB_OWNER_PASSWORD_DATEI: '/run/secrets/fibu_db_owner_passwort',
    FIBU_DB_OWNER_URL_DATEI: '/run/secrets/fibu_db_owner_url',
    FIBU_DB_SUPERUSER_URL_DATEI: '/run/secrets/fibu_db_superuser_url',
  });
  assert.deepEqual(Object.keys(secretsOf('fibu-migrate')).sort(), [
    'fibu_db_app_passwort',
    'fibu_db_owner_passwort',
    'fibu_db_owner_url',
    'fibu_db_superuser_url',
  ]);
  // Quellen: Passwoerter aus der .env, Verbindungen nur vom Wrapper.
  assert.equal(model.secrets.fibu_db_owner_passwort.environment, 'FIBU_DB_OWNER_PASSWORD');
  assert.equal(model.secrets.fibu_db_app_passwort.environment, 'FIBU_DB_APP_PASSWORD');
  assert.equal(model.secrets.fibu_db_superuser_url.environment, 'FIBU_COMPOSE_DB_SUPERUSER_URL');
  assert.equal(model.secrets.fibu_db_owner_url.environment, 'FIBU_COMPOSE_DB_OWNER_URL');
  assert.equal(model.secrets.fibu_db_app_url.environment, 'FIBU_COMPOSE_DB_APP_URL');

  // fibu-api: Laufzeitrolle, Token-Liste und oeffentliche Schluessel als Dateien.
  assert.deepEqual(Object.keys(env('fibu-api')).sort(), [
    'DATABASE_URL_DATEI',
    'FIBU_ACTOR_PUBLIC_KEYS_DATEI',
    'FIBU_LOG_LEVEL',
    'FIBU_SERVICE_TOKENS_DATEI',
    'HOST',
    'NODE_ENV',
    'PORT',
  ]);
  assert.equal(env('fibu-api').DATABASE_URL_DATEI, '/run/secrets/fibu_db_app_url');
  assert.deepEqual(Object.keys(secretsOf('fibu-api')).sort(), [
    'fibu_akteur_schluessel',
    'fibu_db_app_url',
    'fibu_dienst_tokens',
  ]);
  for (const s of Object.values(secretsOf('fibu-api'))) {
    assert.equal(s.uid, '10003');
    assert.equal(s.gid, '10003');
  }
  // Die API bricht ab, wenn die alten Wertvariablen in ihrer Umgebung stehen.
  for (const key of ['FIBU_SERVICE_TOKENS', 'FIBU_ACTOR_PUBLIC_KEYS']) {
    assert.equal(env('fibu-api')[key], undefined, `fibu-api ohne ${key}`);
  }
  for (const secret of [SECRET.super, SECRET.owner]) {
    assert.ok(!values('fibu-api').includes(secret), 'fibu-api ohne Superuser/Owner');
  }

  // fibu-worker: genau die Variablen aus apps/worker/src/konfiguration.ts
  // (Stand F5); Verbindung, Siegel/TSA/Quellen nur als Dateipfade.
  // FIBU_OPENSSL setzt das Image (/usr/bin/openssl), NODE_ENV ebenso.
  const worker = env('fibu-worker');
  assert.deepEqual(Object.keys(worker).sort(), [
    'DATABASE_URL_DATEI',
    'FIBU_ABHOLUNG_AUFBEWAHRUNG_TAGE',
    'FIBU_BILLBEE_ZUGAENGE_DATEI',
    'FIBU_PRUEFUNG_HOECHSTBESTAND',
    'FIBU_SHOP_FEED_CLIENT_CERT_FILE',
    'FIBU_SHOP_FEED_CLIENT_KEY_FILE',
    'FIBU_SHOP_FEED_HMAC_KEYS_FILE',
    'FIBU_SHOP_FEED_MAX_DOCUMENT_BYTES',
    'FIBU_SHOP_FEED_MAX_PAGES',
    'FIBU_SHOP_FEED_MAX_PAGE_BYTES',
    'FIBU_SHOP_FEED_SERVER_CA_FILE',
    'FIBU_SHOP_FEED_TIMEOUT_MS',
    'FIBU_SHOP_FEED_URL',
    'FIBU_SIEGEL_SCHLUESSELRING',
    'FIBU_TSA_CA_DATEI',
    'FIBU_TSA_KETTE_DATEI',
    'FIBU_TSA_URL',
    'FIBU_TSA_ZEITLIMIT_MS',
    'FIBU_WORKER_ANZAHL',
    'FIBU_WORKER_ID',
    'FIBU_WORKER_INTERVALL_MS',
  ]);
  assert.equal(worker.DATABASE_URL_DATEI, '/run/secrets/fibu_db_app_url');
  // Ohne Angabe gilt der Standard des Workers (leer = Standard).
  for (const key of ['FIBU_WORKER_ID', 'FIBU_WORKER_INTERVALL_MS', 'FIBU_TSA_ZEITLIMIT_MS']) {
    assert.equal(worker[key], '', key);
  }
  assert.equal(worker.FIBU_SIEGEL_SCHLUESSELRING, '/run/secrets/fibu_siegel_schluesselring');
  assert.equal(worker.FIBU_TSA_CA_DATEI, '/run/secrets/fibu_tsa_ca');
  assert.equal(worker.FIBU_TSA_URL, 'https://tsa.example.test/tsr');
  // Leeres Material: Pfad leer (Compose legt dann keine Datei an).
  assert.equal(worker.FIBU_TSA_KETTE_DATEI, '');
  assert.equal(worker.FIBU_SHOP_FEED_CLIENT_CERT_FILE, '');
  // Hinterlegtes Material: Pfad gesetzt.
  assert.equal(worker.FIBU_BILLBEE_ZUGAENGE_DATEI, '/run/secrets/fibu_billbee_zugaenge');
  assert.equal(worker.FIBU_SHOP_FEED_HMAC_KEYS_FILE, '/run/secrets/fibu_shop_hmac_keys');
  for (const s of Object.values(secretsOf('fibu-worker'))) {
    assert.equal(s.uid, '10002');
    assert.equal(s.gid, '10002');
    assert.ok(s.target.startsWith('/run/secrets/fibu_'), s.target);
  }
  assert.ok(!Object.hasOwn(secretsOf('fibu-worker'), 'fibu_dienst_tokens'));
  assert.ok(
    !values('fibu-worker').includes(SECRET.super) && !values('fibu-worker').includes(SECRET.owner),
  );

  // Konsole: genau ein Token und der eigene private Schluessel als Datei (node = 1000).
  for (const name of ['app', 'worker']) {
    assert.equal(env(name).FIBU_URL, 'http://fibu-api:3300', name);
    assert.equal(env(name).FIBU_SERVICE_TOKEN_FILE, '/run/secrets/fibu_konsole_dienst_token');
    assert.equal(
      env(name).FIBU_ACTOR_PRIVATE_KEY_FILE,
      '/run/secrets/fibu_konsole_akteur_schluessel',
    );
    assert.equal(env(name).FIBU_SERVICE_TOKEN, undefined, `${name} ohne Token als Wert`);
    assert.equal(env(name).FIBU_ACTOR_PRIVATE_KEY, undefined, `${name} ohne Schluessel als Wert`);
    const own = secretsOf(name);
    assert.deepEqual(Object.keys(own).sort(), [
      'fibu_konsole_akteur_schluessel',
      'fibu_konsole_dienst_token',
    ]);
    for (const s of Object.values(own)) assert.equal(s.uid, '1000');
    for (const secret of [SECRET.super, SECRET.owner, SECRET.app]) {
      assert.ok(!values(name).includes(secret), `${name} ohne fibu-Datenbankzugang`);
    }
  }
  // Jede Secret-Datei ist nur fuer ihren Eigentuemer lesbar.
  for (const [name, service] of Object.entries(model.services)) {
    for (const s of service.secrets ?? []) assert.equal(s.mode, '0400', `${name}: ${s.source}`);
  }
  // Quellen der Secrets: Token-Liste nur fuer fibu-api, Einzeltoken nur fuer die Konsole.
  assert.equal(model.secrets.fibu_dienst_tokens.environment, 'FIBU_SERVICE_TOKENS');
  assert.equal(model.secrets.fibu_konsole_dienst_token.environment, 'FIBU_SERVICE_TOKEN');
  assert.equal(model.secrets.fibu_konsole_akteur_schluessel.environment, 'FIBU_ACTOR_PRIVATE_KEY');
  for (const name of KONSOLE_DIENSTE) {
    assert.equal(model.services[name].secrets, undefined, `${name} ohne fibu-Secrets`);
  }
  // Superuser-Zugang nur fuer fibu-db (Passwort) und fibu-migrate (Verbindung).
  for (const [name, service] of Object.entries(model.services)) {
    const quellen = (service.secrets ?? []).map((s) => s.source);
    if (name !== 'fibu-db') assert.ok(!quellen.includes('fibu_db_superuser_passwort'), name);
    if (name !== 'fibu-migrate') {
      for (const quelle of ['fibu_db_superuser_url', 'fibu_db_owner_url', 'fibu_db_owner_passwort'])
        assert.ok(!quellen.includes(quelle), `${name} ohne ${quelle}`);
    }
  }
});

test(
  'verwaltet: Datenbank und Dienstgeheimnisse nie in environment, jede *_DATEI auf ein eigenes Secret mit der UID des Images',
  dynamic,
  () => {
    const { model } = managedModel();
    for (const [name, uid] of Object.entries(IMAGE_UID)) {
      const service = model.services[name];
      const env = service.environment ?? {};
      const secrets = Object.fromEntries((service.secrets ?? []).map((s) => [s.source, s]));
      for (const [key, value] of Object.entries(env)) {
        // Die Images brechen bei diesen Namen ab, auch wenn der Wert leer ist.
        assert.doesNotMatch(key, WERTVARIABLE, `${name}: ${key} als Wert in environment`);
        assert.ok(!/postgres(ql)?:\/\//.test(value), `${name}: ${key} enthaelt eine Verbindung`);
        for (const secret of [SECRET.super, SECRET.owner, SECRET.app, SECRET.token]) {
          assert.ok(!value.includes(secret), `${name}: ${key} enthaelt einen Geheimwert`);
        }
        if (!key.endsWith('_DATEI') || value === '') continue;
        const ziel = /^\/run\/secrets\/([a-z_]+)$/.exec(value);
        assert.ok(ziel, `${name}: ${key} zeigt nicht nach /run/secrets`);
        const secret = secrets[ziel[1]];
        assert.ok(secret, `${name}: ${key} ohne Secret ${ziel[1]}`);
        assert.equal(secret.target, value, `${name}: ${key}`);
        assert.equal(secret.uid, uid, `${name}: ${ziel[1]} uid`);
        assert.equal(secret.gid, uid, `${name}: ${ziel[1]} gid`);
        assert.equal(secret.mode, '0400', `${name}: ${ziel[1]} mode`);
      }
      // Jedes Secret des Dienstes gehoert dem Nutzer des Images.
      for (const secret of Object.values(secrets)) {
        assert.equal(secret.uid, uid, `${name}: ${secret.source}`);
      }
    }
    // Pflicht: die Datenbank-Dateivariablen je Dienst.
    const dateien = (name) =>
      Object.keys(model.services[name].environment).filter((k) => k.endsWith('_DATEI'));
    assert.deepEqual(dateien('fibu-migrate').sort(), [
      'FIBU_DB_APP_PASSWORD_DATEI',
      'FIBU_DB_OWNER_PASSWORD_DATEI',
      'FIBU_DB_OWNER_URL_DATEI',
      'FIBU_DB_SUPERUSER_URL_DATEI',
    ]);
    assert.ok(dateien('fibu-api').includes('DATABASE_URL_DATEI'));
    assert.ok(dateien('fibu-worker').includes('DATABASE_URL_DATEI'));
  },
);

test(
  'Datenbankzugang: Compose interpoliert keinen Wert; ohne Wrapper entstehen nur leere Quellen, kein Wert im Modell',
  dynamic,
  () => {
    // Ohne FIBU_DB_*_PASSWORD und ohne die Verbindungen des Wrappers rendert
    // Compose dasselbe Modell (nur Pfade). Das Gate fuer fehlende oder
    // ungueltige Passwoerter ist fibu_export_compose_db (ops-fibu.test.sh);
    // ohne Datei starten die Images ohnehin nicht.
    const values = { ...BASE_ENV, ...FIBU_ENV };
    for (const key of [
      'FIBU_DB_SUPERUSER_PASSWORD',
      'FIBU_DB_OWNER_PASSWORD',
      'FIBU_DB_APP_PASSWORD',
    ])
      delete values[key];
    const material = Object.fromEntries(
      Object.entries(MATERIAL).filter(([key]) => !key.startsWith('FIBU_COMPOSE_')),
    );
    const ohne = composeConfig([BASE, APP, ANBINDUNG, FIBU], values, { material });
    assert.equal(ohne.status, 0, ohne.stderr);
    const mit = managedModel();
    const modell = JSON.parse(ohne.stdout);
    for (const name of Object.keys(IMAGE_UID)) {
      assert.deepEqual(
        modell.services[name].environment,
        mit.model.services[name].environment,
        name,
      );
    }
    assert.ok(!ohne.stdout.includes('@fibu-db:5432'), 'keine fibu-Verbindung im Modell');
  },
);

// Die Datenbankpasswoerter stehen nicht mehr in dieser Liste: Compose
// interpoliert sie nicht (Test oben), der Wrapper bricht ab
// (ops-fibu.test.sh, test_compose_refuses_missing_db_passwords).
test('Pflichtwerte brechen nur ab, wenn die fibu-Dateien geladen sind', dynamic, () => {
  for (const key of ['FIBU_VERSION', 'FIBU_TSA_URL', 'FIBU_URL', 'FIBU_ACTOR_KEY_ID']) {
    const values = { ...BASE_ENV, ...FIBU_ENV };
    delete values[key];
    const managed = composeConfig([BASE, APP, ANBINDUNG, FIBU], values);
    assert.notEqual(managed.status, 0, `${key} fehlt, Compose muss abbrechen`);
    assert.match(managed.stderr, new RegExp(`${key} fehlt - \\./taxtronik fibu`), key);
    const off = composeConfig([BASE, APP], values, { profiles: [], material: {} });
    assert.equal(off.status, 0, `${key}: ohne fibu-Dateien kein Abbruch\n${off.stderr}`);
  }
});
