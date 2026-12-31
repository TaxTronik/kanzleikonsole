import { anstossSchluessel, type Anstoss } from '@taxtronik/config/job-queues';
import { getRedis } from '@/server/redis';
import { fireAndForget } from '@/server/util/fire-and-forget';

/** Ohne Worker verfällt der Schalter; wartende Aufträge holt der Zeitplan des Jobs nach. */
const ANSTOSS_TTL_SEC = 300;

/**
 * Stößt einen Job an, dessen Aufträge in der Datenbank liegen: ein Schalter im Redis dieses
 * Prozesses, den der Worker jede halbe Sekunde abfragt (apps/worker/src/anstoesse.ts). Der
 * Anstoß trägt keine Daten.
 */
export async function setzeAnstoss(anstoss: Anstoss): Promise<void> {
  const redis = getRedis();
  if (!redis) throw new Error('Redis ist nicht eingerichtet');
  await redis.set(anstossSchluessel(anstoss), '1', 'EX', ANSTOSS_TTL_SEC);
}

/**
 * Anstoß nach dem Commit, ohne die Antwort zu blockieren. Ein Fehler wird geloggt; den
 * committeten Auftrag holt der Zeitplan des Workers nach.
 */
export function kickJob(anstoss: Anstoss): void {
  fireAndForget(`${anstoss} kick`, setzeAnstoss(anstoss));
}
