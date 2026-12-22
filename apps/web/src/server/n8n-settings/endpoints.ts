// =============================================================================
// n8n-Einstellungen: Workflow-Routen anlegen, ändern, löschen, entdecken und
// testen (Review-Finding K-03).
//
// Ziel-URLs laufen vor dem Speichern und vor jedem Testversand durch die
// SSRF-Prüfung (server/http/ssrf-guard.ts). Synthetische Fach-Events gehen nur
// an die getrennte /webhook-test/-URL; das prüft die Action vor dem Aufruf.
// =============================================================================

import { randomUUID } from 'node:crypto';
import { withTenantContext, type TxClient } from '@taxtronik/db';
import { signOutboundN8n } from '@taxtronik/n8n-shared';
import { n8nRouteStillTargets } from '@taxtronik/n8n-shared/outbox-enqueue';
import { ActionError } from '@/server/actions/action-error';
import { isUniqueViolation } from '@/server/actions/database-error';
import { formRevision } from '@/server/actions/form-revision';
import { evidenceService } from '@/server/container';
import { safeFetchN8n } from '@/server/http/ssrf-guard';
import { N8nApiClient, type N8nDiscoveredWebhook } from '@/server/n8n/client';
import {
  cancelPendingN8nDeliveries,
  type CancelPendingN8nDeliveriesResult,
} from '@/server/n8n/deliveries';
import {
  connectionPatchForSavedRoute,
  type N8nConnectionRouteState,
} from '@/server/n8n/route-activation';
import { n8nRouteRevision } from '@/server/n8n/status';
import { lockTenantSettingFormTx } from '@/server/settings/form-lock';
import { readN8nConfig, resolveN8nConfigTx } from '@/server/settings/n8n';
import {
  connectionFormValues,
  endpointRouteChange,
  joinWebhookUrl,
  missingApiAccess,
  missingSigningSecret,
  missingTestUrl,
  pingChallengeOk,
  syntheticN8nTestEvent,
  testWebhookPrefix,
  webhookTargetKind,
  webhookVerificationError,
  type N8nEndpointInput,
} from './validation';
import {
  cancelledDeliveriesNote,
  n8nAdminErrorMessage,
  revalidateN8nSettings,
  validateStoredUrl,
  type N8nAdminContext,
  type N8nSettingsResult,
} from './shared';

/** Webhook-Knoten aus n8n mit den daraus abgeleiteten Routen-URLs. */
export interface N8nDiscoveredWebhookView {
  workflowId: string;
  workflowName: string;
  workflowActive: boolean;
  nodeId: string;
  nodeName: string;
  path: string;
  productionUrl: string;
  testUrl: string;
}

const NO_CANCELLATION: CancelPendingN8nDeliveriesResult = {
  deliveryCount: 0,
  outboxIds: [],
  unroutedCount: 0,
};

/** Liest die Route unter Sperre; parallele Änderungen warten bis zum Commit. */
async function lockN8nEndpointTx(tx: TxClient, ctx: N8nAdminContext, endpointId: string) {
  await tx.$queryRaw`SELECT "id" FROM "n8n_webhook_endpoint" WHERE "id" = ${endpointId}::uuid FOR UPDATE`;
  const endpoint = await tx.n8nWebhookEndpoint.findFirst({
    where: { id: endpointId, tenantId: ctx.tenantId },
    select: {
      id: true,
      connectionId: true,
      name: true,
      productionUrl: true,
      testUrl: true,
      workflowId: true,
      workflowName: true,
      workflowNodeId: true,
      enabled: true,
      testMode: true,
      subscriptions: { where: { enabled: true }, select: { event: true } },
    },
  });
  if (!endpoint) throw new ActionError('Webhook-Route nicht gefunden.');
  return endpoint;
}

/**
 * Bricht die wartenden Zustellungen ab, die die geänderte Route nicht mehr
 * beliefern darf. Alle übrigen bleiben geplant; Ereignisse ohne verbliebenes
 * Ziel lassen sich neu zuordnen.
 */
async function cancelOutdatedDeliveriesTx(
  tx: TxClient,
  ctx: N8nAdminContext,
  endpointId: string,
  route: Pick<N8nEndpointInput, 'productionUrl' | 'testUrl' | 'enabled' | 'testMode' | 'events'>,
  reason: string | null,
): Promise<CancelPendingN8nDeliveriesResult> {
  if (!reason) return NO_CANCELLATION;
  const target = {
    productionUrl: route.productionUrl,
    testUrl: route.testUrl || null,
    enabled: route.enabled,
    testMode: route.testMode,
    subscriptions: route.events.map((event) => ({ event })),
  };
  return cancelPendingN8nDeliveries(tx, {
    tenantId: ctx.tenantId,
    endpointId,
    reason,
    only: (delivery) => !n8nRouteStillTargets(target, delivery),
    keepAssignable: true,
  });
}

/**
 * Ändert eine bestehende Route. Ein seit dem Laden geänderter Stand wird
 * abgewiesen; Ziel- oder Event-Änderungen setzen die Verifikation zurück.
 */
async function updateN8nEndpointTx(
  tx: TxClient,
  ctx: N8nAdminContext,
  endpointId: string,
  data: N8nEndpointInput,
): Promise<CancelPendingN8nDeliveriesResult> {
  const stored = await lockN8nEndpointTx(tx, ctx, endpointId);
  if (data.expectedRevision !== n8nRouteRevision(stored)) {
    throw new ActionError(
      'Die Route wurde inzwischen geändert. Bitte den Editor schließen, die Route neu öffnen und die eigene Änderung erneut eintragen.',
      'CONFLICT',
    );
  }
  const { routeChanged, cancelReason } = endpointRouteChange(stored, data);
  await tx.n8nWebhookEndpoint.update({
    where: { id: endpointId },
    data: {
      name: data.name,
      productionUrl: data.productionUrl,
      testUrl: data.testUrl || null,
      workflowId: data.workflowId || null,
      workflowName: data.workflowName || null,
      workflowNodeId: data.workflowNodeId || null,
      enabled: data.enabled,
      testMode: data.testMode,
      ...(routeChanged ? { verifiedAt: null, verificationOk: null, verificationError: null } : {}),
    },
  });
  return cancelOutdatedDeliveriesTx(tx, ctx, endpointId, data, cancelReason);
}

const connectionRevisionTx = async (tx: TxClient, tenantId: string) =>
  formRevision(connectionFormValues(await resolveN8nConfigTx(tx, tenantId)));

type ReleasedConnection = Pick<N8nSettingsResult, 'connectionActivated' | 'connectionRevision'>;

/**
 * Gibt die Verbindung bei Bedarf für explizite Routen frei. Damit ändert sich,
 * was das Verbindungsformular zeigt; `connectionRevision` nennt beide Stände.
 */
async function releaseConnectionForRouteTx(
  tx: TxClient,
  tenantId: string,
  connection: N8nConnectionRouteState & { id: string },
  routeEnabledRequested: boolean,
): Promise<ReleasedConnection> {
  const patch = connectionPatchForSavedRoute({ connection, routeEnabledRequested });
  const next = { ...connection, ...patch };
  if (next.enabled === connection.enabled && next.routingMode === connection.routingMode) {
    return { connectionActivated: false };
  }
  const from = await connectionRevisionTx(tx, tenantId);
  await tx.n8nConnection.update({ where: { id: connection.id }, data: patch });
  return {
    connectionActivated: Boolean(patch.enabled),
    connectionRevision: { from, to: await connectionRevisionTx(tx, tenantId) },
  };
}

export interface SavedN8nEndpoint extends ReleasedConnection {
  id: string;
  connectionId: string;
  cancelled: CancelPendingN8nDeliveriesResult;
}

/**
 * Route anlegen bzw. ändern, Event-Abos ersetzen, die Verbindung bei Bedarf
 * für explizite Routen freigeben und auditieren — in einer Transaktion.
 */
export async function saveN8nEndpointTx(
  tx: TxClient,
  ctx: N8nAdminContext,
  data: N8nEndpointInput,
): Promise<SavedN8nEndpoint> {
  await lockTenantSettingFormTx(tx, ctx.tenantId, 'n8n');
  const connection = await tx.n8nConnection.findUnique({ where: { tenantId: ctx.tenantId } });
  if (!connection) throw new ActionError('Bitte zuerst die n8n-Verbindung speichern.');

  let endpointId = data.id;
  let cancelled = NO_CANCELLATION;
  if (endpointId) {
    cancelled = await updateN8nEndpointTx(tx, ctx, endpointId, data);
  } else {
    const created = await tx.n8nWebhookEndpoint.create({
      data: {
        tenantId: ctx.tenantId,
        connectionId: connection.id,
        name: data.name,
        productionUrl: data.productionUrl,
        testUrl: data.testUrl || null,
        workflowId: data.workflowId || null,
        workflowName: data.workflowName || null,
        workflowNodeId: data.workflowNodeId || null,
        source: data.source,
        enabled: data.enabled,
        testMode: data.testMode,
      },
      select: { id: true },
    });
    endpointId = created.id;
  }

  await tx.n8nEventSubscription.deleteMany({
    where: { endpointId, tenantId: ctx.tenantId },
  });
  await tx.n8nEventSubscription.createMany({
    data: [...new Set(data.events)].map((event) => ({
      tenantId: ctx.tenantId,
      endpointId,
      event,
      enabled: true,
    })),
  });
  const released = await releaseConnectionForRouteTx(tx, ctx.tenantId, connection, data.enabled);
  await evidenceService.record(tx, {
    tenantId: ctx.tenantId,
    actorType: 'STAFF',
    actorId: ctx.actorId,
    action: 'tenant.settings.n8n.endpoint.upsert',
    resourceType: 'n8n_webhook_endpoint',
    resourceId: endpointId,
    after: {
      name: data.name,
      productionUrl: data.productionUrl,
      testUrl: data.testUrl || null,
      enabledRequested: data.enabled,
      enabled: data.enabled,
      testMode: data.testMode,
      events: data.events,
      connectionActivated: released.connectionActivated,
      cancelledPendingDeliveries: cancelled.deliveryCount,
    },
  });
  return { id: endpointId, connectionId: connection.id, ...released, cancelled };
}

/** Änderung über den Schalter an der Routenkarte: genau ein Feld. */
export type N8nEndpointSwitch = { enabled: boolean } | { testMode: boolean };

function switchesOn(change: N8nEndpointSwitch): boolean {
  return 'enabled' in change ? change.enabled : change.testMode;
}

/**
 * Schaltet eine Route ein oder aus bzw. in den Test-Modus. Alles andere bleibt,
 * wie es gespeichert ist; eine länger offene Seite kann nichts zurücksetzen.
 */
export async function switchN8nEndpointTx(
  tx: TxClient,
  ctx: N8nAdminContext,
  endpointId: string,
  change: N8nEndpointSwitch,
): Promise<SavedN8nEndpoint> {
  await lockTenantSettingFormTx(tx, ctx.tenantId, 'n8n');
  const stored = await lockN8nEndpointTx(tx, ctx, endpointId);
  const next = {
    productionUrl: stored.productionUrl,
    testUrl: stored.testUrl ?? '',
    enabled: stored.enabled,
    testMode: stored.testMode,
    events: stored.subscriptions.map((subscription) => subscription.event),
    ...change,
  };
  const [incomplete] = switchesOn(change) ? missingTestUrl(next) : [];
  if (incomplete) throw new ActionError(incomplete.message);
  await tx.n8nWebhookEndpoint.update({ where: { id: endpointId }, data: change });
  const cancelled = await cancelOutdatedDeliveriesTx(
    tx,
    ctx,
    endpointId,
    next,
    endpointRouteChange(stored, next).cancelReason,
  );
  const connection = await tx.n8nConnection.findUniqueOrThrow({
    where: { id: stored.connectionId },
    select: { id: true, enabled: true, routingMode: true },
  });
  const released: ReleasedConnection =
    'enabled' in change && change.enabled
      ? await releaseConnectionForRouteTx(tx, ctx.tenantId, connection, true)
      : { connectionActivated: false };
  await evidenceService.record(tx, {
    tenantId: ctx.tenantId,
    actorType: 'STAFF',
    actorId: ctx.actorId,
    action: 'tenant.settings.n8n.endpoint.upsert',
    resourceType: 'n8n_webhook_endpoint',
    resourceId: endpointId,
    before: { enabled: stored.enabled, testMode: stored.testMode },
    after: {
      name: stored.name,
      enabled: next.enabled,
      testMode: next.testMode,
      connectionActivated: released.connectionActivated,
      cancelledPendingDeliveries: cancelled.deliveryCount,
    },
  });
  return { id: endpointId, connectionId: connection.id, ...released, cancelled };
}

/** SSRF-Prüfung beider Ziel-URLs einer Route. */
async function validateRouteUrls(route: {
  productionUrl: string;
  testUrl: string | null;
}): Promise<void> {
  await Promise.all([
    validateStoredUrl(route.productionUrl, 'webhook'),
    validateStoredUrl(route.testUrl ?? '', 'webhook-test'),
  ]);
}

function savedRouteResult(saved: SavedN8nEndpoint): N8nSettingsResult {
  revalidateN8nSettings();
  return {
    ok: true,
    connectionActivated: saved.connectionActivated,
    ...(saved.connectionRevision ? { connectionRevision: saved.connectionRevision } : {}),
    message: `${
      saved.connectionActivated
        ? 'Workflow-Route gespeichert; n8n ist jetzt für explizite Routen aktiviert.'
        : 'Workflow-Route gespeichert.'
    }${cancelledDeliveriesNote(saved.cancelled)}`,
  };
}

/** Route speichern: SSRF-Prüfung beider Ziel-URLs, dann die Transaktion. */
export async function saveN8nEndpoint(
  ctx: N8nAdminContext,
  data: N8nEndpointInput,
): Promise<N8nSettingsResult> {
  try {
    await validateRouteUrls(data);
    return savedRouteResult(await withTenantContext(ctx, (tx) => saveN8nEndpointTx(tx, ctx, data)));
  } catch (error) {
    return {
      ok: false,
      error: isUniqueViolation(error)
        ? 'Eine Route mit diesem Namen existiert bereits.'
        : n8nAdminErrorMessage(error),
    };
  }
}

/** Schalter an der Routenkarte (siehe switchN8nEndpointTx). */
export async function switchN8nEndpoint(
  ctx: N8nAdminContext,
  endpointId: string,
  change: N8nEndpointSwitch,
): Promise<N8nSettingsResult> {
  try {
    if (switchesOn(change)) {
      const stored = await withTenantContext(ctx, (tx) =>
        tx.n8nWebhookEndpoint.findFirst({
          where: { id: endpointId, tenantId: ctx.tenantId },
          select: { productionUrl: true, testUrl: true },
        }),
      );
      if (stored) await validateRouteUrls(stored);
    }
    return savedRouteResult(
      await withTenantContext(ctx, (tx) => switchN8nEndpointTx(tx, ctx, endpointId, change)),
    );
  } catch (error) {
    return { ok: false, error: n8nAdminErrorMessage(error) };
  }
}

/** Route entfernen; ihre wartenden Zustellungen werden vorher abgebrochen. */
export async function deleteN8nEndpoint(
  ctx: N8nAdminContext,
  endpointId: string,
): Promise<N8nSettingsResult> {
  const deleted = await withTenantContext(ctx, async (tx) => {
    const cancelled = await cancelPendingN8nDeliveries(tx, {
      tenantId: ctx.tenantId,
      endpointId,
      reason: 'n8n-Route wurde entfernt',
      keepAssignable: true,
    });
    const result = await tx.n8nWebhookEndpoint.deleteMany({
      where: { id: endpointId, tenantId: ctx.tenantId },
    });
    if (result.count) {
      await evidenceService.record(tx, {
        tenantId: ctx.tenantId,
        actorType: 'STAFF',
        actorId: ctx.actorId,
        action: 'tenant.settings.n8n.endpoint.delete',
        resourceType: 'n8n_webhook_endpoint',
        resourceId: endpointId,
        after: { cancelledPendingDeliveries: cancelled.deliveryCount },
      });
    }
    return { count: result.count, cancelled };
  });
  if (!deleted.count) return { ok: false, error: 'Route nicht gefunden.' };
  revalidateN8nSettings();
  return { ok: true, message: `Route entfernt.${cancelledDeliveriesNote(deleted.cancelled)}` };
}

/** POST-Webhook-Knoten als Routen-Vorschläge (URLs aus dem Produktions-Präfix). */
export function discoveredWebhookViews(
  discovered: readonly N8nDiscoveredWebhook[],
  productionPrefix: string,
): N8nDiscoveredWebhookView[] {
  const testPrefix = productionPrefix ? testWebhookPrefix(productionPrefix) : '';
  return discovered
    .filter((item) => item.httpMethod === 'POST')
    .map((item) => ({
      workflowId: item.workflowId,
      workflowName: item.workflowName,
      workflowActive: item.workflowActive,
      nodeId: item.nodeId,
      nodeName: item.nodeName,
      path: item.path,
      productionUrl: productionPrefix ? joinWebhookUrl(productionPrefix, item.path) : '',
      testUrl: testPrefix ? joinWebhookUrl(testPrefix, item.path) : '',
    }));
}

/** Liest die Webhook-Knoten der n8n-Workflows über die Public API. */
export async function discoverN8nWebhooks(
  ctx: N8nAdminContext,
): Promise<N8nSettingsResult & { webhooks?: N8nDiscoveredWebhookView[] }> {
  const cfg = await readN8nConfig(ctx);
  if (!cfg?.apiBaseUrl || !cfg.apiKey) return { ok: false, error: missingApiAccess(cfg) };

  try {
    const discovered = await new N8nApiClient(cfg.apiBaseUrl, cfg.apiKey).discoverWebhooks();
    return {
      ok: true,
      message: `${discovered.length} Webhook-Knoten gefunden.`,
      webhooks: discoveredWebhookViews(discovered, cfg.webhookBaseUrl),
    };
  } catch (error) {
    return { ok: false, error: n8nAdminErrorMessage(error) };
  }
}

function routeChangedDuringTest(): N8nSettingsResult {
  return {
    ok: false,
    error: 'Die Route wurde während des Tests geändert. Bitte den aktuellen Stand erneut testen.',
  };
}

/**
 * Speichert das Testergebnis an der Route und als Gesundheitsstatus der
 * Verbindung — nur, wenn die Route seit dem Laden unverändert ist.
 */
async function recordEndpointVerification(
  ctx: N8nAdminContext,
  endpoint: { id: string; connectionId: string; updatedAt: Date },
  ok: boolean,
  error: string | null,
): Promise<boolean> {
  return withTenantContext(ctx, async (tx) => {
    const route = await tx.n8nWebhookEndpoint.updateMany({
      where: { id: endpoint.id, tenantId: ctx.tenantId, updatedAt: endpoint.updatedAt },
      data: {
        verifiedAt: new Date(),
        verificationOk: ok,
        verificationError: error?.slice(0, 500) ?? null,
      },
    });
    if (!route.count) return false;
    await tx.n8nConnection.updateMany({
      where: { id: endpoint.connectionId, tenantId: ctx.tenantId },
      data: {
        healthCheckedAt: new Date(),
        healthOk: ok,
        healthError: error?.slice(0, 500) ?? null,
      },
    });
    return true;
  });
}

/** Sendet ein signiertes synthetisches Event; `error` ist null, wenn n8n es bestätigt. */
async function sendTestEvent(
  tenantId: string,
  hmacSecret: string,
  target: { url: string; isTestUrl: boolean; event: string },
): Promise<{ error: string | null; confirmation: string }> {
  const deliveryId = randomUUID();
  const body = syntheticN8nTestEvent({
    eventId: randomUUID(),
    deliveryId,
    event: target.event,
    tenantId,
    occurredAt: new Date(),
  });
  const signature = signOutboundN8n(target.event, body, hmacSecret);
  const started = Date.now();
  try {
    const response = await safeFetchN8n(target.url, webhookTargetKind(target.isTestUrl), {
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
      signal: AbortSignal.timeout(10_000),
      redirect: 'error',
    });
    const responseBody = (await response.text()).slice(0, 400);
    return {
      error: webhookVerificationError(
        response,
        responseBody,
        pingChallengeOk(target.event, responseBody),
      ),
      confirmation: `bestätigt (${Date.now() - started} ms, HTTP ${response.status}).`,
    };
  } catch (error) {
    return { error: n8nAdminErrorMessage(error), confirmation: '' };
  }
}

/**
 * Testet die Produktions- oder Test-URL einer Route mit einem abonnierten
 * Event. Festgehalten wird nur das Ergebnis der Produktions-URL: Prüfstatus und
 * Betriebsalarm gelten ihr, eine Test-URL sagt darüber nichts.
 */
export async function testN8nEndpoint(
  ctx: N8nAdminContext,
  { endpointId, useTestUrl, event }: { endpointId: string; useTestUrl: boolean; event: string },
): Promise<N8nSettingsResult> {
  const cfg = await readN8nConfig(ctx);
  if (!cfg?.hmacSecret) return { ok: false, error: missingSigningSecret(cfg) };

  const endpoint = await withTenantContext(ctx, (tx) =>
    tx.n8nWebhookEndpoint.findFirst({
      where: {
        id: endpointId,
        tenantId: ctx.tenantId,
        subscriptions: { some: { event, enabled: true } },
      },
      select: {
        id: true,
        productionUrl: true,
        testUrl: true,
        connectionId: true,
        updatedAt: true,
      },
    }),
  );
  if (!endpoint) {
    return { ok: false, error: 'Die Route hat dieses Event nicht abonniert.' };
  }
  const url = useTestUrl ? endpoint.testUrl : endpoint.productionUrl;
  if (!url) return { ok: false, error: 'Für diese Route ist keine Test-URL hinterlegt.' };

  const { error, confirmation } = await sendTestEvent(ctx.tenantId, cfg.hmacSecret, {
    url,
    isTestUrl: useTestUrl,
    event,
  });
  if (useTestUrl) {
    return error
      ? { ok: false, error }
      : {
          ok: true,
          message: `Test-URL ${confirmation} Der Prüfstatus der Produktions-URL bleibt unverändert.`,
        };
  }
  const recorded = await recordEndpointVerification(ctx, endpoint, error === null, error);
  revalidateN8nSettings();
  if (!recorded) return routeChangedDuringTest();
  return error ? { ok: false, error } : { ok: true, message: `Webhook ${confirmation}` };
}
