import { WORKER_LEBENSZEICHEN } from '@taxtronik/config/job-queues';
import { log } from '@/server/logger';
import { getRedis } from '@/server/redis';

/**
 * Ob ein Konsole-Worker läuft, der Aufträge jetzt bearbeitet. Er schreibt den Schlüssel in das
 * Redis der Kanzlei und in das des Portals; ohne Worker läuft er nach zwei Minuten ab. Nicht
 * lesbar heißt nein: Ohne Redis erreicht auch kein Anstoß den Worker.
 */
export async function workerIsActive(): Promise<boolean> {
  try {
    return (await getRedis()?.exists(WORKER_LEBENSZEICHEN.aktiv)) === 1;
  } catch (error) {
    log.warn({ err: (error as Error).message }, 'Lebenszeichen des Workers nicht lesbar');
    return false;
  }
}
