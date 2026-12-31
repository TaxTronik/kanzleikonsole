import 'server-only';

// =============================================================================
// Lebenszeichen der Worker für den Admin-Bereich (E3, Prüfbericht
// docs/reviews/2026-12-17-fibu-abschluss.md, K-T11 und fibu D-64).
//
//   Konsole-Worker  Redis-Schlüssel `WORKER_LEBENSZEICHEN.praefix + Kennung`
//                   (apps/worker/src/lebenszeichen.ts), je Prozess, Uhr des
//                   Workers; aktiv = Meldung innerhalb von `fristMs`.
//   fibu-Worker     `GET /v1/health` des Dienstes, Feld `worker` (Uhr der
//                   fibu-Datenbank, Frist 120 s im Vertrag). Ohne
//                   bereitgestellten Dienst `null`.
//
// Rein lesend, je Aufruf mit Zeitlimit; ein Ausfall ergibt „unbekannt“ mit
// festem Text, nie eine Meldung des Dienstes oder von Redis.
// =============================================================================

import { WORKER_LEBENSZEICHEN } from '@taxtronik/config/job-queues';
import { z } from 'zod';
import { withTimeout } from '@/lib/with-timeout';
import { log } from '@/server/logger';
import { fibuClient } from '@/server/fibu/dienst';
import { getWebRedis, WEB_QUEUE_TIMEOUT_MS } from '@/server/jobs/bullmq';

export type LebenszeichenStatus = 'AKTIV' | 'UEBERFAELLIG' | 'UNBEKANNT';

export interface WorkerLebenszeichenAnzeige {
  status: LebenszeichenStatus;
  /** Jüngste Meldung eines Prozesses, sonst null. */
  zuletzt: Date | null;
  /** Ende des jüngsten Durchlaufs (nur fibu), sonst null. */
  letzterDurchlauf: Date | null;
  /** Prozesse mit Meldung in der Frist. */
  aktiv: number;
  /** Der Stand ließ sich nicht lesen (Redis bzw. Dienst nicht erreichbar). */
  nichtLesbar: boolean;
}

const UNLESBAR: WorkerLebenszeichenAnzeige = {
  status: 'UNBEKANNT',
  zuletzt: null,
  letzterDurchlauf: null,
  aktiv: 0,
  nichtLesbar: true,
};

const WertSchema = z.object({ gestartetAm: z.iso.datetime(), zuletzt: z.iso.datetime() }).strict();

/** Höchstens so viele Prozesse werden gelesen (SCAN in Schritten zu 100). */
const MAX_SCHLUESSEL = 200;

/** Redis-Befehle, die das Lesen braucht (Tests ersetzen sie). */
export interface LebenszeichenLeser {
  scan(cursor: string, ...args: (string | number)[]): Promise<[string, string[]]>;
  mget(...schluessel: string[]): Promise<(string | null)[]>;
}

/** Stand der Konsole-Worker aus Redis. */
export async function konsoleWorkerLebenszeichen(
  jetzt: number = Date.now(),
  redis: LebenszeichenLeser = getWebRedis() as unknown as LebenszeichenLeser,
): Promise<WorkerLebenszeichenAnzeige> {
  try {
    const schluessel: string[] = [];
    let cursor = '0';
    do {
      const [weiter, teil] = await withTimeout(
        redis.scan(cursor, 'MATCH', `${WORKER_LEBENSZEICHEN.praefix}*`, 'COUNT', 100),
        WEB_QUEUE_TIMEOUT_MS,
      );
      schluessel.push(...teil);
      cursor = weiter;
    } while (cursor !== '0' && schluessel.length < MAX_SCHLUESSEL);
    const werte =
      schluessel.length === 0
        ? []
        : await withTimeout(
            redis.mget(...schluessel.slice(0, MAX_SCHLUESSEL)),
            WEB_QUEUE_TIMEOUT_MS,
          );
    const meldungen = werte.flatMap((roh) => {
      if (roh === null) return [];
      try {
        const wert = WertSchema.safeParse(JSON.parse(roh));
        return wert.success ? [Date.parse(wert.data.zuletzt)] : [];
      } catch {
        return [];
      }
    });
    if (meldungen.length === 0) {
      return {
        status: 'UNBEKANNT',
        zuletzt: null,
        letzterDurchlauf: null,
        aktiv: 0,
        nichtLesbar: false,
      };
    }
    const aktiv = meldungen.filter((t) => jetzt - t <= WORKER_LEBENSZEICHEN.fristMs).length;
    return {
      status: aktiv > 0 ? 'AKTIV' : 'UEBERFAELLIG',
      zuletzt: new Date(Math.max(...meldungen)),
      letzterDurchlauf: null,
      aktiv,
      nichtLesbar: false,
    };
  } catch (fehler) {
    log.warn(
      {
        komponente: 'worker-lebenszeichen',
        fehler: fehler instanceof Error ? fehler.name : 'unbekannt',
      },
      'Lebenszeichen des Konsole-Workers nicht lesbar',
    );
    return UNLESBAR;
  }
}

/** Stand der fibu-Worker aus `GET /v1/health`; `null` ohne bereitgestellten Dienst. */
export async function fibuWorkerLebenszeichen(): Promise<WorkerLebenszeichenAnzeige | null> {
  const client = fibuClient();
  if (!client) return null;
  try {
    const { daten } = await client.health({ zeitlimitMs: 3000 });
    return {
      status: daten.worker.status,
      zuletzt: daten.worker.zuletzt === null ? null : new Date(daten.worker.zuletzt),
      letzterDurchlauf:
        daten.worker.letzterDurchlauf === null ? null : new Date(daten.worker.letzterDurchlauf),
      aktiv: daten.worker.aktiv,
      nichtLesbar: false,
    };
  } catch (fehler) {
    log.warn(
      {
        komponente: 'worker-lebenszeichen',
        fehler: fehler instanceof Error ? fehler.name : 'unbekannt',
      },
      'Lebenszeichen des fibu-Workers nicht lesbar',
    );
    return UNLESBAR;
  }
}
