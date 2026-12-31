// =============================================================================
// Mail-Outbox: Kanzlei-Hinweis zu einem gescheiterten Auftrag (SYSTEM_MAIL_FAILED)
//
// Der Hinweis hängt am Vorgang der Mail und ist kanzleiweit; jede Person liest
// ihn für sich (ACCESS-NOTIFICATION-RECIPIENT-001). Sobald eine spätere Mail zum
// Vorgang angenommen oder verworfen ist und kein Auftrag mehr offen gescheitert
// ist, schließt ihn dieselbe Transaktion für alle.
// =============================================================================

import type { Prisma } from '@prisma/client';
import { resolveNotificationsTx } from '@taxtronik/db/notification';

/**
 * Ressourcentypen, die app.notification_resource_scope kennt; sonst der Mandant.
 * Gleichstand: __tests__/outbox-hint-db.test.ts.
 */
export const NOTIFICATION_RESOURCE_TYPES = [
  'invoice',
  'request',
  'gwg_check',
  'gwg_onboarding_invite',
  'appointment_request',
  // Welle 15: Änderungs- und Absagemails zu Kanzleiterminen.
  'appointment',
];

export interface MailOutboxHintRow {
  tenantId: string;
  clientId: string;
  resourceType: string;
  resourceId: string;
}

/** Vorgang, an dem der Kanzlei-Hinweis eines Auftrags hängt. */
export function mailOutboxHintResource(row: MailOutboxHintRow): {
  resourceType: string;
  resourceId: string;
} {
  return NOTIFICATION_RESOURCE_TYPES.includes(row.resourceType)
    ? { resourceType: row.resourceType, resourceId: row.resourceId }
    : { resourceType: 'client', resourceId: row.clientId };
}

/** Schließt den Hinweis, wenn zu seinem Vorgang kein Auftrag mehr gescheitert ist. */
export async function resolveMailOutboxHintTx(
  tx: Prisma.TransactionClient,
  row: MailOutboxHintRow,
): Promise<void> {
  const resource = mailOutboxHintResource(row);
  const failed = await tx.mailOutbox.findFirst({
    where: {
      tenantId: row.tenantId,
      status: { in: ['FAILED', 'UNKNOWN', 'PARTIAL_FAILURE'] },
      ...(resource.resourceType === 'client'
        ? { clientId: row.clientId, resourceType: { notIn: NOTIFICATION_RESOURCE_TYPES } }
        : resource),
    },
    select: { id: true },
  });
  if (failed) return;
  await resolveNotificationsTx(tx, {
    tenantId: row.tenantId,
    resources: [resource],
    kinds: ['SYSTEM_MAIL_FAILED'],
  });
}
