// =============================================================================
// Prompt-Vorlagen für Recherche-Aufträge (kanzleiweit, tenant-scoped, RLS).
//
// Der Berater wählt im Composer eine Vorlage (füllt das Prompt-Feld) und kann
// eigene anlegen — geteilt über die ganze Kanzlei. createdById = der anlegende
// Mitarbeiter (reine ID, kein FK). Löschen darf er nur die eigene; jede andere,
// auch eine ohne vermerkten Ersteller, löschen Admin und Partner.
// =============================================================================

import { withTenantContext, type TenantContext } from '@taxtronik/db';
import { audit } from '@/server/actions/audit';
import { ForbiddenError } from '@/server/actions/action-error';

export interface PromptTemplateDTO {
  id: string;
  title: string;
  body: string;
  /** Ob die lesende Person die Vorlage löschen darf. */
  canDelete: boolean;
}

/** Wer handelt: der Kontext und ob die Person Admin oder Partner ist. */
export interface PromptTemplateActor {
  ctx: TenantContext;
  isAdmin: boolean;
}

function mayDelete({ ctx, isAdmin }: PromptTemplateActor, createdById: string | null): boolean {
  return isAdmin || (createdById !== null && createdById === ctx.actorId);
}

export async function listPromptTemplates(
  actor: PromptTemplateActor,
): Promise<PromptTemplateDTO[]> {
  const vorlagen = await withTenantContext(actor.ctx, (tx) =>
    tx.riskPromptTemplate.findMany({
      orderBy: { title: 'asc' },
      select: { id: true, title: true, body: true, createdById: true },
    }),
  );
  return vorlagen.map(({ createdById, ...vorlage }) => ({
    ...vorlage,
    canDelete: mayDelete(actor, createdById),
  }));
}

export async function createPromptTemplate(
  ctx: TenantContext,
  input: { title: string; body: string },
): Promise<PromptTemplateDTO> {
  return withTenantContext(ctx, async (tx) => {
    const vorlage = await tx.riskPromptTemplate.create({
      data: {
        tenantId: ctx.tenantId,
        title: input.title,
        body: input.body,
        createdById: ctx.actorId ?? null,
      },
      select: { id: true, title: true, body: true },
    });
    await audit(tx, ctx, {
      action: 'risk.prompt_template.created',
      resourceType: 'risk_prompt_template',
      resourceId: vorlage.id,
      after: { title: vorlage.title },
    });
    return { ...vorlage, canDelete: true };
  });
}

/** Löscht eine Vorlage; ohne Treffer geschieht nichts. */
export async function deletePromptTemplate(actor: PromptTemplateActor, id: string): Promise<void> {
  const { ctx } = actor;
  await withTenantContext(ctx, async (tx) => {
    const vorlage = await tx.riskPromptTemplate.findFirst({
      where: { id, tenantId: ctx.tenantId },
      select: { createdById: true },
    });
    if (!vorlage) return;
    if (!mayDelete(actor, vorlage.createdById)) {
      throw new ForbiddenError(
        'Diese Vorlage hat jemand anderes angelegt. Löschen können sie nur Admin oder Partner.',
      );
    }
    const { count } = await tx.riskPromptTemplate.deleteMany({
      where: { id, tenantId: ctx.tenantId },
    });
    if (count === 0) return;
    await audit(tx, ctx, {
      action: 'risk.prompt_template.deleted',
      resourceType: 'risk_prompt_template',
      resourceId: id,
    });
  });
}
