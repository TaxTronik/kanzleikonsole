// =============================================================================
// health-alert-Worker — Betriebs-Alarm per E-Mail, wenn Infrastruktur ausfällt.
//
// Alle 5 Minuten: Infrastruktur und externe Audit-Verankerung prüfen. Fällt ein
// Dienst in ZWEI aufeinanderfolgenden Läufen aus (~10 min, Flatter-Schutz),
// geht EINE Mail an OPS_ALERT_EMAIL; bei Erholung eine Entwarnung. Kein
// Mail-Sturm: alarmiert wird nur der Zustands-ÜBERGANG (State in Redis).
//
// Bewusst E-Mail statt In-App-Notification: wenn die App down ist, sieht
// niemand In-App-Hinweise. OPS_ALERT_EMAIL leer → Job ist ein No-Op.
//
// Systemgrenzen (dokumentiert, kein Bug):
//   - Fällt REDIS aus, läuft auch dieser Job nicht (BullMQ braucht Redis).
//     Der Redis-Check hier fängt den Fall „erreichbar, aber degradiert".
//   - Fällt der WORKER selbst aus, kann er sich nicht selbst alarmieren.
//     WICHTIG: Plain-Docker/Compose restartet einen `unhealthy` Container NICHT
//     automatisch (restart-Policy reagiert nur auf Prozess-EXIT). Für den
//     Neustart bei failing HEALTHCHECK braucht es einen externen Mechanismus
//     (autoheal-Sidecar oder Host-systemd-Timer) UND einen externen Uptime-
//     Check auf GET /api/health — siehe docs/operations/day-2-operations.md.
//
// S-01: Betriebsüberwachung über alle Tenants (Erreichbarkeit, Aktualität der
// Anker, Backup-Status) ohne Mandantendaten: liest über den Owner-Client.
// =============================================================================

import { pingClamAv } from '@taxtronik/storage/clamav-ping';
import { S3_HINTERGRUND_TIMEOUTS } from '@taxtronik/storage/s3-timeouts';
import { ListBucketsCommand, S3Client } from '@aws-sdk/client-s3';
import { pruefeLesedienst } from '@taxtronik/lesedienst';
import { createWorker } from '../worker-factory';
import { env } from '../env';
import { JOB_QUEUES } from '@taxtronik/config/job-queues';
import { BACKUP_MAX_AGE_MS } from '@taxtronik/db/backup-limits';
import { connection, type ChecksJob } from '../queues';
import { prismaOwner } from '../prisma-owner';
import { sendOpsMail } from '../mailer';
import { log } from '../logger';

export type ServiceName =
  | 'postgres'
  | 'redis'
  | 'objectStore'
  | 'clamav'
  | 'lesedienst'
  | 'backup'
  | 'app'
  | 'portal'
  | 'n8n'
  | 'n8nEndToEnd'
  | 'auditAnchor';

const SERVICE_LABEL: Record<ServiceName, string> = {
  postgres: 'Postgres (Datenbank)',
  redis: 'Redis (Queues/Sessions)',
  objectStore: 'Object-Store (SeaweedFS/S3)',
  clamav: 'ClamAV (Virenscanner)',
  lesedienst: 'Lesedienst (Auswertung fremder Dateien)',
  backup: 'Backup (letzte Sicherung veraltet)',
  app: 'Kanzlei (app)',
  portal: 'Mandantenportal (portal)',
  n8n: 'n8n (Automations/Outbox)',
  n8nEndToEnd: 'n8n-Verbindungstest (Workflow, Task-Runner, Signatur-Credential)',
  auditAnchor: 'RFC-3161-Verankerung der Audit-Kette',
};

export interface ServiceState {
  /** Aufeinanderfolgende Fehlläufe. */
  failures: number;
  /** Down-Alarm wurde verschickt und ist noch nicht entwarnt. */
  alerted: boolean;
}
export type HealthState = Partial<Record<ServiceName, ServiceState>>;

/** Zwei Läufe à 5 min → Alarm frühestens nach ~10 min Dauerausfall. */
export const FAIL_THRESHOLD = 2;

const STATE_KEY = 'taxtronik:health-alert:state';
const CHECK_TIMEOUT_MS = 5_000;

/**
 * Pure Übergangs-Logik (exportiert für den Unit-Test): zählt Fehlläufe,
 * meldet `down` beim Erreichen der Schwelle genau EINMAL und `up` genau
 * einmal bei Erholung nach einem Alarm.
 */
export function evaluateTransitions(
  prev: HealthState,
  current: Record<ServiceName, boolean>,
): { next: HealthState; alerts: Array<{ service: ServiceName; kind: 'down' | 'up' }> } {
  const next: HealthState = {};
  const alerts: Array<{ service: ServiceName; kind: 'down' | 'up' }> = [];
  for (const service of Object.keys(current) as ServiceName[]) {
    const p = prev[service] ?? { failures: 0, alerted: false };
    if (current[service]) {
      if (p.alerted) alerts.push({ service, kind: 'up' });
      next[service] = { failures: 0, alerted: false };
    } else {
      const failures = p.failures + 1;
      const shouldAlert = !p.alerted && failures >= FAIL_THRESHOLD;
      if (shouldAlert) alerts.push({ service, kind: 'down' });
      next[service] = { failures, alerted: p.alerted || shouldAlert };
    }
  }
  return { next, alerts };
}

/**
 * F-05: Ein gescheiterter Check zählt als „down“; der Grund gehört ins Log,
 * sonst nennt die Alarm-Mail einen Ausfall ohne Ursache. Höchstens eine Zeile
 * je Check und Lauf (alle 5 min).
 */
export function checkFailed(check: ServiceName | 'state', err: unknown): false {
  log.warn(
    { component: 'health-alert', check, err: err instanceof Error ? err.message : String(err) },
    'health-alert: Prüfung fehlgeschlagen',
  );
  return false;
}

function withTimeout<T>(p: Promise<T>, label: string): Promise<T> {
  return Promise.race([
    p,
    new Promise<never>((_, reject) =>
      setTimeout(
        () => reject(new Error(`${label}: Timeout nach ${CHECK_TIMEOUT_MS} ms`)),
        CHECK_TIMEOUT_MS,
      ).unref(),
    ),
  ]);
}

const s3 = new S3Client({
  endpoint: env.S3_ENDPOINT,
  region: env.S3_REGION,
  credentials: { accessKeyId: env.S3_ACCESS_KEY, secretAccessKey: env.S3_SECRET_KEY },
  forcePathStyle: true,
  requestHandler: S3_HINTERGRUND_TIMEOUTS,
});

async function checkPostgres(): Promise<boolean> {
  try {
    await withTimeout(prismaOwner.$queryRawUnsafe('SELECT 1'), 'postgres');
    return true;
  } catch (err) {
    return checkFailed('postgres', err);
  }
}

async function checkRedis(): Promise<boolean> {
  try {
    return (await withTimeout(connection.ping(), 'redis')) === 'PONG';
  } catch (err) {
    return checkFailed('redis', err);
  }
}

async function checkObjectStore(): Promise<boolean> {
  try {
    await withTimeout(s3.send(new ListBucketsCommand({})), 's3');
    return true;
  } catch (err) {
    return checkFailed('objectStore', err);
  }
}

/** HTTP-GET-Healthcheck (2xx = up). Für die Webdienste und n8n im
 *  internen Netz — deckt Crashloop/Hänger ab, die der Prozess-Restart nicht
 *  erkennt (der Prozess lebt, antwortet aber nicht). */
async function checkHttp(service: 'app' | 'portal' | 'n8n', url: string): Promise<boolean> {
  try {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), CHECK_TIMEOUT_MS);
    try {
      const res = await fetch(url, { signal: ctrl.signal, redirect: 'manual' });
      return res.status >= 200 && res.status < 400;
    } finally {
      clearTimeout(t);
    }
  } catch (err) {
    return checkFailed(service, err);
  }
}

/** Healthcheck eines Webdienstes über das interne Netz (erkennt Crashloop trotz Restart).
 *  Dienstnamen aus docker-compose.app.yml, dort beide auf Port 3000 (kein Host-Port). */
export function checkWebdienst(dienst: 'app' | 'portal'): Promise<boolean> {
  return checkHttp(dienst, `http://${dienst}:3000/api/health`);
}

/** n8n-Healthcheck (Outbox staut sich sonst still). */
function checkN8n(): Promise<boolean> {
  return checkHttp('n8n', 'http://n8n:5678/healthz');
}

/**
 * Ende-zu-Ende: keine aktive Verbindungstest-Route darf zuletzt fehlgeschlagen
 * sein. Das Ergebnis schreibt n8n-connection-probe alle 15 Minuten (oder ein
 * manueller Test). Der Healthcheck von n8n allein sieht weder einen Task-Runner
 * mit falschem Token noch ein unlesbares Credential oder einen nicht
 * veröffentlichten Workflow.
 */
export async function checkN8nEndToEnd(): Promise<boolean> {
  try {
    const failing = await withTimeout(
      prismaOwner.n8nWebhookEndpoint.count({
        where: {
          enabled: true,
          testMode: false,
          verificationOk: false,
          subscriptions: { some: { event: 'taxtronik.ping', enabled: true } },
          connection: { enabled: true, routingMode: { not: 'DISABLED' } },
        },
      }),
      'n8nEndToEnd',
    );
    return failing === 0;
  } catch (err) {
    return checkFailed('n8nEndToEnd', err);
  }
}

/**
 * The rolling worker normally closes the local-only window within seconds.
 * A tail older than five minutes means the worker/TSA path is persistently
 * delayed. This is an operational alert only; audit writers remain available.
 */
async function checkAuditAnchor(): Promise<boolean> {
  try {
    const rows = await withTimeout(
      prismaOwner.$queryRaw<Array<{ ok: boolean }>>`
        WITH last_anchor AS (
          SELECT DISTINCT ON (tenant_id) tenant_id, top_audit_id
          FROM audit_anchor
          ORDER BY tenant_id, id DESC
        )
        SELECT NOT EXISTS (
          SELECT 1
          FROM tenant t
          LEFT JOIN last_anchor a ON a.tenant_id = t.id
          JOIN LATERAL (
            SELECT occurred_at
            FROM audit_log pending_log
            WHERE pending_log.tenant_id = t.id
              AND pending_log.id > COALESCE(a.top_audit_id, 0)
            ORDER BY pending_log.id ASC
            LIMIT 1
          ) first_pending ON true
          WHERE first_pending.occurred_at < now() - interval '5 minutes'
        ) AS ok
      `,
      'audit-anchor',
    );
    return rows[0]?.ok ?? false;
  } catch (err) {
    return checkFailed('auditAnchor', err);
  }
}

/** zPING → PONG auf dem clamd-Socket (wie der App-Healthcheck). */
async function checkClamAV(): Promise<boolean> {
  try {
    await pingClamAv(CHECK_TIMEOUT_MS);
    return true;
  } catch (err) {
    return checkFailed('clamav', err);
  }
}

/** Ohne den Dienst bleiben hochgeladene Dateien ungelesen und Postfächer stehen. */
export async function checkLesedienst(): Promise<boolean> {
  try {
    await pruefeLesedienst(CHECK_TIMEOUT_MS);
    return true;
  } catch (err) {
    return checkFailed('lesedienst', err);
  }
}

async function loadState(): Promise<HealthState> {
  try {
    const raw = await connection.get(STATE_KEY);
    return raw ? (JSON.parse(raw) as HealthState) : {};
  } catch (err) {
    // Ohne Vorzustand zählt der Lauf neu; Alarme kommen dann frühestens im nächsten.
    checkFailed('state', err);
    return {};
  }
}

async function saveState(state: HealthState): Promise<void> {
  // TTL 1 Tag: nach längerem Worker-Stillstand frisch starten statt mit
  // uraltem Zustand sofort zu entwarnen/alarmieren.
  await connection
    .set(STATE_KEY, JSON.stringify(state), 'EX', 24 * 60 * 60)
    .catch((err: unknown) => checkFailed('state', err));
}

function alertMail(service: ServiceName, kind: 'down' | 'up'): { subject: string; body: string } {
  const label = SERVICE_LABEL[service];
  const now = new Date().toISOString();
  if (kind === 'down') {
    return {
      subject: `[TaxTronik] ALARM: ${label} nicht erreichbar`,
      body:
        `${label} ist seit mindestens ${FAIL_THRESHOLD * 5} Minuten nicht erreichbar (Stand ${now}).\n\n` +
        `Nächste Schritte auf dem Server:\n` +
        `  ./dc ps\n` +
        `  ./dc logs ${
          service === 'objectStore'
            ? 'seaweedfs'
            : service === 'auditAnchor'
              ? 'worker'
              : service === 'n8nEndToEnd'
                ? 'n8n n8n-runner'
                : service
        } --tail 80\n\n` +
        `Diese Mail kommt vom TaxTronik-Worker (health-alert, alle 5 Minuten). ` +
        `Eine Entwarnung folgt automatisch, sobald der Dienst wieder antwortet.`,
    };
  }
  return {
    subject: `[TaxTronik] Entwarnung: ${label} wieder erreichbar`,
    body: `${label} antwortet wieder (Stand ${now}). Keine Aktion nötig.`,
  };
}

/**
 * Backup-Staleness: die letzte ERFOLGREICHE Sicherung darf nicht älter als
 * BACKUP_MAX_AGE_MS sein. Ohne diesen Check würde ein ausgefallener Backup-Lauf
 * (kein Scheduler / Host-Cron gestoppt) unbemerkt bleiben, während der
 * monatliche backup-drill nur die letzte — evtl. uralte — Sicherung validiert.
 */
async function checkBackupFresh(now: Date = new Date()): Promise<boolean> {
  // Wie die uebrigen Checks abgeschirmt: alle Checks haengen an EINEM
  // Promise.all. Ein hier durchgereichter Fehler (DB weg, Query haengt) liess
  // frueher den gesamten Alarm-Lauf werfen — und weil health-alert als
  // 5-Minuten-Job bewusst ohne Retry laeuft, waere dann NIE eine Alarm-Mail
  // rausgegangen. Ausgerechnet der Ausfall, den der Job melden soll, haette
  // ihn stumm geschaltet.
  try {
    const last = await withTimeout(
      prismaOwner.backupRecord.findFirst({
        where: { status: 'SUCCESS', finishedAt: { not: null } },
        orderBy: { finishedAt: 'desc' },
        select: { finishedAt: true },
      }),
      'backup',
    );
    if (!last?.finishedAt) return false; // noch nie erfolgreich gesichert → Alarm
    return now.getTime() - last.finishedAt.getTime() <= BACKUP_MAX_AGE_MS;
  } catch (err) {
    return checkFailed('backup', err); // nicht feststellbar → als "nicht frisch" behandeln, Alarm
  }
}

export async function runHealthAlert(): Promise<{ skipped?: boolean; down: ServiceName[] }> {
  if (!env.OPS_ALERT_EMAIL) return { skipped: true, down: [] };

  // allSettled statt all: ein einzelner werfender Check darf den Alarm-Lauf
  // nicht mitreissen. Jeder Check schirmt seine Fehler zwar selbst ab, aber
  // genau dieser Verlass ging schon einmal schief (checkBackupFresh). Eine
  // Rejection zaehlt als "down" — im Zweifel alarmieren, nicht schweigen.
  const settled = await Promise.allSettled([
    checkPostgres(),
    checkRedis(),
    checkObjectStore(),
    checkClamAV(),
    checkLesedienst(),
    checkBackupFresh(),
    checkWebdienst('app'),
    checkWebdienst('portal'),
    checkN8n(),
    checkN8nEndToEnd(),
    checkAuditAnchor(),
  ]);
  const [
    postgres,
    redis,
    objectStore,
    clamav,
    lesedienst,
    backup,
    app,
    portal,
    n8n,
    n8nEndToEnd,
    auditAnchor,
  ] = settled.map((r) => (r.status === 'fulfilled' ? r.value : false));
  const current: Record<ServiceName, boolean> = {
    postgres: postgres ?? false,
    redis: redis ?? false,
    objectStore: objectStore ?? false,
    clamav: clamav ?? false,
    lesedienst: lesedienst ?? false,
    backup: backup ?? false,
    app: app ?? false,
    portal: portal ?? false,
    n8n: n8n ?? false,
    n8nEndToEnd: n8nEndToEnd ?? false,
    auditAnchor: auditAnchor ?? false,
  };

  const prev = await loadState();
  const { next, alerts } = evaluateTransitions(prev, current);

  // Mails VOR dem Persistieren senden. Sonst würde ein SMTP-Ausfall genau am
  // Übergangs-Tick den Alarm dauerhaft verschlucken: `alerted:true` wäre schon
  // gespeichert und unterdrückt jeden weiteren Versand. sendOpsMail schluckt
  // Fehler und liefert false — den alerted-Flag dann so korrigieren, dass der
  // nächste Lauf es erneut versucht.
  for (const a of alerts) {
    const { subject, body } = alertMail(a.service, a.kind);
    const sent = await sendOpsMail(subject, body);
    log.warn({ service: a.service, kind: a.kind, sent }, 'health-alert: transition');
    if (!sent) {
      const s = next[a.service];
      if (s) {
        // down-Mail verloren → nicht als alarmiert markieren (nächster Lauf
        // re-alarmiert, da failures ≥ Schwelle bleibt).
        // up-Mail (Entwarnung) verloren → alarmiert lassen, damit der nächste
        // Lauf bei weiterhin gesundem Dienst die Entwarnung erneut schickt.
        s.alerted = a.kind === 'up';
      }
    }
  }

  await saveState(next);

  const down = (Object.keys(current) as ServiceName[]).filter((s) => !current[s]);
  if (down.length > 0) log.warn({ down }, 'health-alert: services down');
  return { down };
}

export const healthAlertWorker = createWorker<ChecksJob>(
  JOB_QUEUES.healthAlert.name,
  async () => runHealthAlert(),
  { connection, concurrency: 1 },
);
