'use server';

import { z } from 'zod';
import { revalidatePath } from 'next/cache';
import type { Prisma } from '@prisma/client';
import { withTenantContext, type TxClient } from '@taxtronik/db';
import { lockWorkflowItemTx } from '@taxtronik/db/workflow-lifecycle';
import { executeWorkflowStep, type ExecuteResult } from '@/server/workflows/execute-step';
import { handOffN8nDispatch, prepareN8nDispatchTx } from '@/server/workflows/n8n-dispatch';
import { parseStepConfig, WorkflowN8nEventSchema } from '@/server/workflows/step-config';
import { assertClientInTenant, assertStaffInTenant } from '@/server/db/assert-tenant';
import { assertClientAccessTx, filterStaffAccessClientTx } from '@/server/auth/rbac';
import {
  staffAction,
  withStaffModule,
  ActionError,
  type ActionResult as BaseActionResult,
  type StaffCtx,
} from '@/server/actions/staff-action';
import { audit } from '@/server/actions/audit';
import { assertLoadedIds } from '@/server/actions/record-states';
import { availableArticleIdsTx } from '@/server/knowledge/article-links';
import { berlinYmdAfterDays, fmtDateMedium, fmtDateTimeMedium } from '@/lib/fmt';
import { WORKFLOW_DATE_MAX, WORKFLOW_DATE_MIN } from '@/lib/workflow-dates';
import { WORKFLOW_STEP_KINDS } from '@/lib/workflow-step-kinds';
import {
  firesN8nEventOnCompletion,
  stepCompletable,
  workflowStepState,
  WORKFLOW_STEP_STATE_SELECT,
  type WorkflowStepState,
} from '@/lib/workflow-step-state';

const withWorkflowsStaff = withStaffModule('workflows');

const DATUM_FEHLER = `Bitte ein Datum zwischen dem ${fmtDateMedium(new Date(WORKFLOW_DATE_MIN))} und dem ${fmtDateMedium(new Date(WORKFLOW_DATE_MAX))} angeben.`;
const WorkflowDatum = z.iso
  .date(DATUM_FEHLER)
  .refine((d) => d >= WORKFLOW_DATE_MIN && d <= WORKFLOW_DATE_MAX, DATUM_FEHLER);

function validierungsfehler(error: z.ZodError) {
  const datum = error.issues.some((issue) => issue.message === DATUM_FEHLER);
  return { ok: false as const, error: datum ? DATUM_FEHLER : 'Validierungsfehler.' };
}

/** „am 16.07.2026, 00:30 von Anna Muster“ in Kanzleizeit, für Vermerke am Vorgang. */
function amUndVon(session: StaffCtx['session']): string {
  return `am ${fmtDateTimeMedium(new Date())} von ${session.user.name ?? 'unbekannt'}`;
}

async function assertWorkflowStaffAccessTx(
  tx: TxClient,
  tenantId: string,
  staffIds: readonly string[],
  clientId: string,
): Promise<void> {
  const ziel = [...new Set(staffIds)].filter(Boolean);
  if (ziel.length === 0) return;
  const erlaubt = await filterStaffAccessClientTx(tx, tenantId, ziel, clientId);
  if (erlaubt.size !== ziel.length) {
    throw new ActionError(
      'Mindestens eine ausgewählte Person darf auf diesen Mandanten nicht zugreifen.',
    );
  }
}

function revalidateClientWorkflow(clientId: string | undefined): void {
  if (clientId) revalidatePath(`/staff/clients/${clientId}`);
}

// Einheitliches Action-Ergebnis aus der zentralen Quelle.
export type ActionResult = BaseActionResult;

// Startet eine Workflow-Instanz — entweder aus einer Vorlage (Schritte werden
// kopiert) ODER als „eigener Workflow" (einmalig, ohne Vorlage: freier Name,
// keine Schritte → der/die Bearbeiter:in fügt Schritte ad-hoc via AddStepForm
// hinzu). Genau eines von beidem (Vorlage XOR Name) muss da sein.
export async function startInstanceAction(input: {
  clientId: string;
  templateId?: string;
  name?: string;
  memberIds?: string[];
  analysisId?: string;
}) {
  const parsed = z
    .object({
      clientId: z.string().uuid(),
      templateId: z.string().uuid().optional(),
      name: z.string().trim().min(1).max(200).optional(),
      memberIds: z.array(z.string().uuid()).max(50).optional(),
      analysisId: z.string().uuid().nullable().optional(),
    })
    .refine((d) => Boolean(d.templateId) || Boolean(d.name), {
      message: 'Vorlage wählen oder einen Namen für den eigenen Workflow angeben.',
    })
    .safeParse(input);
  if (!parsed.success) {
    return { ok: false as const, error: parsed.error.issues[0]?.message ?? 'Validierungsfehler.' };
  }

  return withWorkflowsStaff(
    async (tx, { tenantId, staffId, session, ctx }) => {
      await assertClientAccessTx(tx, session, parsed.data.clientId);
      // Tenant-Sanity: clientId + (optional) analysisId müssen zu diesem Tenant
      // gehören. FK/RLS sind der Backstop; hier ein klarer Fehler statt FK-Bruch.
      await assertClientInTenant(tx, parsed.data.clientId);
      if (parsed.data.analysisId) {
        // Der Sachverhalt muss zum Mandanten des Workflows gehören: Der FK
        // prüft nur die Existenz, RLS nur den Zugriff auf beide.
        const a = await tx.riskAnalysis.findFirst({
          where: { id: parsed.data.analysisId, clientId: parsed.data.clientId },
          select: { id: true },
        });
        if (!a) throw new ActionError('Sachverhalt nicht gefunden oder nicht in diesem Tenant.');
      }

      const startedAt = new Date();

      // Vorlage laden (nur im Vorlagen-Modus). Bei „eigener Workflow" bleibt tpl null.
      const tpl = parsed.data.templateId
        ? await tx.workflowTemplate.findUnique({
            where: { id: parsed.data.templateId },
            include: { steps: { orderBy: { position: 'asc' } } },
          })
        : null;
      if (parsed.data.templateId) {
        if (!tpl) throw new ActionError('Vorlage nicht gefunden.');
        if (!tpl.active) throw new ActionError('Vorlage ist deaktiviert.');
        if (tpl.steps.length === 0) throw new ActionError('Vorlage hat keine Schritte.');
      }

      const name = tpl ? tpl.name : (parsed.data.name ?? 'Eigener Workflow');
      const stepCount = tpl ? tpl.steps.length : 0;
      const memberSet = new Set<string>([staffId, ...(parsed.data.memberIds ?? [])]);
      await assertWorkflowStaffAccessTx(tx, tenantId, [...memberSet], parsed.data.clientId);
      // KNOWLEDGE-CONTEXT-001: Ein inzwischen gelöschter Leitfaden entfällt.
      const leitfaeden = await availableArticleIdsTx(
        tx,
        tpl?.steps.flatMap((s) => s.wikiArticleIds) ?? [],
      );
      // Items nur im Vorlagen-Modus aus den Schritten erzeugen; eigener Workflow
      // startet leer (Schritte folgen ad-hoc).
      const items = tpl
        ? tpl.steps.map((s) => ({
            position: s.position,
            title: s.title,
            wikiArticleIds: s.wikiArticleIds.filter((id) => leitfaeden.includes(id)),
            description: s.description,
            skillId: s.skillId,
            kind: s.kind,
            config: s.config as object,
            n8nEvent: s.n8nEvent,
            // Default-Assignee: der Starter des Workflows. Kann pro Item
            // nachträglich geändert werden (Skill-Auswahl im Item-Row).
            assigneeStaffId: staffId,
            dueDate:
              s.dueAfterDays != null
                ? new Date(`${berlinYmdAfterDays(startedAt, s.dueAfterDays)}T00:00:00Z`)
                : null,
          }))
        : undefined;

      const inst = await tx.workflowInstance.create({
        data: {
          tenantId,
          clientId: parsed.data.clientId,
          analysisId: parsed.data.analysisId ?? null,
          templateId: tpl?.id ?? null,
          name,
          startedByStaff: staffId,
          startedAt,
          ...(items ? { items: { create: items } } : {}),
        },
      });
      // Mitglieder aufnehmen — immer mindestens der Starter selbst
      await tx.workflowInstanceMember.createMany({
        data: Array.from(memberSet).map((sid) => ({
          instanceId: inst.id,
          staffId: sid,
          addedBy: staffId,
        })),
        skipDuplicates: true,
      });

      await audit(tx, ctx, {
        action: 'workflow.instance.start',
        resourceType: 'workflow_instance',
        resourceId: inst.id,
        after: {
          name,
          clientId: parsed.data.clientId,
          stepCount,
          memberCount: memberSet.size,
          fromTemplate: tpl != null,
        },
      });
    },
    {
      revalidate: parsed.data.analysisId
        ? [
            `/staff/clients/${parsed.data.clientId}/workflows`,
            `/staff/clients/${parsed.data.clientId}/subsumtion/${parsed.data.analysisId}`,
          ]
        : `/staff/clients/${parsed.data.clientId}/workflows`,
    },
  );
}

/**
 * Setzt die Mitglieder einer Workflow-Instanz neu. Macht ein Diff und legt
 * neue Member an / entfernt entfernte. Starter kann nie entfernt werden.
 */
export async function setWorkflowMembersAction(input: {
  instanceId: string;
  memberIds: string[];
  /** Mitglieder, aus denen die Auswahl stammt. */
  loadedMemberIds?: string[];
}) {
  const parsed = z
    .object({
      instanceId: z.string().uuid(),
      memberIds: z.array(z.string().uuid()).max(50),
      loadedMemberIds: z.array(z.string().uuid()).optional(),
    })
    .safeParse(input);
  if (!parsed.success) return { ok: false as const, error: 'Validierungsfehler.' };

  const r = await withWorkflowsStaff(async (tx, { tenantId, staffId, session, ctx }) => {
    await tx.$queryRaw`SELECT id FROM workflow_instance WHERE id = ${parsed.data.instanceId}::uuid FOR NO KEY UPDATE`;
    const inst = await tx.workflowInstance.findUnique({
      where: { id: parsed.data.instanceId },
      include: { members: { select: { staffId: true } } },
    });
    if (!inst) throw new ActionError('Workflow nicht gefunden.');
    await assertClientAccessTx(tx, session, inst.clientId);

    const want = new Set<string>([inst.startedByStaff, ...parsed.data.memberIds]);
    const have = new Set(inst.members.map((m) => m.staffId));
    assertLoadedIds(parsed.data.loadedMemberIds, [...have], 'Die Mitglieder des Teams');
    const toAdd = Array.from(want).filter((s) => !have.has(s));
    const toRemove = Array.from(have).filter((s) => !want.has(s));

    // R-2: Jede staffId, die neu hinzugefügt werden soll, muss im
    // aktuellen Tenant existieren. RLS filtert Reads, aber FK prüft nur
    // Cluster-weite Existenz — sonst kann ein UI-Bug einen Cross-Tenant-
    // Staff persistieren.
    for (const sid of toAdd) {
      await assertStaffInTenant(tx, sid);
    }
    await assertWorkflowStaffAccessTx(tx, tenantId, toAdd, inst.clientId);

    if (toAdd.length > 0) {
      await tx.workflowInstanceMember.createMany({
        data: toAdd.map((sid) => ({
          instanceId: parsed.data.instanceId,
          staffId: sid,
          addedBy: staffId,
        })),
        skipDuplicates: true,
      });
    }
    if (toRemove.length > 0) {
      await tx.workflowInstanceMember.deleteMany({
        where: {
          instanceId: parsed.data.instanceId,
          staffId: { in: toRemove },
        },
      });
    }
    if (toAdd.length > 0 || toRemove.length > 0) {
      await audit(tx, ctx, {
        action: 'workflow.instance.members_update',
        resourceType: 'workflow_instance',
        resourceId: parsed.data.instanceId,
        after: { added: toAdd, removed: toRemove, total: want.size },
      });
    }
    return { clientId: inst.clientId };
  });
  if (r.ok) revalidateClientWorkflow(r.clientId);
  return r;
}

const COMPLETION_SELECT = {
  doneAt: true,
  doneByStaff: true,
  title: true,
  n8nEvent: true,
  instance: { select: { clientId: true, status: true } },
  ...WORKFLOW_STEP_STATE_SELECT,
} satisfies Prisma.WorkflowItemSelect;

/** Sperrt und lädt einen Schritt, dessen Erledigung geändert werden soll. */
async function loadCompletableItemTx(tx: TxClient, session: StaffCtx['session'], id: string) {
  await lockWorkflowItemTx(tx, id);
  const item = await tx.workflowItem.findUnique({ where: { id }, select: COMPLETION_SELECT });
  if (!item) throw new ActionError('Schritt nicht gefunden.');
  await assertClientAccessTx(tx, session, item.instance.clientId);
  if (!['ACTIVE', 'COMPLETED'].includes(item.instance.status))
    throw new ActionError('Workflow zuerst ausdrücklich fortsetzen oder wiederherstellen.');
  return item;
}

const NICHT_ABHAKBAR: Record<Exclude<WorkflowStepState, 'EXECUTED'>, string> = {
  NOT_EXECUTED:
    'Der Schritt wurde noch nicht ausgeführt. Bitte im Workflow ausführen oder dort „Ohne Ausführung erledigen“ wählen.',
  RUNNING: 'Der Schritt wird gerade ausgeführt. Bitte später erneut versuchen.',
  UNCERTAIN:
    'Der Versand dieses Schritts ist unklar. Bitte im Workflow erneut senden oder dort „Ohne Ausführung erledigen“ wählen.',
};

async function markItemDoneTx(tx: TxClient, g: StaffCtx, id: string): Promise<void> {
  const item = await tx.workflowItem.update({
    where: { id },
    data: { doneAt: new Date(), doneByStaff: g.staffId },
  });
  // WORKFLOW-LIFECYCLE-001: the database reconciles every completion path.
  // Immediate feedback is optional; its durable marker survives worker-only paths.
  const completed = await tx.workflowInstance.findUnique({ where: { id: item.instanceId } });
  if (completed?.status === 'COMPLETED' && completed.feedbackContactId) {
    const { createFeedbackInvitationTx } = await import('@/server/workflows/interactions');
    await createFeedbackInvitationTx(tx, g, completed.id, completed.feedbackContactId, true);
  }
}

/**
 * Hakt einen Schritt ab oder setzt ihn zurück. Schritte mit Außenwirkung lassen
 * sich erst nach ihrer Ausführung abhaken. Aufgabe und Dokument lösen dabei ihr
 * n8n-Ereignis aus, höchstens einmal je Schritt (WORKFLOW-LIFECYCLE-001).
 */
export async function toggleItemDoneAction(input: { id: string; done: boolean }) {
  const parsed = z.object({ id: z.string().uuid(), done: z.boolean() }).safeParse(input);
  if (!parsed.success) return { ok: false as const, error: 'Validierungsfehler.' };

  const r = await withWorkflowsStaff(async (tx, g) => {
    const { id, done } = parsed.data;
    const existing = await loadCompletableItemTx(tx, g.session, id);
    const { clientId } = existing.instance;
    if (done === (existing.doneAt !== null)) return { clientId, handOff: null };
    let n8nJob: Awaited<ReturnType<typeof prepareN8nDispatchTx>> = null;
    if (done) {
      const state = workflowStepState(existing);
      if (state !== 'EXECUTED' && !stepCompletable(existing.kind, state)) {
        throw new ActionError(NICHT_ABHAKBAR[state]);
      }
      await markItemDoneTx(tx, g, id);
      if (firesN8nEventOnCompletion(existing.kind) && !existing.n8nDispatch?.enqueuedAt) {
        n8nJob = await prepareN8nDispatchTx(tx, {
          tenantId: g.tenantId,
          staffId: g.staffId,
          itemId: id,
          clientId,
          kind: existing.kind,
          title: existing.title,
          n8nEvent: existing.n8nEvent,
          config: {},
        });
      }
    } else {
      await tx.workflowItem.update({
        where: { id },
        data: { doneAt: null, doneByStaff: null },
      });
    }
    await audit(tx, g, {
      action: done ? 'workflow.item.complete' : 'workflow.item.reopen',
      resourceType: 'workflow_item',
      resourceId: id,
      ...(done ? {} : { before: { doneAt: existing.doneAt, doneByStaff: existing.doneByStaff } }),
      after: { kind: existing.kind, ...(n8nJob ? { n8nEvent: existing.n8nEvent } : {}) },
    });
    return { clientId, handOff: n8nJob && { tenantId: g.ctx.tenantId, job: n8nJob } };
  });
  if (!r.ok) return r;
  // Erst nach dem Commit: Der Handoff ist dann dauerhaft vorgemerkt.
  if (r.handOff) await handOffN8nDispatch(r.handOff.tenantId, r.handOff.job);
  revalidateClientWorkflow(r.clientId);
  return { ok: true as const, clientId: r.clientId };
}

/**
 * Schließt einen nicht ausgeführten Schritt mit Außenwirkung bewusst ab, etwa
 * weil die Unterlagen schon vorliegen. Verlangt eine Begründung; sie steht im
 * Verlauf des Schritts und im Audit.
 */
export async function completeItemWithoutExecutionAction(input: { id: string; reason: string }) {
  const parsed = z
    .object({
      id: z.string().uuid(),
      reason: z.string().trim().min(3).max(2000),
    })
    .safeParse(input);
  if (!parsed.success) {
    return { ok: false as const, error: 'Bitte eine Begründung mit mindestens 3 Zeichen angeben.' };
  }

  const r = await withWorkflowsStaff(async (tx, g) => {
    const { id, reason } = parsed.data;
    const item = await loadCompletableItemTx(tx, g.session, id);
    if (item.doneAt) throw new ActionError('Schritt ist bereits erledigt.');
    const state = workflowStepState(item);
    if (stepCompletable(item.kind, state))
      throw new ActionError('Dieser Schritt lässt sich direkt abhaken.');
    if (state === 'RUNNING') throw new ActionError(NICHT_ABHAKBAR.RUNNING);

    // Ein offener n8n-Handoff wird verbucht; sonst feuerte der Worker das
    // Ereignis trotz „ohne Ausführung“ nach. Ein übergebener bleibt, wie er ist.
    if (item.n8nDispatch && !item.n8nDispatch.enqueuedAt) {
      const settled = await tx.workflowN8nDispatch.updateMany({
        where: { itemId: id, enqueuedAt: null, claimedAt: item.n8nDispatch.claimedAt },
        data: {
          claimedAt: null,
          nextAttemptAt: null,
          settledStatus: 'SKIPPED',
          settledAt: new Date(),
          lastError: 'Schritt ohne Ausführung erledigt.',
        },
      });
      if (settled.count !== 1) throw new ActionError(NICHT_ABHAKBAR.RUNNING);
    }
    await markItemDoneTx(tx, g, id);
    await tx.workflowItemComment.create({
      data: {
        itemId: id,
        authorStaffId: g.staffId,
        authorName: g.session.user.name ?? 'Mitarbeiter',
        body: `Ohne Ausführung erledigt: ${reason}`,
      },
    });
    await audit(tx, g, {
      action: 'workflow.item.complete_without_execution',
      resourceType: 'workflow_item',
      resourceId: id,
      after: { kind: item.kind, state, reason },
    });
    return { clientId: item.instance.clientId };
  });
  if (r.ok) revalidateClientWorkflow(r.clientId);
  return r;
}

/**
 * Setzt das Fälligkeitsdatum eines Workflow-Items. Nutzt der Bearbeiter, um
 * vom Default des Step abzuweichen (z. B. längere Frist für einen
 * bestimmten Mandanten).
 */
export async function setItemDueDateAction(input: {
  id: string;
  dueDate: string | null; // ISO-Date 'YYYY-MM-DD' oder null
}) {
  const parsed = z
    .object({
      id: z.string().uuid(),
      dueDate: WorkflowDatum.nullable(),
    })
    .safeParse(input);
  if (!parsed.success) return validierungsfehler(parsed.error);

  // R-6: P2025-Mapping erledigt withStaff via toActionError.
  const r = await withWorkflowsStaff(async (tx, { session, ctx }) => {
    const existing = await tx.workflowItem.findUnique({
      where: { id: parsed.data.id },
      select: { dueDate: true, instance: { select: { clientId: true } } },
    });
    if (!existing) throw new ActionError('Schritt nicht gefunden.');
    await assertClientAccessTx(tx, session, existing.instance.clientId);
    await tx.workflowItem.update({
      where: { id: parsed.data.id },
      data: { dueDate: parsed.data.dueDate ? new Date(parsed.data.dueDate) : null },
    });
    await audit(tx, ctx, {
      action: 'workflow.item.due_date',
      resourceType: 'workflow_item',
      resourceId: parsed.data.id,
      before: { dueDate: existing.dueDate?.toISOString().slice(0, 10) ?? null },
      after: { dueDate: parsed.data.dueDate },
    });
    return { clientId: existing.instance.clientId };
  });
  if (r.ok) revalidateClientWorkflow(r.clientId);
  return r;
}

export async function setItemAssigneeAction(input: { id: string; staffId: string | null }) {
  const parsed = z
    .object({
      id: z.string().uuid(),
      staffId: z.string().uuid().nullable(),
    })
    .safeParse(input);
  if (!parsed.success) return { ok: false as const, error: 'Validierungsfehler.' };

  const r = await withWorkflowsStaff(async (tx, { tenantId, session, ctx }) => {
    const existing = await tx.workflowItem.findUnique({
      where: { id: parsed.data.id },
      select: { assigneeStaffId: true, instance: { select: { clientId: true } } },
    });
    if (!existing) throw new ActionError('Schritt nicht gefunden.');
    await assertClientAccessTx(tx, session, existing.instance.clientId);
    // R-2: assigneeStaffId muss im aktuellen Tenant existieren (falls nicht null).
    if (parsed.data.staffId) {
      await assertStaffInTenant(tx, parsed.data.staffId);
      await assertWorkflowStaffAccessTx(
        tx,
        tenantId,
        [parsed.data.staffId],
        existing.instance.clientId,
      );
    }
    await tx.workflowItem.update({
      where: { id: parsed.data.id },
      data: { assigneeStaffId: parsed.data.staffId },
    });
    await audit(tx, ctx, {
      action: 'workflow.item.assignee',
      resourceType: 'workflow_item',
      resourceId: parsed.data.id,
      before: { assigneeStaffId: existing.assigneeStaffId },
      after: { assigneeStaffId: parsed.data.staffId },
    });
    return { clientId: existing.instance.clientId };
  });
  if (r.ok) revalidateClientWorkflow(r.clientId);
  return r;
}

/**
 * Bricht eine laufende Workflow-Instanz ab. Setzt den Status auf CANCELLED
 * und schreibt den Grund in `notes`. Bereits erledigte Items bleiben
 * erhalten (Historie); offene Items werden NICHT mehr als „offen" gezählt,
 * weil die Instanz nicht mehr ACTIVE ist.
 */
export async function cancelInstanceAction(input: { instanceId: string; reason: string }) {
  const parsed = z
    .object({
      instanceId: z.string().uuid(),
      reason: z.string().min(3).max(2000),
    })
    .safeParse(input);
  if (!parsed.success) return { ok: false as const, error: 'Validierungsfehler.' };

  const r = await withWorkflowsStaff(async (tx, { session, ctx }) => {
    const inst = await tx.workflowInstance.findUnique({
      where: { id: parsed.data.instanceId },
    });
    if (!inst) throw new ActionError('Workflow nicht gefunden.');
    await assertClientAccessTx(tx, session, inst.clientId);
    if (inst.status !== 'ACTIVE' && inst.status !== 'PAUSED') {
      throw new ActionError('Workflow ist bereits abgeschlossen oder abgebrochen.');
    }

    const reasonLine = `[Abgebrochen ${amUndVon(session)}] ${parsed.data.reason}`;
    const merged = inst.notes ? `${inst.notes}\n\n${reasonLine}` : reasonLine;

    // TOCTOU-Schutz: nur aus ACTIVE/PAUSED heraus abbrechen (atomarer Claim).
    const claim = await tx.workflowInstance.updateMany({
      where: { id: parsed.data.instanceId, status: { in: ['ACTIVE', 'PAUSED'] } },
      data: {
        status: 'CANCELLED',
        completedAt: new Date(),
        notes: merged,
      },
    });
    if (claim.count === 0)
      throw new ActionError('Workflow-Status hat sich geändert — bitte Seite neu laden.');

    await audit(tx, ctx, {
      action: 'workflow.instance.cancel',
      resourceType: 'workflow_instance',
      resourceId: inst.id,
      before: { status: inst.status },
      after: { status: 'CANCELLED', reason: parsed.data.reason },
    });
    return { clientId: inst.clientId };
  });
  if (r.ok) {
    revalidateClientWorkflow(r.clientId);
    revalidatePath('/staff/workflows');
  }
  return r;
}

/**
 * Wiederherstellen aus dem Papierkorb: CANCELLED → ACTIVE. Notiz mit
 * Wiederherstellungs-Grund wird angehängt.
 */
export async function restoreInstanceAction(input: { instanceId: string }) {
  const parsed = z.object({ instanceId: z.string().uuid() }).safeParse(input);
  if (!parsed.success) return { ok: false as const, error: 'Validierungsfehler.' };

  const r = await withWorkflowsStaff(async (tx, { session, ctx }) => {
    const inst = await tx.workflowInstance.findUnique({ where: { id: parsed.data.instanceId } });
    if (!inst) throw new ActionError('Workflow nicht gefunden.');
    await assertClientAccessTx(tx, session, inst.clientId);
    if (inst.status !== 'CANCELLED')
      throw new ActionError('Nur abgebrochene Workflows lassen sich wiederherstellen.');

    const line = `[Wiederhergestellt ${amUndVon(session)}]`;
    // TOCTOU-Schutz: nur aus CANCELLED heraus wiederherstellen.
    const claim = await tx.workflowInstance.updateMany({
      where: { id: parsed.data.instanceId, status: 'CANCELLED' },
      data: {
        status: 'ACTIVE',
        completedAt: null,
        notes: inst.notes ? `${inst.notes}\n\n${line}` : line,
      },
    });
    if (claim.count === 0)
      throw new ActionError('Workflow-Status hat sich geändert — bitte Seite neu laden.');
    // Der Resume-Trigger kann bei inzwischen erledigten Schritten direkt
    // COMPLETED herstellen. Evidence beschreibt den tatsächlichen Endzustand.
    const after = await tx.workflowInstance.findUniqueOrThrow({
      where: { id: inst.id },
      select: { status: true, completedAt: true },
    });
    await audit(tx, ctx, {
      action: 'workflow.instance.restore',
      resourceType: 'workflow_instance',
      resourceId: inst.id,
      before: { status: 'CANCELLED' },
      after,
    });
    return { clientId: inst.clientId };
  });
  if (r.ok) {
    revalidateClientWorkflow(r.clientId);
    revalidatePath('/staff/workflows');
  }
  return r;
}

/**
 * Pausiert einen laufenden Workflow. Status → PAUSED. Optional bis zu einem
 * Datum — danach setzt der Worker-Job workflow-auto-resume ihn spätestens fünf
 * Minuten nach Erreichen des Termins fort (F-13).
 */
export async function pauseInstanceAction(input: {
  instanceId: string;
  reason: string;
  until: string | null;
}) {
  const parsed = z
    .object({
      instanceId: z.string().uuid(),
      reason: z.string().max(2000).optional().or(z.literal('')),
      until: WorkflowDatum.nullable(),
    })
    .safeParse(input);
  if (!parsed.success) return validierungsfehler(parsed.error);

  const r = await withWorkflowsStaff(async (tx, { session, ctx }) => {
    const inst = await tx.workflowInstance.findUnique({ where: { id: parsed.data.instanceId } });
    if (!inst) throw new ActionError('Workflow nicht gefunden.');
    await assertClientAccessTx(tx, session, inst.clientId);
    if (inst.status !== 'ACTIVE')
      throw new ActionError('Nur aktive Workflows können pausiert werden.');

    const reasonText = (parsed.data.reason ?? '').trim();
    const until = parsed.data.until;
    const tag = `[Pausiert ${amUndVon(session)}${until ? ` bis ${fmtDateMedium(new Date(until))}` : ''}]`;
    const reasonLine = reasonText ? `${tag} ${reasonText}` : tag;

    // TOCTOU-Schutz: nur aus ACTIVE heraus pausieren.
    const claim = await tx.workflowInstance.updateMany({
      where: { id: parsed.data.instanceId, status: 'ACTIVE' },
      data: {
        status: 'PAUSED',
        pausedUntil: until ? new Date(until) : null,
        notes: inst.notes ? `${inst.notes}\n\n${reasonLine}` : reasonLine,
      },
    });
    if (claim.count === 0)
      throw new ActionError('Workflow-Status hat sich geändert — bitte Seite neu laden.');
    await audit(tx, ctx, {
      action: 'workflow.instance.pause',
      resourceType: 'workflow_instance',
      resourceId: inst.id,
      after: { status: 'PAUSED', pausedUntil: until, reason: reasonText || null },
    });
    return { clientId: inst.clientId };
  });
  if (r.ok) {
    revalidateClientWorkflow(r.clientId);
    revalidatePath('/staff/workflows');
  }
  return r;
}

/**
 * Manuelles Fortsetzen einer pausierten Instanz (vor dem `pausedUntil`-Datum).
 */
export async function resumeInstanceAction(input: { instanceId: string }) {
  const parsed = z.object({ instanceId: z.string().uuid() }).safeParse(input);
  if (!parsed.success) return { ok: false as const, error: 'Validierungsfehler.' };

  const r = await withWorkflowsStaff(async (tx, { session, ctx }) => {
    const inst = await tx.workflowInstance.findUnique({ where: { id: parsed.data.instanceId } });
    if (!inst) throw new ActionError('Workflow nicht gefunden.');
    await assertClientAccessTx(tx, session, inst.clientId);
    if (inst.status !== 'PAUSED')
      throw new ActionError('Nur pausierte Workflows können fortgesetzt werden.');

    // TOCTOU-Schutz: nur aus PAUSED heraus fortsetzen.
    const claim = await tx.workflowInstance.updateMany({
      where: { id: parsed.data.instanceId, status: 'PAUSED' },
      data: { status: 'ACTIVE', pausedUntil: null },
    });
    if (claim.count === 0)
      throw new ActionError('Workflow-Status hat sich geändert — bitte Seite neu laden.');
    // Der Resume-Trigger kann bei inzwischen erledigten Schritten direkt
    // COMPLETED herstellen. Evidence beschreibt den tatsächlichen Endzustand.
    const after = await tx.workflowInstance.findUniqueOrThrow({
      where: { id: inst.id },
      select: { status: true, completedAt: true },
    });
    await audit(tx, ctx, {
      action: 'workflow.instance.resume',
      resourceType: 'workflow_instance',
      resourceId: inst.id,
      before: { status: 'PAUSED' },
      after,
    });
    return { clientId: inst.clientId };
  });
  if (r.ok) {
    revalidateClientWorkflow(r.clientId);
    revalidatePath('/staff/workflows');
  }
  return r;
}

/**
 * Hängt einen ad-hoc-Schritt an eine laufende Workflow-Instanz. Wird ans
 * Ende der Liste positioniert. Default kind=TASK; assigneeStaffId =
 * aktueller User.
 */
export async function addItemToInstanceAction(input: {
  instanceId: string;
  title: string;
  description?: string;
  dueDate?: string | null;
  kind?:
    'TASK' | 'DOCUMENT_UPLOAD' | 'CLIENT_REQUEST' | 'CLIENT_FORM' | 'CLIENT_EMAIL' | 'N8N_TRIGGER';
  config?: unknown;
  n8nEvent?: string | null;
  assigneeStaffId?: string | null;
}) {
  const parsed = z
    .object({
      instanceId: z.string().uuid(),
      title: z.string().min(1).max(200),
      description: z.string().max(1000).optional(),
      dueDate: WorkflowDatum.nullable().optional(),
      kind: z.enum(WORKFLOW_STEP_KINDS).default('TASK'),
      config: z.unknown().optional(),
      n8nEvent: WorkflowN8nEventSchema.nullable().optional(),
      assigneeStaffId: z.string().uuid().nullable().optional(),
    })
    .safeParse(input);
  if (!parsed.success) return validierungsfehler(parsed.error);

  const kind = parsed.data.kind ?? 'TASK';
  const configResult = parseStepConfig(kind, parsed.data.config);
  if (!configResult.ok) return { ok: false as const, error: `Kind ${kind}: ${configResult.error}` };

  const r = await withWorkflowsStaff(async (tx, { tenantId, staffId, session, ctx }) => {
    const inst = await tx.workflowInstance.findUnique({
      where: { id: parsed.data.instanceId },
      include: { items: { orderBy: { position: 'desc' }, take: 1, select: { position: true } } },
    });
    if (!inst) throw new ActionError('Workflow nicht gefunden.');
    await assertClientAccessTx(tx, session, inst.clientId);
    if (inst.status === 'COMPLETED' || inst.status === 'CANCELLED') {
      throw new ActionError('Workflow ist abgeschlossen oder abgebrochen.');
    }
    const assigneeStaffId =
      parsed.data.assigneeStaffId === undefined ? staffId : parsed.data.assigneeStaffId;
    if (assigneeStaffId) {
      await assertWorkflowStaffAccessTx(tx, tenantId, [assigneeStaffId], inst.clientId);
    }
    const nextPos = (inst.items[0]?.position ?? -1) + 1;
    const item = await tx.workflowItem.create({
      data: {
        instanceId: parsed.data.instanceId,
        position: nextPos,
        title: parsed.data.title,
        description: parsed.data.description ?? null,
        assigneeStaffId,
        dueDate: parsed.data.dueDate ? new Date(parsed.data.dueDate) : null,
        kind,
        config: configResult.value as object,
        n8nEvent: parsed.data.n8nEvent?.trim() || null,
      },
    });
    await audit(tx, ctx, {
      action: 'workflow.item.add',
      resourceType: 'workflow_item',
      resourceId: item.id,
      after: { instanceId: parsed.data.instanceId, title: parsed.data.title, kind, adHoc: true },
    });
    return { clientId: inst.clientId };
  });
  if (r.ok) revalidateClientWorkflow(r.clientId);
  return r;
}

/**
 * Schritt-Übergabe mit Kommentar: ändert assignee und legt automatisch
 * einen WorkflowItemComment an („Übergabe von X an Y: …"). So bleibt im
 * Verlauf nachvollziehbar, wer wann an wen übergeben hat.
 */
export async function handoverItemAction(input: {
  itemId: string;
  toStaffId: string;
  note: string;
}) {
  const parsed = z
    .object({
      itemId: z.string().uuid(),
      toStaffId: z.string().uuid(),
      note: z.string().max(2000).optional().or(z.literal('')),
    })
    .safeParse(input);
  if (!parsed.success) return { ok: false as const, error: 'Validierungsfehler.' };

  const r = await withWorkflowsStaff(async (tx, { tenantId, staffId, session, ctx }) => {
    const myName = session.user.name ?? 'Ich';
    const item = await tx.workflowItem.findUnique({
      where: { id: parsed.data.itemId },
      include: { instance: { select: { clientId: true } } },
    });
    if (!item) throw new ActionError('Schritt nicht gefunden.');
    await assertClientAccessTx(tx, session, item.instance.clientId);
    if (item.doneAt) throw new ActionError('Schritt ist bereits erledigt.');
    if (parsed.data.toStaffId === item.assigneeStaffId) {
      throw new ActionError('Empfänger ist bereits Bearbeiter.');
    }
    await assertWorkflowStaffAccessTx(
      tx,
      tenantId,
      [parsed.data.toStaffId],
      item.instance.clientId,
    );
    const toUser = await tx.staffUser.findUnique({
      where: { id: parsed.data.toStaffId },
      select: { fullName: true, active: true },
    });
    if (!toUser || !toUser.active) throw new ActionError('Empfänger nicht gefunden oder inaktiv.');

    await tx.workflowItem.update({
      where: { id: parsed.data.itemId },
      data: { assigneeStaffId: parsed.data.toStaffId },
    });
    const note = (parsed.data.note ?? '').trim();
    await tx.workflowItemComment.create({
      data: {
        itemId: parsed.data.itemId,
        authorStaffId: staffId,
        authorName: myName,
        body: note
          ? `📋 Übergabe an ${toUser.fullName}: ${note}`
          : `📋 Übergabe an ${toUser.fullName}`,
      },
    });
    await audit(tx, ctx, {
      action: 'workflow.item.handover',
      resourceType: 'workflow_item',
      resourceId: item.id,
      before: { assigneeStaffId: item.assigneeStaffId },
      after: { assigneeStaffId: parsed.data.toStaffId, note: note || null },
    });
    return { clientId: item.instance.clientId };
  });
  if (r.ok) revalidateClientWorkflow(r.clientId);
  return r;
}

/**
 * Kommentar zu einem Workflow-Item anlegen.
 */
export async function addItemCommentAction(input: { itemId: string; body: string }) {
  const parsed = z
    .object({
      itemId: z.string().uuid(),
      body: z.string().min(1).max(5000),
    })
    .safeParse(input);
  if (!parsed.success) return { ok: false as const, error: 'Validierungsfehler.' };

  const r = await withWorkflowsStaff(async (tx, { staffId, session, ctx }) => {
    const authorName = session.user.name ?? 'Mitarbeiter';
    const item = await tx.workflowItem.findUnique({
      where: { id: parsed.data.itemId },
      select: { id: true, instance: { select: { clientId: true } } },
    });
    if (!item) throw new ActionError('Schritt nicht gefunden.');
    await assertClientAccessTx(tx, session, item.instance.clientId);
    const commentBody = parsed.data.body.trim();
    const comment = await tx.workflowItemComment.create({
      data: {
        itemId: parsed.data.itemId,
        authorStaffId: staffId,
        authorName,
        body: commentBody,
      },
    });
    // V-3: Audit-Eintrag für Kommentar — Symmetrie zu allen anderen
    // state-changing Workflow-Actions (workflow.template.update,
    // workflow.item.add, workflow.item.execute …). Body-Länge statt -Inhalt,
    // damit Mandantengeheimnisse aus Kommentartexten nicht ins Audit-Log
    // bleeden (Audit-Pflicht ist „wer wann was dokumentiert hat", nicht
    // „was genau geschrieben wurde").
    await audit(tx, ctx, {
      action: 'workflow.item.comment',
      resourceType: 'workflow_item',
      resourceId: parsed.data.itemId,
      after: { commentId: comment.id, length: commentBody.length },
    });
    return { clientId: item.instance.clientId };
  });
  if (r.ok) revalidateClientWorkflow(r.clientId);
  return r;
}

/**
 * Endgültiges Löschen einer abgebrochenen Workflow-Instanz (Stufe 2).
 *
 * Nur erlaubt, wenn die Instanz bereits den Status `CANCELLED` hat — also
 * vorher über `cancelInstanceAction` „in den Papierkorb" gewandert ist. So
 * kann nichts versehentlich verschwinden. Cascade löscht alle Items.
 *
 * Trotz Lösch-Aktion bleibt der Audit-Trail erhalten (audit_log ist
 * insert-only). Per Workflow-Item erzeugte Anforderungen und
 * Form-Submissions werden NICHT gelöscht — deren workflow_item_id wird per
 * onDelete SetNull genullt.
 */
export async function deleteCancelledInstanceAction(input: { instanceId: string }) {
  const parsed = z.object({ instanceId: z.string().uuid() }).safeParse(input);
  if (!parsed.success) return { ok: false as const, error: 'Validierungsfehler.' };

  const r = await withWorkflowsStaff(async (tx, { session, ctx }) => {
    const inst = await tx.workflowInstance.findUnique({
      where: { id: parsed.data.instanceId },
    });
    if (!inst) throw new ActionError('Workflow nicht gefunden.');
    await assertClientAccessTx(tx, session, inst.clientId);
    if (inst.status !== 'CANCELLED') {
      throw new ActionError('Nur abgebrochene Workflows können endgültig gelöscht werden.');
    }

    // TOCTOU-Schutz: nur löschen, solange noch CANCELLED. Race gegen restore
    // (CANCELLED → ACTIVE) darf keine wieder aktive Instanz endgültig löschen.
    const del = await tx.workflowInstance.deleteMany({
      where: { id: parsed.data.instanceId, status: 'CANCELLED' },
    });
    if (del.count === 0) {
      throw new ActionError('Workflow-Status hat sich geändert — bitte Seite neu laden.');
    }

    await audit(tx, ctx, {
      action: 'workflow.instance.delete',
      resourceType: 'workflow_instance',
      resourceId: inst.id,
      before: { name: inst.name, status: inst.status, notes: inst.notes },
    });
    return { clientId: inst.clientId };
  });
  if (r.ok) {
    revalidateClientWorkflow(r.clientId);
    revalidatePath('/staff/workflows');
  }
  return r;
}

/**
 * Stößt einen Workflow-Schritt an — je nach `kind`:
 *   - TASK: sofort als done markieren (Äquivalent zum Häkchen).
 *   - CLIENT_REQUEST / CLIENT_FORM: erzeugt Folge-Artefakt samt Mail an den
 *     Mandanten; Item wartet, bis er antwortet bzw. das Formular abschickt.
 *   - CLIENT_EMAIL: Mail raus, Item done. `resendUncertain` bestätigt den
 *     erneuten Versand an Adressen mit unklarem Ausgang.
 *   - N8N_TRIGGER: nur Webhook, Item done.
 *   - DOCUMENT_UPLOAD: markiert nur als „angestoßen"; die eigentliche
 *     Erledigung passiert über den Upload-Flow.
 */
export async function executeItemAction(input: {
  id: string;
  resendUncertain?: boolean;
}): Promise<ActionResult & ExecuteResult> {
  return staffAction({
    guard: { module: 'workflows' },
    run: async (g) => {
      const parsed = z
        .object({ id: z.string().uuid(), resendUncertain: z.boolean().optional() })
        .safeParse(input);
      if (!parsed.success) return { ok: false, error: 'Validierungsfehler.' };

      // Vertraulich-/RESTRICTED-Ventil: executeWorkflowStep prüft den Mandanten-
      // Zugriff selbst NICHT — daher hier vor der Delegation über die Instanz des
      // Items den Zugriff sicherstellen.
      const clientId = await withTenantContext(g.ctx, async (tx) => {
        const item = await tx.workflowItem.findUnique({
          where: { id: parsed.data.id },
          select: { instance: { select: { clientId: true } } },
        });
        if (!item) throw new ActionError('Schritt nicht gefunden.');
        await assertClientAccessTx(tx, g.session, item.instance.clientId);
        return item.instance.clientId;
      });

      const result = await executeWorkflowStep({
        tenantId: g.tenantId,
        staffId: g.staffId,
        itemId: parsed.data.id,
        resendUncertain: parsed.data.resendUncertain,
      });

      revalidateClientWorkflow(clientId);
      return result;
    },
  });
}
