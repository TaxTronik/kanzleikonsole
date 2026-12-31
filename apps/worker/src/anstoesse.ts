// =============================================================================
// Anstöße aus den Webprozessen (ANSTOESSE in @taxtronik/config/job-queues).
//
// Kanzlei und Portal setzen in ihrem eigenen Redis einen Schalter, der Worker löscht ihn und
// startet den Job in den Warteschlangen der Kanzlei. DEL meldet nur, ob es den Schlüssel gab:
// Inhalt, Typ und Menge dessen, was ein übernommenes Portal in sein Redis schreibt, erreichen
// den Worker nicht. Ein Dauerfeuer kostet höchstens einen Lauf je Abfrage; wartet schon einer,
// kommt keiner dazu.
//
// Jede Quelle hat ihre eigene Schleife. Hängt das Redis des Portals, scheitert dort die
// Abfrage am Zeitlimit der Verbindung (portal-redis.ts); die Kanzlei merkt davon nichts.
// Einen verlorenen Anstoß holt der Zeitplan des Jobs nach.
// =============================================================================

import {
  ANSTOESSE,
  anstossSchluessel,
  JOB_QUEUES,
  WORKER_LEBENSZEICHEN,
  type Anstoss,
} from '@taxtronik/config/job-queues';
import { log } from './logger';

const TAKT_MS = 500;
/** Nach einem Fehler seltener fragen und höchstens einmal je Minute melden. */
const TAKT_NACH_FEHLER_MS = 5_000;
const MELDEN_MS = 60_000;

const NAMEN = Object.keys(ANSTOESSE) as Anstoss[];

/** Was die Schleife von einer ioredis-Verbindung braucht. */
export interface AnstossRedis {
  del(schluessel: string): Promise<number>;
  set(schluessel: string, wert: string, ex: 'EX', sekunden: number): Promise<unknown>;
}

export interface AnstossQueue {
  getWaitingCount(): Promise<number>;
  add(name: string, daten: object, optionen: object): Promise<unknown>;
}

/** Holt die gesetzten Schalter einer Quelle ab und startet die Jobs. */
export async function holeAnstoesse(
  redis: AnstossRedis,
  queueVon: (anstoss: Anstoss) => AnstossQueue,
): Promise<Anstoss[]> {
  const gesetzt = await Promise.all(NAMEN.map((name) => redis.del(anstossSchluessel(name))));
  const faellig = NAMEN.filter((_, i) => gesetzt[i] === 1);
  for (const anstoss of faellig) {
    const queue = queueVon(anstoss);
    // Ein wartender Lauf liest den neuen Auftrag mit; ein laufender hat ihn vielleicht verpasst.
    if ((await queue.getWaitingCount()) > 0) continue;
    await queue.add('kick', {}, { ...ANSTOESSE[anstoss] });
  }
  return faellig;
}

/** Sagt der Anmeldung im Prozess dieser Quelle, dass ein Worker Aufträge bearbeitet. */
export async function meldeAktiv(redis: AnstossRedis): Promise<void> {
  await redis.set(WORKER_LEBENSZEICHEN.aktiv, '1', 'EX', WORKER_LEBENSZEICHEN.fristMs / 1000);
}

/**
 * Fragt eine Quelle fortlaufend ab, solange die Warteschlangen erreichbar sind (`bereit`); sonst
 * bleibt der Schalter stehen. Die Rückgabe beendet die Schleife.
 */
export function starteAnstoesse(
  quelle: 'kanzlei' | 'portal',
  redis: AnstossRedis,
  queueVon: (anstoss: Anstoss) => AnstossQueue,
  bereit: () => boolean,
): () => void {
  let beendet = false;
  let timer: NodeJS.Timeout | undefined;
  let gemeldetAm = -Infinity;
  let aktivAm = -Infinity;

  const runde = async (): Promise<void> => {
    let pause = TAKT_MS;
    try {
      if (!bereit()) return;
      if (performance.now() - aktivAm >= WORKER_LEBENSZEICHEN.taktMs) {
        await meldeAktiv(redis);
        aktivAm = performance.now();
      }
      await holeAnstoesse(redis, queueVon);
    } catch (fehler) {
      pause = TAKT_NACH_FEHLER_MS;
      if (!beendet && performance.now() - gemeldetAm >= MELDEN_MS) {
        gemeldetAm = performance.now();
        log.warn(
          { quelle, err: fehler instanceof Error ? fehler.message : String(fehler) },
          `anstoesse: Redis nicht abfragbar, ${JOB_QUEUES.mailOutboxDeliver.name} und andere laufen nach Zeitplan`,
        );
      }
    } finally {
      if (!beendet) timer = setTimeout(() => void runde(), pause).unref();
    }
  };
  void runde();

  return () => {
    beendet = true;
    clearTimeout(timer);
  };
}
