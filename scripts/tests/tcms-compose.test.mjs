// TCMS Stufe 2: Compose-Profil `tcms` (infra/compose/docker-compose.tcms.yml).
//
// Sicherheitsregeln, die hier maschinell gelten:
// - Netztrennung: tcms-backend nur tcms-db/tcms-migrate/tcms-api, tcms-frontend
//   nur tcms-api/app/portal/worker, beide internal, keine Host-Ports.
// - Haertung wie die uebrigen Dienste (read_only, no-new-privileges, cap_drop,
//   tmpfs, Logging, mem_limit), Nicht-root fuer tcms-db und tcms-api.
// - Images: tcms-db per Digest, tcms-api/tcms-migrate nie implizit gezogen.
// - Geringste Rechte in der Umgebung: tcms-api ohne Superuser-/Owner-Passwort
//   und ohne privaten Schluessel, app/portal/worker ohne TCMS-Datenbankzugang.
// - Je Aufrufer ein Zugang: Kanzlei und Mandantenportal kennen den des anderen nicht;
//   die Listen erzeugt die Operator-CLI, geprueft mit dem vendorten Vertrag.
// - Code-Schluessel (TCMS s8, Hinweis H5): nur tcms-api, Pflichtwert, in der
//   Datei nur als Interpolation aus der .env, nie im Healthcheck oder Image.
// - Pflichtwerte brechen Compose nur ab, wenn die TCMS-Datei geladen ist.
//
// Der statische Teil liest die Dateien direkt. Der dynamische Teil prueft das
// tatsaechliche Compose-Modell (`docker compose config`); er braucht nur den
// Docker-Client, keinen Daemon. Fehlt der Client, wird er lokal
// uebersprungen; in CI (CI=true, wie der Runner es setzt) oder mit
// TAXTRONIK_REQUIRE_DOCKER_COMPOSE=1 ist er Pflicht und scheitert dann.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, URL } from 'node:url';
import yaml from 'js-yaml';
import { erzeugeMitCli, pruefeListen } from './dienst-vertrag.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const BASE = join(ROOT, 'infra/compose/docker-compose.yml');
const APP = join(ROOT, 'infra/compose/docker-compose.app.yml');
const TCMS = join(ROOT, 'infra/compose/docker-compose.tcms.yml');
const TCMS_SERVICES = ['tcms-db', 'tcms-migrate', 'tcms-api'];
const BACKEND = ['tcms-api', 'tcms-db', 'tcms-migrate'];
const FRONTEND = ['app', 'tcms-api', 'worker'];
const PORTAL = ['portal', 'tcms-api'];

const load = (file) => yaml.load(readFileSync(file, 'utf8'));

// Wegwerfwerte; jeder Wert ist eindeutig, damit Lecks in fremde Dienste
// am Wert erkennbar sind.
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
const { kanzlei, portal, listen } = erzeugeMitCli('tcms');
const SECRET = {
  super: 'wegwerf-tcms-superuser-pw',
  owner: 'wegwerf-tcms-owner-pw',
  app: 'wegwerf-tcms-app-pw',
  // Zwei Eintraege wie waehrend einer Rotation; jeder fuer sich eindeutig.
  codeKeys: [
    'wegwerfCodeSchluesselNeu0123456789abcdef',
    'wegwerfCodeSchluesselAlt0123456789abcdef',
  ],
};
const TCMS_ENV = {
  TCMS_DEPLOYMENT: 'managed',
  TCMS_URL: 'http://tcms-api:3200',
  TCMS_SERVICE_TOKEN: kanzlei.token,
  TCMS_ACTOR_PRIVATE_KEY: kanzlei.privat,
  TCMS_ACTOR_KEY_ID: kanzlei.kid,
  TCMS_PORTAL_SERVICE_TOKEN: portal.token,
  TCMS_PORTAL_ACTOR_PRIVATE_KEY: portal.privat,
  TCMS_PORTAL_ACTOR_KEY_ID: portal.kid,
  TCMS_SERVICE_TOKENS: listen.tokens,
  TCMS_ACTOR_PUBLIC_KEYS: listen.schluessel,
  TCMS_CODE_SCHLUESSEL: SECRET.codeKeys.join(','),
  TCMS_DB_SUPERUSER_PASSWORD: SECRET.super,
  TCMS_DB_OWNER_PASSWORD: SECRET.owner,
  TCMS_DB_APP_PASSWORD: SECRET.app,
  TCMS_VERSION: '1.2.3',
  TCMS_API_DIGEST_SUFFIX: `@sha256:${'1'.repeat(64)}`,
  TCMS_MIGRATE_DIGEST_SUFFIX: `@sha256:${'2'.repeat(64)}`,
};

// ---------------------------------------------------------------------------
// Statisch: Rohdateien
// ---------------------------------------------------------------------------

test('TCMS-Dienste, -Netze und -Pflichtwerte stehen nur in der TCMS-Datei', () => {
  for (const file of [BASE, APP]) {
    const doc = load(file);
    for (const name of TCMS_SERVICES) {
      assert.equal(doc.services[name], undefined, `${file}: ${name}`);
    }
    assert.equal(doc.networks?.['tcms-backend'], undefined, file);
    assert.equal(doc.networks?.['tcms-frontend'], undefined, file);
    assert.equal(doc.networks?.['tcms-portal'], undefined, file);
    const text = readFileSync(file, 'utf8');
    // In der immer geladenen Datei duerfen TCMS-Werte Compose nie abbrechen.
    assert.doesNotMatch(text, /\$\{TCMS_[A-Z_]+:\?/, file);
    assert.doesNotMatch(
      text,
      /TCMS_DB_[A-Z_]*PASSWORD|TCMS_SERVICE_TOKENS|TCMS_ACTOR_PUBLIC_KEYS|TCMS_CODE_SCHLUESSEL/,
      file,
    );
  }
});

test('Rohdatei: Netze intern, Mitgliedschaften getrennt, keine Ports', () => {
  const doc = load(TCMS);
  assert.equal(doc.networks['tcms-backend'].internal, true);
  assert.equal(doc.networks['tcms-frontend'].internal, true);
  assert.equal(doc.networks['tcms-portal'].internal, true);
  const members = (network) =>
    Object.entries(doc.services)
      .filter(([, service]) => {
        const nets = service.networks ?? [];
        return Array.isArray(nets) ? nets.includes(network) : Object.hasOwn(nets, network);
      })
      .map(([name]) => name)
      .sort();
  assert.deepEqual(members('tcms-backend'), BACKEND);
  assert.deepEqual(members('tcms-frontend'), FRONTEND);
  assert.deepEqual(members('tcms-portal'), PORTAL);
  for (const name of ['app', 'worker']) {
    assert.ok(Object.hasOwn(doc.services[name].networks, 'daten'), `${name} behaelt daten`);
  }
  for (const name of TCMS_SERVICES) {
    assert.equal(doc.services[name].ports, undefined, `${name} veroeffentlicht keinen Port`);
    assert.equal(doc.services[name].network_mode, undefined, name);
  }
});

// TCMS s8 (Hinweis H5): Der Code-Schluessel kommt nur aus der geheimen .env
// (0600) und nur zu tcms-api, als Pflichtwert ohne Ersatzwert. Kein Dienst
// dieser Datei baut ein Image, also kann er auch nicht in eines geraten.
test('Rohdatei: Code-Schluessel nur bei tcms-api und nur als Pflicht-Interpolation', () => {
  const doc = load(TCMS);
  for (const [name, service] of Object.entries(doc.services)) {
    assert.equal(service.build, undefined, `${name} baut kein Image`);
    if (name === 'tcms-api') continue;
    assert.doesNotMatch(JSON.stringify(service), /CODE_SCHLUESSEL/, `${name} ohne Code-Schluessel`);
  }
  const api = doc.services['tcms-api'];
  assert.equal(
    api.environment.TCMS_CODE_SCHLUESSEL,
    '${TCMS_CODE_SCHLUESSEL:?TCMS_CODE_SCHLUESSEL fehlt - ./taxtronik tcms setup}',
  );
  assert.doesNotMatch(
    JSON.stringify(api.healthcheck),
    /CODE_SCHLUESSEL/,
    'Healthcheck ohne Schluessel',
  );
  // Ausserhalb von Kommentaren genau diese eine Fundstelle (kein Klartextwert,
  // kein zweiter Weg wie env_file oder secrets).
  const zeilen = readFileSync(TCMS, 'utf8')
    .split('\n')
    .filter((zeile) => !zeile.trim().startsWith('#') && zeile.includes('CODE_SCHLUESSEL'));
  assert.equal(zeilen.length, 1, zeilen.join('\n'));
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
  const dir = mkdtempSync(join(tmpdir(), 'tcms-compose-'));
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

function composeConfig(files, values, { profiles = ['tcms', 'tcms-migrate'] } = {}) {
  const args = ['compose', ...files.flatMap((file) => ['-f', file]), '--env-file', envFile(values)];
  for (const profile of profiles) args.push('--profile', profile);
  args.push('config', '--format', 'json');
  // Hermetisch: keine geerbten TCMS-/Compose-Werte aus der Shell des Testlaufs.
  const env = Object.fromEntries(
    Object.entries(process.env).filter(
      ([key]) => !key.startsWith('TCMS_') && !key.startsWith('COMPOSE_') && !(key in BASE_ENV),
    ),
  );
  return spawnSync('docker', args, { encoding: 'utf8', env });
}

function managedModel(values = { ...BASE_ENV, ...TCMS_ENV }, options = {}) {
  const result = composeConfig([BASE, APP, TCMS], values, options);
  assert.equal(result.status, 0, result.stderr);
  return JSON.parse(result.stdout);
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

test(
  'ohne TCMS-Datei: keine TCMS-Dienste, App nur in den Netzen der Konsole, keine Pflichtwerte',
  dynamic,
  () => {
    const result = composeConfig([BASE, APP], BASE_ENV, { profiles: [] });
    assert.equal(result.status, 0, result.stderr);
    const model = JSON.parse(result.stdout);
    for (const name of TCMS_SERVICES) assert.equal(model.services[name], undefined, name);
    for (const [name, netze] of Object.entries(KONSOLE_NETZE)) {
      assert.deepEqual(networksOf(model.services[name]), netze, name);
      assert.equal(model.services[name].environment.TCMS_DEPLOYMENT, 'disabled', name);
    }
  },
);

test('verwaltet: keine App-Dienste im Backend-Netz, beide Netze intern', dynamic, () => {
  const model = managedModel();
  const members = (network) =>
    Object.entries(model.services)
      .filter(([, service]) => networksOf(service).includes(network))
      .map(([name]) => name)
      .sort();
  assert.deepEqual(members('tcms-backend'), BACKEND);
  assert.deepEqual(members('tcms-frontend'), FRONTEND);
  assert.deepEqual(members('tcms-portal'), PORTAL);
  assert.deepEqual(networksOf(model.services['tcms-db']), ['tcms-backend']);
  assert.deepEqual(networksOf(model.services['tcms-migrate']), ['tcms-backend']);
  assert.deepEqual(networksOf(model.services['tcms-api']), [
    'tcms-backend',
    'tcms-frontend',
    'tcms-portal',
  ]);
  for (const name of Object.keys(KONSOLE_NETZE)) {
    assert.deepEqual(
      networksOf(model.services[name]),
      [...KONSOLE_NETZE[name], anbindung('tcms', name)].sort(),
      name,
    );
  }
  for (const name of [
    'postgres',
    'redis',
    'redis-portal',
    'seaweedfs',
    'clamav',
    'n8n',
    'migrate',
  ]) {
    assert.ok(!networksOf(model.services[name]).some((n) => n.startsWith('tcms-')), name);
  }
  assert.equal(model.networks['tcms-backend'].internal, true);
  assert.equal(model.networks['tcms-frontend'].internal, true);
  assert.equal(model.networks['tcms-portal'].internal, true);
  assert.equal(model.networks['tcms-backend'].name, 'taxtronik-tcms-backend');
  assert.equal(model.networks['tcms-frontend'].name, 'taxtronik-tcms-frontend');
  for (const name of TCMS_SERVICES) {
    assert.equal(model.services[name].ports, undefined, `${name} ohne Host-Port`);
  }
});

test('verwaltet: Haertung, Nicht-root, Healthchecks und Startreihenfolge', dynamic, () => {
  const model = managedModel();
  for (const name of TCMS_SERVICES) {
    const service = model.services[name];
    assert.deepEqual(service.profiles, [name === 'tcms-migrate' ? 'tcms-migrate' : 'tcms'], name);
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
  assert.equal(model.services['tcms-db'].user, '70:70');
  assert.equal(model.services['tcms-api'].user, '10001:10001');
  // tcms-migrate: Nutzer des Images (postgres) und kein anonymes Volume aus dem
  // VOLUME des PostgreSQL-Basisimages.
  assert.equal(model.services['tcms-migrate'].user, '70:70');
  assert.ok(
    (model.services['tcms-migrate'].tmpfs ?? []).some((entry) =>
      entry.startsWith('/var/lib/postgresql:'),
    ),
    'tcms-migrate tmpfs /var/lib/postgresql',
  );
  assert.match(model.services['tcms-db'].image, /^postgres:18-alpine3\.23@sha256:[0-9a-f]{64}$/);
  assert.deepEqual(model.services['tcms-db'].healthcheck.test, [
    'CMD-SHELL',
    'pg_isready -U tcms -d tcms',
  ]);
  assert.deepEqual(model.services['tcms-api'].healthcheck.test, [
    'CMD',
    'node',
    '/app/healthcheck.mjs',
  ]);
  assert.equal(model.services['tcms-migrate'].restart, 'no');
  assert.equal(model.services['tcms-migrate'].depends_on['tcms-db'].condition, 'service_healthy');
  assert.equal(model.services['tcms-api'].depends_on['tcms-db'].condition, 'service_healthy');
  for (const name of ['tcms-migrate', 'tcms-api']) {
    assert.equal(model.services[name].pull_policy, 'never', `${name} wird nie implizit gezogen`);
  }
  assert.equal(
    model.services['tcms-api'].image,
    `taxtronik/tcms-api:1.2.3@sha256:${'1'.repeat(64)}`,
  );
  assert.equal(
    model.services['tcms-migrate'].image,
    `taxtronik/tcms-migrate:1.2.3@sha256:${'2'.repeat(64)}`,
  );
  // Rollenpasswoerter erscheinen nie im Postgres-Log (Statement-Text bei Fehlern).
  const command = model.services['tcms-db'].command.join(' ');
  assert.match(command, /log_min_error_statement=panic/);
  assert.match(command, /log_error_verbosity=terse/);
});

// Nach einem Datenverlust lehnt deploy die leere Datenbank ab. Liefe tcms-migrate
// bei `up`, `start` oder `restart` von Hand mit, legte er trotzdem ein leeres
// Schema an, und die Rotation verdraengte die guten Dumps. Er steht deshalb in
// einem eigenen Profil, und kein Dienst haengt von ihm ab.
test('verwaltet: kein Aufruf mit dem Profil tcms startet tcms-migrate mit', dynamic, () => {
  const { services } = managedModel(undefined, { profiles: ['tcms'] });
  assert.ok(services['tcms-db'] && services['tcms-api']);
  assert.equal(services['tcms-migrate'], undefined);
  for (const [name, service] of Object.entries(managedModel().services)) {
    assert.ok(!Object.hasOwn(service.depends_on ?? {}, 'tcms-migrate'), name);
    // tcms-api verbindet sich nach einem Neustart von tcms-db selbst neu.
    if (name.startsWith('tcms-')) assert.notEqual(service.depends_on?.['tcms-db']?.restart, true);
  }
});

// `./taxtronik tcms restore` migriert die neue Datenbank, bevor sie eingesetzt
// wird; tcms-api kennt immer nur tcms.
test('verwaltet: nur tcms-migrate folgt der Datenbank eines Restores', dynamic, () => {
  const datenbanken = (extra = {}) => {
    const { services } = managedModel({ ...BASE_ENV, ...TCMS_ENV, ...extra });
    const migrate = services['tcms-migrate'].environment;
    return [
      migrate.TCMS_DB_SUPERUSER_URL,
      migrate.TCMS_DB_OWNER_URL,
      services['tcms-api'].environment.DATABASE_URL,
    ].map((url) => new URL(url).pathname);
  };
  assert.deepEqual(datenbanken(), ['/tcms', '/tcms', '/tcms']);
  assert.deepEqual(datenbanken({ _TAXTRONIK_INTERNAL_TCMS_MIGRATE_DB: 'tcms_restore_neu' }), [
    '/tcms_restore_neu',
    '/tcms_restore_neu',
    '/tcms',
  ]);
});

test('verwaltet: jeder Dienst erhaelt nur seine eigenen Geheimnisse', dynamic, () => {
  const model = managedModel();
  const env = (name) => model.services[name].environment ?? {};
  const values = (name) => Object.values(env(name)).join('\n');

  assert.deepEqual(Object.keys(env('tcms-api')).sort(), [
    'DATABASE_URL',
    'HOST',
    'NODE_ENV',
    'PORT',
    'TCMS_ACTOR_PUBLIC_KEYS',
    'TCMS_CODE_SCHLUESSEL',
    'TCMS_LOG_LEVEL',
    'TCMS_SERVICE_TOKENS',
  ]);
  assert.equal(env('tcms-api').TCMS_CODE_SCHLUESSEL, SECRET.codeKeys.join(','));
  assert.doesNotMatch(
    JSON.stringify(model.services['tcms-api'].healthcheck),
    /CODE_SCHLUESSEL|wegwerfCodeSchluessel/,
    'Healthcheck ohne Code-Schluessel',
  );
  assert.match(env('tcms-api').DATABASE_URL, /^postgresql:\/\/tcms_app:[^@]+@tcms-db:5432\/tcms$/);
  for (const secret of [SECRET.super, SECRET.owner, kanzlei.privat, portal.privat]) {
    assert.ok(
      !values('tcms-api').includes(secret),
      'tcms-api ohne Superuser/Owner/privaten Schluessel',
    );
  }
  assert.deepEqual(Object.keys(env('tcms-db')).sort(), [
    'POSTGRES_DB',
    'POSTGRES_PASSWORD',
    'POSTGRES_USER',
  ]);
  assert.deepEqual(Object.keys(env('tcms-migrate')).sort(), [
    'TCMS_DB_APP_PASSWORD',
    'TCMS_DB_OWNER_PASSWORD',
    'TCMS_DB_OWNER_URL',
    'TCMS_DB_SUPERUSER_URL',
  ]);
  const eigener = (z) => [z.token, z.privat, z.kid];
  for (const [name, eigen, fremd] of [
    ['app', eigener(kanzlei), eigener(portal)],
    ['worker', eigener(kanzlei), eigener(portal)],
    ['portal', eigener(portal), eigener(kanzlei)],
  ]) {
    for (const secret of [SECRET.super, SECRET.owner, SECRET.app, listen.tokens, ...fremd]) {
      assert.ok(
        !values(name).includes(secret),
        `${name} ohne TCMS-Datenbankzugang, Token-Liste und fremden Zugang`,
      );
    }
    assert.deepEqual(
      [env(name).TCMS_SERVICE_TOKEN, env(name).TCMS_ACTOR_PRIVATE_KEY, env(name).TCMS_ACTOR_KEY_ID],
      eigen,
      name,
    );
    assert.equal(env(name).TCMS_URL, 'http://tcms-api:3200', name);
  }
  for (const name of Object.keys(model.services)) {
    if (name === 'tcms-db' || name === 'tcms-migrate') continue;
    assert.ok(
      !values(name).includes(SECRET.super),
      `${name} kennt das TCMS-Superuser-Passwort nicht`,
    );
  }
  // Code-Schluessel: ausser tcms-api kennt ihn kein Dienst (auch nicht
  // tcms-migrate, tcms-db, app oder worker), weder als Wert noch als Name.
  for (const [name, service] of Object.entries(model.services)) {
    if (name === 'tcms-api') continue;
    const text = JSON.stringify(service);
    assert.doesNotMatch(text, /CODE_SCHLUESSEL/, `${name} ohne Code-Schluessel`);
    for (const key of SECRET.codeKeys)
      assert.ok(!text.includes(key), `${name} ohne Code-Schluessel`);
  }
});

// Compose reicht Listen und Zugaenge unveraendert durch: Was app, worker und portal in
// ihrer Umgebung finden, passt nach dem Vertrag zu den Listen von tcms-api.
test('verwaltet: jeder Zugang gilt am Dienst nur fuer seinen Aufrufer', dynamic, async () => {
  const { services } = managedModel();
  const api = services['tcms-api'].environment;
  const listenDerApi = {
    tokens: api.TCMS_SERVICE_TOKENS,
    schluessel: api.TCMS_ACTOR_PUBLIC_KEYS,
  };
  const zugang = (name) => {
    const e = services[name].environment;
    return {
      token: e.TCMS_SERVICE_TOKEN,
      kid: e.TCMS_ACTOR_KEY_ID,
      privat: e.TCMS_ACTOR_PRIVATE_KEY,
    };
  };
  for (const name of ['app', 'worker']) {
    await pruefeListen('tcms', listenDerApi, { kanzlei: zugang(name), portal: zugang('portal') });
    await assert.rejects(
      pruefeListen('tcms', listenDerApi, { portal: zugang(name) }),
      /portal: Token/,
    );
  }
  for (const [name, service] of Object.entries(services)) {
    if (name === 'portal') continue;
    const text = JSON.stringify(service);
    assert.ok(!text.includes(portal.privat), `${name} kennt den Schluessel des Portals`);
    if (name !== 'tcms-api') {
      assert.ok(!text.includes(portal.token), `${name} kennt das Token des Portals`);
    }
  }
});

test('Pflichtwerte brechen nur ab, wenn die TCMS-Datei geladen ist', dynamic, () => {
  for (const key of [
    'TCMS_DB_SUPERUSER_PASSWORD',
    'TCMS_DB_OWNER_PASSWORD',
    'TCMS_DB_APP_PASSWORD',
    'TCMS_SERVICE_TOKENS',
    'TCMS_ACTOR_PUBLIC_KEYS',
    'TCMS_CODE_SCHLUESSEL',
    'TCMS_VERSION',
  ]) {
    const values = { ...BASE_ENV, ...TCMS_ENV };
    delete values[key];
    const managed = composeConfig([BASE, APP, TCMS], values);
    assert.notEqual(managed.status, 0, `${key} fehlt, Compose muss abbrechen`);
    assert.match(managed.stderr, new RegExp(`${key} fehlt - \\./taxtronik tcms`), key);
    const off = composeConfig([BASE, APP], values, { profiles: [] });
    assert.equal(off.status, 0, `${key}: ohne TCMS-Datei kein Abbruch\n${off.stderr}`);
  }
});
