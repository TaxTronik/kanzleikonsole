// Fachkatalog: ACCESS-TENANT-RLS-001, AUDIT-HASH-CHAIN-001
// `./taxtronik compose stop portal` muss die Sitzungen des Portals auch dann beenden, wenn ihre
// Anweisung nicht unterbrechbar ist: PostgreSQL wertet SIGTERM nur an vorgesehenen Stellen aus,
// libxml2 hat beim Auswerten eines XPath-Ausdrucks keine. Sonst hält die Sitzung ihre Sperren
// weiter, und die Kanzlei bleibt nach dem Anhalten stehen (ADR 0027). Braucht Docker.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { after, before, describe, test } from 'node:test';
import { fileURLToPath, URL } from 'node:url';
import yaml from 'js-yaml';
import { docker, skip, warte } from './redis-container.mjs';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const { services } = yaml.load(
  readFileSync(join(ROOT, 'infra/compose/docker-compose.yml'), 'utf8'),
);
const container = `taxtronik-test-anhalten-${process.pid}`;
const SPERRE = 4711;
const RECHNET = `SELECT count(*) FROM unnest(xpath('//a[count(//a[count(//a) > 0]) > 0]',
  ('<r>' || repeat('<a/>', 20000) || '</r>')::xml))`;

const psql = (rolle, sql, ...optionen) =>
  docker('exec', ...optionen, container, 'psql', '-X', '-At', '-U', rolle, 'taxtronik', '-c', sql);

/** Die Funktion aus der Betriebs-CLI, mit dem Testcontainer an der Stelle von taxtronik-postgres. */
const portalSitzungenBeenden = () =>
  spawnSync(
    'bash',
    [
      '-c',
      `docker() { command docker "\${@/taxtronik-postgres/${container}}"; }
       eval "$(sed -n '/^portal_sitzungen_beenden() {/,/^}/p' "$1")"
       portal_sitzungen_beenden`,
      'bash',
      join(ROOT, 'scripts/ops/compose.sh'),
    ],
    { encoding: 'utf8' },
  );

const sitzungen = (rolle) =>
  psql(
    'taxtronik',
    `SELECT count(*) FROM pg_stat_activity WHERE usename = '${rolle}' AND state = 'active'`,
  ).stdout.trim();
function starten(rolle, sql) {
  psql(rolle, sql, '-d');
  for (let i = 0; i < 40 && sitzungen(rolle) !== '1'; i++) warte(0.25);
  assert.equal(sitzungen(rolle), '1');
}
function anhalten() {
  const ende = portalSitzungenBeenden();
  assert.equal(ende.status, 0, ende.stderr);
  assert.equal(ende.stdout, '', 'keine Warnung');
  assert.equal(sitzungen('taxtronik_portal'), '0');
}

describe('Portal anhalten', { skip }, () => {
  before(() => {
    const start = docker(
      ...['run', '-d', '--name', container, '--network', 'none', '-e', 'POSTGRES_USER=taxtronik'],
      ...['-e', 'POSTGRES_PASSWORD=muster', '-e', 'POSTGRES_DB=taxtronik'],
      ...['--tmpfs', '/var/lib/postgresql', services.postgres.image],
    );
    assert.equal(start.status, 0, start.stderr);
    const bereit = () => docker('exec', container, 'pg_isready', '-h', '127.0.0.1').status === 0;
    for (let i = 0; i < 240 && !bereit(); i++) warte(0.25);
    const rollen = psql(
      'taxtronik',
      'CREATE ROLE taxtronik_portal LOGIN; CREATE ROLE taxtronik_app LOGIN;',
    );
    assert.equal(rollen.status, 0, rollen.stderr);
  });
  after(() => docker('rm', '-f', '-v', container));

  test('endet die Anweisung von selbst, behält die Kanzlei ihre Verbindungen', () => {
    starten('taxtronik_app', 'SELECT pg_sleep(600)');
    starten('taxtronik_portal', 'SELECT pg_sleep(600)');
    anhalten();
    assert.equal(sitzungen('taxtronik_app'), '1');
  });

  test('eine nicht unterbrechbare Anweisung hält danach keine Sperre mehr', () => {
    starten('taxtronik_portal', `BEGIN; SELECT pg_advisory_xact_lock(${SPERRE}); ${RECHNET}`);
    warte(2);
    anhalten();
    // Der Befehl wartet, bis PostgreSQL wieder Verbindungen annimmt.
    const kanzlei = psql(
      'taxtronik_app',
      `SET lock_timeout = '1s'; SELECT 'frei' FROM pg_advisory_xact_lock(${SPERRE})`,
    );
    assert.match(kanzlei.stdout, /frei/, kanzlei.stderr);
  });
});
