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
  const [connections] = await tx.$queryRaw<[{ linked: boolean }]>`
    SELECT app.workflow_instance_linked(${instanceId}::uuid) AS linked`;
  if (connections.linked)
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

export interface WorkflowDependencyRow {
  id: string;
  predecessorItemId: string;
  successorItemId: string;
}

/**
 * Alle Verbindungen, deren abhängigen Schritt die Person öffnen darf, neueste zuerst.
 * Die Vorleistung kann gesperrt sein: Fehlte die Verbindung dann, gälte der Schritt als
 * bereit.
 */
export async function listDependenciesTx(tx: TxClient): Promise<WorkflowDependencyRow[]> {
  return tx.$queryRaw<WorkflowDependencyRow[]>`
    SELECT dependency_id::text AS id, predecessor_item_id::text AS "predecessorItemId",
           successor_item_id::text AS "successorItemId"
      FROM app.workflow_dependency_list()`;
}

/**
 * Schritt mit Mandant, Vorgang und Ansprechpartnern, auch bei gesperrten Mandanten:
 * Wer auf einen Schritt wartet, muss ihn kennen und jemanden fragen können
 * (WORKFLOW-DEPENDENCY-001, Entscheidung der Kanzlei). Die Datenbank bildet den Text,
 * damit der Hinweis zu einer wieder geöffneten Vorleistung gleich lautet. Sie nennt nur
 * zugängliche Schritte und solche, von denen ein zugänglicher unmittelbar abhängt.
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
 * Schlösse die Verbindung einen Kreis, die Meldung dazu mit den Schritten dazwischen,
 * auch über gesperrte Mandanten; sonst `null`. Verlangt Zugriff auf beide Schritte.
 */
export async function dependencyCycleErrorTx(
  tx: TxClient,
  predecessorItemId: string,
  successorItemId: string,
): Promise<string | null> {
  const [{ between }] = await tx.$queryRaw<[{ between: string[] | null }]>`
    SELECT app.workflow_dependency_cycle(
      ${predecessorItemId}::uuid, ${successorItemId}::uuid) AS between`;
  if (between === null) return null;
  return `Die Abhängigkeit würde einen Kreis schließen: Die gewählte Vorleistung hängt selbst schon vom abhängigen Schritt ab${
    between.length > 0 ? `, und zwar über ${between.join('; ')}` : ''
  }.`;
}
