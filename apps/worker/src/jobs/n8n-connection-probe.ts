// =============================================================================
// n8n-connection-probe — regelmäßiger Ende-zu-Ende-Test der n8n-Anbindung.
//
// Alle 15 Minuten geht ein signierter, nebenwirkungsfreier `taxtronik.ping` an
// jede aktive Verbindungstest-Route (Route und Abo aktiv, kein Debug-Testmodus,
// Verbindung aktiv). Damit läuft die ganze Kette: n8n erreichbar, Workflow
// veröffentlicht, Signatur-Credential lesbar, Code-Node im Task-Runner
// ausführbar. Die reinen Healthchecks von n8n und Runner sehen davon nur einen
// Teil; ein Runner mit falschem Token meldet sich z. B. weiter als gesund.
//
// Das Ergebnis landet wie beim manuellen Test in der Einstellungsoberfläche an
// Route (`verified_at`, `verification_ok`) und Verbindung (`health_*`).
// health-alert meldet aktive Verbindungstest-Routen mit fehlgeschlagener
// Prüfung an OPS_ALERT_EMAIL. Ein Fehlschlag wird im selben Lauf nach kurzer
// Pause einmal wiederholt, damit ein einzelner Aussetzer keinen Alarm auslöst.
//
// Nicht geprüft werden Verbindungen zu n8n Cloud: Dort zählt jeder Aufruf
// gegen das Ausführungskontingent der Kanzlei; der manuelle Test bleibt.
//
// Owner-Client wie n8n-deliver: Betriebsprüfung über alle Tenants. Gelesen
// werden nur Routen- und Verbindungsfelder, keine Mandantendaten.
// =============================================================================
import { randomUUID } from 'node:crypto';
import { JOB_QUEUES } from '@taxtronik/config/job-queues';
import { safeFetch, SsrfGuardError } from '@taxtronik/http-utils';
import { signOutboundN8n } from '@taxtronik/n8n-shared';
import {
  readN8nDeliveryConfig,
  resolveN8nSigningSecret,
} from '@taxtronik/n8n-shared/outbox-enqueue';
import {
  N8N_PING_EVENT,
  pingChallengeOk,
  syntheticN8nTestEvent,
  webhookVerificationError,
} from '@taxtronik/n8n-shared/probe';
import { createWorker } from '../worker-factory';
import { connection } from '../queues';
import { log } from '../logger';
import { prismaOwner } from '../prisma-owner';
import { TenantRun } from '../tenant-run';
import { readErrorPrefix, readN8nSecretField } from './n8n-deliver';

/** Wie der manuelle Test in den Einstellungen. */
export const PROBE_TIMEOUT_MS = 10_000;
/** Pause vor der einmaligen Wiederholung eines fehlgeschlagenen Pings. */
export const PROBE_RETRY_DELAY_MS = 20_000;

export interface N8nProbeTarget {
  tenantId: string;
  connectionId: string;
  endpointId: string;
  productionUrl: string;
  /** Stand der Route beim Lesen; eine zwischenzeitlich geänderte Route bleibt unberührt. */
  updatedAt: Date;
}

export interface N8nProbeDeps {
  findTargets(): Promise<N8nProbeTarget[]>;
  resolveSecret(tenantId: string): Promise<string>;
  /** `null` = Challenge bestätigt, sonst die Fehlermeldung für die Oberfläche. */
  ping(target: N8nProbeTarget, secret: string): Promise<string | null>;
  record(target: N8nProbeTarget, error: string | null): Promise<boolean>;
  sleep(ms: number): Promise<void>;
}

/** Aktive Verbindungstest-Routen aller Tenants (ohne n8n Cloud). */
export async function findN8nProbeTargets(): Promise<N8nProbeTarget[]> {
  const rows = await prismaOwner.n8nWebhookEndpoint.findMany({
    where: {
      enabled: true,
      testMode: false,
      subscriptions: { some: { event: N8N_PING_EVENT, enabled: true } },
      connection: { enabled: true, routingMode: { not: 'DISABLED' }, kind: { not: 'CLOUD' } },
    },
    select: {
      id: true,
      tenantId: true,
      connectionId: true,
      productionUrl: true,
      updatedAt: true,
    },
    orderBy: [{ tenantId: 'asc' }, { createdAt: 'asc' }],
  });
  return rows.map((row) => ({
    tenantId: row.tenantId,
    connectionId: row.connectionId,
    endpointId: row.id,
    productionUrl: row.productionUrl,
    updatedAt: row.updatedAt,
  }));
}

/** Entschlüsseltes Signatur-Secret des Tenants nach derselben Regel wie die Zustellung. */
async function resolveTenantSigningSecret(tenantId: string): Promise<string> {
  const config = await readN8nDeliveryConfig(prismaOwner, tenantId);
  return resolveN8nSigningSecret(config.secretSource, readN8nSecretField);
}

/** Sendet einen signierten `taxtronik.ping` an die Production-URL der Route. */
export async function pingN8nRoute(
  target: N8nProbeTarget,
  secret: string,
  fetchImpl: typeof safeFetch = safeFetch,
): Promise<string | null> {
  if (!secret) return 'Signatur-Secret fehlt oder ist nicht entschlüsselbar.';
  const deliveryId = randomUUID();
  const body = syntheticN8nTestEvent({
    eventId: randomUUID(),
    deliveryId,
    event: N8N_PING_EVENT,
    tenantId: target.tenantId,
    occurredAt: new Date(),
  });
  const signature = signOutboundN8n(N8N_PING_EVENT, body, secret);
  try {
    const response = await fetchImpl(
      target.productionUrl,
      {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-taxtronik-signature': signature.signature,
          'x-taxtronik-timestamp': signature.timestamp,
          'x-taxtronik-event': signature.event,
          'x-taxtronik-nonce': signature.nonce,
          'x-taxtronik-delivery-id': deliveryId,
        },
        body,
        signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
        redirect: 'error',
      },
      { mode: 'n8n', kind: 'webhook' },
    );
    const responseBody = await readErrorPrefix(response);
    return webhookVerificationError(
      response,
      responseBody,
      pingChallengeOk(N8N_PING_EVENT, responseBody),
    );
  } catch (error) {
    if (error instanceof SsrfGuardError) return `SSRF-Guard (${error.reason}): ${error.message}`;
    // n8n nimmt die Verbindung an, aber der Workflow antwortet nicht, z. B.
    // weil kein Task-Runner den Code-Node übernimmt.
    if (error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError')) {
      return `Keine Antwort innerhalb von ${PROBE_TIMEOUT_MS / 1000} s (n8n, Workflow oder Task-Runner hängt).`;
    }
    const message = error instanceof Error ? error.message : String(error);
    return `n8n nicht erreichbar: ${message}`;
  }
}

/**
 * Hält das Ergebnis an Route und Verbindung fest, wie es der manuelle Test
 * tut. Wurde die Route seit dem Lesen geändert, deaktiviert oder in den
 * Testmodus gesetzt, bleibt sie unberührt (`false`).
 */
export async function recordN8nProbeResult(
  target: N8nProbeTarget,
  error: string | null,
): Promise<boolean> {
  const now = new Date();
  const ok = error === null;
  const message = error?.slice(0, 500) ?? null;
  return prismaOwner.$transaction(async (tx) => {
    const route = await tx.n8nWebhookEndpoint.updateMany({
      where: {
        id: target.endpointId,
        tenantId: target.tenantId,
        updatedAt: target.updatedAt,
        enabled: true,
        testMode: false,
      },
      data: { verifiedAt: now, verificationOk: ok, verificationError: message },
    });
    if (!route.count) return false;
    await tx.n8nConnection.updateMany({
      where: { id: target.connectionId, tenantId: target.tenantId },
      data: { healthCheckedAt: now, healthOk: ok, healthError: message },
    });
    return true;
  });
}

const defaultDeps: N8nProbeDeps = {
  findTargets: findN8nProbeTargets,
  resolveSecret: resolveTenantSigningSecret,
  ping: (target, secret) => pingN8nRoute(target, secret),
  record: recordN8nProbeResult,
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
};

export interface N8nProbeSummary {
  probed: number;
  ok: number;
  failed: number;
  /** Route zwischen Lesen und Schreiben geändert; Ergebnis verworfen. */
  stale: number;
}

/** Prüft eine Route und hält das Ergebnis fest. */
async function probeRoute(
  deps: N8nProbeDeps,
  target: N8nProbeTarget,
  secrets: Map<string, string>,
): Promise<'ok' | 'failed' | 'stale'> {
  let secret = secrets.get(target.tenantId);
  if (secret === undefined) {
    secret = await deps.resolveSecret(target.tenantId);
    secrets.set(target.tenantId, secret);
  }
  let error = await deps.ping(target, secret);
  if (error !== null && secret) {
    await deps.sleep(PROBE_RETRY_DELAY_MS);
    error = await deps.ping(target, secret);
  }
  if (!(await deps.record(target, error))) return 'stale';
  if (error === null) return 'ok';
  log.warn(
    { tenantId: target.tenantId, endpointId: target.endpointId, error },
    'n8n-connection-probe: Verbindungstest fehlgeschlagen',
  );
  return 'failed';
}

export async function runN8nConnectionProbe(
  deps: N8nProbeDeps = defaultDeps,
): Promise<N8nProbeSummary> {
  const summary: N8nProbeSummary = { probed: 0, ok: 0, failed: 0, stale: 0 };
  const secrets = new Map<string, string>();
  const run = new TenantRun('n8n-connection-probe');
  for (const target of await deps.findTargets()) {
    summary.probed += 1;
    const outcome = await run.step(
      { tenantId: target.tenantId, endpointId: target.endpointId },
      () => probeRoute(deps, target, secrets),
      'Prüfung nicht abgeschlossen',
    );
    if (outcome.ok) summary[outcome.value] += 1;
  }
  log.info({ ...summary, errors: run.failed }, 'n8n-connection-probe: Lauf beendet');
  // Ein nicht bestandener Test ist ein Ergebnis; Fehler ist nur ein Abbruch.
  run.throwIfFailed();
  return summary;
}

export const n8nConnectionProbeWorker = createWorker(
  JOB_QUEUES.n8nConnectionProbe.name,
  async () => runN8nConnectionProbe(),
  { connection, concurrency: 1 },
);
