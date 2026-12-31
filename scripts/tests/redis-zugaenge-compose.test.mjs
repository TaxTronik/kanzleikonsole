// Welcher Dienst mit welchem Zugang auf Redis zugreift (ADR 0019).
//
// Maschinell gelten hier:
// - Der Standardnutzer ist aus; jeder Zugang beginnt ohne Befehle (-@all) und
//   nennt seine Schlüsselbereiche.
// - Kein Zugang darf verwalten; der Webdienst schreibt nicht in den Zustand des
//   Workers, der Worker sieht weder Anmeldetickets noch Limits.
// - Kein Dienst außer Redis selbst erhält das Passwort eines anderen.
// Dass die Rechte reichen und greifen, belegen die Redis-Tests von Web und
// Worker an einem laufenden Server (CI-Job e2e-paranoid).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import yaml from 'js-yaml';
import { redisRegeln } from '../ci/redis-zugaenge.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const COMPOSE_DIR = join(ROOT, 'infra/compose');
const ENTRYPOINT = readFileSync(join(ROOT, 'infra/scripts/redis-entrypoint.sh'), 'utf8');
const SCHEMA = yaml.DEFAULT_SCHEMA.extend(
  ['scalar', 'sequence', 'mapping'].flatMap((kind) =>
    ['!override', '!reset'].map((tag) => new yaml.Type(tag, { kind, construct: (v) => v })),
  ),
);
const NAMEN = ['REDIS_PASSWORD', 'REDIS_PASSWORD_WEB', 'REDIS_PASSWORD_WORKER'];
const zugaenge = Object.fromEntries(
  redisRegeln(Object.fromEntries(NAMEN.map((name) => [name, name]))).map((zeile) => {
    const [, name, ...regeln] = zeile.split(' ');
    return [name, regeln];
  }),
);
const schluessel = (name) => zugaenge[name].filter((regel) => /^(~|%)/.test(regel));

test('der Standardnutzer ist aus, die übrigen beginnen ohne Rechte', () => {
  assert.deepEqual(Object.keys(zugaenge), ['default', 'web', 'worker', 'betrieb']);
  assert.deepEqual(zugaenge.default, ['off']);
  for (const name of ['web', 'worker', 'betrieb']) {
    const regeln = zugaenge[name];
    assert.equal(regeln[0], 'on', name);
    assert.match(regeln[1], /^#[0-9a-f]{64}$/, name);
    assert.equal(regeln.filter((regel) => /^#/.test(regel)).length, 1, name);
    assert.equal(
      regeln.find((regel) => /^[+-]/.test(regel)),
      '-@all',
      name,
    );
    for (const verboten of ['nopass', 'allkeys', '~*', 'allcommands', '+@all', '+@admin']) {
      assert.ok(!regeln.includes(verboten), `${name}: ${verboten}`);
    }
  }
  // Nach -@dangerous kommt nur zurück, was BullMQ und die Zustandsprüfung brauchen.
  for (const name of ['web', 'worker']) {
    assert.deepEqual(
      zugaenge[name].slice(zugaenge[name].indexOf('-@dangerous') + 1),
      ['+info', '+ping', '+client|setname', '+client|setinfo', '+client|list'],
      name,
    );
  }
});

test('Schlüsselbereiche je Zugang', () => {
  assert.deepEqual(schluessel('web'), [
    '~bull:*',
    '~revoke:*',
    '~rl:*',
    '~staff-fail-ips:*',
    '~staff-login-ticket:*',
    '~staff-webauthn:*',
    '~totp-used:*',
    '~n8n-nonce:*',
    '~n8n-callback:*',
    '%R~taxtronik:worker:*',
  ]);
  assert.deepEqual(schluessel('worker'), ['~bull:*', '~revoke:portal:*', '~taxtronik:*']);
  assert.deepEqual(schluessel('betrieb'), ['~revoke:all']);
});

test('der Entrypoint verlangt jedes Passwort und setzt nur dessen Hash ein', () => {
  for (const name of NAMEN) {
    assert.ok(ENTRYPOINT.includes(`\${${name}:?`), `${name} ist nicht Pflicht`);
    assert.ok(ENTRYPOINT.includes(`s|__${name}__|$(hash "$${name}")|`), name);
  }
  assert.match(ENTRYPOINT, /--aclfile \/run\/redis\/users\.acl$/m);
});

test('jeder Dienst erhält nur seinen eigenen Zugang', () => {
  const gefunden = {};
  for (const datei of readdirSync(COMPOSE_DIR).filter((f) => /^docker-compose.*\.yml$/.test(f))) {
    const { services = {} } = yaml.load(readFileSync(join(COMPOSE_DIR, datei), 'utf8'), {
      schema: SCHEMA,
    });
    for (const [dienst, { environment = {} }] of Object.entries(services)) {
      for (const [variable, wert] of Object.entries(environment)) {
        const [quelle] = /REDIS_PASSWORD[A-Z_]*/.exec(String(wert)) ?? [];
        if (quelle) (gefunden[dienst] ??= {})[variable] = quelle;
      }
      if (environment.REDIS_URL) {
        const nutzer = dienst === 'app' ? 'web' : dienst;
        assert.match(environment.REDIS_URL, new RegExp(`^redis://${nutzer}:`), dienst);
      }
    }
  }
  assert.deepEqual(gefunden, {
    redis: Object.fromEntries(NAMEN.map((name) => [name, name])),
    app: { REDIS_URL: 'REDIS_PASSWORD_WEB' },
    worker: { REDIS_URL: 'REDIS_PASSWORD_WORKER' },
  });
});
