// =============================================================================
// Startet alle BullMQ-Worker und registriert die täglichen Schedules; geladen von
// ./start.ts, dem Einstieg.
// Sauberes SIGTERM-Handling für Graceful Shutdown.
// =============================================================================

import { writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setupSchedules } from './scheduler';
import { connection, queues } from './queues';
import { verbindePortalRedis } from './portal-redis';
import { starteAnstoesse } from './anstoesse';
import { prisma } from '@taxtronik/db';
import { prismaOwner } from './prisma-owner';
import { env } from './env';
import { log } from './logger';
// Eine Quelle für Ready-Log UND Shutdown: früher waren die Worker-Namen in
// drei Listen dupliziert (Ready-Log, Shutdown, queue-status im Web) und driften
// auseinander (backup-run fehlte zeitweise im Ready-Log). R-13: die Registry
// leitet sich aus JOB_QUEUES ab; `.name` ist der Queue-Name.
import { ALL_WORKERS } from './worker-registry';
import { trimReminderDoneJobHistory, trimRiskAnalyseJobHistory } from './job-retention';
import { runningJobCount } from './worker-factory';
import { closeWorkers } from './worker-shutdown';
import { WORKER_LEBENSZEICHEN } from '@taxtronik/config/job-queues';
import { schreibeLebenszeichen, workerKennung } from './lebenszeichen';
import { registerWorkerMailIntegrations } from './mail';

// Q-9: Heartbeat-File für Docker-HEALTHCHECK. Worker schreibt alle 30 s ins
// plattformgerechte Temp-Verzeichnis; im Container bleibt das /tmp, lokal unter
// Windows dagegen %TEMP%. Erkennt Deadlock / Redis-Disconnect, ohne einen
// HTTP-Port zu öffnen (kleinere Angriffsfläche). /tmp ist im Worker-Container
// ein tmpfs (siehe docker-compose.app.yml + read_only: true).
const HEARTBEAT_PATH = join(tmpdir(), 'worker-alive');
const HEARTBEAT_INTERVAL_MS = WORKER_LEBENSZEICHEN.taktMs;
const WORKER_ID = workerKennung();
const GESTARTET_AM = new Date();
let heartbeatTimer: NodeJS.Timeout | null = null;
let beendeAnstoesse: (() => void)[] = [];
// Ohne Adresse teilen sich Kanzlei und Portal ein Redis (nur außerhalb von Produktion).
const portalRedis = env.REDIS_PORTAL_URL ? verbindePortalRedis(env.REDIS_PORTAL_URL) : null;

/** Anstöße der Kanzlei aus dem eigenen Redis, die des Portals aus dessen Redis (ADR 0019). */
function startAnstoesse(): void {
  const bereit = () => connection.status === 'ready';
  beendeAnstoesse = [
    starteAnstoesse('kanzlei', connection, (anstoss) => queues[anstoss], bereit),
    ...(portalRedis
      ? [starteAnstoesse('portal', portalRedis, (anstoss) => queues[anstoss], bereit)]
      : []),
  ];
}

function startHeartbeat(): void {
  const touch = () => {
    // P3-4: Der Heartbeat darf nur „lebendig" melden, wenn auch die BullMQ-
    // Redis-Verbindung steht. Ein Worker mit dauerhaft getrennter Verbindung
    // verarbeitet nichts — würde er weiter touchen, bliebe er fälschlich
    // „healthy". `status === 'ready'` = verbunden und einsatzbereit.
    if (connection.status !== 'ready') {
      log.warn({ redisStatus: connection.status }, 'worker: heartbeat skipped — Redis nicht ready');
      return;
    }
    try {
      writeFileSync(HEARTBEAT_PATH, String(Date.now()), { mode: 0o600 });
    } catch (err) {
      // Heartbeat-Failures nicht fatal — nur loggen. Bleibt die Datei zu alt,
      // schlägt der HEALTHCHECK an (der Ops-Restart-Pfad ist extern, siehe
      // day-2-operations.md — Plain-Docker restartet unhealthy NICHT selbst).
      log.warn({ err: (err as Error).message }, 'worker: heartbeat write failed');
    }
    // E3 (K-T11/D-64): dasselbe Lebenszeichen in Redis für den Admin-Bereich
    // (/staff/admin/jobs). Nicht fatal; ohne Meldung zeigt die Seite „überfällig“.
    void schreibeLebenszeichen(connection, {
      workerId: WORKER_ID,
      gestartetAm: GESTARTET_AM,
    }).catch((err: unknown) =>
      log.warn(
        { err: err instanceof Error ? err.message : String(err) },
        'worker: lebenszeichen nicht geschrieben',
      ),
    );
  };
  touch();
  heartbeatTimer = setInterval(touch, HEARTBEAT_INTERVAL_MS);
  // unref → Heartbeat-Timer hält den Event-Loop nicht offen
  heartbeatTimer.unref();
}

async function main() {
  // K-10: vor dem ersten Job (Jobs laufen erst nach diesem synchronen Start an).
  registerWorkerMailIntegrations();
  log.info('worker: starting');
  startHeartbeat();
  await setupSchedules();
  // S-06: nicht fatal — die Altersgrenzen greifen ohnehin bei jedem weiteren Job.
  await trimRiskAnalyseJobHistory().catch((err: unknown) =>
    log.warn(
      { err: err instanceof Error ? err.message : String(err) },
      'worker: risk-analyse-llm-Historie nicht bereinigt',
    ),
  );
  await trimReminderDoneJobHistory().catch((err: unknown) =>
    log.warn(
      { err: err instanceof Error ? err.message : String(err) },
      'worker: reminder-done-notify-Historie nicht bereinigt',
    ),
  );
  startAnstoesse();
  log.info({ workers: ALL_WORKERS.map((w) => w.name) }, 'worker: ready');
}

async function shutdown(reason: string) {
  log.warn({ reason }, 'worker: shutting down');
  if (heartbeatTimer) clearInterval(heartbeatTimer);
  for (const beende of beendeAnstoesse) beende();
  portalRedis?.disconnect();
  try {
    if (!(await closeWorkers(ALL_WORKERS, connection, runningJobCount))) {
      log.warn('worker: Redis nicht erreichbar, beendet ohne Abmeldung');
    }
    // RF-13: auch die Prisma-Pools sauber schließen — vorher blieben offene
    // Postgres-Connections bis zum Prozess-Ende stehen. S-01: Die Jobs arbeiten
    // überwiegend über den App-Pool; der Owner-Pool dient nur noch Wartung und
    // mandantenübergreifenden Listen.
    await Promise.all([prisma.$disconnect(), prismaOwner.$disconnect()]);
    if (connection.status === 'ready') await connection.quit();
    else connection.disconnect();
    log.info('worker: shutdown complete');
    process.exit(0);
  } catch (e) {
    log.error({ err: (e as Error).message }, 'worker: shutdown error');
    process.exit(1);
  }
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));

// L-6: Nach uncaughtException/unhandledRejection ist der In-Memory-Zustand
// potenziell korrupt (z. B. nach Crypto-Fail in decryptSecret, halb-committeter
// Transaction etc.). Node 18+ würde per Default crashen — wir loggen strukturiert
// und beenden danach kontrolliert. Docker-Restart-Policy bringt den Worker
// frisch hoch. process.exit ohne Cleanup, weil shutdown() blockieren könnte
// (BullMQ-Worker hängt eventuell genau auf dem korrupten State).
process.on('uncaughtException', (err) => {
  log.error({ err: err.message, stack: err.stack }, 'worker: uncaught exception — exiting');
  process.exit(1);
});
process.on('unhandledRejection', (reason) => {
  const msg = reason instanceof Error ? reason.message : String(reason);
  const stack = reason instanceof Error ? reason.stack : undefined;
  log.error({ err: msg, stack }, 'worker: unhandled rejection — exiting');
  process.exit(1);
});

main().catch((err) => {
  log.error({ err: (err as Error).message }, 'worker: failed to start');
  process.exit(1);
});
