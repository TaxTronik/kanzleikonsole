// =============================================================================
// Rechercheauftrag an einer Wiedervorlage (Delegation aus der Subsumtion).
//
// Ein Ergebnis reicht ein, wer an der Markierung recherchieren darf oder am
// Ticket zuständig ist. Dieselbe Regel entscheidet in der Aktion und darüber,
// ob die Oberfläche das Einreichen anbietet.
// =============================================================================

import type { Prisma } from '@prisma/client';
import type { TxClient } from '@taxtronik/db';
import type { StaffSession } from '@/server/auth/staff';
import { loadSubsumtionRights } from '@/server/risk/rights';
import { decideResearchSubmission } from '@/lib/subsumtion-rights';

/** Markierung, deren Rechercheauftrag die Wiedervorlage ist (höchstens eine). */
export const RESEARCH_MARKING_SELECT = {
  select: {
    id: true,
    analysisId: true,
    verantwortlichId: true,
    analysis: { select: { archivedAt: true } },
  },
  take: 1,
} satisfies Prisma.ClientReminder$riskMarkingsArgs;

export interface ResearchReminder {
  id: string;
  doneAt: Date | null;
  archivedAt: Date | null;
  assignees: Array<{ staffId: string }>;
  riskMarkings: Array<{
    id: string;
    analysisId: string;
    verantwortlichId: string | null;
    analysis: { archivedAt: Date | null };
  }>;
}

/**
 * Dieselbe Markierung für viele Wiedervorlagen in einer Abfrage; ohne Auftrag fehlt der
 * Eintrag. Die Analyse wird nur gelesen, wenn es Markierungen gibt.
 */
export async function loadResearchMarkingsTx(
  tx: TxClient,
  reminderIds: readonly string[],
): Promise<Map<string, ResearchReminder['riskMarkings']>> {
  const markings = await tx.riskMarking.findMany({
    where: { reminderId: { in: [...reminderIds] } },
    orderBy: { id: 'asc' },
    select: { id: true, analysisId: true, verantwortlichId: true, reminderId: true },
  });
  if (markings.length === 0) return new Map();
  const analyses = new Map(
    (
      await tx.riskAnalysis.findMany({
        where: { id: { in: [...new Set(markings.map((marking) => marking.analysisId))] } },
        select: { id: true, archivedAt: true },
      })
    ).map((analysis) => [analysis.id, { archivedAt: analysis.archivedAt }]),
  );
  const result = new Map<string, ResearchReminder['riskMarkings']>();
  for (const { reminderId, ...marking } of markings) {
    const analysis = analyses.get(marking.analysisId);
    if (reminderId && analysis && !result.has(reminderId)) {
      result.set(reminderId, [{ ...marking, analysis }]);
    }
  }
  return result;
}

/** IDs der Wiedervorlagen eines Mandanten, zu denen die Person ein Ergebnis einreichen kann. */
export async function submittableResearchTx(
  tx: TxClient,
  session: StaffSession,
  clientId: string,
  reminders: ResearchReminder[],
): Promise<Set<string>> {
  const offen = reminders.filter(
    (r) => !r.doneAt && !r.archivedAt && r.riskMarkings[0]?.analysis.archivedAt === null,
  );
  if (offen.length === 0) return new Set();
  const { canWrite } = await loadSubsumtionRights(tx, session, { clientId });
  const { staffId } = session.user;
  return new Set(
    offen
      .filter((r) =>
        decideResearchSubmission(canWrite, staffId, {
          verantwortlichId: r.riskMarkings[0]!.verantwortlichId,
          assigneeIds: r.assignees.map((a) => a.staffId),
        }),
      )
      .map((r) => r.id),
  );
}
