import type { Prisma } from '@prisma/client';
import {
  aggregateN8nOutboxTx,
  markN8nOutboxUnroutedTx,
} from '@taxtronik/n8n-shared/outbox-enqueue';

export interface CancelPendingN8nDeliveriesInput {
  tenantId: string;
  /** Ohne endpointId werden alle offenen Deliveries des Tenants abgebrochen. */
  endpointId?: string;
  reason: string;
  /** Schränkt auf Zustellungen ein, die nicht mehr versandt werden dürfen. */
  only?: (delivery: { targetUrl: string | null; event: string }) => boolean;
  /**
   * Ereignisse, die dadurch kein Ziel mehr haben, als UNROUTED führen: Sie
   * bleiben sichtbar und lassen sich neu zuordnen. Ohne diese Angabe gelten sie
   * als bewusst beendet (SKIPPED), etwa beim Abschalten der Integration.
   */
  keepAssignable?: boolean;
}

export interface CancelPendingN8nDeliveriesResult {
  deliveryCount: number;
  outboxIds: string[];
  /** Davon ohne verbliebenes Ziel und zuordenbar. */
  unroutedCount: number;
}

export interface AcknowledgedN8nDelivery {
  id: string;
  outboxId: string;
  targetUrl: string | null;
}

/**
 * Outbox-Status unter Parent-Lock aus den Deliveries ableiten. R-01: dieselbe
 * Implementierung wie im Worker (@taxtronik/n8n-shared), keine eigene Kopie.
 */
export const aggregateN8nOutbox = aggregateN8nOutboxTx;

/**
 * Bricht noch nicht gestartete Zustellungen ab, deren Route oder Connection sich
 * ändert oder entfällt. Der Aufrufer muss Helper und Änderung in derselben
 * `withTenantContext`-Transaktion ausführen, damit kein historieloser Zustand
 * sichtbar wird.
 */
export async function cancelPendingN8nDeliveries(
  tx: Prisma.TransactionClient,
  input: CancelPendingN8nDeliveriesInput,
): Promise<CancelPendingN8nDeliveriesResult> {
  const candidates = await tx.n8nDelivery.findMany({
    where: {
      tenantId: input.tenantId,
      status: 'PENDING',
      ...(input.endpointId ? { endpointId: input.endpointId } : {}),
    },
    select: { id: true, outboxId: true, targetUrl: true, outbox: { select: { event: true } } },
  });
  const { only } = input;
  const pending = only
    ? candidates.filter(({ targetUrl, outbox }) => only({ targetUrl, event: outbox.event }))
    : candidates;
  if (pending.length === 0) return { deliveryCount: 0, outboxIds: [], unroutedCount: 0 };

  const reason = input.reason.slice(0, 1_000);
  const cancelledIds = pending.map((delivery) => delivery.id);
  const updated = await tx.n8nDelivery.updateMany({
    where: { tenantId: input.tenantId, status: 'PENDING', id: { in: cancelledIds } },
    data: {
      status: 'SKIPPED',
      lastError: reason,
      deliveredAt: null,
    },
  });

  const outboxIds = [...new Set(pending.map((delivery) => delivery.outboxId))].sort();
  let unroutedCount = 0;
  for (const outboxId of outboxIds) {
    await aggregateN8nOutbox(tx, outboxId);
    if (
      input.keepAssignable &&
      (await markN8nOutboxUnroutedTx(tx, { outboxId, cancelledIds, reason }))
    ) {
      unroutedCount += 1;
    }
  }
  return { deliveryCount: updated.count, outboxIds, unroutedCount };
}

/**
 * Quittiert ausschließlich einen weiterhin offenen FAILED-Snapshot und
 * aggregiert das Parent-Event unter demselben DB-Lock. Audit/Evidence bleibt
 * beim aufrufenden Admin-Use-Case, aber in derselben Transaktion.
 */
export async function acknowledgeFailedN8nDelivery(
  tx: Prisma.TransactionClient,
  input: { tenantId: string; deliveryId: string },
): Promise<AcknowledgedN8nDelivery | null> {
  const delivery = await tx.n8nDelivery.findFirst({
    where: { id: input.deliveryId, tenantId: input.tenantId, status: 'FAILED' },
    select: { id: true, outboxId: true, lastError: true, targetUrl: true },
  });
  if (!delivery) return null;
  const updated = await tx.n8nDelivery.updateMany({
    where: { id: delivery.id, tenantId: input.tenantId, status: 'FAILED' },
    data: {
      status: 'SKIPPED',
      leaseToken: null,
      leaseExpiresAt: null,
      deliveredAt: null,
      lastError:
        `Administrativ quittiert. Ursprünglicher Fehler: ${delivery.lastError ?? 'nicht angegeben'}`.slice(
          0,
          1_000,
        ),
    },
  });
  if (!updated.count) return null;
  await aggregateN8nOutbox(tx, delivery.outboxId);
  return { id: delivery.id, outboxId: delivery.outboxId, targetUrl: delivery.targetUrl };
}
