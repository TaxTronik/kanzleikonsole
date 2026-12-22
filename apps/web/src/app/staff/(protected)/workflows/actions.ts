'use server';

import { z } from 'zod';
import { revalidatePath } from 'next/cache';
import { WORKFLOW_STEP_KINDS } from '@/lib/workflow-step-kinds';
import { parseStepConfig, WorkflowN8nEventSchema } from '@/server/workflows/step-config';
import { startInstanceAction } from '../clients/[id]/workflows/actions';
import { assertModuleEnabledTx } from '@/server/settings/modules';
import {
  withStaffModule,
  ActionError,
  parseFormData,
  type ActionResult as BaseActionResult,
} from '@/server/actions/staff-action';
import { audit } from '@/server/actions/audit';
import { assertFormRevision, formRevision } from '@/server/actions/form-revision';
import { workflowTemplateState } from '@/server/actions/record-states';
import {
  assertArticleLinksUnchangedTx,
  availableArticleIdsTx,
} from '@/server/knowledge/article-links';

const withWorkflowsStaff = withStaffModule('workflows');

export interface ActionResult extends BaseActionResult {
  id?: string;
}

const CreateSchema = z.object({
  name: z.string().min(2).max(100),
  description: z.string().max(500).optional(),
});

export async function createTemplateAction(
  _prev: ActionResult | null,
  formData: FormData,
): Promise<ActionResult> {
  const parsed = parseFormData(CreateSchema, formData);
  if (!parsed.ok) return parsed;

  // F4: Workflow-Templates sind Tenant-weite Konfiguration (n8n-Events,
  // CLIENT_EMAIL/REQUEST/FORM-Steps). Konsistent zu email-templates,
  // request-templates etc. — ADMIN/PARTNER-only.
  return withWorkflowsStaff(
    async (tx, { tenantId, staffId, ctx }) => {
      // S7: expliziter tenantId-Filter zusätzlich zur RLS — Defense in Depth
      // und liest sich klarer als „RLS macht den Rest".
      const dup = await tx.workflowTemplate.findFirst({
        where: { tenantId, name: parsed.data.name },
      });
      if (dup) throw new ActionError('Vorlage mit diesem Namen existiert bereits.');
      const t = await tx.workflowTemplate.create({
        data: {
          tenantId,
          name: parsed.data.name,
          description: parsed.data.description?.trim() || null,
          createdByStaff: staffId,
        },
      });
      await audit(tx, ctx, {
        action: 'workflow.template.create',
        resourceType: 'workflow_template',
        resourceId: t.id,
        after: { name: t.name },
      });
      return { id: t.id };
    },
    { requireAdmin: true, revalidate: '/staff/workflows/templates' },
  );
}

export async function setTemplateActiveAction(input: {
  id: string;
  active: boolean;
}): Promise<ActionResult> {
  const parsed = z.object({ id: z.string().uuid(), active: z.boolean() }).safeParse(input);
  if (!parsed.success) return { ok: false, error: 'Validierungsfehler.' };

  return withWorkflowsStaff(
    async (tx) => {
      await tx.workflowTemplate.update({
        where: { id: parsed.data.id },
        data: { active: parsed.data.active },
      });
    },
    { requireAdmin: true, revalidate: '/staff/workflows/templates' },
  );
}

export async function deleteTemplateAction(input: { id: string }): Promise<ActionResult> {
  const parsed = z.object({ id: z.string().uuid() }).safeParse(input);
  if (!parsed.success) return { ok: false, error: 'Validierungsfehler.' };

  return withWorkflowsStaff(
    async (tx, { ctx }) => {
      const tpl = await tx.workflowTemplate.findUnique({
        where: { id: parsed.data.id },
        include: { _count: { select: { instances: true } } },
      });
      if (!tpl) throw new ActionError('Vorlage nicht gefunden.');
      if (tpl._count.instances > 0) {
        throw new ActionError(
          `Vorlage hat ${tpl._count.instances} Instanz${tpl._count.instances === 1 ? '' : 'en'} (laufend oder abgeschlossen). Bitte stattdessen deaktivieren.`,
        );
      }
      // Schritte werden via onDelete: Cascade mitgelöscht.
      await tx.workflowTemplate.delete({ where: { id: parsed.data.id } });
      await audit(tx, ctx, {
        action: 'workflow.template.delete',
        resourceType: 'workflow_template',
        resourceId: parsed.data.id,
        before: { name: tpl.name },
      });
    },
    { requireAdmin: true, revalidate: '/staff/workflows/templates' },
  );
}

// ----------------------------------------------------------------------------
// Step-Verwaltung (vom Detail-Editor aufgerufen)
// ----------------------------------------------------------------------------

const StepKindSchema = z.enum(WORKFLOW_STEP_KINDS);

const SaveStepsSchema = z.object({
  templateId: z.string().uuid(),
  /** Stand, aus dem die Eingaben stammen (`formRevision`). */
  expectedRevision: z.string().optional(),
  /** Geladene Leitfäden je gespeichertem Schritt, in dessen Reihenfolge. */
  loadedArticleIds: z.array(z.array(z.string().uuid())).optional(),
  description: z.string().max(500).nullable(),
  defaultSkillId: z.string().uuid().nullable(),
  steps: z
    .array(
      z.object({
        title: z.string().min(1).max(200),
        wikiArticleIds: z.array(z.string().uuid()).max(10).optional(),
        description: z.string().max(1000).optional(),
        dueAfterDays: z.number().int().min(0).max(365).nullable(),
        skillId: z.string().uuid().nullable(),
        kind: StepKindSchema.default('TASK'),
        config: z.unknown().optional(),
        n8nEvent: WorkflowN8nEventSchema.nullable().optional(),
      }),
    )
    .min(1),
});

export async function saveTemplateAction(
  input: z.infer<typeof SaveStepsSchema>,
): Promise<ActionResult & { revision?: string }> {
  const parsed = SaveStepsSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: 'Validierungsfehler.' };

  const r = await withWorkflowsStaff(
    async (tx, { tenantId, ctx }) => {
      const gespeichert = {
        where: { id: parsed.data.templateId },
        include: { steps: { orderBy: { position: 'asc' as const } } },
      };
      await tx.$queryRaw`SELECT id FROM workflow_template WHERE id = ${parsed.data.templateId}::uuid FOR NO KEY UPDATE`;
      const bisher = await tx.workflowTemplate.findUnique(gespeichert);
      if (!bisher) throw new ActionError('Vorlage nicht gefunden.');
      assertFormRevision(
        parsed.data.expectedRevision,
        workflowTemplateState(bisher),
        'Die Angaben der Vorlage',
      );
      await assertArticleLinksUnchangedTx(
        tx,
        parsed.data.loadedArticleIds,
        bisher.steps.map((step) => step.wikiArticleIds),
      );
      // KNOWLEDGE-CONTEXT-001: Der offene Editor kann noch einen gelöschten
      // Leitfaden halten. Nur neue Verknüpfungen brauchen die Module; vorhandene
      // überstehen das Speichern auch nach dem Abschalten.
      const leitfaeden = await availableArticleIdsTx(
        tx,
        parsed.data.steps.flatMap((s) => s.wikiArticleIds ?? []),
      );
      if (leitfaeden.some((id) => !bisher.steps.some((step) => step.wikiArticleIds.includes(id)))) {
        await assertModuleEnabledTx(tx, tenantId, 'knowledgeContext');
        await assertModuleEnabledTx(tx, tenantId, 'knowledge');
      }
      await tx.workflowTemplate.update({
        where: { id: parsed.data.templateId },
        data: {
          description: parsed.data.description,
          defaultSkillId: parsed.data.defaultSkillId,
        },
      });
      // Steps komplett neu schreiben — einfacher als Diff
      await tx.workflowStep.deleteMany({ where: { templateId: parsed.data.templateId } });
      for (let i = 0; i < parsed.data.steps.length; i++) {
        const s = parsed.data.steps[i]!;
        const kind = s.kind ?? 'TASK';
        const configResult = parseStepConfig(kind, s.config);
        if (!configResult.ok) {
          throw new ActionError(`Schritt „${s.title}" (${kind}): ${configResult.error}`);
        }
        await tx.workflowStep.create({
          data: {
            templateId: parsed.data.templateId,
            position: i,
            title: s.title,
            wikiArticleIds: (s.wikiArticleIds ?? []).filter((id) => leitfaeden.includes(id)),
            description: s.description?.trim() || null,
            dueAfterDays: s.dueAfterDays,
            skillId: s.skillId,
            kind,
            config: configResult.value as object,
            n8nEvent: (s.n8nEvent ?? '').trim() || null,
          },
        });
      }
      await audit(tx, ctx, {
        action: 'workflow.template.update',
        resourceType: 'workflow_template',
        resourceId: parsed.data.templateId,
        after: { stepCount: parsed.data.steps.length },
      });
      const neu = await tx.workflowTemplate.findUniqueOrThrow(gespeichert);
      return { revision: formRevision(workflowTemplateState(neu)) };
    },
    { requireAdmin: true, revalidate: '/staff/workflows/templates' },
  );
  if (r.ok) revalidatePath(`/staff/workflows/templates/${parsed.data.templateId}`);
  return r;
}

// ----------------------------------------------------------------------------
// Quick-Start: Workflow direkt aus der Vorlagen-Liste für einen Mandanten starten
// ----------------------------------------------------------------------------

export async function quickStartWorkflowAction(input: {
  templateId: string;
  clientId: string;
}): Promise<ActionResult & { redirectTo?: string }> {
  const r = await startInstanceAction(input);
  if (!r.ok) return r;
  return { ok: true, redirectTo: `/staff/clients/${input.clientId}/workflows` };
}
