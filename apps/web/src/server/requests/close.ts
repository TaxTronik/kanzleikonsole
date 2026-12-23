import type { TxClient } from '@taxtronik/db';
import { resolveNotificationsTx } from '@taxtronik/db/notification';
import { audit } from '@/server/actions/audit';
import type { StaffCtx } from '@/server/actions/staff-action';
import { clientResponseHints } from './response-hints';

/**
 * REQ-LIFECYCLE-001: schließt die noch laufenden unter den genannten
 * Anforderungen, erledigt ihre Hinweise und protokolliert jeden Abschluss.
 * Gelesen wird erst unter der Zeilensperre: Eine inzwischen geschlossene oder
 * abgebrochene Anforderung behält Status, Zeitpunkt und Person. Liefert nur die
 * hier geschlossenen Anforderungen.
 */
export async function closeRequestsTx(
  tx: TxClient,
  actor: Pick<StaffCtx, 'tenantId' | 'staffId' | 'ctx'>,
  ids: string[],
  details: { bulk?: true } = {},
): Promise<string[]> {
  // Feste Reihenfolge, damit sich zwei Sammelabschlüsse nicht gegenseitig sperren.
  await tx.$queryRaw`
    SELECT id FROM request WHERE id = ANY(${ids}::uuid[]) ORDER BY id FOR UPDATE
  `;
  const before = await tx.request.findMany({
    where: { id: { in: ids }, status: { in: ['OPEN', 'IN_PROGRESS', 'RESPONDED'] } },
    select: { id: true, status: true, formSubmissionId: true },
  });
  if (before.length === 0) return [];

  await tx.request.updateMany({
    where: { id: { in: before.map((request) => request.id) } },
    data: { status: 'CLOSED', closedAt: new Date(), closedByStaff: actor.staffId },
  });
  await resolveNotificationsTx(tx, {
    tenantId: actor.tenantId,
    resources: before.flatMap(clientResponseHints),
  });
  for (const request of before) {
    await audit(tx, actor.ctx, {
      action: 'request.close',
      resourceType: 'request',
      resourceId: request.id,
      before: { status: request.status },
      after: { status: 'CLOSED', ...details },
    });
  }
  return before.map((request) => request.id);
}
