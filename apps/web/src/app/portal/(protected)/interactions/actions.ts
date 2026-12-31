'use server';
import { z } from 'zod';
import { withPortalContext, ActionError } from '@/server/actions/portal-action';
import { assertModuleEnabledTx } from '@/server/settings/modules';
import { noticeDecisionSnapshot, validInteractionResponse } from '@/server/workflows/interactions';
import { notify } from '@/server/notifications/service';
import { checkPortalWriteLimit } from '@/server/rate-limit';
import { createHash } from 'node:crypto';
import type { Prisma } from '@prisma/client';
import type { TxClient } from '@taxtronik/db';
import type { PortalCtx } from '@/server/actions/portal-action';
import { audit } from '@/server/actions/audit';
import { formEntries } from '@/server/actions/form-data';
import { readInstanzNameTx } from '@/server/settings/instanz-name';

const INTERACTION_SELECT = {
  id: true,
  kind: true,
  status: true,
  clientId: true,
  contactId: true,
  sourceId: true,
  requestId: true,
  revision: true,
  snapshot: true,
  expiresAt: true,
} satisfies Prisma.ClientInteractionSelect;
type InteractionRow = Prisma.ClientInteractionGetPayload<{ select: typeof INTERACTION_SELECT }>;

async function assertNoticeInteractionCurrentTx(
  tx: TxClient,
  g: PortalCtx,
  row: InteractionRow,
): Promise<void> {
  if (row.kind !== 'NOTICE') return;
  await assertModuleEnabledTx(tx, g.tenantId, 'taxNotices');
  const snapshot = noticeDecisionSnapshot.parse(row.snapshot);
  await tx.$queryRaw`SELECT app.portal_lock_notice(${row.id}::uuid)::text`;
  const notice = await tx.taxNotice.findUnique({
    where: { id: row.sourceId },
    select: {
      status: true,
      updatedAt: true,
      document: {
        select: {
          sharedWithClientAt: true,
          deletedAt: true,
          versions: { orderBy: { versionNo: 'desc' }, take: 1, select: { id: true } },
        },
      },
    },
  });
  if (
    !notice ||
    notice.status !== 'GEPRUEFT' ||
    notice.updatedAt.toISOString() !== snapshot.noticeUpdatedAt ||
    !notice.document?.sharedWithClientAt ||
    notice.document.deletedAt ||
    notice.document.versions[0]?.id !== snapshot.documentVersionId
  )
    throw new ActionError(
      `Der Bescheidstand wurde geändert. Bitte fordern Sie bei ${await readInstanzNameTx(tx, g.tenantId)} eine neue Anfrage an.`,
    );
}

async function notifyInteractionResponseTx(
  tx: TxClient,
  g: PortalCtx,
  row: InteractionRow,
  response: string,
): Promise<void> {
  if (!(row.kind === 'NOTICE' || Number(response) <= 2)) return;
  const recipients = await tx.$queryRaw<
    Array<{ staff_id: string }>
  >`SELECT staff_id FROM app.interaction_notification_recipients(${row.id}::uuid)`;
  for (const recipient of recipients)
    await notify(tx, {
      tenantId: g.tenantId,
      staffId: recipient.staff_id,
      kind: 'REQUEST_RESPONDED',
      title:
        row.kind === 'NOTICE'
          ? 'Bescheid-Rückmeldung eingegangen'
          : 'Service-Rückmeldung benötigt Aufmerksamkeit',
      href: '/staff/interactions',
      resourceType: 'request',
      resourceId: row.requestId,
    });
}

export async function respondInteractionAction(data: FormData) {
  const parsed = z
    .object({
      id: z.string().uuid(),
      response: z.string(),
      message: z.string().max(3000).default(''),
    })
    .safeParse(formEntries(data));
  if (!parsed.success) return { ok: false, error: 'Antwort prüfen.' };
  return withPortalContext(
    async (tx, g) => {
      if (!(await checkPortalWriteLimit(g.contactId)).ok)
        throw new ActionError('Zu viele Aktionen. Bitte später erneut versuchen.');
      await tx.$queryRaw`SELECT id FROM public.client_interaction WHERE id=${parsed.data.id}::uuid FOR UPDATE`;
      const row = await tx.clientInteraction.findUnique({
        where: { id: parsed.data.id },
        select: INTERACTION_SELECT,
      });
      if (!row || row.contactId !== g.contactId || row.clientId !== g.clientId)
        throw new ActionError('Anfrage nicht gefunden.');
      await assertModuleEnabledTx(
        tx,
        g.tenantId,
        row.kind === 'NOTICE' ? 'noticeDecisions' : 'feedbackSurveys',
      );
      if (row.status !== 'OPEN' || row.expiresAt <= new Date())
        throw new ActionError(
          `Anfrage ist nicht mehr offen. Bitte kontaktieren Sie ${await readInstanzNameTx(tx, g.tenantId)}.`,
        );
      await tx.$queryRaw`SELECT id FROM public.request WHERE id=${row.requestId}::uuid FOR UPDATE`;
      const request = await tx.request.findUnique({
        where: { id: row.requestId },
        select: { status: true },
      });
      if (!request || !['OPEN', 'IN_PROGRESS'].includes(request.status))
        throw new ActionError(
          `${await readInstanzNameTx(tx, g.tenantId)} hat diese Anfrage geschlossen. Bitte nehmen Sie bei Fragen direkt Kontakt auf.`,
        );
      if (!validInteractionResponse(row.kind, parsed.data.response))
        throw new ActionError('Ungültige Antwort.');
      await assertNoticeInteractionCurrentTx(tx, g, row);
      const changed = await tx.clientInteraction.updateMany({
        where: {
          id: row.id,
          status: 'OPEN',
          contactId: g.contactId,
          expiresAt: { gt: new Date() },
        },
        data: {
          status: 'RESPONDED',
          response: parsed.data.response,
          message: parsed.data.message || null,
          respondedAt: new Date(),
        },
      });
      if (changed.count !== 1) throw new ActionError('Anfrage wurde zwischenzeitlich geschlossen.');
      await tx.request.updateMany({
        where: { id: row.requestId, status: { in: ['OPEN', 'IN_PROGRESS'] } },
        data: { status: 'RESPONDED' },
      });
      await notifyInteractionResponseTx(tx, g, row, parsed.data.response);
      await audit(tx, g, {
        action: 'interaction.responded',
        resourceType: 'client_interaction',
        resourceId: row.id,
        after: {
          kind: row.kind,
          response: parsed.data.response,
          revision: row.revision,
          messageHash: createHash('sha256').update(parsed.data.message).digest('hex'),
        },
      });
    },
    { revalidate: ['/portal/interactions', '/portal/requests', '/staff/interactions'] },
  );
}
