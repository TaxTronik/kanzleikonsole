import IORedis from 'ioredis';

/**
 * Verbindung zum Redis des Portals (ADR 0019). Der Worker löscht dort Schalter und meldet, dass
 * er läuft; er liest nichts. Eigene Verbindung mit kurzen Zeitlimits: Hängt dieses Redis, läuft
 * alles andere weiter, und keine Anweisung bleibt liegen.
 */
export function verbindePortalRedis(url: string): IORedis {
  const redis = new IORedis(url, {
    maxRetriesPerRequest: 0,
    enableOfflineQueue: false,
    connectTimeout: 5_000,
    commandTimeout: 2_000,
    retryStrategy: (versuch) => Math.min(versuch * 500, 10_000),
  });
  // Fehler meldet, wer die Verbindung nutzt (anstoesse.ts), gedrosselt.
  redis.on('error', () => {});
  return redis;
}
