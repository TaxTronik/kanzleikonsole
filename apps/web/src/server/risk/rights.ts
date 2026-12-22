// =============================================================================
// Beschafft die Fakten fuer die Subsumtions-Rechte.
//
// Die Entscheidungsregel selbst steht DB-frei in `lib/subsumtion-rights.ts`
// und wird von dort re-exportiert, damit Aufrufer nur einen Importpfad kennen.
// =============================================================================

import type { Prisma } from '@prisma/client';
import type { TxClient } from '@taxtronik/db';
import type { StaffSession } from '@/server/auth/staff';
import { canWriteClientTx } from '@/server/auth/rbac';
import type { SubsumtionRights } from '@/lib/subsumtion-rights';

export {
  decideSubsumtionAction,
  decideResultReview,
  type SubsumtionRights,
  type SubsumtionActionKind,
} from '@/lib/subsumtion-rights';

/**
 * RISK-CONFIDENTIAL-ANALYSIS-001: Zugewiesen ist, wer an der Markierung oder an
 * der Wiedervorlage ihres Rechercheauftrags steht. Eine Umverteilung am Ticket
 * ändert nur die Wiedervorlage; deren Text verweist auf die Textstelle.
 */
export function readableMarkingWhere(staffId: string): Prisma.RiskMarkingWhereInput {
  return {
    OR: [{ verantwortlichId: staffId }, { reminder: { assignees: { some: { staffId } } } }],
  };
}

/** Beschafft die Fakten fuer `decideSubsumtionAction`. */
export async function loadSubsumtionRights(
  tx: TxClient,
  session: StaffSession,
  input: { clientId: string; analysisId?: string | null },
): Promise<SubsumtionRights> {
  const canWrite = await canWriteClientTx(tx, session, input.clientId);
  if (canWrite || !input.analysisId) {
    return { canWrite, assignedMarkingIds: [] };
  }
  const { staffId } = session.user;
  const lesbar = await tx.riskMarking.findMany({
    where: { analysisId: input.analysisId, ...readableMarkingWhere(staffId) },
    select: { id: true, verantwortlichId: true },
  });
  return {
    canWrite: false,
    assignedMarkingIds: lesbar.filter((m) => m.verantwortlichId === staffId).map((m) => m.id),
    readableMarkingIds: lesbar.map((m) => m.id),
  };
}
