// Merge bounded candidates from domain records, within the existing tenant context.
// Audit-log reads are intentionally not part of this activity timeline.
import type { TenantContext } from '@taxtronik/db';
import { withTenantContext } from '@taxtronik/db';
import type { Prisma } from '@prisma/client';
import { canStaffWriteClientTx } from '@/server/auth/rbac';
import { readableMarkingWhere } from '@/server/risk/rights';
import { loadTimelineRecords, type TimelineRecords } from './records';
import { projectTimelineEvents, type TimelineRiskAccess } from './events';
import type { TimelineEvent, TimelineOptions } from './types';

export type { TimelineEventKind, TimelineEvent, TimelineOptions } from './types';

export async function buildClientTimeline(
  ctx: TenantContext,
  options: TimelineOptions,
): Promise<TimelineEvent[]> {
  const { clientId, limit = 100, before } = options;
  return withTenantContext(ctx, async (tx) => {
    const records = await loadTimelineRecords(tx, clientId, limit, before);
    const riskAccess = await loadRiskAccessTx(tx, ctx, clientId, records.riskAnalyses);
    return (
      projectTimelineEvents(records, clientId, riskAccess)
        // A candidate loaded for one timestamp can have other, later events.
        .filter((event) => !before || event.occurredAt < before)
        .sort(compareEvents)
        .slice(0, limit)
    );
  });
}

function compareEvents(a: TimelineEvent, b: TimelineEvent): number {
  return (
    b.occurredAt.getTime() - a.occurredAt.getTime() || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
  );
}

/**
 * RISK-CONFIDENTIAL-ANALYSIS-001: keep confidential events, but show their
 * titles only to full access. Assigned staff get the link to their own passage;
 * for everyone else the page does not exist. Archive candidates follow the same
 * checks.
 */
async function loadRiskAccessTx(
  tx: Prisma.TransactionClient,
  ctx: TenantContext,
  clientId: string,
  analyses: TimelineRecords['riskAnalyses'],
): Promise<TimelineRiskAccess> {
  const confidential = new Set(
    analyses.filter((analysis) => analysis.vertraulich).map((analysis) => analysis.id),
  );
  const all = () => true;
  if (!confidential.size) return { title: all, link: all };
  if (ctx.actorId && (await canStaffWriteClientTx(tx, ctx.tenantId, ctx.actorId, clientId)))
    return { title: all, link: all };
  const assigned = ctx.actorId
    ? await tx.riskMarking.findMany({
        where: { analysisId: { in: [...confidential] }, ...readableMarkingWhere(ctx.actorId) },
        select: { analysisId: true },
      })
    : [];
  const linked = new Set(assigned.map((marking) => marking.analysisId));
  return {
    title: (id) => !confidential.has(id),
    link: (id) => !confidential.has(id) || linked.has(id),
  };
}
