import type { TxClient } from '@taxtronik/db';

export const OPEN_INVITE_STATUSES = ['PENDING', 'STARTED'] as const;

/** Widerrufsgrund offener Einladungen beim Mandatsende. */
export const GWG_INVITE_MANDATE_ENDED = 'Mandat beendet';

export async function cancelOpenGwgInvitesTx(
  tx: TxClient,
  input: {
    tenantId: string;
    clientId: string;
    cancelledByStaff: string | null;
    exceptInviteId?: string;
    cancellationReason?: string;
  },
): Promise<number> {
  const cancelledAt = new Date();
  const cancelled = await tx.gwgOnboardingInvite.updateMany({
    where: {
      tenantId: input.tenantId,
      clientId: input.clientId,
      ...(input.exceptInviteId ? { id: { not: input.exceptInviteId } } : {}),
      status: { in: [...OPEN_INVITE_STATUSES] },
    },
    data: {
      status: 'CANCELLED',
      cancelledAt,
      cancelledByStaff: input.cancelledByStaff,
      ...(input.cancellationReason ? { cancellationReason: input.cancellationReason } : {}),
      tokenHash: '',
    },
  });
  return cancelled.count;
}
