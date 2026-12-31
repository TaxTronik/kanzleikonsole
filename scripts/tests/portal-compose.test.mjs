// Dienst `portal` in docker-compose.app.yml (docs/adr/0027): Wer den Portalprozess
// übernimmt, soll dort nichts finden, was der Kanzlei gehört.
//
// Maschinell gelten hier:
// - Umgebung: genau die aufgeführten Variablen. Eine neue braucht hier einen Eintrag,
//   damit niemand nebenbei einen Zugang der Kanzlei weiterreicht.
// - Herkunft: Kein Geheimnis eines anderen Dienstes steht im Portal, keines des Portals
//   in einem anderen Dienst als dem, der es prüft (Postgres, Redis, SeaweedFS).
// - Härtung und Image wie beim Dienst `app`, kein Volume.
// - Der Kanzleiprozess hat keine Verbindung mit BYPASSRLS.
//
// Fachkatalog: ACCESS-TENANT-RLS-001
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import yaml from 'js-yaml';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const COMPOSE_DIR = join(ROOT, 'infra/compose');
const SCHEMA = yaml.DEFAULT_SCHEMA.extend(
  ['scalar', 'sequence', 'mapping'].flatMap((kind) =>
    ['!override', '!reset'].map((tag) => new yaml.Type(tag, { kind, construct: (v) => v })),
  ),
);
const dateien = readdirSync(COMPOSE_DIR)
  .filter((name) => /^docker-compose.*\.yml$/.test(name))
  .map((name) => yaml.load(readFileSync(join(COMPOSE_DIR, name), 'utf8'), { schema: SCHEMA }));
const { services } = yaml.load(readFileSync(join(COMPOSE_DIR, 'docker-compose.app.yml'), 'utf8'));
const { app, portal } = services;

/** Namen der `.env`-Werte, die ein Dienst über alle Dateien hinweg erhält. */
function quellen(dienst) {
  const text = dateien
    .map(({ services: s = {} }) => JSON.stringify([s[dienst]?.environment, s[dienst]?.command]))
    .join('\n');
  return new Set([...text.matchAll(/\$\{([A-Z0-9_]+)/g)].map(([, name]) => name));
}
const alleDienste = [...new Set(dateien.flatMap(({ services: s = {} }) => Object.keys(s)))];

const PORTAL_UMGEBUNG = [
  'APP_VERSION',
  'AUTH_SECRET',
  'DATABASE_APP_POOL_MAX',
  'DATABASE_APP_URL',
  'KEEP_ALIVE_TIMEOUT',
  'LESEDIENST_URL',
  'NEXTAUTH_TRUST_HOST',
  'NEXTAUTH_URL',
  'NODE_ENV',
  'PORTAL_COOKIE_DOMAIN',
  'PORTAL_PUBLIC_URL',
  'REDIS_URL',
  'S3_ACCESS_KEY',
  'S3_BUCKET_GWG',
  'S3_ENDPOINT',
  'S3_REGION',
  'S3_SECRET_KEY',
  'TAXTRONIK_PROZESS',
  'TCMS_ACTOR_KEY_ID',
  'TCMS_ACTOR_PRIVATE_KEY',
  'TCMS_DEPLOYMENT',
  'TCMS_SERVICE_TOKEN',
  'TCMS_URL',
  'TRUST_PROXY_HOPS',
  'TRUST_PROXY_REQUIRED',
  'TZ',
];

test('Portal: genau diese Variablen', () => {
  assert.deepEqual(Object.keys(portal.environment).sort(), PORTAL_UMGEBUNG);
  for (const datei of dateien) {
    const service = datei.services?.portal;
    if (!service) continue;
    assert.equal(service.env_file, undefined, 'env_file gäbe dem Portal die ganze .env');
    for (const name of Object.keys(service.environment ?? {})) {
      assert.ok(PORTAL_UMGEBUNG.includes(name) || name.startsWith('FIBU_'), name);
    }
  }
});

test('Portal: eigene Rolle, eigene Zugänge, eigene Adresse', () => {
  const env = portal.environment;
  assert.equal(env.TAXTRONIK_PROZESS, 'portal');
  assert.match(
    env.DATABASE_APP_URL,
    /^postgresql:\/\/taxtronik_portal:\$\{TAXTRONIK_PORTAL_PASSWORD:\?/,
  );
  assert.match(
    env.REDIS_URL,
    /^redis:\/\/portal:\$\{REDIS_PASSWORD_PORTAL:\?.*@redis-portal:6379$/,
  );
  assert.equal(env.S3_ACCESS_KEY, '${S3_ACCESS_KEY}-portal');
  assert.match(env.S3_SECRET_KEY, /^\$\{S3_SECRET_KEY_PORTAL:\?/);
  assert.match(env.AUTH_SECRET, /^\$\{PORTAL_AUTH_SECRET:\?/);
  // Auth.js rechnet mit NEXTAUTH_URL; im Portal ist das dessen Adresse.
  assert.match(env.NEXTAUTH_URL, /^\$\{PORTAL_PUBLIC_URL:\?/);
  assert.match(env.PORTAL_PUBLIC_URL, /^\$\{PORTAL_PUBLIC_URL:\?/);
});

// Werte ohne Geheimnis, die das Portal mit anderen Diensten teilt.
const GEMEINSAM = new Set([
  'FIBU_DEPLOYMENT',
  'FIBU_URL',
  'KEEP_ALIVE_TIMEOUT',
  'NEXTAUTH_TRUST_HOST',
  'PORTAL_PUBLIC_URL',
  'S3_ACCESS_KEY',
  'TAXTRONIK_VERSION',
  'TCMS_DEPLOYMENT',
  'TCMS_URL',
  'TRUST_PROXY_HOPS',
  'TRUST_PROXY_REQUIRED',
]);

test('kein Geheimnis der Kanzlei im Portal, keines des Portals in der Kanzlei', () => {
  const eigene = [...quellen('portal')].filter((name) => !GEMEINSAM.has(name));
  // Wer ein Passwort des Portals kennt: der Dienst, der es prüft.
  const pruefer = {
    postgres: ['TAXTRONIK_PORTAL_PASSWORD'],
    'redis-portal': ['REDIS_PASSWORD_PORTAL'],
    seaweedfs: ['S3_SECRET_KEY_PORTAL'],
  };
  for (const dienst of alleDienste.filter((name) => name !== 'portal')) {
    const geteilt = eigene.filter((name) => quellen(dienst).has(name));
    assert.deepEqual(geteilt, pruefer[dienst] ?? [], dienst);
  }
  assert.ok(eigene.includes('PORTAL_AUTH_SECRET') && eigene.includes('TCMS_PORTAL_SERVICE_TOKEN'));
});

test('Portal: Image, Härtung und Neustart wie der Kanzleiprozess', () => {
  for (const feld of [
    'image',
    'restart',
    'read_only',
    'tmpfs',
    'cap_drop',
    'security_opt',
    'pids_limit',
    'logging',
    'stop_grace_period',
    'healthcheck',
    'command',
  ]) {
    assert.deepEqual(portal[feld], app[feld], feld);
  }
  // Statt des Redis der Kanzlei das eigene; ClamAV fragt für das Portal der Worker.
  const { redis, ...uebrige } = app.depends_on;
  delete uebrige.clamav;
  assert.deepEqual(portal.depends_on, { ...uebrige, 'redis-portal': redis });
  assert.equal(portal.read_only, true);
  assert.deepEqual(portal.cap_drop, ['ALL']);
  assert.match(portal.mem_limit, /^\$\{PORTAL_MEM_LIMIT:-\d+g\}$/);
  for (const feld of ['volumes', 'cap_add', 'devices', 'privileged', 'user', 'network_mode']) {
    assert.equal(portal[feld], undefined, feld);
  }
});

test('Host-Ports der Webdienste: verschieden und nur an der eingestellten Adresse', () => {
  assert.deepEqual(app.ports, ['${APP_BIND:-127.0.0.1}:${APP_BIND_PORT:-3000}:3000']);
  assert.deepEqual(portal.ports, ['${APP_BIND:-127.0.0.1}:${PORTAL_BIND_PORT:-3001}:3000']);
});

test('Kanzlei: eigene Prozessrolle und keine Verbindung mit BYPASSRLS', () => {
  assert.equal(app.environment.TAXTRONIK_PROZESS, 'kanzlei');
  for (const name of ['DATABASE_URL', 'DATABASE_DRILL_URL', 'PORTAL_COOKIE_DOMAIN']) {
    assert.equal(app.environment[name], undefined, name);
  }
  assert.match(app.environment.PORTAL_PUBLIC_URL, /^\$\{PORTAL_PUBLIC_URL:\?/);
  // Nur der Worker verbindet als Owner und Drill, dazu migrate und die Werkzeuge.
  assert.ok(services.worker.environment.DATABASE_URL.startsWith('postgresql://taxtronik_owner:'));
});

test('Webdienste, Worker und Lesedienst enden auf SIGTERM auch während des Starts', () => {
  for (const name of ['app', 'portal', 'worker', 'lesedienst']) {
    assert.equal(services[name].init, true, name);
  }
});

test('Puffer langsamer Empfänger: Der Kernel hält je Antwort höchstens 256 KB', () => {
  for (const dienst of [app, portal]) {
    assert.equal(dienst.sysctls['net.ipv4.tcp_wmem'], '4096 16384 262144');
  }
});
