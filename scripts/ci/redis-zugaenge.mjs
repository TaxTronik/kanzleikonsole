// Richtet die Zugänge der Kanzlei (infra/scripts/redis-users.template.acl) oder des
// Portals (redis-portal-users.template.acl) an einem laufenden Redis ein (CI-Job
// e2e-paranoid, Redis-Tests von Web und Worker). Der Standardnutzer bleibt dort an, und
// SELECT ist zusätzlich erlaubt: Tests verwalten ihre Daten selbst und in eigenen
// Datenbanknummern. Den Betrieb rendert infra/scripts/redis-entrypoint.sh.
//
//   node scripts/ci/redis-zugaenge.mjs redis://localhost:6379
//   node scripts/ci/redis-zugaenge.mjs redis://localhost:6381 portal
//   (Passwörter in der Umgebung, Namen wie in der Vorlage)
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { connect } from 'node:net';
import { pathToFileURL, URL } from 'node:url';

const VORLAGEN = {
  kanzlei: new URL('../../infra/scripts/redis-users.template.acl', import.meta.url),
  portal: new URL('../../infra/scripts/redis-portal-users.template.acl', import.meta.url),
};

/** ACL-Zeilen der Vorlage mit eingesetzten Passwort-Hashes, ohne Kommentare. */
export function redisRegeln(passwoerter, instanz = 'kanzlei') {
  return readFileSync(VORLAGEN[instanz], 'utf8')
    .split('\n')
    .filter((zeile) => zeile && !zeile.startsWith('#'))
    .map((zeile) =>
      zeile.replace(/__(REDIS_PASSWORD[A-Z_]*?)__/, (_, name) => {
        if (!passwoerter[name]) throw new Error(`${name} fehlt`);
        return createHash('sha256').update(passwoerter[name]).digest('hex');
      }),
    );
}

export async function redisZugaengeEinrichten(url, passwoerter, instanz) {
  const { hostname, port } = new URL(url);
  const zeilen = redisRegeln(passwoerter, instanz).filter(
    (zeile) => !zeile.startsWith('user default '),
  );
  const socket = connect({ host: hostname, port: Number(port || 6379) });
  socket.setTimeout(5_000, () => socket.destroy(new Error('Redis antwortet nicht')));
  // Offen lassen, bis alle Antworten da sind: Auf das Ende der Leitung zu warten,
  // blieb im CI-Nachbau einmal fünf Sekunden ohne Antwort.
  socket.write(
    zeilen
      .map((zeile) => `ACL SETUSER ${zeile.replace(/^user (\S+)/, '$1 reset')} +select\r\n`)
      .join(''),
  );
  let antwort = '';
  for await (const teil of socket) {
    antwort += teil;
    if (antwort.split('\r\n').length > zeilen.length) break;
  }
  if (antwort !== '+OK\r\n'.repeat(zeilen.length)) throw new Error(`Redis: ${antwort.trim()}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await redisZugaengeEinrichten(process.argv[2], process.env, process.argv[3]);
}
