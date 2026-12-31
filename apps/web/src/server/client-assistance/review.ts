import { z } from 'zod';
import { ActionError } from '@/server/actions/action-error';
import { staffAccess } from '@/server/actions/staff-access';
import { evidenceService } from '@/server/container';
import { CASE_KINDS } from './definitions';
import { assistanceDocumentWhere, recordRevisionTx, withAssistance } from './service';

/** Prüfentscheidung der Kanzlei zu einer eingereichten Fassung (CLIENT-ASSISTANCE-001). */
export async function reviewAssistance(raw: unknown) {
  const input = z
    .object({
      id: z.uuid(),
      clientId: z.uuid(),
      kind: z.enum(CASE_KINDS),
      expectedRevision: z.number().int(),
      decision: z.enum(['REVIEWED', 'RETURNED']),
      note: z.string().trim().min(1).max(5000),
    })
    .parse(raw);
  return withAssistance(staffAccess, input.kind, input.clientId, async (tx, ctx) => {
    const item = await tx.clientAssistanceCase.findFirst({
      where: {
        id: input.id,
        clientId: input.clientId,
        kind: input.kind,
        revision: input.expectedRevision,
      },
    });
    if (!item || !['SUBMITTED', 'REVIEWED'].includes(item.status))
      throw new ActionError('Vorgang nicht zur Prüfung verfügbar.');
    if (item.status === 'REVIEWED' && input.decision === 'REVIEWED')
      throw new ActionError(
        'Diese Fassung wurde bereits geprüft. Für Änderungen eine Korrektur anfordern.',
      );
    for (const versionId of [item.sourceDocumentVersionId, item.externalDocumentVersionId].filter(
      (id): id is string => Boolean(id),
    )) {
      if (
        !(await tx.documentVersion.findFirst({
          where: {
            id: versionId,
            scanStatus: 'CLEAN',
            scanCompletedAt: { not: null },
            document: assistanceDocumentWhere('staff', ctx.tenantId, input.clientId),
          },
          select: { id: true },
        }))
      )
        throw new ActionError('Eine gebundene Dokumentfassung ist nicht verfügbar.');
    }
    const revision = item.revision + 1;
    const updated = await tx.clientAssistanceCase.updateMany({
      where: { id: item.id, revision: item.revision },
      data: {
        status: input.decision,
        reviewNote: input.note,
        reviewedByStaff: ctx.actorId,
        revision,
      },
    });
    if (updated.count !== 1) throw new ActionError('Konkurrierende Änderung.');
    await recordRevisionTx(tx, ctx, item.id);
    await evidenceService.record(tx, {
      tenantId: ctx.tenantId,
      actorType: 'STAFF',
      actorId: ctx.actorId,
      action: 'client_assistance.reviewed',
      resourceType: 'client_assistance_case',
      resourceId: item.id,
      after: { revision, decision: input.decision, note: input.note },
    });
    return { id: item.id };
  });
}
