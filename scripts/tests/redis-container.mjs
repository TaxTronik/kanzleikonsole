// Startet ein Redis der Compose-Datei als einzelnen Container: Image, Rechte, Zugänge und Start
// wie im Betrieb, jedes Passwort `muster-<Variable>`.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, URL } from 'node:url';
import yaml from 'js-yaml';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const { services } = yaml.load(
  readFileSync(join(ROOT, 'infra/compose/docker-compose.yml'), 'utf8'),
);
const datei = (name) => readFileSync(join(ROOT, 'infra/scripts', name), 'utf8');
const vorlagen = {
  redis: 'redis-users.template.acl',
  'redis-portal': 'redis-portal-users.template.acl',
};

export const docker = (...args) => spawnSync('docker', args, { encoding: 'utf8' });
export const warte = (sekunden) => spawnSync('sleep', [String(sekunden)]);
/** In CI darf der Test nicht still ausfallen. */
export const skip =
  docker('version').status === 0 || process.env.CI === 'true' ? false : 'Docker fehlt';
export const redisDienst = (name) => services[name];
export const passwort = (variable) => `muster-${variable}`;

/** Ein Aufruf des Healthchecks aus der Compose-Datei. */
export const pruefen = (name, container) =>
  docker('exec', container, 'sh', '/tmp/health.sh', ...services[name].healthcheck.test.slice(2));

export function warteBisGesund(name, container) {
  let bereit = pruefen(name, container);
  for (let i = 0; i < 40 && bereit.status !== 0; i++) {
    warte(0.25);
    bereit = pruefen(name, container);
  }
  assert.equal(bereit.status, 0, bereit.stdout + bereit.stderr + docker('logs', container).stdout);
}

export function starteRedis(name, container, weitere = []) {
  const dienst = services[name];
  // Die Skripte kommen über die Umgebung statt als Einbindung vom Host, damit der Test auch neben
  // einem Docker-Dienst läuft, der diesen Checkout nicht sieht.
  const start = docker(
    ...['run', '-d', '--name', container, '--network', 'none', '--pids-limit', '256'],
    ...['--security-opt', 'no-new-privileges', '--cap-drop', 'ALL'],
    ...(dienst.cap_add ?? []).flatMap((recht) => ['--cap-add', recht]),
    ...(dienst.init ? ['--init'] : []),
    ...(dienst.user ? ['--user', dienst.user] : []),
    ...['--tmpfs', '/tmp', ...dienst.tmpfs.flatMap((ziel) => ['--tmpfs', ziel])],
    ...Object.keys(dienst.environment).flatMap((name) => ['-e', `${name}=${passwort(name)}`]),
    ...['-e', `VORLAGE=${datei(vorlagen[name])}`, '-e', `START=${datei('redis-entrypoint.sh')}`],
    ...['-e', `PRUEFUNG=${datei('redis-health.sh')}`, ...weitere, '--entrypoint', 'sh'],
    ...[dienst.image, '-c'],
    `printf '%s\\n' "$VORLAGE" > /tmp/users.acl; printf '%s\\n' "$PRUEFUNG" > /tmp/health.sh
     printf '%s\\n' "$START" | sed 's#/etc/redis/users.template.acl#/tmp/users.acl#' > /tmp/start.sh
     exec sh /tmp/start.sh "$@"`,
    'sh',
    ...dienst.command,
  );
  assert.equal(start.status, 0, start.stderr);
  warteBisGesund(name, container);
}
