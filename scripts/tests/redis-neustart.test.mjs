// Das Redis der Kanzlei hält Aufträge und Widerrufe auf Platte (AOF). Beim Einlesen handelt Redis als
// Standardnutzer: Fehlen ihm Rechte, verwirft es jede Transaktion und jedes Skript, also fast alles
// von BullMQ, und startet trotzdem gesund. Anmelden darf sich als Standardnutzer niemand.
// Braucht Docker.
import assert from 'node:assert/strict';
import { after, describe, test } from 'node:test';
import {
  docker,
  passwort,
  redisDienst,
  skip,
  starteRedis,
  warte,
  warteBisGesund,
} from './redis-container.mjs';

const kennung = `taxtronik-test-neustart-${process.pid}`;
const container = [];
const volumes = [];
after(() => {
  for (const name of container) docker('rm', '-f', '-v', name);
  for (const name of volumes) docker('volume', 'rm', '-f', name);
});
const neu = (liste, art) => {
  const name = `${kennung}-${art}-${liste.length}`;
  liste.push(name);
  return name;
};

/** redis-cli im Container; `zugang` null meldet sich nicht an. */
const cli = (name, zugang, ...befehl) =>
  docker(
    ...['exec', ...(zugang ? ['-e', `REDISCLI_AUTH=${zugang.passwort}`] : []), name, 'redis-cli'],
    ...(zugang ? ['--user', zugang.name] : []),
    ...befehl,
  );
const worker = { name: 'worker', passwort: passwort('REDIS_PASSWORD_WORKER') };
const web = { name: 'web', passwort: passwort('REDIS_PASSWORD_WEB') };
const betrieb = { name: 'betrieb', passwort: passwort('REDIS_PASSWORD') };

const SCHLUESSEL = ['bull:einzeln', 'bull:skript', 'bull:skriptz', 'revoke:probe'];
/** Schreibt wie Kanzlei, Worker und Betrieb: einzelne Befehle und Skripte mit mehreren Wirkungen. */
function schreiben(name) {
  const skript =
    "redis.call('hset',KEYS[1],'name','probe') redis.call('zadd',KEYS[2],1,'a') return 1";
  for (const [zugang, ...befehl] of [
    [worker, 'set', 'bull:einzeln', '1'],
    [worker, 'eval', skript, '2', 'bull:skript', 'bull:skriptz'],
    [web, 'eval', "redis.call('set',KEYS[1],1) return redis.call('expire',KEYS[1],900)"].concat([
      '1',
      'revoke:probe',
    ]),
    [betrieb, 'set', 'revoke:all', '1'],
  ]) {
    const { stdout, stderr } = cli(name, zugang, ...befehl);
    assert.match(stdout, /^(OK|1)$/m, `${befehl[0]}: ${stdout}${stderr}`);
  }
}
function vollstaendig(name) {
  const { stdout, stderr } = docker('logs', name);
  assert.doesNotMatch(stdout + stderr, /NOPERM/);
  for (const schluessel of SCHLUESSEL) {
    const zugang = schluessel.startsWith('revoke:') ? web : worker;
    assert.equal(cli(name, zugang, 'exists', schluessel).stdout.trim(), '1', schluessel);
  }
  assert.equal(cli(name, betrieb, 'get', 'revoke:all').stdout.trim(), '1');
}

describe('Redis der Kanzlei', { skip }, () => {
  const daten = neu(volumes, 'daten');

  test('behält nach geordnetem und hartem Neustart alles', () => {
    const name = neu(container, 'redis');
    starteRedis('redis', name, ['-v', `${daten}:/data`]);
    schreiben(name);
    assert.equal(docker('restart', name).status, 0);
    warteBisGesund('redis', name);
    vollstaendig(name);

    schreiben(name);
    warte(2); // appendfsync everysec
    docker('kill', name);
    assert.equal(docker('start', name).status, 0);
    warteBisGesund('redis', name);
    vollstaendig(name);
    assert.equal(docker('stop', name).status, 0);
  });

  // Wie backup-full und der Restore: Archiv des Volumes bei gestopptem Redis, neues Volume.
  test('behält alles in einer zurückgespielten Sicherung', () => {
    const [name, kopie] = [neu(container, 'redis'), neu(volumes, 'kopie')];
    const { status, stderr } = docker(
      ...['run', '--rm', '--network', 'none', '-v', `${daten}:/source:ro`, '-v', `${kopie}:/ziel`],
      ...['--entrypoint', 'sh', redisDienst('redis').image, '-c'],
      'tar -C /source -czf /tmp/a.tgz . && tar -C /ziel -xzf /tmp/a.tgz',
    );
    assert.equal(status, 0, stderr);
    starteRedis('redis', name, ['-v', `${kopie}:/data`]);
    vollstaendig(name);
  });

  // Bis 0.3.0 lief Redis ohne Zugänge; das Update liest diesen Bestand ein.
  test('übernimmt den Bestand eines Redis ohne Zugänge', () => {
    const [alt, name, bestand] = [
      neu(container, 'alt'),
      neu(container, 'redis'),
      neu(volumes, 'bestand'),
    ];
    docker(
      ...['run', '-d', '--name', alt, '--network', 'none', '-v', `${bestand}:/data`],
      ...[redisDienst('redis').image, 'redis-server', '--appendonly', 'yes'],
    );
    warte(1);
    const auftrag = "redis.call('hset',KEYS[1],'a',1) redis.call('rpush',KEYS[2],1) return 1";
    assert.equal(cli(alt, null, 'eval', auftrag, '2', 'bull:1', 'bull:wait').stdout.trim(), '1');
    assert.equal(docker('stop', alt).status, 0);
    starteRedis('redis', name, ['-v', `${bestand}:/data`]);
    assert.equal(cli(name, worker, 'exists', 'bull:1', 'bull:wait').stdout.trim(), '2');
  });
});

for (const name of ['redis', 'redis-portal']) {
  test(`${name}: niemand meldet sich als Standardnutzer an`, { skip }, () => {
    const ziel = neu(container, name);
    starteRedis(name, ziel);
    const passwoerter = Object.keys(redisDienst(name).environment).map(passwort);
    for (const befehl of [
      ['ping'],
      ['set', 'bull:x', '1'],
      ['eval', 'return 1', '0'],
      ['acl', 'whoami'],
      ['auth', ''],
      ...['', 'default', ...passwoerter].flatMap((wort) => [
        ['auth', 'default', wort],
        ['hello', '3', 'auth', 'default', wort],
      ]),
    ]) {
      const { stdout, stderr } = cli(ziel, null, ...befehl);
      assert.match(stdout + stderr, /NOAUTH|WRONGPASS/, `${befehl.join(' ')}: ${stdout}${stderr}`);
    }
    // Auch auf einer Verbindung, die einen abgewiesenen Versuch hinter sich hat oder sich abmeldet.
    const folge = docker(
      ...['exec', ziel, 'sh', '-c'],
      `printf 'AUTH default x\\nRESET\\nSET bull:x 1\\nPING\\n' | redis-cli`,
    );
    assert.match(folge.stdout + folge.stderr, /WRONGPASS[\s\S]*RESET[\s\S]*NOAUTH[\s\S]*NOAUTH/);
  });
}
