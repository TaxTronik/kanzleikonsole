// =============================================================================
// Lebenszeichen des Konsole-Workers in Redis (E3, Prüfbericht
// docs/reviews/2026-12-17-fibu-abschluss.md, K-T11/D-64).
//
// Bisher meldete der Worker sich nur über die Datei `worker-alive` für den
// Docker-HEALTHCHECK; der Admin-Bereich sah davon nichts. Mit jedem Takt des
// Heartbeats (index.ts) schreibt er zusätzlich `WORKER_LEBENSZEICHEN.praefix +
// workerId` mit Startzeitpunkt und Zeitpunkt der Meldung; der Schlüssel läuft
// nach sieben Tagen ab. /staff/admin/jobs liest daraus den Stand
// (server/health/worker-lebenszeichen.ts). Im Wert stehen nur Zeitpunkte, in der
// Kennung nur Host und Prozessnummer. `WORKER_LEBENSZEICHEN.aktiv` schreibt anstoesse.ts.
// =============================================================================

import { hostname } from 'node:os';
import { WORKER_LEBENSZEICHEN } from '@taxtronik/config/job-queues';

/** Was der Heartbeat in Redis braucht (ioredis-Verbindung des Workers). */
export interface LebenszeichenRedis {
  set(schluessel: string, wert: string, ex: 'EX', sekunden: number): Promise<unknown>;
}

/** Kennung des Prozesses: Host und Prozessnummer, nur unbedenkliche Zeichen. */
export function workerKennung(host: string = hostname(), pid: number = process.pid): string {
  const sauber = host.replace(/[^A-Za-z0-9._-]/g, '-').slice(0, 80) || 'worker';
  return `${sauber}:${pid}`;
}

export interface LebenszeichenWert {
  gestartetAm: string;
  zuletzt: string;
}

/** Schreibt das Lebenszeichen dieses Prozesses (Fehler gehen an den Aufrufer). */
export async function schreibeLebenszeichen(
  redis: LebenszeichenRedis,
  angaben: { workerId: string; gestartetAm: Date; jetzt?: Date },
): Promise<void> {
  const wert: LebenszeichenWert = {
    gestartetAm: angaben.gestartetAm.toISOString(),
    zuletzt: (angaben.jetzt ?? new Date()).toISOString(),
  };
  await redis.set(
    `${WORKER_LEBENSZEICHEN.praefix}${angaben.workerId}`,
    JSON.stringify(wert),
    'EX',
    WORKER_LEBENSZEICHEN.ablaufS,
  );
}
