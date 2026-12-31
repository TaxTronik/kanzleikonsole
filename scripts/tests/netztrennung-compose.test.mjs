// Netztrennung von Object-Store und Redis (ADR 0005) sowie feste Vorgaben der
// Compose-Dateien, die ohne Prüfung unbemerkt verloren gehen.
//
// Maschinell gelten hier:
// - Im Netz `daten` (taxtronik-daten) mit SeaweedFS und Redis hängen nur eigene
//   Dienste; der statische Teil prüft jede Compose-Datei gegen eine feste Liste.
// - Jeder Dienst nennt seine Netze.
// - Netze, die Installationen schon haben, ändern sich nicht; sonst scheitert das
//   Update an den Containern, die noch darin hängen.
// - Das Portal teilt ein Netz nur mit Diensten, die es nutzt, nie mit app oder dem
//   Redis der Kanzlei; mit dem Worker nur das Netz seines eigenen Redis.
// - n8n, ClamAV, Risk-Layer, eric-bridge und Traefik teilen kein Netz mit
//   SeaweedFS oder Redis; ebenso der Lesedienst, der fremde Dateien auswertet.
// - Einen Weg ins Internet haben nur die Dienste, die ihn brauchen (ADR 0019);
//   jeder steht dafür in einem eigenen Netz.
// - SeaweedFS: Master, Filer, Volume-Server und Metriken lauschen nur auf
//   127.0.0.1 im Container, im Netz ist nur das S3-Gateway erreichbar.
// - Host-Ports der Infrastruktur gibt es nur im Dev-Stack, an Loopback.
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

// Eigene Dienste, die SeaweedFS und das Redis der Kanzlei im Netz sehen dürfen.
const DATENNETZ = [
  'app',
  'migrate',
  'postgres',
  'redis',
  'seaweedfs',
  'seaweedfs-init',
  'werkzeug',
  'werkzeug-ausgang',
  'worker',
];
// Nur als Einmal-Container (werkzeug-compose.test.mjs), nicht Teil des Stacks.
const WERKZEUG = ['werkzeug', 'werkzeug-ausgang'];
const FREMD = ['clamav', 'eric-bridge', 'lesedienst', 'n8n', 'n8n-runner', 'risk-layer', 'traefik'];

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

test('jeder Dienst nennt seine Netze, im Datennetz hängen nur eigene', () => {
  const basis = load(BASE).services;
  const appServices = load(APP).services;
  for (const file of readdirSync(COMPOSE_DIR).filter((f) => /^docker-compose.*\.yml$/.test(f))) {
    for (const [name, service] of Object.entries(load(join(COMPOSE_DIR, file)).services ?? {})) {
      // Overrides ohne networks-Block übernehmen die Netze der Grunddefinition.
      const grund = basis[name] ?? appServices[name];
      const wirksam = service.networks === undefined && grund ? grund : service;
      assert.ok(!networksOf(wirksam).includes('default'), `${file}: ${name} nennt keine Netze`);
      if (!networksOf(wirksam).includes('daten')) continue;
      assert.ok(DATENNETZ.includes(name), `${file}: ${name} hängt im Netz von SeaweedFS und Redis`);
    }
  }
});

// Compose löscht ein geändertes Netz, um es neu anzulegen. Beim Update hängen darin noch app,
// worker und n8n (start_infra ersetzt zuerst nur die Infrastruktur) oder ein eigener
// Reverse-Proxy: Das Löschen scheitert, nachdem PostgreSQL und ClamAV schon gestoppt sind.
// Ein neuer Name allein genügt nicht, Compose vergleicht nach dem Schlüssel.
test('Netze bestehender Installationen behalten Schlüssel, Namen und Definition', () => {
  const intern = { internal: true };
  const bestand = {
    default: ['taxtronik', {}],
    n8n: ['taxtronik-n8n', {}],
    dienste: ['taxtronik-dienste', {}],
    proxy: ['taxtronik-proxy', {}],
    'n8n-runner': ['taxtronik-n8n-runner', intern],
    'tcms-backend': ['taxtronik-tcms-backend', intern],
    'tcms-frontend': ['taxtronik-tcms-frontend', intern],
    'fibu-backend': ['taxtronik-fibu-backend', intern],
    'fibu-frontend': ['taxtronik-fibu-frontend', intern],
    'fibu-egress': ['taxtronik-fibu-egress', {}],
  };
  const jetzt = Object.assign(
    {},
    ...['', '.app', '.traefik', '.tcms', '.fibu', '.fibu-anbindung'].map(
      (teil) => load(join(COMPOSE_DIR, `docker-compose${teil}.yml`)).networks ?? {},
    ),
  );
  assert.ok(Object.keys(jetzt).length > 10, 'Netze gelesen');
  for (const [schluessel, netz] of Object.entries(jetzt)) {
    const bekannt = Object.entries(bestand).find(
      ([alt, [name]]) => alt === schluessel || name === netz.name,
    );
    if (!bekannt) continue;
    const [alt, [name, definition]] = bekannt;
    assert.deepEqual([schluessel, netz], [alt, { name, ...definition }], schluessel);
  }
});

// Ohne Grenze legt ein Dienst, der Prozesse ohne Ende startet, den ganzen Host lahm.
test('jeder Dienst hat eine Prozessgrenze', () => {
  // Postgres startet je Verbindung einen Prozess, der Lesedienst höchstens zwei Leser.
  const abweichend = { postgres: 512, lesedienst: 128 };
  const grund = { ...load(APP).services, ...load(BASE).services };
  for (const file of readdirSync(COMPOSE_DIR).filter((f) => /^docker-compose.*\.yml$/.test(f))) {
    for (const [name, service] of Object.entries(load(join(COMPOSE_DIR, file)).services ?? {})) {
      const grenze = service.pids_limit ?? grund[name]?.pids_limit;
      assert.equal(grenze, abweichend[name] ?? 256, `${file}: ${name}`);
    }
  }
});

test('SeaweedFS: nur das S3-Gateway lauscht im Netz, Rest auf Loopback', () => {
  const { command } = load(BASE).services.seaweedfs;
  for (const flag of ['-ip=127.0.0.1', '-ip.bind=127.0.0.1', '-s3.ip.bind=0.0.0.0']) {
    assert.ok(command.includes(flag), `${flag} fehlt`);
  }
  // Weitere Protokolle des Gateways, die mit -s3 sonst von selbst starten.
  for (const flag of ['-s3.port.iceberg=0', '-s3.port.lance=0']) {
    assert.ok(command.includes(flag), `${flag} fehlt`);
  }
  const { ports } = load(DEV).services.seaweedfs;
  assert.deepEqual(ports, ['127.0.0.1:${SEAWEED_S3_PORT:-8333}:8333'], 'nur der S3-Port');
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
  TRAEFIK_ACME_EMAIL: 'admin@example.test',
  TRAEFIK_DYNAMIC_CONFIG_PATH: '/tmp/traefik-dynamic.yml',
};

const ALLE_PROFILE = ['risk-layer', 'elster', 'tcms', 'fibu'];
const OVERLAY_ENV = {
  TCMS_VERSION: '1.0.0',
  TCMS_DB_SUPERUSER_PASSWORD: 'wegwerf-tcms-su',
  TCMS_DB_OWNER_PASSWORD: 'wegwerf-tcms-owner',
  TCMS_DB_APP_PASSWORD: 'wegwerf-tcms-app',
  TCMS_SERVICE_TOKENS: 'kanzlei:wegwerf-tcms-token',
  TCMS_ACTOR_PUBLIC_KEYS: 'kanzlei:wegwerf:KANZLEI+SYSTEM=wegwerf-tcms-key',
  TCMS_CODE_SCHLUESSEL: 'wegwerf-tcms-code',
  FIBU_VERSION: '1.2.3',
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
  assert.deepEqual(
    members(services, 'daten'),
    DATENNETZ.filter((name) => !WERKZEUG.includes(name)),
  );
  assert.deepEqual(members(services, 'intern-n8n'), ['app', 'n8n', 'postgres', 'worker']);
  assert.deepEqual(members(services, 'intern-dienste'), [
    'app',
    'clamav',
    'eric-bridge',
    'risk-layer',
    'worker',
  ]);
  // n8n und Portal treffen sich in keinem Netz.
  assert.deepEqual(members(services, 'proxy'), ['app', 'n8n', 'traefik']);
  assert.deepEqual(members(services, 'portal-proxy'), ['portal', 'traefik']);
  // Feste Namen: Sicherung, Restore, fibu-Bucket-Init und der Werkzeug-Container
  // hängen sich von außen an diese Netze.
  assert.equal(networks.daten.name, 'taxtronik-daten');
  assert.equal(networks['intern-n8n'].name, 'taxtronik-intern-n8n');
  assert.equal(networks['intern-dienste'].name, 'taxtronik-intern-dienste');
  assert.equal(networks.proxy.name, 'taxtronik-proxy');
  assert.equal(networks['portal-proxy'].name, 'taxtronik-portal-proxy');

  // Wer den Portalprozess übernimmt, erreicht genau diese Dienste.
  const mitPortal = Object.fromEntries(
    networksOf(services.portal).map((netz) => [
      netz,
      members(services, netz).filter((name) => name !== 'portal'),
    ]),
  );
  assert.deepEqual(mitPortal, {
    'portal-daten': ['postgres', 'seaweedfs'],
    'portal-lesedienst': ['lesedienst'],
    'portal-proxy': ['traefik'],
    'portal-redis': ['redis-portal', 'worker'],
  });
  for (const netz of Object.keys(mitPortal)) {
    assert.equal(networks[netz].name, `taxtronik-${netz}`);
    assert.equal(networks[netz].internal === true, netz !== 'portal-proxy', netz);
  }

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

test('Weg ins Internet: nur wer ihn braucht, jeder in einem eigenen Netz', dynamic, () => {
  const overlays = ['tcms', 'fibu'].map((n) => join(COMPOSE_DIR, `docker-compose.${n}.yml`));
  for (const files of [
    [BASE, APP, TRAEFIK],
    [BASE, APP, TRAEFIK, ...overlays],
  ]) {
    const { services, networks } = composeModel(files, OVERLAY_ENV, ALLE_PROFILE);
    const offen = Object.entries(networks)
      .filter(([, netz]) => netz.internal !== true)
      .map(([name]) => name);
    const nachAussen = Object.fromEntries(offen.map((netz) => [netz, members(services, netz)]));
    assert.deepEqual(nachAussen, {
      proxy: ['app', 'n8n', 'traefik'],
      'portal-proxy': ['portal', 'traefik'],
      'worker-ausgang': ['worker'],
      'clamav-ausgang': ['clamav'],
      'eric-ausgang': ['eric-bridge'],
      ...(files.length > 3 ? { 'fibu-egress': ['fibu-worker'] } : {}),
    });
    // Ein Host-Port gilt nur, wenn der Dienst auch in einem offenen Netz steht.
    for (const [name, service] of Object.entries(services)) {
      if ((service.ports ?? []).length === 0) continue;
      assert.ok(
        networksOf(service).some((netz) => offen.includes(netz)),
        `${name} veröffentlicht Ports, steht aber nur in internen Netzen`,
      );
    }
  }
});

test(
  'Host-Ports der Infrastruktur: keine in Produktion, im Dev-Stack nur Loopback',
  dynamic,
  () => {
    const infra = ['postgres', 'redis', 'seaweedfs', 'clamav'];
    const prod = composeModel([BASE, APP]).services;
    for (const name of infra) assert.deepEqual(loopbackPorts(prod[name]), [], name);
    const dev = composeModel([BASE, DEV]);
    assert.deepEqual(
      infra.flatMap((name) => loopbackPorts(dev.services[name])),
      ['127.0.0.1:5432:5432', '127.0.0.1:6380:6379', '127.0.0.1:8333:8333', '127.0.0.1:3310:3310'],
    );
    // In einem internen Netz blieben die Ports ohne Wirkung.
    for (const netz of ['daten', 'intern-n8n', 'intern-dienste']) {
      assert.notEqual(dev.networks[netz].internal, true, netz);
    }
  },
);

// Das Portal muss clamd erreichen, und clamd kennt keine Anmeldung. Am laufenden Scanner
// prüft es verify:deploy-readiness.
test('clamd nimmt keine Betriebskommandos an und liest fremde Dateien nicht als root', () => {
  const zeilen = readFileSync(join(ROOT, 'infra/clamav/clamd.conf'), 'utf8').split('\n');
  for (const zeile of [
    'EnableShutdownCommand no',
    'EnableReloadCommand no',
    'EnableStatsCommand no',
    'User clamav',
  ]) {
    assert.ok(zeilen.includes(zeile), zeile);
  }
});

test('das Redis des Portals behält nichts und läuft ohne besondere Rechte', dynamic, () => {
  const { 'redis-portal': dienst, redis } = composeModel([BASE, APP]).services;
  assert.deepEqual(dienst.command, ['redis-server', '--save', '', '--appendonly', 'no']);
  assert.ok(!(dienst.volumes ?? []).some((volume) => volume.type === 'volume'));
  assert.equal(dienst.read_only, true);
  assert.equal(dienst.cap_add, undefined);
  assert.ok(Number(dienst.mem_limit) < Number(redis.mem_limit));
  assert.deepEqual(networksOf(dienst), ['portal-redis']);
  assert.equal(composeModel([BASE, DEV]).services['redis-portal'], undefined, 'lokal nur eines');
});

test('Entwicklung: n8n und Mailhog ohne Zugriff auf SeaweedFS und Redis', dynamic, () => {
  const { services } = composeModel([BASE, DEV]);
  assert.deepEqual(members(services, 'daten'), [
    'postgres',
    'redis',
    'seaweedfs',
    'seaweedfs-init',
  ]);
  assert.deepEqual(members(services, 'intern-n8n'), ['mailhog', 'n8n', 'postgres']);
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
