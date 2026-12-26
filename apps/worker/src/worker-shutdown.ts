// =============================================================================
// Beenden der BullMQ-Worker, auch wenn Redis fehlt.
//
// `Worker.close()` wartet auf laufende Jobs und auf seine Redis-Verbindung. Ohne
// Redis kehrt es nicht zurück, seit BullMQ 6 auch dann nicht, wenn die Verbindung
// noch nie stand. Der Container liefe dann bis zum SIGKILL (stop_grace_period)
// weiter.
// =============================================================================

/**
 * So lange wartet das Beenden auf eine fehlende Verbindung. Der Wert muss deutlich
 * unter `stop_grace_period` des Workers bleiben (infra/compose/docker-compose.app.yml).
 */
export const REDIS_GRACE_MS = 15_000;
const POLL_INTERVAL_MS = 250;

/**
 * Schließt alle Worker. Fehlt danach Redis `graceMs` lang ununterbrochen, ohne dass
 * ein Job läuft, endet das Warten mit `false`. Einen laufenden Job bricht das nie ab;
 * nach seinem Ende beginnt die Karenz von vorn. Was er nicht mehr melden konnte,
 * wiederholt BullMQ nach dem nächsten Start.
 *
 * Grenze: Wartet ein laufender Job selbst auf Redis (etwa `health-alert`), wird er
 * ohne Verbindung nicht fertig. Dann endet der Container erst durch SIGKILL.
 */
export async function closeWorkers(
  workers: ReadonlyArray<{ close(): Promise<void> }>,
  redis: { readonly status: string },
  runningJobs: () => number,
  graceMs: number = REDIS_GRACE_MS,
): Promise<boolean> {
  const closed = Promise.all(workers.map((worker) => worker.close())).then(() => true);
  let timer: NodeJS.Timeout | undefined;
  const abandoned = new Promise<boolean>((resolve) => {
    let waitedMs = 0;
    timer = setInterval(() => {
      const waiting = redis.status !== 'ready' && runningJobs() === 0;
      waitedMs = waiting ? waitedMs + POLL_INTERVAL_MS : 0;
      if (waitedMs >= graceMs) resolve(false);
    }, POLL_INTERVAL_MS);
  });
  try {
    return await Promise.race([closed, abandoned]);
  } finally {
    clearInterval(timer);
  }
}
