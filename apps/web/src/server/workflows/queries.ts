// =============================================================================
// Gemeinsamer Lese-Loader für Mandanten-Workflows (tenant-scoped, RLS).
//
// Wird von der Standalone-Seite (clients/[id]/workflows) UND vom Sachverhalt-Tab
// „Aufgaben" (subsumtion) genutzt — eine Quelle für Query + Typ, damit die
// WorkflowSection-Komponente in beiden Kontexten identisch rendert (kein Doppel-
// Code). `analysisId` scopt auf einen Sachverhalt; `mineStaffId` = „nur meine".
// =============================================================================

import { withTenantContext, type TenantContext } from '@taxtronik/db';
import { NUR_PERSONAL } from '@taxtronik/db/staff-client-access';
import type { Prisma } from '@prisma/client';
import { countsBy, idsOf } from '@/server/db/counts-by';

const COMPLETED_INSTANCES_CAP = 20;

const workflowInstanceInclude = {
  members: { select: { staffId: true } },
  items: {
    orderBy: { position: 'asc' },
    include: {
      skill: { select: { label: true, color: true } },
      triggeredRequests: { select: { id: true } },
      comments: {
        orderBy: { createdAt: 'asc' },
        select: { id: true, authorName: true, body: true, createdAt: true },
      },
      documents: {
        where: { deletedAt: null },
        orderBy: { createdAt: 'asc' },
        select: { id: true, title: true, createdAt: true },
      },
      emailRecipients: {
        orderBy: { recipientEmail: 'asc' },
        select: { recipientEmail: true, claimedAt: true, sentAt: true },
      },
      n8nDispatch: { select: { claimedAt: true, enqueuedAt: true } },
    },
  },
} satisfies Prisma.WorkflowInstanceInclude;

export async function loadClientWorkflows(
  ctx: TenantContext,
  opts: { clientId: string; analysisId?: string; mineStaffId?: string },
) {
  return withTenantContext(ctx, async (tx) => {
    const instanceWhere = {
      clientId: opts.clientId,
      ...(opts.analysisId ? { analysisId: opts.analysisId } : {}),
      ...(opts.mineStaffId
        ? {
            OR: [
              { startedByStaff: opts.mineStaffId },
              { items: { some: { assigneeStaffId: opts.mineStaffId, doneAt: null } } },
            ],
          }
        : {}),
    } satisfies Prisma.WorkflowInstanceWhereInput;

    const [instances, templates, staffList, formTemplates, requestTemplates, emailTemplates] =
      await Promise.all([
        Promise.all([
          tx.workflowInstance.findMany({
            where: { ...instanceWhere, status: { in: ['ACTIVE', 'PAUSED'] } },
            orderBy: [{ status: 'asc' }, { startedAt: 'desc' }],
            include: workflowInstanceInclude,
          }),
          tx.workflowInstance.findMany({
            where: { ...instanceWhere, status: { in: ['COMPLETED', 'CANCELLED'] } },
            orderBy: [{ completedAt: { sort: 'desc', nulls: 'last' } }, { startedAt: 'desc' }],
            take: COMPLETED_INSTANCES_CAP,
            include: workflowInstanceInclude,
          }),
        ]).then(([ongoing, completed]) => [...ongoing, ...completed]),
        tx.workflowTemplate.findMany({
          where: { active: true },
          orderBy: { name: 'asc' },
          select: { id: true, name: true },
        }),
        // Bearbeiterauswahl: nie Prüferkonten (NUR_PERSONAL, F6).
        tx.staffUser.findMany({
          where: { active: true, ...NUR_PERSONAL },
          orderBy: { fullName: 'asc' },
          select: { id: true, fullName: true },
        }),
        tx.formTemplate.findMany({
          where: { active: true },
          orderBy: { name: 'asc' },
          select: { id: true, name: true },
        }),
        tx.requestTemplate.findMany({
          where: { active: true },
          orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
          select: { id: true, name: true, category: true },
        }),
        tx.emailTemplate.findMany({
          where: { active: true },
          orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
          select: { id: true, name: true, category: true },
        }),
      ]);
    const steps = await tx.workflowStep.groupBy({
      by: ['templateId'],
      where: { templateId: { in: idsOf(templates) } },
      _count: { _all: true },
    });
    const stepCount = countsBy(steps, 'templateId');
    return {
      instances,
      templates: templates.map((t) => ({ ...t, stepCount: stepCount(t.id) })),
      staffList,
      formTemplates,
      requestTemplates,
      emailTemplates,
    };
  });
}

export type ClientWorkflowsData = Awaited<ReturnType<typeof loadClientWorkflows>>;
