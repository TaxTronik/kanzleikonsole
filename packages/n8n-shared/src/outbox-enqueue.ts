// =============================================================================
// n8n-Outbox + workflow-spezifische Deliveries — geteilter Kern (Web + Worker)
//
// Ein Outbox-Datensatz ist das logische Ereignis. Die Zielauflösung passiert
// atomar beim Schreiben und erzeugt pro explizit abonnierendem Endpoint eine
// eigene Delivery. BullMQ transportiert nur deren ID. Damit sind Fan-out,
// unabhängige Retries und ein ehrlicher Zustellstatus möglich.
//
// Vormals komplett in apps/web/src/server/n8n/outbox.ts. Prozess-spezifische
// Infrastruktur kommt per Dependency-Injection (Muster packages/tax):
//   - transaction:     Transaktion im SYSTEM-Kontext der Kanzlei des Ereignisses
//                      (App-Rolle, RLS)
//   - enqueueDelivery: BullMQ-Add — Web deckelt mit withTimeout(2s), der
//                      Worker besitzt die n8n-deliver-Queue direkt.
//   - log:             pino des jeweiligen Prozesses.
// env/deliveryMode kommen direkt aus @taxtronik/config (in beiden Prozessen
// vorhanden). WICHTIG: Subpath-Import (`@taxtronik/n8n-shared/outbox-enqueue`)
// verwenden — bestehende Tests mocken den Paket-Index.
//
// R-01: Zielauswahl, Secret-Vorrang, Job-Optionen, Routenprüfung und
// Aggregation leben in routing.ts/deliveries.ts und werden hier für Web-Actions
// und Worker mit exportiert — eine API statt drei Kopien.
// =============================================================================

import type { Prisma } from '@prisma/client';
import { isAllowedN8nEvent, type N8nEventName } from './index';
import {
  createPlannedN8nDeliveriesTx,
  findActiveN8nRouteEndpointsTx,
  readN8nDeliveryConfig,
  reopenUnsentN8nOutboxTx,
} from './deliveries';
import {
  hasN8nSigningSecret,
  isN8nConnectionDisabled,
  legacyN8nTargetUrl,
  type N8nRoutingConnection,
} from './routing';

export * from './routing';
export * from './deliveries';

export interface OutboxLogger {
  error(obj: Record<string, unknown>, msg: string): void;
}

export interface OutboxEnqueueDeps {
  /** Transaktion im SYSTEM-Kontext dieser Kanzlei — die Zielauflösung läuft in EINER. */
  transaction: <T>(
    tenantId: string,
    fn: (tx: Prisma.TransactionClient) => Promise<T>,
  ) => Promise<T>;
  /**
   * Reiht den BullMQ-Job für eine Delivery ein (`n8nDeliveryJob(id)`: jobId
   * `delivery-<id>` + DELIVERY_JOB_OPTIONS setzt der Adapter). Wirft bei
   * Fehlern — der Kern loggt und zählt sie; der Reconcile-Job sammelt stuck
   * PENDING später ein.
   */
  enqueueDelivery: (deliveryId: string) => Promise<unknown>;
  log: OutboxLogger;
}

export type N8nEnqueueStatus =
  'PENDING' | 'UNROUTED' | 'SKIPPED' | 'DUPLICATE' | 'INVALID_EVENT' | 'WRITE_FAILED';

export interface N8nEnqueueResult {
  /** ID des persistierten Outbox-Events; bei Validierungs-/DB-Fehlern null. */
  eventId: string | null;
  status: N8nEnqueueStatus;
  /** Alle erzeugten Delivery-Reihen, einschließlich bewusst übersprungener Ziele. */
  deliveryCount: number;
  error?: string;
}

export interface N8nEnqueueOptions {
  tenantId: string;
  /** Stabiler fachlicher Schlüssel je Kanzlei; verhindert doppelte Outbox-Events bei Retry. */
  dedupeKey?: string;
  /**
   * Eine Person stößt ausdrücklich erneut an: Endete das Ereignis dieses
   * Schlüssels ohne Versand (SKIPPED, UNROUTED), wird es mit der heutigen
   * Konfiguration neu geplant. Ohne die Option liefert der Schlüssel dauerhaft
   * denselben Ausgang (automatische Wiederholungen). Ein bereits versuchtes
   * Ereignis wird nie neu geplant.
   */
  replanUnsent?: boolean;
}

interface RoutingPlan {
  outboxId: string;
  status: 'PENDING' | 'UNROUTED' | 'SKIPPED' | 'DUPLICATE';
  deliveryCount: number;
  deliveryIds: string[];
  error?: string;
}

async function readExistingDedupeResult(
  deps: OutboxEnqueueDeps,
  tenantId: string,
  dedupeKey: string | null,
): Promise<N8nEnqueueResult | null> {
  if (!dedupeKey) return null;
  const existing = await deps.transaction(tenantId, (tx) =>
    tx.n8nOutbox.findUnique({
      where: { tenantId_dedupeKey: { tenantId, dedupeKey } },
      select: {
        id: true,
        status: true,
        lastError: true,
        _count: { select: { deliveries: true } },
      },
    }),
  );
  if (!existing) return null;
  // Ein wiederholter Emit darf ein ursprünglich nicht geroutetes oder bewusst
  // übersprungenes Event nicht durch das bloße Dedupe als erfolgreichen
  // Handoff ausgeben. Nach einem Admin-Replay steht der Outbox-Satz wieder auf
  // PENDING und wird beim nächsten Retry korrekt als DUPLICATE bestätigt.
  if (existing.status === 'UNROUTED' || existing.status === 'SKIPPED') {
    return {
      eventId: existing.id,
      status: existing.status,
      deliveryCount: existing._count.deliveries,
      ...(existing.lastError ? { error: existing.lastError } : {}),
    };
  }
  return {
    eventId: existing.id,
    status: 'DUPLICATE',
    deliveryCount: existing._count.deliveries,
  };
}

async function planExplicitDeliveriesTx(
  tx: Prisma.TransactionClient,
  input: {
    tenantId: string;
    event: N8nEventName;
    connection: N8nRoutingConnection;
    signingSecretAvailable: boolean;
    outboxId: string;
  },
  markWithoutDelivery: (
    status: 'UNROUTED' | 'SKIPPED',
    reason: string,
    createSkippedDelivery?: boolean,
  ) => Promise<RoutingPlan>,
): Promise<RoutingPlan> {
  const { tenantId, event, connection, outboxId } = input;
  const endpoints = await findActiveN8nRouteEndpointsTx(tx, {
    tenantId,
    event,
    connectionId: connection.id,
  });
  if (endpoints.length === 0) {
    const configuredSubscriptions = await tx.n8nEventSubscription.count({
      where: {
        tenantId,
        event,
        endpoint: { connectionId: connection.id },
      },
    });
    if (configuredSubscriptions === 0) {
      return markWithoutDelivery(
        'SKIPPED',
        `Event '${event}' ist für n8n nicht abonniert; Webhook-Route speichern und aktivieren`,
      );
    }
    return markWithoutDelivery(
      'UNROUTED',
      `Konfigurierte n8n-Route für Event '${event}' ist nicht aktiv`,
    );
  }

  // Sobald eine normalisierte Connection existiert, ist sie alleinige
  // Secret-Quelle (n8nDeliveryConfigFrom). Test-Ziel global
  // (N8N_DELIVERY_MODE=test) oder per Route-Debug-Schalter testMode
  // (plannedN8nTarget) — beides liefert an /webhook-test.
  const planned = await createPlannedN8nDeliveriesTx(tx, {
    tenantId,
    outboxId,
    connectionId: connection.id,
    endpoints,
    signingSecretAvailable: input.signingSecretAvailable,
  });

  const allSkipped = planned.pendingIds.length === 0;
  if (allSkipped) {
    await tx.n8nOutbox.update({
      where: { id: outboxId },
      data: { status: 'SKIPPED', lastError: 'Alle n8n-Zustellungen wurden übersprungen' },
    });
  }
  return {
    outboxId,
    status: allSkipped ? 'SKIPPED' : 'PENDING',
    deliveryCount: endpoints.length,
    deliveryIds: planned.pendingIds,
    ...(allSkipped ? { error: 'Alle n8n-Zustellungen wurden übersprungen' } : {}),
  } satisfies RoutingPlan;
}

/**
 * Zielauflösung eines gespeicherten Ereignisses mit der aktuellen
 * Konfiguration, für ein neues ebenso wie für ein erneut angestoßenes.
 */
async function planDeliveriesTx(
  tx: Prisma.TransactionClient,
  input: { outboxId: string; tenantId: string; event: N8nEventName },
): Promise<RoutingPlan> {
  const { outboxId, tenantId, event } = input;
  // Legacy-Konfiguration wird nur gelesen, wenn noch keine normalisierte
  // Connection existiert; ENV gilt nur ohne Connection UND ohne Legacy-
  // Eintrag. So kann weder eine alte Tenant-Einstellung noch ENV eine
  // unvollständige/rotierte Konfiguration unbemerkt ergänzen.
  const config = await readN8nDeliveryConfig(tx, tenantId);
  const connection = config.connection;
  const signingSecretAvailable = hasN8nSigningSecret(config.secretSource);

  const markWithoutDelivery = async (
    status: 'UNROUTED' | 'SKIPPED',
    reason: string,
    createSkippedDelivery = false,
  ) => {
    if (createSkippedDelivery) {
      await tx.n8nDelivery.create({
        data: {
          tenantId,
          outboxId,
          connectionIdSnapshot: connection?.id ?? null,
          endpointNameSnapshot: connection?.name ?? 'n8n',
          targetUrl: null,
          status: 'SKIPPED',
          lastError: reason,
        },
      });
    }
    await tx.n8nOutbox.update({
      where: { id: outboxId },
      data: { status, lastError: reason },
    });
    return {
      outboxId,
      status,
      deliveryCount: createSkippedDelivery ? 1 : 0,
      deliveryIds: [],
      error: reason,
    } satisfies RoutingPlan;
  };

  if (connection && isN8nConnectionDisabled(connection)) {
    return markWithoutDelivery('SKIPPED', 'n8n-Integration bewusst deaktiviert', true);
  }

  if (connection?.routingMode === 'EXPLICIT') {
    return planExplicitDeliveriesTx(
      tx,
      { tenantId, event, connection, signingSecretAvailable, outboxId },
      markWithoutDelivery,
    );
  }

  // Eine normalisierte LEGACY-Connection verwendet ebenfalls ausschließlich
  // ihre eigenen Felder. tenant_setting/ENV gelten nur ohne Connection.
  const legacyBase = config.legacyWebhookBaseUrl;
  if (!legacyBase || !signingSecretAvailable) {
    return markWithoutDelivery('SKIPPED', 'n8n nicht vollständig konfiguriert', true);
  }

  const delivery = await tx.n8nDelivery.create({
    data: {
      tenantId,
      outboxId,
      connectionIdSnapshot: connection?.id ?? null,
      endpointNameSnapshot: connection?.name ? `${connection.name} (Legacy)` : `Legacy: ${event}`,
      targetUrl: legacyN8nTargetUrl(legacyBase, event),
    },
    select: { id: true },
  });
  return {
    outboxId,
    status: 'PENDING',
    deliveryCount: 1,
    deliveryIds: [delivery.id],
  } satisfies RoutingPlan;
}

/**
 * Plant ein gespeichertes Ereignis, das noch keine Zustellungen hat, mit der heutigen
 * Konfiguration und liefert die offenen Zustellungen zum Einreihen. Die Sperre auf das Ereignis
 * reiht gleichzeitige Jobs; ein wiederholter Job plant nicht neu, sondern liefert, was noch
 * offen ist.
 */
export async function planStoredN8nOutboxTx(
  tx: Prisma.TransactionClient,
  outboxId: string,
): Promise<string[]> {
  await tx.$queryRaw`SELECT "id" FROM "n8n_outbox" WHERE "id" = ${outboxId}::uuid FOR UPDATE`;
  const outbox = await tx.n8nOutbox.findUnique({
    where: { id: outboxId },
    select: {
      tenantId: true,
      event: true,
      status: true,
      deliveries: { select: { id: true, status: true } },
    },
  });
  if (!outbox) return [];
  const { tenantId, event, deliveries } = outbox;
  if (deliveries.length > 0) {
    return deliveries.filter(({ status }) => status === 'PENDING').map(({ id }) => id);
  }
  // UNROUTED wartet auf eine Person, die übrigen Zustände sind beendet.
  if (outbox.status !== 'PENDING') return [];
  if (!isAllowedN8nEvent(event)) {
    await tx.n8nOutbox.update({
      where: { id: outboxId },
      data: { status: 'FAILED', lastError: `Event '${event}' nicht in Whitelist.` },
    });
    return [];
  }
  const { deliveryIds } = await planDeliveriesTx(tx, {
    outboxId,
    tenantId,
    event: event as N8nEventName,
  });
  return deliveryIds;
}

/** Fertiges Ergebnis eines vorhandenen Schlüssels oder ein Plan zum Einreihen. */
type EventPlan = { result: N8nEnqueueResult } | { planned: RoutingPlan };

/** Antwort auf einen schon gespeicherten Dedupe-Schlüssel, sonst null. */
async function planExistingEvent(
  deps: OutboxEnqueueDeps,
  event: N8nEventName,
  dedupeKey: string | null,
  opts: N8nEnqueueOptions,
): Promise<EventPlan | null> {
  const { tenantId } = opts;
  const existing = await readExistingDedupeResult(deps, tenantId, dedupeKey);
  if (!existing) return null;
  const outboxId = existing.eventId;
  if (!opts.replanUnsent || existing.status === 'DUPLICATE' || !outboxId) {
    return { result: existing };
  }
  const planned = await deps.transaction(tenantId, async (tx) =>
    (await reopenUnsentN8nOutboxTx(tx, { outboxId, tenantId }))
      ? planDeliveriesTx(tx, { outboxId, tenantId, event })
      : null,
  );
  // Nicht freigegeben: schon versucht oder inzwischen von anderer Seite geplant.
  return planned
    ? { planned }
    : { result: (await readExistingDedupeResult(deps, tenantId, dedupeKey)) ?? existing };
}

async function planEvent(
  deps: OutboxEnqueueDeps,
  event: N8nEventName,
  payload: Record<string, unknown>,
  dedupeKey: string | null,
  opts: N8nEnqueueOptions,
): Promise<EventPlan> {
  const existing = await planExistingEvent(deps, event, dedupeKey, opts);
  if (existing) return existing;
  const { tenantId } = opts;
  try {
    return {
      planned: await deps.transaction(tenantId, async (tx) => {
        const outbox = await tx.n8nOutbox.create({
          data: { tenantId, event, payload: payload as object, dedupeKey },
          select: { id: true },
        });
        return planDeliveriesTx(tx, { outboxId: outbox.id, tenantId, event });
      }),
    };
  } catch (err) {
    // Zwei parallele Aufrufer desselben stabilen Dedupe-Keys können beide
    // den Vorab-Read passieren. Der Unique-Backstop gewinnt; der Verlierer
    // liest den bereits dauerhaft geschriebenen Outbox-Eintrag zurück und ist
    // damit kein WRITE_FAILED/Retry-Fehler. Derselbe statusbewahrende Weg wie
    // vorab: UNROUTED/SKIPPED gilt nicht als erfolgreicher DUPLICATE-Handoff.
    if (dedupeKey && (err as { code?: string }).code === 'P2002') {
      const winner = await planExistingEvent(deps, event, dedupeKey, opts);
      if (winner) return winner;
    }
    throw err;
  }
}

export async function enqueueN8nEventCore(
  deps: OutboxEnqueueDeps,
  event: N8nEventName,
  payload: Record<string, unknown>,
  opts: N8nEnqueueOptions,
): Promise<N8nEnqueueResult> {
  const { log } = deps;
  if (!isAllowedN8nEvent(event)) {
    log.error({ component: 'n8n-outbox', event }, 'event not in whitelist — refusing to enqueue');
    return {
      eventId: null,
      status: 'INVALID_EVENT',
      deliveryCount: 0,
      error: `Event '${event}' ist nicht freigegeben`,
    };
  }

  const dedupeKey = opts.dedupeKey?.trim() || null;
  if (dedupeKey && dedupeKey.length > 200) {
    return {
      eventId: null,
      status: 'WRITE_FAILED',
      deliveryCount: 0,
      error: 'n8n-Dedupe-Key ist zu lang',
    };
  }

  let plan: EventPlan;
  try {
    plan = await planEvent(deps, event, payload, dedupeKey, opts);
  } catch (err) {
    log.error({ component: 'n8n-outbox', event, err: (err as Error).message }, 'write failed');
    return {
      eventId: null,
      status: 'WRITE_FAILED',
      deliveryCount: 0,
      error: 'n8n-Outbox konnte nicht geschrieben werden',
    };
  }
  if ('result' in plan) return plan.result;
  const { planned } = plan;

  const enqueueResults = await Promise.all(
    planned.deliveryIds.map(async (deliveryId) => {
      try {
        await deps.enqueueDelivery(deliveryId);
        return true;
      } catch (err) {
        log.error(
          {
            component: 'n8n-outbox',
            event,
            outboxId: planned.outboxId,
            deliveryId,
            err: (err as Error).message,
          },
          'enqueue failed — PENDING delivery will be picked up by reconcile job',
        );
        return false;
      }
    }),
  );
  const failedQueueAdds = enqueueResults.filter((queued) => !queued).length;
  return {
    eventId: planned.outboxId,
    status: planned.status,
    deliveryCount: planned.deliveryCount,
    ...(planned.error ? { error: planned.error } : {}),
    ...(failedQueueAdds > 0
      ? {
          error: `${failedQueueAdds} Delivery-Job(s) warten auf die automatische Reconciliation`,
        }
      : {}),
  };
}
