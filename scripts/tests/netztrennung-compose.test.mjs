// Netztrennung von Object-Store und Redis (ADR 0005) sowie feste Vorgaben der
// Compose-Dateien, die ohne Prüfung unbemerkt verloren gehen.
//
// Maschinell gelten hier:
// - Im Netz `default` (taxtronik) mit SeaweedFS und Redis hängen nur eigene
//   Dienste. Ein Dienst ohne `networks` landet dort von selbst; deshalb prüft
//   der statische Teil jede Compose-Datei gegen eine feste Liste.
// - n8n, ClamAV, Risk-Layer, eric-bridge und Traefik teilen kein Netz mit
//   SeaweedFS oder Redis.
// - SeaweedFS: Master, Filer, Volume-Server und Metriken lauschen nur auf
//   127.0.0.1 im Container, im Netz ist nur das S3-Gateway erreichbar. Auf dem
//   Host ist nur der S3-Port veröffentlicht, an Loopback.
// - n8n: SSRF-Schutz eingeschaltet; freigegeben sind App, eigene Domain und der
//   konfigurierte Mailserver.
// - Postgres: JIT aus (die RLS-Policies machen kurze Abfragen teuer genug, dass
//   der Planer sonst kompiliert).
//
// Der dynamische Teil braucht nur den Docker-Client (wie tcms-compose.test.mjs):
// lokal ohne Client übersprungen, in CI (CI=true) Pflicht.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import yaml from 'js-yaml';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const COMPOSE_DIR = join(ROOT, 'infra/compose');
const BASE = join(COMPOSE_DIR, 'docker-compose.yml');
const APP = join(COMPOSE_DIR, 'docker-compose.app.yml');
const DEV = join(COMPOSE_DIR, 'docker-compose.dev.yml');
const TRAEFIK = join(COMPOSE_DIR, 'docker-compose.traefik.yml');
const ENTRYPOINT = join(ROOT, 'infra/scripts/seaweedfs-entrypoint.sh');

// Eigene Dienste, die SeaweedFS und Redis im Netz sehen dürfen.
const DATENNETZ = [
  'app',
  'backup-dir-init',
  'migrate',
  'postgres',
  'redis',
  'seaweedfs',
  'seaweedfs-init',
  'worker',
];
const FREMD = ['clamav', 'eric-bridge', 'n8n', 'n8n-runner', 'risk-layer', 'traefik'];

// `!override`/`!reset` aus docker-compose.ci.yml: für diese Prüfung zählt der Inhalt.
const SCHEMA = yaml.DEFAULT_SCHEMA.extend(
  ['scalar', 'sequence', 'mapping'].flatMap((kind) =>
    ['!override', '!reset'].map((tag) => new yaml.Type(tag, { kind, construct: (v) => v })),
  ),
);
const load = (file) => yaml.load(readFileSync(file, 'utf8'), { schema: SCHEMA });
const networksOf = (service) => {
  if (service.network_mode !== undefined) return [`network_mode:${service.network_mode}`];
  const nets = service.networks ?? { default: null };
  return (Array.isArray(nets) ? nets : Object.keys(nets)).sort();
};
const members = (services, network) =>
  Object.entries(services)
    .filter(([, service]) => networksOf(service).includes(network))
    .map(([name]) => name)
    .sort();

// ---------------------------------------------------------------------------
// Statisch: Rohdateien
// ---------------------------------------------------------------------------

test('nur eigene Dienste hängen (ausdrücklich oder stillschweigend) im Datennetz', () => {
  const basis = load(BASE).services;
  const appServices = load(APP).services;
  for (const file of readdirSync(COMPOSE_DIR).filter((f) => /^docker-compose.*\.yml$/.test(f))) {
    for (const [name, service] of Object.entries(load(join(COMPOSE_DIR, file)).services ?? {})) {
      // Overrides ohne networks-Block übernehmen die Netze der Grunddefinition.
      const grund = basis[name] ?? appServices[name];
      const wirksam = service.networks === undefined && grund ? grund : service;
      if (!networksOf(wirksam).includes('default')) continue;
      assert.ok(
        DATENNETZ.includes(name),
        `${file}: ${name} hängt im Netz von SeaweedFS und Redis; networks: setzen`,
      );
    }
  }
});

test('SeaweedFS: nur das S3-Gateway lauscht im Netz, Rest auf Loopback', () => {
  const { command, ports } = load(BASE).services.seaweedfs;
  for (const flag of ['-ip=127.0.0.1', '-ip.bind=127.0.0.1', '-s3.ip.bind=0.0.0.0']) {
    assert.ok(command.includes(flag), `${flag} fehlt`);
  }
  // Weitere Protokolle des Gateways, die mit -s3 sonst von selbst starten.
  for (const flag of ['-s3.port.iceberg=0', '-s3.port.lance=0']) {
    assert.ok(command.includes(flag), `${flag} fehlt`);
  }
  assert.equal(ports.length, 1, 'nur der S3-Port auf dem Host');
  assert.match(ports[0], /^127\.0\.0\.1:\$\{SEAWEED_S3_PORT:-8333\}:8333$/);
});

test('SeaweedFS-Einstieg setzt flüchtige Schlüssel für Volume-Server und Filer', () => {
  const script = readFileSync(ENTRYPOINT, 'utf8');
  for (const name of [
    'WEED_JWT_SIGNING_KEY',
    'WEED_JWT_FILER_SIGNING_KEY',
    'WEED_JWT_FILER_SIGNING_READ_KEY',
  ]) {
    assert.match(script, new RegExp(`^export ${name}$`, 'm'), name);
  }
  assert.match(script, /\/dev\/urandom/);
});

for (const [label, file, freigabe] of [
  ['Produktion', APP, /^app\$\{STAFF_COOKIE_DOMAIN:\+,\}/],
  ['Entwicklung', DEV, /^app,host\.docker\.internal,mailhog\$/],
]) {
  test(`${label}: n8n mit SSRF-Schutz, App freigegeben`, () => {
    const { environment } = load(file).services.n8n;
    assert.equal(environment.N8N_SSRF_PROTECTION_ENABLED, 'true');
    assert.match(environment.N8N_SSRF_ALLOWED_HOSTNAMES, freigabe);
    assert.equal(environment.N8N_SSRF_ALLOWED_IP_RANGES, '${N8N_SSRF_ALLOWED_IP_RANGES:-}');
    // Die Sperrliste bleibt die Vorgabe des Images (private Bereiche).
    assert.equal(environment.N8N_SSRF_BLOCKED_IP_RANGES, undefined);
  });
}

test('Postgres: JIT ist für alle Verbindungen abgeschaltet', () => {
  const { command } = load(BASE).services.postgres;
  const stelle = command.indexOf('jit=off');
  assert.ok(stelle > 0, 'jit=off fehlt');
  assert.equal(command[stelle - 1], '-c');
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
  S3_SECRET_KEY_WEB: 'wegwerfsk-web',
  S3_SECRET_KEY_WORKER: 'wegwerfsk-worker',
  S3_SECRET_KEY_INIT: 'wegwerfsk-init',
  N8N_ENCRYPTION_KEY: 'wegwerf-n8n-key',
  N8N_RUNNERS_AUTH_TOKEN: 'wegwerf-n8n-runner-token',
  N8N_DB_PASSWORD: 'wegwerf-n8n-db',
  TRAEFIK_ACME_EMAIL: 'admin@example.test',
  TRAEFIK_DYNAMIC_CONFIG_PATH: '/tmp/traefik-dynamic.yml',
};

function composeModel(files, extra = {}, profiles = []) {
  const envFile = join(mkdtempSync(join(tmpdir(), 'netztrennung-compose-')), 'test.env');
  writeFileSync(
    envFile,
    Object.entries({ ...BASE_ENV, ...extra })
      .map(([key, value]) => `${key}=${value}\n`)
      .join(''),
    { mode: 0o600 },
  );
  const args = ['compose', ...profiles.flatMap((p) => ['--profile', p])];
  args.push(...files.flatMap((file) => ['-f', file]), '--env-file', envFile);
  // Hermetisch: keine geerbten Compose-/Secret-Werte aus der Shell des Testlaufs.
  const env = Object.fromEntries(
    Object.entries(process.env).filter(
      ([key]) => !/^(COMPOSE_|N8N_|SEAWEED_|REDIS_|STAFF_|AUDIT_)/.test(key) && !(key in BASE_ENV),
    ),
  );
  const result = spawnSync('docker', [...args, 'config', '--format', 'json'], {
    encoding: 'utf8',
    env,
  });
  assert.equal(result.status, 0, result.stderr);
  return JSON.parse(result.stdout);
}

const loopbackPorts = (service) =>
  (service.ports ?? []).map((port) => `${port.host_ip}:${port.published}:${port.target}`);

test('Produktion mit allen Profilen: Netze und Mitglieder', dynamic, () => {
  const model = composeModel([BASE, APP, TRAEFIK], {}, ['risk-layer', 'elster']);
  const { services, networks } = model;
  assert.deepEqual(members(services, 'default'), DATENNETZ);
  assert.deepEqual(members(services, 'n8n'), ['app', 'n8n', 'postgres', 'worker']);
  assert.deepEqual(members(services, 'dienste'), [
    'app',
    'clamav',
    'eric-bridge',
    'risk-layer',
    'worker',
  ]);
  assert.deepEqual(members(services, 'proxy'), ['app', 'n8n', 'traefik']);
  // Feste Namen: Sicherung, Restore und fibu-Bucket-Init hängen Hilfscontainer
  // mit `--network taxtronik` an den Object-Store.
  assert.equal(networks.default.name, 'taxtronik');
  assert.equal(networks.n8n.name, 'taxtronik-n8n');
  assert.equal(networks.dienste.name, 'taxtronik-dienste');
  assert.equal(networks.proxy.name, 'taxtronik-proxy');

  for (const name of FREMD) {
    const gemeinsam = networksOf(services[name]).filter((net) =>
      ['seaweedfs', 'redis'].some((ziel) => networksOf(services[ziel]).includes(net)),
    );
    assert.deepEqual(gemeinsam, [], `${name} teilt ein Netz mit SeaweedFS oder Redis`);
  }
});

test('Basis allein und voller Aufruf ordnen die Infrastruktur gleich zu', dynamic, () => {
  // `compose --infra up` lädt nur die Basisdatei. Abweichende Netze ließen
  // Postgres und ClamAV bei jedem Wechsel der Aufrufart neu entstehen.
  const infra = composeModel([BASE]).services;
  const voll = composeModel([BASE, APP, TRAEFIK]).services;
  for (const name of Object.keys(infra)) {
    assert.deepEqual(networksOf(voll[name]), networksOf(infra[name]), name);
  }
});

test('Host-Ports: S3, Postgres und ClamAV nur an Loopback, Redis nur im Dev-Stack', dynamic, () => {
  const prod = composeModel([BASE, APP]).services;
  assert.deepEqual(loopbackPorts(prod.seaweedfs), ['127.0.0.1:8333:8333']);
  assert.deepEqual(loopbackPorts(prod.postgres), ['127.0.0.1:5432:5432']);
  assert.deepEqual(loopbackPorts(prod.clamav), ['127.0.0.1:3310:3310']);
  assert.deepEqual(loopbackPorts(prod.redis), []);
  const dev = composeModel([BASE, DEV]).services;
  assert.deepEqual(loopbackPorts(dev.seaweedfs), ['127.0.0.1:8333:8333']);
  assert.deepEqual(loopbackPorts(dev.redis), ['127.0.0.1:6380:6379']);
});

test('Entwicklung: n8n und Mailhog ohne Zugriff auf SeaweedFS und Redis', dynamic, () => {
  const { services } = composeModel([BASE, DEV]);
  assert.deepEqual(members(services, 'default'), [
    'postgres',
    'redis',
    'seaweedfs',
    'seaweedfs-init',
  ]);
  assert.deepEqual(members(services, 'n8n'), ['mailhog', 'n8n', 'postgres']);
});

test(
  'n8n-Freigaben: App, eigene Domain und Mailserver, ergänzt um Werte aus der .env',
  dynamic,
  () => {
    const erlaubt = (files, extra) =>
      composeModel(files, extra).services.n8n.environment.N8N_SSRF_ALLOWED_HOSTNAMES;
    // Mail-Nodes laufen durch denselben Schutz; Mailserver stehen oft im LAN.
    assert.equal(erlaubt([BASE, APP], {}), 'app,smtp.example.test');
    assert.equal(
      erlaubt([BASE, APP], {
        STAFF_COOKIE_DOMAIN: 'staff.example.test',
        N8N_SSRF_ALLOWED_HOSTNAMES: 'dms.example.test,*.lan.example.test',
      }),
      'app,staff.example.test,smtp.example.test,dms.example.test,*.lan.example.test',
    );
    assert.equal(erlaubt([BASE, DEV], {}), 'app,host.docker.internal,mailhog');
  },
);
