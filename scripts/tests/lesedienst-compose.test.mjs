// Lesedienst in docker-compose.app.yml (docs/adr/0024): Eine fremde Datei, die
// ihren Parser übernimmt, soll weder Zugänge noch ein Ziel finden.
//
// Maschinell gelten hier:
// - Umgebung: keine einzige Variable, kein env_file, kein Volume, kein Secret.
// - Netz: `lesedienst` mit app und worker, `portal-lesedienst` mit portal, beide intern;
//   kein veröffentlichter Port.
// - Härtung: read_only, no-new-privileges, cap_drop ALL, Grenzen für Speicher
//   (ohne Swap), Kerne und Prozesse. Die Speichergrenze fasst alle Leserprozesse.
// - Das Image läuft als `node`, der Healthcheck ersetzt den des Workers.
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
const read = (path) => readFileSync(join(ROOT, path), 'utf8');
const { services, networks } = yaml.load(readFileSync(APP, 'utf8'));
const dienst = services.lesedienst;

test('Lesedienst: Worker-Image ohne Umgebung, Volume, Port und Rechte', () => {
  assert.equal(dienst.image, services.worker.image);
  assert.deepEqual(dienst.command, ['node', '--enable-source-maps', 'dist/lesedienst.js']);
  for (const key of [
    'environment',
    'env_file',
    'secrets',
    'configs',
    'volumes',
    'volumes_from',
    'ports',
    'cap_add',
    'devices',
    'user',
    'privileged',
    'network_mode',
    'pid',
    'ipc',
    'extra_hosts',
  ]) {
    assert.equal(dienst[key], undefined, `Lesedienst ohne ${key}`);
  }
  assert.equal(dienst.read_only, true);
  assert.deepEqual(dienst.cap_drop, ['ALL']);
  assert.deepEqual(dienst.security_opt, ['no-new-privileges:true']);
  assert.deepEqual(dienst.tmpfs, ['/tmp:size=16m,mode=1777,noexec,nosuid,nodev']);
  assert.match(read('infra/docker/Dockerfile.worker'), /^USER node$/m);
});

test('Lesedienst: Grenzen passen zu Plätzen und Speichergrenzen des Dienstes', () => {
  const mb = [...read('packages/lesedienst/src/protokoll.ts').matchAll(/speicherMb: (\d+)/g)];
  const plaetze = /const PLAETZE = (\d+);/.exec(read('packages/lesedienst/src/dienst/dienst.ts'));
  assert.ok(mb.length >= 7 && plaetze, 'Grenzen im Quelltext nicht gefunden');
  const leser = Number(plaetze[1]) * Math.max(...mb.map(([, wert]) => Number(wert)));
  assert.equal(dienst.mem_limit, '2560m');
  assert.equal(dienst.memswap_limit, dienst.mem_limit, 'kein Swap');
  assert.ok(leser + 256 <= 2560, `${leser} MB Leserprozesse und 256 MB für den Dienst selbst`);
  assert.equal(dienst.cpu_quota, Number(plaetze[1]) * dienst.cpu_period, 'ein Kern je Platz');
  assert.equal(dienst.cpus, undefined, 'cpus scheitert auf einem Host mit weniger Kernen');
  assert.equal(dienst.pids_limit, 128);
});

test('Lesedienst: Healthcheck auf /bereit statt Heartbeat des Workers', () => {
  const check = dienst.healthcheck.test;
  assert.equal(check[0], 'CMD');
  assert.match(check.at(-1), /127\.0\.0\.1:3400\/bereit/);
  const port = /LESEDIENST_PORT = (\d+)/.exec(read('packages/lesedienst/src/protokoll.ts'))?.[1];
  assert.equal(port, '3400');
});

test('app, portal und worker kennen die Adresse und starten auch ohne den Dienst', () => {
  for (const name of ['app', 'portal', 'worker']) {
    assert.equal(services[name].environment.LESEDIENST_URL, 'http://lesedienst:3400', name);
    // service_healthy ließe Web und Worker bei einem Ausfall gar nicht starten.
    assert.equal(services[name].depends_on.lesedienst.condition, 'service_started', name);
  }
  assert.deepEqual(networks.lesedienst, { name: 'taxtronik-lesedienst', internal: true });
  assert.deepEqual(networks['portal-lesedienst'], {
    name: 'taxtronik-portal-lesedienst',
    internal: true,
  });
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

test('Compose-Modell: keine Umgebung, nur die eigenen internen Netze', dynamic, () => {
  // Jede Pflicht-Interpolation beider Dateien mit einem Wegwerfwert.
  const namen = new Set(
    [BASE, APP].flatMap((file) =>
      [...readFileSync(file, 'utf8').matchAll(/\$\{([A-Z0-9_]+):\?/g)].map(([, name]) => name),
    ),
  );
  const envFile = join(mkdtempSync(join(tmpdir(), 'lesedienst-compose-')), 'test.env');
  writeFileSync(envFile, [...namen].map((name) => `${name}=wegwerf-${name}\n`).join(''), {
    mode: 0o600,
  });
  const args = ['compose', '-f', BASE, '-f', APP, '--env-file', envFile];
  const result = spawnSync('docker', [...args, 'config', '--format', 'json'], {
    encoding: 'utf8',
    // Hermetisch: nichts aus der Shell des Testlaufs.
    env: { PATH: process.env.PATH, HOME: process.env.HOME },
  });
  assert.equal(result.status, 0, result.stderr);
  const modell = JSON.parse(result.stdout);
  const { environment, volumes, ports, networks: netze } = modell.services.lesedienst;
  assert.deepEqual(Object.keys(environment ?? {}), []);
  assert.deepEqual(volumes ?? [], []);
  assert.deepEqual(ports ?? [], []);
  assert.deepEqual(Object.keys(netze).sort(), ['lesedienst', 'portal-lesedienst']);
  const nachbarn = (netz) =>
    Object.entries(modell.services)
      .filter(([, service]) => netz in (service.networks ?? {}))
      .map(([name]) => name)
      .sort();
  assert.deepEqual(nachbarn('lesedienst'), ['app', 'lesedienst', 'worker']);
  assert.deepEqual(nachbarn('portal-lesedienst'), ['lesedienst', 'portal']);
  assert.equal(modell.services.lesedienst.mem_limit, String(2560 * 1024 ** 2));
  assert.equal(modell.services.lesedienst.pids_limit, 128);
});
