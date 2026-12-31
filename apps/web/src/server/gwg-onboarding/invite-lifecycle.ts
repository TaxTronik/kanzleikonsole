import type { TxClient } from '@taxtronik/db';
import { OPEN_INVITE_STATUSES } from '@/server/gwg/open-invites';
import { lockGwgCheckLifecycleTx } from '@/server/gwg/reverification';

export interface PrepareGwgInviteIssueResult {
  createdAt: Date;
  supersededInviteCount: number;
}

/**
 * Serialisiert die Ausstellung einer neuen Einladung mit allen Submit-Pfaden.
 * Eine neue Einladung ersetzt offene Vorgänger dauerhaft; deren Token dürfen
 * nicht wieder aufleben, wenn sie bereits in einem Browser geöffnet waren.
 */
export async function prepareGwgInviteIssueTx(
  tx: TxClient,
  input: {
    tenantId: string;
    clientId: string;
    cancelledByStaff: string;
  },
): Promise<PrepareGwgInviteIssueResult> {
  await lockGwgCheckLifecycleTx(tx, input);

  const latest = await tx.gwgOnboardingInvite.findFirst({
    where: { tenantId: input.tenantId, clientId: input.clientId },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    select: { createdAt: true },
  });
  // created_at hat Millisekundenpräzision. Unter dem Mandanten-Lock erzwingen
  // wir deshalb eine strikt monotone Ausgabezeit, auch bei Clock-Skew oder zwei
  // unmittelbar aufeinanderfolgenden Ausstellungen.
  const createdAt = new Date(
    Math.max(Date.now(), latest ? latest.createdAt.getTime() + 1 : Number.NEGATIVE_INFINITY),
  );
  const cancelledAt = new Date();
  const superseded = await tx.gwgOnboardingInvite.updateMany({
    where: {
      tenantId: input.tenantId,
      clientId: input.clientId,
      status: { in: [...OPEN_INVITE_STATUSES] },
    },
    data: {
      status: 'CANCELLED',
      cancelledAt,
      cancelledByStaff: input.cancelledByStaff,
      tokenHash: '',
    },
  });

  return { createdAt, supersededInviteCount: superseded.count };
}
