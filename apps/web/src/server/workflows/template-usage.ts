import type { TxClient } from '@taxtronik/db';
import { ActionError } from '@/server/actions/staff-action';

type TemplateConfigKey = 'emailTemplateId' | 'requestTemplateId' | 'formTemplateId';

/** Eine weitere Verwendung außerhalb der Workflows, z. B. Kampagnen. */
export interface TemplateUsage {
  count: number;
  singular: string;
  plural: string;
}

/**
 * Lehnt das Löschen einer Mail-, Anforderungs- oder Formularvorlage ab, solange
 * sie gebraucht wird (WORKFLOW-LIFECYCLE-001). Workflow-Schritte verweisen nur
 * in ihrer JSON-Konfiguration darauf; einen Fremdschlüssel gibt es dort nicht.
 * Abgebrochene Vorgänge zählen nicht; nach dem Wiederherstellen weist die
 * Ausführung eine fehlende Vorlage ab.
 */
export async function assertTemplateUnusedTx(
  tx: TxClient,
  tenantId: string,
  key: TemplateConfigKey,
  templateId: string,
  others: readonly TemplateUsage[] = [],
): Promise<void> {
  const config = { path: [key], equals: templateId };
  const [workflowTemplates, openItems] = await Promise.all([
    tx.workflowTemplate.count({ where: { tenantId, steps: { some: { config } } } }),
    tx.workflowItem.count({
      where: {
        config,
        doneAt: null,
        instance: { tenantId, status: { in: ['ACTIVE', 'PAUSED'] } },
      },
    }),
  ]);
  const usages = [
    ...others,
    { count: workflowTemplates, singular: 'Workflow-Vorlage', plural: 'Workflow-Vorlagen' },
    { count: openItems, singular: 'offener Workflow-Schritt', plural: 'offene Workflow-Schritte' },
  ].filter((usage) => usage.count > 0);
  if (usages.length === 0) return;
  const list = usages
    .map(({ count, singular, plural }) => `${count} ${count === 1 ? singular : plural}`)
    .join(', ');
  throw new ActionError(
    `Die Vorlage wird noch verwendet: ${list}. Bitte deaktivieren statt löschen.`,
  );
}
