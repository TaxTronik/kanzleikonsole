// =============================================================================
// Mitarbeiter-Rücklauf: Die zuständige Person reicht das Recherche-Ergebnis an der
// Delegations-Wiedervorlage ein. Es wird als RiskResearchResult der delegierten
// Markierung zugeordnet (Quelle = Mitarbeiter), landet im Recherche-Hub, und die
// Wiedervorlage gilt damit als erledigt.
// =============================================================================

import type { Prisma } from '@prisma/client';
import type { TxClient } from '@taxtronik/db';
import { resolveNotificationsTx } from '@taxtronik/db/notification';
import {
  RiskAnalysisArchivedError,
  requireWritableRiskAnalysisTx,
} from '@taxtronik/db/risk-analysis';
import { ActionError } from '@/server/actions/action-error';
import { audit } from '@/server/actions/audit';
import type { Aenderung, Datensatzart, Vorgang } from '@/server/actions/datensatz-aktion';
import { filterStaffAccessClientTx } from '@/server/auth/rbac';
import { notify } from '@/server/notifications/service';
import { assertReminderNotArchived, lockReminderTx } from './access';
import { loeseHinweiseTx, WIEDERVORLAGE } from './bearbeiten';
import { RESEARCH_MARKING_SELECT, submittableResearchTx } from './research';

const SELECT = {
  id: true,
  archivedAt: true,
  doneAt: true,
  createdByStaff: true,
  assignees: { select: { staffId: true } },
  riskMarkings: RESEARCH_MARKING_SELECT,
} satisfies Prisma.ClientReminderSelect;

type Auftrag = Prisma.ClientReminderGetPayload<{ select: typeof SELECT }> & { clientId: string };

export const RECHERCHEAUFTRAG: Datensatzart<Auftrag> = {
  ...WIEDERVORLAGE,
  // Ohne Sperre: Die Subsumtion wird vor dem Ticket gesperrt, und welche das ist,
  // steht erst im Ticket.
  laden: async (tx, { tenantId }, id) => {
    const satz = await tx.clientReminder.findUnique({
      where: { id, tenantId },
      select: { ...SELECT, clientId: true },
    });
    return satz?.clientId ? { ...satz, clientId: satz.clientId } : null;
  },
  mandant: ({ clientId }) => clientId,
};

function markierungVon(auftrag: Auftrag | null, clientId: string) {
  if (auftrag?.clientId !== clientId) throw new ActionError(RECHERCHEAUFTRAG.unbekannt);
  assertReminderNotArchived(auftrag);
  const marking = auftrag.riskMarkings[0];
  if (!marking) throw new ActionError('Diese Wiedervorlage ist kein Rechercheauftrag.');
  return marking;
}

/** Sperrt die Subsumtion; nach der Archivierung werden keine Ergebnisse mehr angenommen. */
async function sperreSubsumtionTx(tx: TxClient, tenantId: string, analysisId: string) {
  try {
    await requireWritableRiskAnalysisTx(tx, tenantId, analysisId);
  } catch (error) {
    if (error instanceof RiskAnalysisArchivedError) throw new ActionError(error.message);
    throw error;
  }
}

export async function reicheErgebnisEinTx(
  tx: TxClient,
  { g, id, satz }: Vorgang<Auftrag>,
  { clientId, body }: { clientId: string; body: string },
): Promise<Aenderung> {
  const { tenantId, staffId, session } = g;
  const { analysisId } = markierungVon(satz, clientId);
  await sperreSubsumtionTx(tx, tenantId, analysisId);
  await lockReminderTx(tx, tenantId, id);
  // Entschieden wird auf dem Stand nach den Sperren.
  const auftrag = await RECHERCHEAUFTRAG.laden(tx, g, id);
  const marking = markierungVon(auftrag, clientId);
  if (marking.analysisId !== analysisId) {
    throw new ActionError('Die Wiedervorlage wurde inzwischen geändert. Bitte neu laden.');
  }
  if (auftrag!.doneAt) throw new ActionError('Diese Wiedervorlage ist bereits erledigt.');
  if (!(await submittableResearchTx(tx, session, clientId, [auftrag!])).has(id)) {
    throw new ActionError('Das Ergebnis kann nur die zuständige Person einreichen.');
  }

  const me = await tx.staffUser.findUnique({ where: { id: staffId }, select: { fullName: true } });
  const result = await tx.riskResearchResult.create({
    data: {
      tenantId,
      markingId: marking.id,
      title: 'Ergebnis (Mitarbeiter)',
      body: body.trim(),
      source: `Mitarbeiter: ${me?.fullName ?? 'unbekannt'}`,
      status: 'ZUGEORDNET',
    },
    select: { id: true },
  });

  // Eingereicht = Aufgabe erfüllt → Wiedervorlage erledigen.
  await tx.clientReminder.update({
    where: { id },
    data: { doneAt: new Date(), doneByStaff: staffId },
  });
  await loeseHinweiseTx(tx, tenantId, id);
  await resolveNotificationsTx(tx, {
    tenantId,
    resources: [{ resourceType: 'risk_marking', resourceId: marking.id }],
    staffIds: [staffId],
  });

  // Die delegierende Person erfährt davon, nicht aber bei Selbst-Zuweisung.
  // Kind REQUEST_RESPONDED wiederverwendet (kein eigenes).
  const an = auftrag!.createdByStaff;
  if (an !== staffId && (await filterStaffAccessClientTx(tx, tenantId, [an], clientId)).has(an)) {
    await notify(tx, {
      tenantId,
      staffId: an,
      kind: 'REQUEST_RESPONDED',
      title: `Rechercheergebnis eingereicht: ${me?.fullName ?? 'Mitarbeiter'}`,
      href: `/staff/clients/${clientId}/subsumtion/${analysisId}`,
      resourceType: 'risk_research_result',
      resourceId: result.id,
    });
  }
  return {
    protokoll: await audit(tx, g, {
      action: 'risk.research.submitted',
      resourceType: 'risk_research_result',
      resourceId: result.id,
      after: { markingId: marking.id, reminderId: id, source: 'Mitarbeiter' },
    }),
  };
}
