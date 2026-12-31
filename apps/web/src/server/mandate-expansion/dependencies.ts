// Fachkatalog: WORKFLOW-DEPENDENCY-001
import type { TxClient } from '@taxtronik/db';
import type { StaffSession } from '@/server/auth/staff';
import { ActionError, assertClientAccessTx } from '@/server/auth/rbac';
import { evidenceService } from '@/server/container';

export async function assignWorkflowYearTx(
  tx: TxClient,
  session: StaffSession,
  instanceId: string,
  year: number,
  expectedYear: number | null,
) {
  if (!Number.isInteger(year) || year < 1900 || year > 2200)
    throw new ActionError('Ein Veranlagungsjahr zwischen 1900 und 2200 bestätigen.');
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`workflow-dependencies:${session.user.tenantId}`},0))`;
  const workflow = await tx.workflowInstance.findFirst({
    where: { id: instanceId, tenantId: session.user.tenantId },
    select: { clientId: true, assessmentYear: true },
  });
  if (!workflow) throw new ActionError('Workflow nicht verfügbar.');
  await assertClientAccessTx(tx, session, workflow.clientId);
  if (workflow.assessmentYear !== expectedYear)
    throw new ActionError('Das Veranlagungsjahr wurde inzwischen geändert. Bitte neu laden.');
  if (workflow.assessmentYear === year) return;
  const connections = await tx.workflowDependency.count({
    where: {
      tenantId: session.user.tenantId,
      OR: [{ predecessor: { instanceId } }, { successor: { instanceId } }],
    },
  });
  if (connections)
    throw new ActionError(
      'Vor einer Änderung des Jahres alle Verbindungen dieses Workflows ausdrücklich entfernen.',
    );
  await tx.workflowInstance.update({ where: { id: instanceId }, data: { assessmentYear: year } });
  await evidenceService.record(tx, {
    tenantId: session.user.tenantId,
    actorType: 'STAFF',
    actorId: session.user.staffId,
    action: 'workflow.period.assign',
    resourceType: 'workflow_instance',
    resourceId: instanceId,
    before: { assessmentYear: workflow.assessmentYear },
    after: { assessmentYear: year },
  });
}

/**
 * Schritt mit Mandant, Vorgang und Ansprechpartnern, auch bei gesperrten Mandanten:
 * Wer auf einen Schritt wartet oder an ihm scheitert, muss ihn kennen und jemanden
 * fragen können (WORKFLOW-DEPENDENCY-001, Entscheidung der Kanzlei). Die Datenbank
 * bildet den Text, damit der Hinweis zu einer wieder geöffneten Vorleistung gleich
 * lautet. Aufrufer übergeben nur Schritte, die mit zugänglichen verbunden sind.
 */
export async function describeWorkflowStepsTx(
  tx: TxClient,
  itemIds: readonly string[],
): Promise<Map<string, string>> {
  if (itemIds.length === 0) return new Map();
  const rows = await tx.$queryRaw<Array<{ id: string; label: string }>>`
    SELECT id::text AS id, label
      FROM unnest(${[...new Set(itemIds)]}::uuid[]) AS id
     CROSS JOIN LATERAL app.workflow_step_label(id) AS label
     WHERE label IS NOT NULL`;
  return new Map(rows.map((row) => [row.id, row.label]));
}

/**
 * Meldung zu einem Kreis mit den Schritten dazwischen. Den Zugriff auf die beiden
 * gewählten Schritte prüft vorher `changeDependencyTx`.
 */
export async function describeDependencyCycleTx(
  tx: TxClient,
  between: readonly string[],
): Promise<string> {
  const intro =
    'Die Abhängigkeit würde einen Kreis schließen: Die gewählte Vorleistung hängt selbst schon vom abhängigen Schritt ab';
  if (between.length === 0) return `${intro}.`;
  const labels = await describeWorkflowStepsTx(tx, between);
  // Das Löschen eines Vorgangs nimmt die Sperre der Abhängigkeiten nicht.
  if (labels.size !== between.length)
    return 'Die Abhängigkeiten haben sich gerade geändert. Bitte erneut versuchen.';
  return `${intro}, und zwar über ${between.map((id) => labels.get(id)).join('; ')}.`;
}
