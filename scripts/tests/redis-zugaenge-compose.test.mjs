// Welcher Dienst mit welchem Zugang auf Redis zugreift (ADR 0019).
//
// Maschinell gelten hier:
// - Der Standardnutzer ist aus; jeder Zugang beginnt ohne Befehle (-@all) und
//   nennt seine Schlüsselbereiche.
// - Das Portal hat ein eigenes Redis; das der Kanzlei kennt seinen Zugang nicht.
// - Kein Dienst darf verwalten; der Webdienst schreibt nicht in den Zustand des
//   Workers, der Worker sieht weder Anmeldetickets noch Limits. Im Redis des Portals
//   löscht er nur Schalter und schreibt sein Lebenszeichen, lesen kann er nicht.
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
import { docker, redisDienst, skip } from './redis-container.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const COMPOSE_DIR = join(ROOT, 'infra/compose');
const ENTRYPOINT = readFileSync(join(ROOT, 'infra/scripts/redis-entrypoint.sh'), 'utf8');
const SCHEMA = yaml.DEFAULT_SCHEMA.extend(
  ['scalar', 'sequence', 'mapping'].flatMap((kind) =>
    ['!override', '!reset'].map((tag) => new yaml.Type(tag, { kind, construct: (v) => v })),
  ),
);
const NAMEN = {
  kanzlei: ['REDIS_PASSWORD', 'REDIS_PASSWORD_WEB', 'REDIS_PASSWORD_WORKER'],
  portal: ['REDIS_PASSWORD_PORTAL', 'REDIS_PASSWORD_PORTAL_WORKER'],
};
const lies = (instanz) =>
  Object.fromEntries(
    redisRegeln(Object.fromEntries(NAMEN[instanz].map((name) => [name, name])), instanz).map(
      (zeile) => {
        const [, name, ...regeln] = zeile.split(' ');
        return [name, regeln];
      },
    ),
  );
const kanzlei = lies('kanzlei');
const portal = lies('portal');
const schluessel = (regeln) => regeln.filter((regel) => /^(~|%)/.test(regel));
const befehle = (regeln) => regeln.filter((regel) => /^[+-]/.test(regel));

test('der Standardnutzer ist aus, die übrigen beginnen ohne Rechte', () => {
  assert.deepEqual(Object.keys(kanzlei), ['default', 'web', 'worker', 'betrieb']);
  assert.deepEqual(Object.keys(portal), ['default', 'portal', 'worker']);
  // Ohne Passwort und ohne `nopass`. Am Redis der Kanzlei braucht er Rechte: In seinem Namen
  // liest Redis die AOF ein (redis-neustart.test.mjs).
  assert.deepEqual(kanzlei.default, ['off', '~*', '&*', '+@all']);
  assert.deepEqual(portal.default, ['off']);
  for (const [instanz, zugaenge] of Object.entries({ kanzlei, portal })) {
    for (const [name, regeln] of Object.entries(zugaenge)) {
      if (name === 'default') continue;
      const wer = `${instanz}: ${name}`;
      assert.equal(regeln[0], 'on', wer);
      assert.match(regeln[1], /^#[0-9a-f]{64}$/, wer);
      assert.equal(regeln.filter((regel) => /^#/.test(regel)).length, 1, wer);
      assert.equal(befehle(regeln)[0], '-@all', wer);
      for (const verboten of ['nopass', 'allkeys', '~*', 'allcommands', '+@all', '+@admin']) {
        assert.ok(!regeln.includes(verboten), `${wer}: ${verboten}`);
      }
    }
  }
  // Nach -@dangerous kommt nur zurück, was BullMQ und die Zustandsprüfung brauchen.
  const danach = (regeln) => regeln.slice(regeln.indexOf('-@dangerous') + 1);
  const verbindung = ['+info', '+ping', '+client|setname', '+client|setinfo'];
  assert.deepEqual(danach(kanzlei.web), [...verbindung, '+client|list']);
  assert.deepEqual(danach(kanzlei.worker), [...verbindung, '+client|list']);
  assert.deepEqual(danach(portal.portal), verbindung);
});

// Ohne Regeln lässt Redis jeden ohne Passwort zu, mit allen Rechten.
test('Mit leerer oder beschädigter Vorlage startet Redis nicht', { skip }, () => {
  for (const instanz of ['kanzlei', 'portal']) {
    const datei = instanz === 'portal' ? 'redis-portal-users' : 'redis-users';
    const vorlage = readFileSync(join(ROOT, `infra/scripts/${datei}.template.acl`), 'utf8');
    const starte = (inhalt) =>
      docker(
        ...['run', '--rm', '--network', 'none', '-e', `START=${ENTRYPOINT}`],
        ...[
          '-e',
          `VORLAGE=${inhalt}`,
          ...NAMEN[instanz].flatMap((name) => ['-e', `${name}=muster`]),
        ],
        ...['--entrypoint', 'sh', redisDienst('redis').image, '-c'],
        `mkdir -p /etc/redis && printf '%s\\n' "$VORLAGE" > /etc/redis/users.template.acl
         printf '%s\\n' "$START" | sh -s echo gestartet`,
      );
    const ganz = starte(vorlage);
    assert.match(ganz.stdout, /^gestartet --aclfile/, ganz.stderr);
    for (const inhalt of ['', vorlage.replace(/^user default.*$/m, ''), vorlage.slice(0, 40)]) {
      const lauf = starte(inhalt);
      assert.equal(lauf.status, 1, `${instanz}: ${lauf.stdout}`);
      assert.match(lauf.stderr, /users\.template\.acl ist unvollständig/);
    }
  }
});

test('Webdienst und Worker der Kanzlei haben dieselben Befehle, der Webdienst auch EVAL_RO', () => {
  assert.ok(befehle(kanzlei.web).includes('+eval_ro'));
  assert.deepEqual(
    befehle(kanzlei.web).filter((regel) => regel !== '+eval_ro'),
    befehle(kanzlei.worker),
  );
});

test('Schlüsselbereiche am Redis der Kanzlei', () => {
  assert.deepEqual(schluessel(kanzlei.web), [
    '~bull:*',
    '~revoke:*',
    '~rl:*',
    '~staff-fail-ips:*',
    '~staff-login-ticket:*',
    '~staff-webauthn:*',
    '~totp-used:*',
    '~n8n-nonce:*',
    '~n8n-callback:*',
    '~taxtronik:anstoss:*',
    '%R~taxtronik:worker:*',
  ]);
  assert.deepEqual(schluessel(kanzlei.worker), ['~bull:*', '~taxtronik:*']);
  assert.deepEqual(schluessel(kanzlei.betrieb), ['~revoke:all']);
});

test('am Redis des Portals löscht der Worker Schalter und liest nichts', () => {
  assert.deepEqual(schluessel(portal.portal), [
    '~rl:*',
    '~taxtronik:anstoss:*',
    '%R~taxtronik:worker:aktiv',
  ]);
  assert.deepEqual(schluessel(portal.worker), ['~taxtronik:*']);
  assert.deepEqual(befehle(portal.worker), [
    '-@all',
    '+del',
    '+set',
    '+info',
    '+ping',
    '+client|setname',
    '+client|setinfo',
    '+script|kill',
    '+shutdown',
  ]);
});

test('beide Redis: Entrypoint und Healthcheck, Pflicht ist jedes Passwort der Vorlage', () => {
  const { redis, 'redis-portal': redisPortal } = yaml.load(
    readFileSync(join(COMPOSE_DIR, 'docker-compose.yml'), 'utf8'),
  ).services;
  for (const [dienst, vorlage, namen, zugang] of [
    [redis, 'redis-users', NAMEN.kanzlei, ['betrieb', 'REDIS_PASSWORD']],
    [redisPortal, 'redis-portal-users', NAMEN.portal, ['worker', 'REDIS_PASSWORD_PORTAL_WORKER']],
  ]) {
    assert.deepEqual(Object.keys(dienst.environment), namen);
    assert.deepEqual(dienst.entrypoint, ['/usr/local/bin/taxtronik-redis-entrypoint.sh']);
    assert.ok(
      dienst.volumes.includes(
        `../scripts/${vorlage}.template.acl:/etc/redis/users.template.acl:ro`,
      ),
    );
    assert.deepEqual(dienst.healthcheck.test, [
      'CMD',
      '/usr/local/bin/taxtronik-redis-health.sh',
      ...zugang,
    ]);
  }
  assert.match(ENTRYPOINT, /grep -o '__REDIS_PASSWORD\[A-Z_\]\*__'/);
  assert.match(ENTRYPOINT, /\$name fehlt.*exit 1/);
  // Voll lehnt Redis ab; verdrängte Schlüssel wären verlorene Aufträge und Limits.
  assert.match(ENTRYPOINT, /--aclfile \/run\/redis\/users\.acl/);
  assert.match(ENTRYPOINT, /--maxmemory "[^"]+" --maxmemory-policy noeviction$/m);
});

test('jeder Dienst erhält nur seinen eigenen Zugang', () => {
  const gefunden = {};
  const verbindungen = [];
  for (const datei of readdirSync(COMPOSE_DIR).filter((f) => /^docker-compose.*\.yml$/.test(f))) {
    const { services = {} } = yaml.load(readFileSync(join(COMPOSE_DIR, datei), 'utf8'), {
      schema: SCHEMA,
    });
    for (const [dienst, { environment = {} }] of Object.entries(services)) {
      for (const [variable, wert] of Object.entries(environment)) {
        const [quelle] = /REDIS_PASSWORD[A-Z_]*/.exec(String(wert)) ?? [];
        if (quelle) (gefunden[dienst] ??= {})[variable] = quelle;
        const [, nutzer, host] = /^redis:\/\/(\w+):.*@([\w-]+):6379$/.exec(String(wert)) ?? [];
        if (nutzer) verbindungen.push(`${dienst} ${variable} ${nutzer}@${host}`);
      }
    }
  }
  const eigene = (namen) => Object.fromEntries(namen.map((name) => [name, name]));
  assert.deepEqual(gefunden, {
    redis: eigene(NAMEN.kanzlei),
    'redis-portal': eigene(NAMEN.portal),
    app: { REDIS_URL: 'REDIS_PASSWORD_WEB' },
    portal: { REDIS_URL: 'REDIS_PASSWORD_PORTAL' },
    worker: {
      REDIS_URL: 'REDIS_PASSWORD_WORKER',
      REDIS_PORTAL_URL: 'REDIS_PASSWORD_PORTAL_WORKER',
    },
  });
  assert.deepEqual(verbindungen.sort(), [
    'app REDIS_URL web@redis',
    'portal REDIS_URL portal@redis-portal',
    'worker REDIS_PORTAL_URL worker@redis-portal',
    'worker REDIS_URL worker@redis',
  ]);
});
