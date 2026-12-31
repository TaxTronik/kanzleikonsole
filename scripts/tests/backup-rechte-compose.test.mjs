// Wer das Sicherungsverzeichnis des Hosts (BACKUP_HOST_DIR) sieht.
//
// Dort liegen alle lokalen Sicherungen: Dumps, Dateiexporte, Full-Backups. Der
// öffentliche Webprozess braucht sie nicht; ein Mount gäbe einem Angreifer im
// Webdienst Datenbestand und Wiederherstellung zugleich. Maschinell gelten hier:
// - Der Webdienst hat weder Mount noch Variable noch PostgreSQL-Client.
// - Der Worker bindet nur `restore-drill` ein und legt dort die Laufkopie ab;
//   außerhalb des Mounts bliebe ihm nur das 64-MB-tmpfs.
// - Das ganze Verzeichnis sieht allein backup-dir-init, einmalig und mit festem
//   Befehl, der `restore-drill` für den Worker anlegt.
//
// Der dynamische Teil braucht nur den Docker-Client (wie tcms-compose.test.mjs):
// lokal ohne Client übersprungen, in CI (CI=true) Pflicht.
// Fachkatalog: BACKUP-DRILL-INTEGRITY-001
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import yaml from 'js-yaml';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const COMPOSE_DIR = join(ROOT, 'infra/compose');
const BASE = join(COMPOSE_DIR, 'docker-compose.yml');
const APP = join(COMPOSE_DIR, 'docker-compose.app.yml');
const ENV_CHECK = join(ROOT, 'scripts/ops/env-check.compose.yml');
const DATEIEN = [
  ...readdirSync(COMPOSE_DIR)
    .filter((name) => /^docker-compose.*\.yml$/.test(name))
    .map((name) => join(COMPOSE_DIR, name)),
  ENV_CHECK,
];
const ABLAGE = '${BACKUP_HOST_DIR:-../../backups}';
const DRILL = '/app/backups/restore-drill';

// `!override`/`!reset` aus docker-compose.ci.yml: für diese Prüfung zählt der Inhalt.
const SCHEMA = yaml.DEFAULT_SCHEMA.extend(
  ['scalar', 'sequence', 'mapping'].flatMap((kind) =>
    ['!override', '!reset'].map((tag) => new yaml.Type(tag, { kind, construct: (v) => v })),
  ),
);
const load = (file) => yaml.load(readFileSync(file, 'utf8'), { schema: SCHEMA });

/** Jeder Dienst jeder Compose-Datei; ein Override darf nichts zurückbringen. */
const dienste = () =>
  DATEIEN.flatMap((file) =>
    Object.entries(load(file).services ?? {}).map(([name, service]) => ({ name, service })),
  );

/** Mount in Kurz- oder Langform als { quelle, ziel }. */
function mount(eintrag) {
  if (typeof eintrag !== 'string') return { quelle: eintrag.source ?? '', ziel: eintrag.target };
  const teile = /^((?:\$\{[^}]*\}|[^:$])+):([^:]+)(?::.*)?$/.exec(eintrag);
  assert.ok(teile, `Mount nicht lesbar: ${eintrag}`);
  return { quelle: teile[1], ziel: teile[2] };
}

const variablen = ({ environment = {} }) =>
  Array.isArray(environment)
    ? environment.map((zeile) => zeile.split('=')[0])
    : Object.keys(environment);

/** Letzte Stufe eines Dockerfiles ohne Kommentare. */
const laufzeitstufe = (name) =>
  readFileSync(join(ROOT, 'infra/docker', name), 'utf8')
    .replace(/^\s*#.*$/gm, '')
    .split(/^FROM /m)
    .at(-1);

test('nur backup-dir-init und der Worker binden das Sicherungsverzeichnis ein', () => {
  const gefunden = {};
  for (const { name, service } of dienste()) {
    for (const { quelle, ziel } of (service.volumes ?? []).map(mount)) {
      if (!/backup/i.test(quelle) && !ziel.startsWith('/app/backups')) continue;
      (gefunden[name] ??= []).push(`${quelle} -> ${ziel}`);
    }
  }
  assert.deepEqual(gefunden, {
    'backup-dir-init': [`${ABLAGE} -> /app/backups`],
    worker: [`${ABLAGE}/restore-drill -> ${DRILL}`],
  });
});

test('kein Dienst erhält den Pfad der lokalen Sicherungen als Variable', () => {
  const gefunden = dienste().flatMap(({ name, service }) => {
    // Eine env_file reichte die ganze .env durch, am environment-Block vorbei.
    assert.equal(service.env_file, undefined, `${name}: env_file`);
    return variablen(service)
      .filter((variable) => variable.startsWith('BACKUP_'))
      .map((variable) => `${name}: ${variable}`);
  });
  assert.deepEqual(gefunden, ['worker: BACKUP_DRILL_TMP_DIR']);
});

test('der Drill schreibt in den Mount, den backup-dir-init vorher anlegt', () => {
  const { app, worker, 'backup-dir-init': init } = load(APP).services;
  assert.equal(worker.environment.BACKUP_DRILL_TMP_DIR, DRILL);
  assert.equal(
    worker.depends_on['backup-dir-init'].condition,
    'service_completed_successfully',
    'sonst legt Docker das Verzeichnis root-eigen an',
  );
  assert.equal(app.depends_on['backup-dir-init'], undefined);

  // Der Befehl selbst, gegen ein leeres Verzeichnis; chown nur protokolliert.
  const ablage = join(mkdtempSync(join(tmpdir(), 'backup-rechte-')), 'backups');
  mkdirSync(ablage, { mode: 0o755 });
  const [shell, option, befehl] = init.command;
  const lauf = spawnSync(
    shell,
    [option, `chown() { echo "chown $*"; }\n${befehl.replaceAll('/app/backups', ablage)}`],
    { encoding: 'utf8' },
  );
  assert.equal(lauf.status, 0, lauf.stderr);
  assert.equal(lauf.stdout, `chown 1000:1000 ${ablage} ${ablage}/restore-drill\n`);
  assert.equal(statSync(ablage).mode & 0o777, 0o770);
  assert.equal(statSync(join(ablage, 'restore-drill')).mode & 0o777, 0o700);
});

test('PostgreSQL-Client nur im Worker-Image', () => {
  assert.doesNotMatch(laufzeitstufe('Dockerfile.web'), /postgres|libpq/i);
  assert.match(laufzeitstufe('Dockerfile.worker'), /apk add [^\n]*\bpostgresql18-client\b/);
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
};

function services(extra, overrides = []) {
  const envFile = join(mkdtempSync(join(tmpdir(), 'backup-rechte-compose-')), 'test.env');
  writeFileSync(
    envFile,
    Object.entries({ ...BASE_ENV, ...extra })
      .map(([key, value]) => `${key}=${value}\n`)
      .join(''),
    { mode: 0o600 },
  );
  // Hermetisch: keine geerbten Compose-/Backup-Werte aus der Shell des Testlaufs.
  const env = Object.fromEntries(
    Object.entries(process.env).filter(
      ([key]) => !/^(COMPOSE_|BACKUP_|TSA_|ELSTER_)/.test(key) && !(key in BASE_ENV),
    ),
  );
  const result = spawnSync(
    'docker',
    [
      'compose',
      ...[BASE, APP, ...overrides].flatMap((file) => ['-f', file]),
      ...['--env-file', envFile, 'config', '--format', 'json'],
    ],
    { encoding: 'utf8', env },
  );
  assert.equal(result.status, 0, result.stderr);
  return JSON.parse(result.stdout).services;
}

for (const [label, extra, ablage] of [
  ['Vorgabe', {}, join(ROOT, 'backups')],
  // Eine .env aus einer älteren Fassung nennt noch den früheren Containerpfad.
  [
    'eigener Host-Pfad und alte .env',
    { BACKUP_HOST_DIR: '/srv/sicherung', BACKUP_LOCAL_DIR: '/app/backups' },
    '/srv/sicherung',
  ],
]) {
  test(
    `Compose-Modell, ${label}: Webdienste ohne Zugriff, Worker nur restore-drill`,
    dynamic,
    () => {
      const modell = services(extra);
      const quellen = (name) => modell[name].volumes.map(({ source }) => source);
      // Weder das Verzeichnis selbst noch etwas darunter oder darüber.
      assert.deepEqual(modell.portal.volumes ?? [], []);
      for (const quelle of quellen('app')) {
        assert.ok(!`${quelle}/`.startsWith(`${ablage}/`), quelle);
        assert.ok(!`${ablage}/`.startsWith(`${quelle}/`), quelle);
      }
      assert.ok(!('BACKUP_LOCAL_DIR' in modell.app.environment));
      assert.deepEqual(
        modell.worker.volumes
          .filter(({ source }) => `${source}/`.startsWith(`${ablage}/`))
          .map(({ type, source, target, read_only: nurLesen }) => [
            type,
            source,
            target,
            !!nurLesen,
          ]),
        [['bind', `${ablage}/restore-drill`, DRILL, false]],
      );
      assert.deepEqual(quellen('backup-dir-init'), [ablage]);
    },
  );
}

// deploy und update prüfen die Konfiguration im Worker-Image vor backup-dir-init.
// Ein Mount auf die Ablage bräche dort ab, wo Docker restore-drill nicht selbst
// anlegen darf (NFS mit root_squash).
test('Compose-Modell der Konfigurationsprüfung: kein Dienst mit Mounts', dynamic, () => {
  const modell = services({}, [ENV_CHECK]);
  for (const name of ['app', 'portal', 'worker']) {
    assert.deepEqual(modell[name].volumes ?? [], [], name);
  }
});
