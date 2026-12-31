// fibu (ADR 0016, F5): Compose-Profil `fibu` (infra/compose/docker-compose.fibu.yml)
// und der Zugang der Konsole (infra/compose/docker-compose.fibu-anbindung.yml).
//
// Sicherheitsregeln, die hier maschinell gelten:
// - Netztrennung: fibu-backend nur fibu-db/fibu-migrate/fibu-api/fibu-worker,
//   fibu-frontend nur fibu-api/app/worker, fibu-portal nur fibu-api/portal, fibu-egress nur fibu-worker; backend
//   und frontend internal, keine Host-Ports; fibu erreicht weder die
//   Konsole-Datenbank noch Redis, den Object-Store, n8n oder die App.
// - Haertung wie die uebrigen Dienste, Nicht-root fuer alle fibu-Dienste.
// - Images: fibu-db per Digest (wie die Konsole-Datenbank), fibu-api/-worker/
//   -migrate nie implizit gezogen.
// - Geheimnisse nur als Dateien: Datenbankverbindungen und -passwoerter,
//   Dienst-Tokens, oeffentliche Akteursschluessel, Siegel-Schluesselring,
//   BillBee- und Shop-Material sowie Token und privater Schluessel
//   der Konsole erreichen die Container als Compose-Secrets mit Quelle `file`
//   (Laufzeitdateien unter .taxtronik/fibu-laufzeit/, je Dienst eigene Dateien
//   <dienst>.<inhalt>, Konsole konsole.*, Mandantenportal portal.*). Secrets mit Quelle `environment`
//   kopiert Compose in den Container und verweigert das bei read_only; darum
//   gibt es keine, und read_only bleibt an allen Diensten. Kein Wert steht in
//   einer Container-Umgebung oder im gerenderten Modell, auch nicht, wenn er
//   in .env oder Prozessumgebung stuende. Die Images von fibu brechen ab, wenn
//   ein Geheimnis als Wert in der Umgebung steht (fibu-Repository:
//   packages/db/src/geheimnis.ts, image/migrate-start.sh).
// - Eigentuemer (UID des Dienstes) und Modus 0400 der Dateien setzt die
//   Operator-CLI; Compose wertet uid/gid/mode ausserhalb von Swarm nicht aus
//   (scripts/tests/ops-fibu.test.sh prueft Dateien, UIDs und Abgleich).
// - Pflichtwerte brechen Compose nur ab, wenn die fibu-Dateien geladen sind.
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
// fibu-migrate hat sein eigenes Profil; die Operator-CLI nennt ihn beim Namen.
const FIBU_PROFILE = ['fibu', 'fibu-migrate'];
const BACKEND = ['fibu-api', 'fibu-db', 'fibu-migrate', 'fibu-worker'];
const FRONTEND = ['app', 'fibu-api', 'worker'];
const PORTAL = ['fibu-api', 'portal'];
const EGRESS = ['fibu-worker'];
const KONSOLE_DIENSTE = [
  'postgres',
  'redis',
  'redis-portal',
  'seaweedfs',
  'clamav',
  'n8n',
  'migrate',
];

const load = (file) => yaml.load(readFileSync(file, 'utf8'));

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
const SECRET = {
  super: 'wegwerf-fibu-superuser-pw',
  owner: 'wegwerf-fibu-owner-pw',
  app: 'wegwerf-fibu-app-pw',
  tokens:
    'kanzlei:wegwerfFibuTokenNeu0123456789abcdefgh,portal:wegwerfFibuTokenPortal0123456789abcde',
  token: 'wegwerfFibuTokenNeu0123456789abcdefgh',
  portalToken: 'wegwerfFibuTokenPortal0123456789abcde',
  publicKeys:
    'kanzlei:kk-fibu-neu:KANZLEI+PRUEFER+SYSTEM=MCowBQYDK2VwAyEAwegwerfOeffentlichFibu0123456789abcdefA=',
  // Form-Attrappe, zur Laufzeit zusammengesetzt (kein Schluesselliteral fuer den Secret-Scan).
  privateKey: ['MC4CAQAwBQYDK2VwBCIEI', 'wegwerfPrivatFibuSchluessel0123456789abcdef'].join(''),
  portalPrivateKey: ['MC4CAQAwBQYDK2VwBCIEI', 'wegwerfPortalFibuSchluessel0123456789abcde'].join(
    '',
  ),
};
// Was der Wrapper fuer den einen Aufruf setzt: nur die Merker fuer
// optionales Material (keine Werte).
const MERKER = {
  FIBU_MIT_BILLBEE_ZUGAENGE: '1',
  FIBU_MIT_SHOP_HMAC_KEYS: '1',
  FIBU_MIT_BEDROCK_ZUGANG: '1',
  // Wirksamer Schalter des KI-Lesedienstes (fibu_lesedienst_setzen).
  FIBU_LESEDIENST_STAND: 'an',
};
// Geheimnisse, wie sie in einer .env (Altstand) oder Prozessumgebung stehen
// koennten: Sie duerfen das Modell nie erreichen.
const LEAK_ENV = {
  FIBU_SERVICE_TOKEN: SECRET.token,
  FIBU_ACTOR_PRIVATE_KEY: SECRET.privateKey,
  FIBU_PORTAL_SERVICE_TOKEN: SECRET.portalToken,
  FIBU_PORTAL_ACTOR_PRIVATE_KEY: SECRET.portalPrivateKey,
  FIBU_SERVICE_TOKENS: SECRET.tokens,
  FIBU_ACTOR_PUBLIC_KEYS: SECRET.publicKeys,
  FIBU_DB_SUPERUSER_PASSWORD: SECRET.super,
  FIBU_DB_OWNER_PASSWORD: SECRET.owner,
  FIBU_DB_APP_PASSWORD: SECRET.app,
  // Einzeilig: Eine .env kann keine mehrzeiligen Werte tragen.
  FIBU_MATERIAL_SIEGEL_SCHLUESSELRING: '{"aktiv": "wegwerf-ring"}',
  FIBU_MATERIAL_BILLBEE_ZUGAENGE: '{"wegwerfBillbee": true}',
  FIBU_MATERIAL_SHOP_HMAC_KEYS: 'wegwerf-hmac:00ff',
  FIBU_MATERIAL_BEDROCK_ZUGANG: 'aws_secret_access_key = wegwerfBedrockGeheim',
};
// .env eines verwalteten fibu: keine Geheimnisse (die liegen in der Ablage).
const FIBU_ENV = {
  FIBU_DEPLOYMENT: 'managed',
  FIBU_URL: 'http://fibu-api:3300',
  FIBU_ACTOR_KEY_ID: 'kk-fibu-neu',
  FIBU_PORTAL_ACTOR_KEY_ID: 'kk-portal-neu',
  FIBU_VERSION: '1.2.3',
  FIBU_API_DIGEST_SUFFIX: `@sha256:${'1'.repeat(64)}`,
  FIBU_WORKER_DIGEST_SUFFIX: `@sha256:${'3'.repeat(64)}`,
  FIBU_MIGRATE_DIGEST_SUFFIX: `@sha256:${'2'.repeat(64)}`,
  FIBU_BEDROCK_MODELL: 'anthropic.claude-opus-5-5',
};
const TCMS_ENV = {
  TCMS_SERVICE_TOKENS: 'kanzlei:wegwerfTcmsToken0123456789abcdefghijkl',
  TCMS_ACTOR_PUBLIC_KEYS:
    'kanzlei:kk-tcms:KANZLEI+SYSTEM=MCowBQYDK2VwAyEAwegwerfOeffentlichTcms0123456789abcdefA=',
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
  SECRET.portalToken,
  SECRET.portalPrivateKey,
  'wegwerfOeffentlichFibu',
  'wegwerf-ring',
  'wegwerfBillbee',
  'wegwerf-hmac',
  'wegwerfBedrockGeheim',
  '@fibu-db:5432',
];
// Dienste aus den fibu-Images und ihre Nutzer (fibu-Dockerfile).
const IMAGE_UID = { 'fibu-migrate': '70', 'fibu-api': '10003', 'fibu-worker': '10002' };
// Dienste, die fibu-Secrets lesen; alle bleiben read_only.
const LESER = ['fibu-db', 'fibu-migrate', 'fibu-api', 'fibu-worker', 'app', 'portal', 'worker'];
const LAUFZEIT = '../../.taxtronik/fibu-laufzeit/';
// Praefix der Laufzeitdatei je Dienst (eine Datei je lesendem Dienst).
const PRAEFIX = {
  'fibu-db': 'fibu-db.',
  'fibu-migrate': 'fibu-migrate.',
  'fibu-api': 'fibu-api.',
  'fibu-worker': 'fibu-worker.',
  app: 'konsole.',
  portal: 'portal.',
  worker: 'konsole.',
};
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
    for (const net of ['fibu-backend', 'fibu-frontend', 'fibu-portal', 'fibu-egress']) {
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
  assert.equal(doc.networks['fibu-portal'].internal, true);
  // Ausgang (BillBee, Shop, Bedrock) braucht ein nicht-internes Netz; nur der Worker haengt darin.
  assert.notEqual(doc.networks['fibu-egress'].internal, true);
  assert.deepEqual(listMembers(doc, 'fibu-backend'), BACKEND);
  assert.deepEqual(listMembers(doc, 'fibu-frontend'), FRONTEND);
  assert.deepEqual(listMembers(doc, 'fibu-portal'), PORTAL);
  assert.deepEqual(listMembers(doc, 'fibu-egress'), EGRESS);
  for (const name of ['app', 'worker']) {
    assert.ok(Object.hasOwn(doc.services[name].networks, 'daten'), `${name} behaelt daten`);
  }
  for (const name of FIBU_SERVICES) {
    assert.equal(doc.services[name].ports, undefined, `${name} veroeffentlicht keinen Port`);
    assert.equal(doc.services[name].network_mode, undefined, name);
    assert.equal(doc.services[name].build, undefined, `${name} baut kein Image`);
    assert.equal(doc.services[name].env_file, undefined, `${name} ohne env_file`);
  }
  const anbindung = load(ANBINDUNG);
  assert.deepEqual(Object.keys(anbindung.services).sort(), ['app', 'portal', 'worker']);
  assert.equal(anbindung.networks, undefined, 'Anbindung definiert keine Netze');
});

test('Rohdatei: Secrets nur mit Quelle file unter .taxtronik/fibu-laufzeit/, nie environment; read_only bleibt', () => {
  for (const file of [FIBU, ANBINDUNG]) {
    const doc = load(file);
    for (const [name, secret] of Object.entries(doc.secrets)) {
      assert.deepEqual(Object.keys(secret), ['file'], `${file}: ${name} nur mit Quelle file`);
      assert.match(
        secret.file,
        /^\.\.\/\.\.\/\.taxtronik\/fibu-laufzeit\/[a-z0-9.-]+$/,
        `${file}: ${name}`,
      );
    }
    for (const [name, service] of Object.entries(doc.services)) {
      for (const ref of service.secrets ?? []) {
        // uid/gid/mode wertet Compose ausserhalb von Swarm nicht aus (Warnung);
        // Eigentuemer und 0400 setzt die CLI an der Datei.
        if (typeof ref === 'object') {
          assert.deepEqual(Object.keys(ref).sort(), ['source', 'target'], `${name}: ${ref.source}`);
          assert.match(ref.target, /^\/run\/secrets\/[a-z_]+$/, `${name}: ${ref.source}`);
        }
        const quelle = typeof ref === 'object' ? ref.source : ref;
        assert.ok(
          doc.secrets[quelle].file.startsWith(LAUFZEIT + PRAEFIX[name]),
          `${name}: ${quelle} ist nicht seine Datei`,
        );
      }
    }
  }
  // fibu-Dienste schreibgeschuetzt (app/portal/worker: docker-compose.app.yml).
  const fibu = load(FIBU);
  for (const name of FIBU_SERVICES) assert.equal(fibu.services[name].read_only, true, name);
  const app = load(APP);
  for (const name of ['app', 'portal', 'worker']) {
    assert.equal(app.services[name].read_only, true, name);
  }
  const text = readFileSync(FIBU, 'utf8');
  const zeilen = text.split('\n').filter((z) => !z.trim().startsWith('#'));
  // Merker fuer optionales Material nur im :+-Test, nie als Wert.
  for (const zeile of zeilen.filter((z) => /FIBU_MIT_/.test(z))) {
    assert.match(zeile, /\$\{FIBU_MIT_[A-Z_]+:\+\/run\/secrets\/fibu_[a-z_]+\}$/, zeile);
  }
  // Datenbankwerte, Tokens und Material werden nie interpoliert oder als
  // Quelle aus der Umgebung gelesen.
  assert.doesNotMatch(text, /FIBU_MATERIAL_|FIBU_COMPOSE_|environment: FIBU_/);
  assert.doesNotMatch(text, /\$\{(FIBU_DB_[A-Z_]*_(PASSWORD|URL)|FIBU_SERVICE_TOKEN|FIBU_ACTOR_P)/);
  assert.doesNotMatch(
    readFileSync(ANBINDUNG, 'utf8'),
    /environment: FIBU_|\$\{FIBU_(SERVICE_TOKEN|ACTOR_PRIVATE)/,
  );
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

// Merker gehen wie im Wrapper ueber die Prozessumgebung (keine Werte).
function composeConfig(files, values, { profiles = FIBU_PROFILE, material = MERKER } = {}) {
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

function managedModel(values = { ...BASE_ENV, ...FIBU_ENV }, optionen = undefined) {
  const result = composeConfig([BASE, APP, ANBINDUNG, FIBU], values, optionen);
  assert.equal(result.status, 0, result.stderr);
  return { model: JSON.parse(result.stdout), text: result.stdout };
}

const networksOf = (service) => Object.keys(service.networks ?? { default: null }).sort();
// Netze der Konsole ohne angebundene Dienste (netztrennung-compose.test.mjs).
const KONSOLE_NETZE = {
  app: ['daten', 'intern-dienste', 'intern-n8n', 'lesedienst', 'proxy'],
  portal: ['portal-daten', 'portal-lesedienst', 'portal-proxy', 'portal-redis'],
  worker: ['daten', 'intern-dienste', 'intern-n8n', 'lesedienst', 'portal-redis', 'worker-ausgang'],
};
// Das Portal erreicht den Dienst in einem eigenen Netz, in dem app und worker fehlen.
const anbindung = (dienst, name) => (name === 'portal' ? `${dienst}-portal` : `${dienst}-frontend`);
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
  for (const name of Object.keys(KONSOLE_NETZE)) {
    assert.deepEqual(networksOf(model.services[name]), KONSOLE_NETZE[name], name);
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
    FIBU_PORTAL_ACTOR_KEY_ID: 'kk-portal-neu',
  };
  const result = composeConfig([BASE, APP, ANBINDUNG], values, { profiles: [], material: {} });
  assert.equal(result.status, 0, result.stderr);
  const model = JSON.parse(result.stdout);
  for (const name of FIBU_SERVICES) assert.equal(model.services[name], undefined, name);
  for (const name of Object.keys(KONSOLE_NETZE)) {
    assert.deepEqual(networksOf(model.services[name]), KONSOLE_NETZE[name], name);
    assert.equal(model.services[name].environment.FIBU_URL, 'https://fibu.example.test');
  }
  for (const secret of ALLE_GEHEIMNISSE)
    assert.ok(!result.stdout.includes(secret), 'kein Wert im Modell');
});

test(
  'verwaltet: Netztrennung, von fibu hat nur der Worker Ausgang, Konsole-Dienste ohne fibu-Netz',
  dynamic,
  () => {
    const { model } = managedModel();
    assert.deepEqual(membersOf(model, 'fibu-backend'), BACKEND);
    assert.deepEqual(membersOf(model, 'fibu-frontend'), FRONTEND);
    assert.deepEqual(membersOf(model, 'fibu-portal'), PORTAL);
    assert.deepEqual(membersOf(model, 'fibu-egress'), EGRESS);
    assert.deepEqual(networksOf(model.services['fibu-db']), ['fibu-backend']);
    assert.deepEqual(networksOf(model.services['fibu-migrate']), ['fibu-backend']);
    assert.deepEqual(networksOf(model.services['fibu-api']), [
      'fibu-backend',
      'fibu-frontend',
      'fibu-portal',
    ]);
    assert.deepEqual(networksOf(model.services['fibu-worker']), ['fibu-backend', 'fibu-egress']);
    for (const name of FIBU_SERVICES) {
      assert.ok(
        !networksOf(model.services[name]).includes('daten'),
        `${name} nicht im Konsole-Netz`,
      );
      assert.equal(model.services[name].ports, undefined, `${name} ohne Host-Port`);
    }
    for (const name of Object.keys(KONSOLE_NETZE)) {
      assert.deepEqual(
        networksOf(model.services[name]),
        [...KONSOLE_NETZE[name], anbindung('fibu', name)].sort(),
        name,
      );
    }
    for (const name of KONSOLE_DIENSTE) {
      assert.ok(!networksOf(model.services[name]).some((n) => n.startsWith('fibu-')), name);
    }
    assert.equal(model.networks['fibu-backend'].internal, true);
    assert.equal(model.networks['fibu-frontend'].internal, true);
    assert.equal(model.networks['fibu-portal'].internal, true);
    assert.notEqual(model.networks['fibu-egress'].internal, true);
    assert.equal(model.networks['fibu-backend'].name, 'taxtronik-fibu-backend');
    assert.equal(model.networks['fibu-frontend'].name, 'taxtronik-fibu-frontend');
    assert.equal(model.networks['fibu-egress'].name, 'taxtronik-fibu-egress');
  },
);

test('verwaltet zusammen mit dem Tax-CMS: Netze bleiben je Dienst getrennt', dynamic, () => {
  const values = { ...BASE_ENV, ...FIBU_ENV, ...TCMS_ENV, TCMS_DEPLOYMENT: 'managed' };
  const result = composeConfig([BASE, APP, TCMS, ANBINDUNG, FIBU], values, {
    profiles: ['tcms', ...FIBU_PROFILE],
  });
  assert.equal(result.status, 0, result.stderr);
  const model = JSON.parse(result.stdout);
  for (const name of Object.keys(KONSOLE_NETZE)) {
    assert.deepEqual(
      networksOf(model.services[name]),
      [...KONSOLE_NETZE[name], anbindung('fibu', name), anbindung('tcms', name)].sort(),
    );
  }
  assert.deepEqual(networksOf(model.services['tcms-api']), [
    'tcms-backend',
    'tcms-frontend',
    'tcms-portal',
  ]);
  for (const name of FIBU_SERVICES) {
    assert.ok(!networksOf(model.services[name]).some((n) => n.startsWith('tcms-')), name);
  }
});

test('verwaltet: Haertung, Nicht-root, Healthchecks und Startreihenfolge', dynamic, () => {
  const { model } = managedModel();
  for (const name of FIBU_SERVICES) {
    const service = model.services[name];
    assert.deepEqual(service.profiles, [name === 'fibu-migrate' ? name : 'fibu'], name);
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
  // fibu-worker hat keinen Port; das Image hat HEALTHCHECK NONE. Compose prueft
  // das Alter der Datei des Lebenszeichens (E3, fibu D-64), die CLI nach dem
  // Erzeugen weiter den Laufzustand.
  assert.deepEqual(model.services['fibu-api'].healthcheck, {
    test: ['CMD', 'node', '/app/healthcheck.mjs'],
    interval: '15s',
    timeout: '5s',
    start_period: '20s',
    retries: 5,
  });
  assert.deepEqual(model.services['fibu-worker'].healthcheck, {
    test: [
      'CMD',
      'node',
      '-e',
      "const s=require('node:fs').statSync('/tmp/fibu-worker-lebenszeichen');process.exit(Date.now()-s.mtimeMs<120000?0:1)",
    ],
    interval: '15s',
    timeout: '5s',
    start_period: '45s',
    retries: 3,
  });
  assert.equal(
    model.services['fibu-worker'].environment.FIBU_WORKER_LEBENSZEICHEN_PFAD,
    '/tmp/fibu-worker-lebenszeichen',
  );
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

// FP-L1-N02, FP-G2-N02 (P11), FIBU-DIENST-001: Nur die Operator-CLI migriert. Sie
// klaert vorher, ob eine leere Datenbank der erste Start ist, und sichert den Stand.
// Als Folge von `compose restart fibu-db` oder `up` begaenne fibu-migrate nach einem
// Datenverlust leere Buecher, und ohne fertige fibu-db bliebe er mit Exit 2 stehen
// (doctor: FEHLT). Compose erreicht ihn deshalb nur beim Namen.
test('FP-L1-N02: Compose startet fibu-migrate nie als Folge eines anderen Aufrufs', dynamic, () => {
  const { services } = managedModel(undefined, { profiles: ['fibu'] }).model;
  assert.equal(services['fibu-migrate'], undefined, 'nicht im Profil fibu');
  for (const [name, service] of Object.entries(managedModel().model.services)) {
    for (const [auf, bedingung] of Object.entries(service.depends_on ?? {})) {
      assert.notEqual(auf, 'fibu-migrate', `${name} -> fibu-migrate`);
      if (auf === 'fibu-db') assert.notEqual(bedingung.restart, true, `${name} folgt fibu-db`);
    }
  }
});

// FP-L1-N02 (R1): Die CLI erkennt vorhandene fibu-Daten am Volumenamen, den
// Compose verwendet: <Projekt>_fibu-db-data (fibu_database_volume_exists).
test('verwaltet: Volumename der fibu-Datenbank wie in der Operator-CLI', dynamic, () => {
  assert.equal(managedModel().model.volumes['fibu-db-data'].name, 'compose_fibu-db-data');
  const values = { ...BASE_ENV, ...FIBU_ENV, COMPOSE_PROJECT_NAME: 'kanzlei' };
  assert.equal(managedModel(values).model.volumes['fibu-db-data'].name, 'kanzlei_fibu-db-data');
  assert.match(
    readFileSync(join(ROOT, 'scripts/ops/fibu.sh'), 'utf8'),
    /eigen="\$\(_compose_project_name\)_fibu-db-data"/,
  );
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
  // Quellen: Laufzeitdateien je Dienst; keine Quelle aus der Umgebung.
  const datei = (secret) =>
    model.secrets[secret].file.replace(/\\/g, '/').split('/').slice(-2).join('/');
  assert.equal(datei('fibu_db_superuser_passwort'), 'fibu-laufzeit/fibu-db.superuser-passwort');
  assert.equal(datei('fibu_db_superuser_url'), 'fibu-laufzeit/fibu-migrate.superuser-url');
  assert.equal(datei('fibu_db_owner_url'), 'fibu-laufzeit/fibu-migrate.owner-url');
  assert.equal(datei('fibu_db_owner_passwort'), 'fibu-laufzeit/fibu-migrate.owner-passwort');
  assert.equal(datei('fibu_db_app_passwort'), 'fibu-laufzeit/fibu-migrate.app-passwort');
  assert.equal(datei('fibu_api_db_url'), 'fibu-laufzeit/fibu-api.db-url');
  assert.equal(datei('fibu_worker_db_url'), 'fibu-laufzeit/fibu-worker.db-url');
  for (const [name, secret] of Object.entries(model.secrets)) {
    assert.equal(secret.environment, undefined, `${name} ohne Quelle environment`);
  }

  // fibu-api: Laufzeitrolle, Token-Liste und oeffentliche Schluessel als Dateien.
  assert.deepEqual(Object.keys(env('fibu-api')).sort(), [
    'DATABASE_URL_DATEI',
    'FIBU_ACTOR_PUBLIC_KEYS_DATEI',
    'FIBU_LESEDIENST',
    'FIBU_LOG_LEVEL',
    'FIBU_SERVICE_TOKENS_DATEI',
    'HOST',
    'NODE_ENV',
    'PORT',
  ]);
  assert.equal(env('fibu-api').DATABASE_URL_DATEI, '/run/secrets/fibu_db_app_url');
  assert.deepEqual(Object.keys(secretsOf('fibu-api')).sort(), [
    'fibu_akteur_schluessel',
    'fibu_api_db_url',
    'fibu_dienst_tokens',
  ]);
  assert.equal(secretsOf('fibu-api').fibu_api_db_url.target, '/run/secrets/fibu_db_app_url');
  // Die API bricht ab, wenn die alten Wertvariablen in ihrer Umgebung stehen.
  for (const key of ['FIBU_SERVICE_TOKENS', 'FIBU_ACTOR_PUBLIC_KEYS']) {
    assert.equal(env('fibu-api')[key], undefined, `fibu-api ohne ${key}`);
  }
  for (const secret of [SECRET.super, SECRET.owner]) {
    assert.ok(!values('fibu-api').includes(secret), 'fibu-api ohne Superuser/Owner');
  }

  // fibu-worker: genau die Variablen aus apps/worker/src/konfiguration.ts
  // (Stand E13); Verbindung, Siegel und Quellen nur als Dateipfade. NODE_ENV
  // setzt das Image. Keine TSA-Variablen: Den Zeitstempel der Siegel holt die
  // Konsole (Job fibu-zeitstempel).
  const worker = env('fibu-worker');
  assert.deepEqual(Object.keys(worker).sort(), [
    'DATABASE_URL_DATEI',
    'FIBU_ABHOLUNG_AUFBEWAHRUNG_TAGE',
    'FIBU_BEDROCK_MODELL',
    'FIBU_BEDROCK_REGION',
    'FIBU_BEDROCK_ROLLE_ARN',
    'FIBU_BEDROCK_ZEITLIMIT_MS',
    'FIBU_BEDROCK_ZUGANG_DATEI',
    'FIBU_BILLBEE_ZUGAENGE_DATEI',
    'FIBU_LESEDIENST',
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
    'FIBU_WORKER_ANZAHL',
    'FIBU_WORKER_ID',
    'FIBU_WORKER_INTERVALL_MS',
    'FIBU_WORKER_LEBENSZEICHEN_PFAD',
  ]);
  assert.equal(worker.DATABASE_URL_DATEI, '/run/secrets/fibu_db_app_url');
  // Ohne Angabe gilt der Standard des Workers (leer = Standard).
  for (const key of ['FIBU_WORKER_ID', 'FIBU_WORKER_INTERVALL_MS']) {
    assert.equal(worker[key], '', key);
  }
  assert.equal(worker.FIBU_SIEGEL_SCHLUESSELRING, '/run/secrets/fibu_siegel_schluesselring');
  // Ohne Merker (Material fehlt): Pfad leer, die Datei liegt leer bereit.
  assert.equal(worker.FIBU_SHOP_FEED_CLIENT_CERT_FILE, '');
  // Mit Merker (Material hinterlegt): Pfad gesetzt.
  assert.equal(worker.FIBU_BILLBEE_ZUGAENGE_DATEI, '/run/secrets/fibu_billbee_zugaenge');
  assert.equal(worker.FIBU_SHOP_FEED_HMAC_KEYS_FILE, '/run/secrets/fibu_shop_hmac_keys');
  // KI-Lesedienst (fibu FIBU-AI-READER-001): wirksamer Schalter aus dem
  // Wrapper fuer API und Worker gleich, Zugang nur als Datei, Region leer =
  // Standard des Workers (eu-central-1).
  assert.equal(worker.FIBU_LESEDIENST, 'an');
  assert.equal(env('fibu-api').FIBU_LESEDIENST, 'an');
  assert.equal(worker.FIBU_BEDROCK_ZUGANG_DATEI, '/run/secrets/fibu_bedrock_zugang');
  assert.equal(worker.FIBU_BEDROCK_MODELL, 'anthropic.claude-opus-5-5');
  for (const key of [
    'FIBU_BEDROCK_REGION',
    'FIBU_BEDROCK_ROLLE_ARN',
    'FIBU_BEDROCK_ZEITLIMIT_MS',
  ]) {
    assert.equal(worker[key], '', key);
  }
  assert.equal(
    secretsOf('fibu-worker').fibu_bedrock_zugang.target,
    '/run/secrets/fibu_bedrock_zugang',
  );
  assert.ok(!Object.hasOwn(secretsOf('fibu-api'), 'fibu_bedrock_zugang'), 'fibu-api ohne Zugang');
  for (const s of Object.values(secretsOf('fibu-worker'))) {
    assert.ok(s.target.startsWith('/run/secrets/fibu_'), s.target);
  }
  assert.equal(secretsOf('fibu-worker').fibu_worker_db_url.target, '/run/secrets/fibu_db_app_url');
  assert.ok(!Object.hasOwn(secretsOf('fibu-worker'), 'fibu_dienst_tokens'));
  assert.ok(
    !values('fibu-worker').includes(SECRET.super) && !values('fibu-worker').includes(SECRET.owner),
  );

  // Konsole: genau ein Token und der eigene private Schluessel als Datei (node = 1000).
  // Kanzlei (app, worker) und Mandantenportal haben verschiedene Zugaenge.
  for (const [name, zugang, kid] of [
    ['app', 'konsole', 'kk-fibu-neu'],
    ['worker', 'konsole', 'kk-fibu-neu'],
    ['portal', 'portal', 'kk-portal-neu'],
  ]) {
    assert.equal(env(name).FIBU_ACTOR_KEY_ID, kid, name);
    assert.equal(env(name).FIBU_URL, 'http://fibu-api:3300', name);
    assert.equal(env(name).FIBU_SERVICE_TOKEN_FILE, `/run/secrets/fibu_${zugang}_dienst_token`);
    assert.equal(
      env(name).FIBU_ACTOR_PRIVATE_KEY_FILE,
      `/run/secrets/fibu_${zugang}_akteur_schluessel`,
    );
    assert.equal(env(name).FIBU_SERVICE_TOKEN, undefined, `${name} ohne Token als Wert`);
    assert.equal(env(name).FIBU_ACTOR_PRIVATE_KEY, undefined, `${name} ohne Schluessel als Wert`);
    const own = secretsOf(name);
    assert.deepEqual(Object.keys(own).sort(), [
      `fibu_${zugang}_akteur_schluessel`,
      `fibu_${zugang}_dienst_token`,
    ]);
    for (const secret of [SECRET.super, SECRET.owner, SECRET.app]) {
      assert.ok(!values(name).includes(secret), `${name} ohne fibu-Datenbankzugang`);
    }
  }
  // Quellen der Secrets: Token-Liste nur fuer fibu-api, Einzeltoken nur fuer die Konsole.
  assert.equal(datei('fibu_dienst_tokens'), 'fibu-laufzeit/fibu-api.dienst-tokens');
  assert.equal(datei('fibu_konsole_dienst_token'), 'fibu-laufzeit/konsole.dienst-token');
  assert.equal(datei('fibu_konsole_akteur_schluessel'), 'fibu-laufzeit/konsole.akteur-schluessel');
  assert.equal(datei('fibu_portal_dienst_token'), 'fibu-laufzeit/portal.dienst-token');
  assert.equal(datei('fibu_portal_akteur_schluessel'), 'fibu-laufzeit/portal.akteur-schluessel');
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
  'verwaltet: read_only an allen lesenden Diensten, jedes Secret eine eigene Laufzeitdatei des Dienstes',
  dynamic,
  () => {
    const { model } = managedModel();
    for (const name of LESER) {
      const service = model.services[name];
      assert.equal(service.read_only, true, `${name} bleibt read_only`);
      const quellen = (service.secrets ?? []).map((s) => s.source);
      assert.ok(quellen.length > 0, `${name} hat fibu-Secrets`);
      for (const quelle of quellen) {
        const secret = model.secrets[quelle];
        assert.equal(secret.environment, undefined, `${quelle} ohne Quelle environment`);
        const pfad = secret.file.replace(/\\/g, '/');
        assert.match(pfad, /\/\.taxtronik\/fibu-laufzeit\/[a-z0-9.-]+$/, quelle);
        assert.ok(pfad.split('/').pop().startsWith(PRAEFIX[name]), `${name}: ${quelle} -> ${pfad}`);
      }
    }
  },
);

test(
  'verwaltet: Datenbank und Dienstgeheimnisse nie in environment, jede *_DATEI auf eine eigene Datei des Dienstes',
  dynamic,
  () => {
    const { model } = managedModel();
    for (const [name, uid] of Object.entries(IMAGE_UID)) {
      const service = model.services[name];
      const env = service.environment ?? {};
      const secrets = Object.fromEntries(
        (service.secrets ?? []).map((s) => [s.target.replace('/run/secrets/', ''), s]),
      );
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
        assert.ok(
          model.secrets[secret.source].file
            .replace(/\\/g, '/')
            .split('/')
            .pop()
            .startsWith(PRAEFIX[name]),
          `${name}: ${key} liest nicht seine eigene Datei`,
        );
      }
      assert.equal(service.user, `${uid}:${uid}`, `${name} laeuft als Nutzer des Images`);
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
  'Geheimnisse in .env oder Prozessumgebung (Altstand) erreichen weder Modell noch Container-Umgebung',
  dynamic,
  () => {
    const sauber = managedModel();
    const result = composeConfig(
      [BASE, APP, ANBINDUNG, FIBU],
      { ...BASE_ENV, ...FIBU_ENV, ...LEAK_ENV },
      {
        material: { ...MERKER, ...LEAK_ENV },
      },
    );
    assert.equal(result.status, 0, result.stderr);
    for (const secret of ALLE_GEHEIMNISSE) {
      assert.ok(!result.stdout.includes(secret), `Modell ohne ${secret.slice(0, 12)}...`);
    }
    const modell = JSON.parse(result.stdout);
    for (const name of LESER) {
      assert.deepEqual(
        modell.services[name].environment,
        sauber.model.services[name].environment,
        name,
      );
    }
  },
);

// Geheimnisse stehen nicht in dieser Liste: Compose interpoliert sie nicht
// (Test oben); fehlen sie in der Ablage, bricht der Wrapper ab
// (ops-fibu.test.sh, test_compose_refuses_missing_db_passwords).
test('Pflichtwerte brechen nur ab, wenn die fibu-Dateien geladen sind', dynamic, () => {
  for (const key of ['FIBU_VERSION', 'FIBU_URL', 'FIBU_ACTOR_KEY_ID']) {
    const values = { ...BASE_ENV, ...FIBU_ENV };
    delete values[key];
    const managed = composeConfig([BASE, APP, ANBINDUNG, FIBU], values);
    assert.notEqual(managed.status, 0, `${key} fehlt, Compose muss abbrechen`);
    assert.match(managed.stderr, new RegExp(`${key} fehlt - \\./taxtronik fibu`), key);
    const off = composeConfig([BASE, APP], values, { profiles: [], material: {} });
    assert.equal(off.status, 0, `${key}: ohne fibu-Dateien kein Abbruch\n${off.stderr}`);
  }
});

// FP-G2-N05: Die Dokumentation widersprach dem Code. Der genannte Guard muss
// den fibu-Systemakteur pruefen, und das Runbook darf die Abholung nach einem
// Restore nicht als ungeklaert fuehren (apps/worker/src/jobs/fibu-abholung.ts
// bestaetigt eine schon abgelegte Datei nur).
test('Doku: Guard des fibu-Systemakteurs und Abholung nach einem Restore wie im Code', () => {
  const lies = (pfad) => readFileSync(join(ROOT, pfad), 'utf8');
  const guard = /Den Systemakteur bildet allein der Worker \(Guard\s+`([^`]+)`\)/.exec(
    lies('docs/development/fibu-anbindung.md'),
  )?.[1];
  assert.match(guard ?? '', /(^|\/)fibu-systemakteur-guard\.test\.ts$/);
  assert.match(lies(guard), /fibu\/systemakteur\.ts/);
  assert.doesNotMatch(
    lies('docs/operations/fibu-betrieb.md'),
    /klärt die\s+Konsole-Anbindung|Zu klären mit der\s+Konsole-Anbindung/,
  );
});

// FP-L1-N02: Ohne diese Angaben endeten der Weg auf einen neuen Host und der
// bewusste Neubeginn trotz befolgter Anleitung in einer Sperre.
test('Doku: DR nennt den Release-Stand, der Neubeginn den Restore-Merker', () => {
  const runbook = readFileSync(join(ROOT, 'docs/operations/fibu-betrieb.md'), 'utf8');
  const abschnitt = (von, bis) => {
    const start = runbook.indexOf(von);
    assert.notEqual(start, -1, von);
    return runbook.slice(start, runbook.indexOf(bis, start));
  };
  const cli = readFileSync(join(ROOT, 'scripts/ops/fibu.sh'), 'utf8');
  assert.match(cli, /^FIBU_RESTORE_STATE="\$FIBU_SECRETS_DIR\/restore-offen"$/m);
  assert.match(
    abschnitt('**Erster Start.**', '**Aufgehobene Datenbanken.**'),
    /Neubeginn[\s\S]*`\.taxtronik\/fibu-geheim\/restore-offen`/,
  );
  assert.match(abschnitt('**Vollständiges DR.**', '## 8.'), /`\.taxtronik\.state`/);
});

// FIBU-DIENST-001, FP-L1-N02/FP-G2-N02: Das DR-Dokument fuehrte noch den alten
// Ablauf (loeschen, dann einspielen) und eine Reihenfolge, die auf einem neuen
// Host leere Buecher begonnen haette oder nach 3.5 an der Sperre endete.
test('Doku: Disaster-Recovery 3.8 folgt dem Restore und der Reihenfolge aus dem Code', () => {
  const lies = (pfad) => readFileSync(join(ROOT, pfad), 'utf8').replaceAll('\r\n', '\n');
  const dr = lies('docs/operations/disaster-recovery.md');
  const start = dr.indexOf('### Schritt 3.8');
  assert.notEqual(start, -1);
  const schritt = dr.slice(start, dr.indexOf('\n## 4.', start)).replace(/\s+/g, ' ');
  const inReihenfolge = (text, ...stellen) => {
    let ab = 0;
    for (const stelle of stellen) {
      const fund = text.indexOf(stelle, ab);
      assert.notEqual(fund, -1, `fehlt oder steht zu frueh: ${stelle}`);
      ab = fund + stelle.length;
    }
  };
  const abschnitt = (von, bis) => {
    const ab = schritt.indexOf(von);
    assert.notEqual(ab, -1, von);
    return schritt.slice(ab, bis ? schritt.indexOf(bis, ab) : undefined);
  };

  // Erst daneben einspielen und pruefen, dann tauschen; Dienste zuletzt.
  inReihenfolge(
    abschnitt('**Ablauf.**', '**Abbruch.**'),
    '`backups/fibu-pre-restore/`',
    '`fibu_restore_neu`',
    'Ring',
    '`fibu_vor_restore_<Zeit>`',
    '`fibu-migrate`',
    'Merker',
    '`fibu-api`',
    '`fibu-worker`',
  );
  const abbruch = abschnitt('**Abbruch.**', '**Vollständiges DR.**');
  assert.match(abbruch, /`\.taxtronik\/fibu-geheim\/restore-offen`/);
  assert.match(abbruch, /`backup-full`/);
  // Der Schritt steht fuer sich und verweist auf das fibu-Runbook, nicht auf
  // das anders arbeitende Tax-CMS.
  const weg = abschnitt('**Ablauf.**', '**Vollständiges DR.**');
  assert.doesNotMatch(weg, /Tax-CMS/);
  assert.match(weg, /\(fibu-betrieb\.md#7-backup-und-restore-prüfkette-und-siegel\)/);
  assert.match(weg, /`--confirm-ohne-sicherung BISHERIGER_STAND_UNGESICHERT`/);
  const sperre = abschnitt('**Sperre.**', '**Abbruch.**');
  assert.match(sperre, /`\.taxtronik\/fibu-geheim\/sperre`/);
  assert.match(sperre, /warten bis zu 30 Minuten/);

  // Reihenfolge: Werkzeuge, Dateien, Volumes, Images und Datenbankserver,
  // Konsole, fibu, Freigabe, Zeitplan und Signal, Pruefung. Ob sie auf einem
  // neuen Host traegt, faehrt ops-fibu.test.sh ab.
  const ablauf = abschnitt('**Vollständiges DR.**');
  inReihenfolge(
    ablauf,
    'initial-deploy.md#voraussetzungen',
    '`.taxtronik.fibu-backup-stamp`',
    '`.taxtronik/fibu-geheim/`',
    '`backups/`',
    'Abschnitt 4',
    '`./taxtronik deploy`',
    '(3.5)',
    '`./taxtronik fibu restore`',
    '`./taxtronik rollback <version>`',
    '`./taxtronik deploy`',
    '`./taxtronik doctor`',
  );
  assert.doesNotMatch(ablauf, /richtet die Werkzeuge/);
  // Vor dem ersten Start gibt es keine Container, deren Mounts die Namen
  // zeigen. Compose bildet sie aus Projekt (Verzeichnis der Basisdatei) und
  // Schluessel.
  for (const [datei, schluessel] of [
    ['docker-compose.yml', 'seaweed_data'],
    ['docker-compose.yml', 'redis_data'],
    ['docker-compose.app.yml', 'n8n_data'],
    ['docker-compose.traefik.yml', 'traefik_acme'],
  ]) {
    const compose = load(join(ROOT, 'infra/compose', datei));
    assert.equal(compose.name, undefined, `${datei}: eigener Projektname`);
    assert.ok(schluessel in compose.volumes, `${datei}: ${schluessel}`);
    assert.equal(compose.volumes[schluessel]?.name, undefined, `${schluessel}: eigener Name`);
    assert.ok(ablauf.includes(`\`compose_${schluessel}\``), `Volume fehlt: ${schluessel}`);
  }

  // Genannte Dateien, Datenbanken und doctor-Zeilen gibt es im Code.
  const cli = ['ops/fibu.sh', 'ops/dienst.sh', 'ops-lib.sh']
    .map((datei) => lies(`scripts/${datei}`))
    .join('');
  for (const name of [
    '.taxtronik.state',
    '.taxtronik.fibu-backup-stamp',
    'restore-offen',
    'fibu_restore_neu',
    'fibu_vor_restore_',
    'fibu_ungesichert_',
    'BISHERIGER_STAND_UNGESICHERT',
    'Ein anderer fibu-Vorgang laeuft',
    'FIBU_DATENBANK',
    'FIBU_RESTORE',
    'FIBU_SIEGEL',
    'FIBU_ZEITSTEMPEL',
    'FIBU_BACKUP_ZEITPLAN',
  ]) {
    // dienst.sh bildet die Namen aus dem Dienst: ${p}_BACKUP_ZEITPLAN.
    const gemeinsam = name.replace(/^FIBU_/, '${p}_');
    assert.ok(cli.includes(name) || cli.includes(gemeinsam), `nicht im Code: ${name}`);
    assert.ok(schritt.includes(name), `nicht in Schritt 3.8: ${name}`);
  }

  const zeile = (titel) => dr.split('\n').find((text) => text.startsWith(`| ${titel}`)) ?? '';
  assert.match(
    zeile('fibu (verwaltet)'),
    /`\.\/taxtronik fibu restore` nach 3\.5 \(Abschnitt 3\.8\)/,
  );
  assert.match(zeile('fibu-Ablage'), /Sicherungsstempel/);
  assert.match(zeile('fibu-Ablage'), /vor dem ersten `deploy`/);

  // Das fibu-Runbook nennt denselben Weg.
  const runbook = lies('docs/operations/fibu-betrieb.md').replace(/\s+/g, ' ');
  const ab = runbook.indexOf('**Vollständiges DR.**');
  inReihenfolge(
    runbook.slice(ab, runbook.indexOf('## 8.', ab)),
    'Docker',
    '`.taxtronik.fibu-backup-stamp`',
    'Abschnitt 4',
    '`./taxtronik deploy`',
    '#schritt-35-',
    '`./taxtronik fibu restore`',
    '`./taxtronik rollback <version>`',
    '`./taxtronik deploy`',
    '`./taxtronik doctor`',
  );
  assert.doesNotMatch(runbook, /Es installiert die Werkzeuge/);
  assert.doesNotMatch(runbook, /`backup-full` bricht nach dem Anhalten der Konsole ab/);
});

// FP-L1-N02/FP-G2-N02: Die Zusagen von fibu restore prueft nur der Test gegen
// ein echtes PostgreSQL 18. Er gehoert in den Job, der diesen Server und
// pg_dump/pg_restore 18 hat, direkt nach dem Restore-Drill.
test('CI: der fibu-Restore gegen PostgreSQL 18 laeuft im Job restore und kann nicht still entfallen', () => {
  const job = load(join(ROOT, '.forgejo/workflows/ci.yml')).jobs.restore;
  assert.match(job.services.postgres.image, /^postgres:18@sha256:[0-9a-f]{64}$/);
  const drill = job.steps.findIndex(
    (step) => step.name === 'Worker backup and restore drill without superuser',
  );
  assert.notEqual(drill, -1);
  const schritt = job.steps[drill + 1];
  const log = 'testbericht-restore-fibu.log';
  const zeilen = schritt.run?.trim().split('\n') ?? [];
  assert.equal(zeilen[0], 'set -o pipefail');
  assert.equal(zeilen.at(-1), `bash scripts/tests/fibu-restore-postgres.test.sh 2>&1 | tee ${log}`);
  assert.equal(schritt.if, undefined);
  const nachweis = job.steps.find((step) => step.with?.name === 'testbericht-restore');
  assert.equal(nachweis.if, 'always()');
  const dateien = nachweis.with.path.trim().split('\n');
  assert.equal(dateien[dateien.indexOf('testbericht-restore-drill.log') + 1], log);
});
