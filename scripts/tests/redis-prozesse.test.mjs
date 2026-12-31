// Beide Redis mit den Rechten aus der Compose-Datei: Der Healthcheck läuft alle fünf Sekunden
// und darf keinen Prozess zurücklassen, sonst ist nach rund 20 Minuten pids_limit erreicht,
// der Dienst bleibt „unhealthy“ und deploy und update brechen ab. `docker stop` muss Redis
// geordnet beenden, sonst fehlen die letzten Schreibzugriffe in der AOF. Braucht Docker.
import assert from 'node:assert/strict';
import { after, describe, test } from 'node:test';
import { docker, pruefen, skip, starteRedis, warte } from './redis-container.mjs';

const LAEUFE = 40;

for (const name of ['redis', 'redis-portal']) {
  describe(name, { skip }, () => {
    const container = `taxtronik-test-${name}-${process.pid}`;
    after(() => docker('rm', '-f', '-v', container));
    /** Prozesse des Containers; verwaiste zählen mit, wie bei pids_limit. */
    const prozesse = () =>
      Number(docker('exec', container, 'cat', '/sys/fs/cgroup/pids.current').stdout);

    test(`${LAEUFE} Prüfungen hinterlassen keinen Prozess`, () => {
      starteRedis(name, container);
      // BusyBox lässt neben `timeout` einen Wächter bis zu zwei Sekunden leben.
      warte(3);
      const vorher = prozesse();
      for (let i = 0; i < LAEUFE; i++) assert.equal(pruefen(name, container).status, 0);
      warte(3);
      assert.ok(prozesse() - vorher <= 1, `vorher ${vorher}, danach ${prozesse()} Prozesse`);
    });

    test('docker stop beendet Redis geordnet', () => {
      assert.equal(docker('stop', container).status, 0);
      const { stdout, stderr } = docker('logs', container);
      assert.match(stdout + stderr, /Redis is now ready to exit, bye bye/);
      assert.equal(docker('inspect', '-f', '{{.State.ExitCode}}', container).stdout.trim(), '0');
    });
  });
}
