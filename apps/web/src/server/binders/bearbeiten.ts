import type { PendingBinderStatus, Prisma } from '@prisma/client';
import type { TxClient } from '@taxtronik/db';
import { resolveNotificationsTx } from '@taxtronik/db/notification';
import { audit } from '@/server/actions/audit';
import type { Aenderung, Datensatzart, Vorgang } from '@/server/actions/datensatz-aktion';
import type { StaffCtx } from '@/server/actions/staff-action';

const SELECT = {
  clientId: true,
  label: true,
  status: true,
} satisfies Prisma.PendingBinderSelect;

type Pendelordner = Prisma.PendingBinderGetPayload<{ select: typeof SELECT }>;

export const PENDELORDNER: Datensatzart<Pendelordner> = {
  modul: 'binders',
  unbekannt: 'Pendelordner nicht gefunden.',
  // Gesperrt: Ein gleichzeitiger zweiter Aufruf sieht den Stand des ersten.
  laden: async (tx, { tenantId }, id) => {
    await tx.$queryRaw`SELECT id FROM pending_binder
      WHERE id = ${id}::uuid AND tenant_id = ${tenantId}::uuid FOR NO KEY UPDATE`;
    return tx.pendingBinder.findUnique({ where: { id, tenantId }, select: SELECT });
  },
  mandant: ({ clientId }) => clientId,
  seiten: [],
};

export async function legeOrdnerAnTx(
  tx: TxClient,
  g: StaffCtx,
  data: {
    clientId: string;
    label: string;
    contents?: string | undefined;
    expectedReturnAt?: string | undefined;
  },
): Promise<Aenderung> {
  const { clientId, label } = data;
  const { id } = await tx.pendingBinder.create({
    data: {
      tenantId: g.tenantId,
      clientId,
      label,
      contents: data.contents?.trim() || null,
      expectedReturnAt: data.expectedReturnAt ? new Date(data.expectedReturnAt) : null,
      createdByStaff: g.staffId,
    },
  });
  return {
    protokoll: await audit(tx, g, {
      action: 'pending_binder.create',
      resourceType: 'pending_binder',
      resourceId: id,
      after: { clientId, label },
    }),
  };
}

const ZEITPUNKT = {
  PREPARED: null,
  WITH_CLIENT: 'sentAt',
  RETURNED: 'returnedAt',
  COMPLETED: 'completedAt',
} as const satisfies Record<PendingBinderStatus, keyof Prisma.PendingBinderUpdateInput | null>;

export async function setzeOrdnerstatusTx(
  tx: TxClient,
  { g, id, satz }: Vorgang<Pendelordner>,
  { status }: { status: PendingBinderStatus },
): Promise<Aenderung> {
  if (satz.status === status) return { protokoll: { ohne: 'Stand unverändert.' } };
  const zeitpunkt = ZEITPUNKT[status];
  await tx.pendingBinder.update({
    where: { id },
    data: { status, ...(zeitpunkt ? { [zeitpunkt]: new Date() } : {}) },
  });
  if (status !== 'WITH_CLIENT') await loeseHinweiseTx(tx, g.tenantId, id);
  return {
    protokoll: await audit(tx, g, {
      action: 'pending_binder.status_change',
      resourceType: 'pending_binder',
      resourceId: id,
      before: { status: satz.status },
      after: { status },
    }),
  };
}

export async function loescheOrdnerTx(
  tx: TxClient,
  { g, id, satz }: Vorgang<Pendelordner>,
): Promise<Aenderung> {
  await loeseHinweiseTx(tx, g.tenantId, id);
  await tx.pendingBinder.delete({ where: { id } });
  return {
    protokoll: await audit(tx, g, {
      action: 'pending_binder.delete',
      resourceType: 'pending_binder',
      resourceId: id,
      before: { label: satz.label },
    }),
  };
}

async function loeseHinweiseTx(tx: TxClient, tenantId: string, id: string): Promise<void> {
  await resolveNotificationsTx(tx, {
    tenantId,
    resources: [{ resourceType: 'pending_binder', resourceId: id }],
  });
}
