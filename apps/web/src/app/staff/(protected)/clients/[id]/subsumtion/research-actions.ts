'use server';

import { z } from 'zod';
import { revalidatePath } from 'next/cache';
import { ActionError, toActionError } from '@/server/auth/rbac';
import { parseActionInput } from '@/server/actions/form-data';
import {
  previewResearch,
  sendResearchToN8n,
  assignResultToMarkingTx,
  listPromptTemplates,
  createPromptTemplate,
  deletePromptTemplate,
  saveResearchResultToShelf,
  setResearchResultArchived,
  setResearchResultVerworfenTx,
  deleteResearchResult,
  type ResearchPreview,
  type PromptTemplateDTO,
} from '@/server/risk';
import {
  guard,
  guardWrite,
  guardResultWrite,
  guardResearch,
  type OkActionResult,
  guardResultReview,
} from './_guards';
import { SUBSUMTION_TEXT_LIMITS as LIMITS } from '@/lib/text-limits';
// Aufgeteilt aus actions.ts (1272 Zeilen) — Guards in ./_guards.ts.

// --- Rechercheauftrag an n8n (anonymisiert) ---------------------------------

const ResearchSchema = z
  .object({
    clientId: z.string().uuid(),
    analysisId: z.string().uuid(),
    // Titel der Recherche — leer = auto "Recherche vom [Datum], [Uhrzeit]".
    title: z.string().max(LIMITS.title).nullable().optional(),
    // markingId optional: gesetzt = Recherche zu einer Markierung; null = allgemeine Frage.
    markingId: z.string().uuid().nullable().optional(),
    // Eigener Recherche-Sachverhalt / Auszug / ganzer Sachverhalt.
    sachverhalt: z.enum(['custom', 'excerpt', 'full']),
    snippets: z.array(z.string().max(LIMITS.snippet)).max(20).optional(),
    prompt: z.string().max(LIMITS.prompt).nullable().optional(),
  })
  .superRefine((input, ctx) => {
    if (
      input.sachverhalt === 'custom' &&
      !(input.snippets ?? []).some((snippet) => snippet.trim().length > 0)
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['snippets'],
        message: 'Bitte einen Sachverhalt für diese Recherche eingeben.',
      });
    }
  });

/** Baut + anonymisiert den Auftrag und gibt die Vorschau zurück (kein Senden). */
export async function previewResearchAction(
  input: z.infer<typeof ResearchSchema>,
): Promise<OkActionResult<ResearchPreview>> {
  try {
    const checked = parseActionInput(ResearchSchema, input);
    if (!checked.ok) return checked;
    const parsed = checked.data;
    const { ctx, scope } = await guardResearch(parsed);
    const preview = await previewResearch(ctx, parsed, scope);
    return { ok: true, ...preview };
  } catch (e) {
    return toActionError(e);
  }
}

// --- Prompt-Vorlagen (kanzleiweit) ------------------------------------------

/** Listet die kanzleiweiten Prompt-Vorlagen (für den Composer-Auswahl). */
export async function listPromptTemplatesAction(input: {
  clientId: string;
}): Promise<OkActionResult<{ templates: PromptTemplateDTO[] }>> {
  try {
    const templates = await listPromptTemplates(await guard(input.clientId));
    return { ok: true, templates };
  } catch (e) {
    return toActionError(e);
  }
}

const CreatePromptTemplateSchema = z.object({
  clientId: z.string().uuid(),
  title: z.string().min(1, 'Bitte einen Titel angeben.').max(LIMITS.templateTitle),
  body: z.string().min(1, 'Bitte einen Prompt-Text angeben.').max(LIMITS.prompt),
});

/** Legt eine neue kanzleiweite Prompt-Vorlage an. */
export async function createPromptTemplateAction(
  input: z.infer<typeof CreatePromptTemplateSchema>,
): Promise<OkActionResult<{ template: PromptTemplateDTO }>> {
  try {
    const checked = parseActionInput(CreatePromptTemplateSchema, input);
    if (!checked.ok) return checked;
    const parsed = checked.data;
    const { ctx } = await guardWrite(parsed.clientId);
    const template = await createPromptTemplate(ctx, {
      title: parsed.title.trim(),
      body: parsed.body.trim(),
    });
    return { ok: true, template };
  } catch (e) {
    return toActionError(e);
  }
}

// `id` landet in deleteMany: ohne Laufzeitprüfung wäre ein Objekt wie
// `{ not: '' }` ein Prisma-Operator und träfe jede Vorlage der Kanzlei.
const DeletePromptTemplateSchema = z.object({
  clientId: z.string().uuid(),
  id: z.string().uuid(),
});

/**
 * Löscht eine Prompt-Vorlage: die eigene, als Admin oder Partner jede. Der Mandant
 * öffnet nur den Dialog; ein Schreibrecht an ihm sagt über die Vorlage nichts aus.
 */
export async function deletePromptTemplateAction(
  input: z.infer<typeof DeletePromptTemplateSchema>,
): Promise<OkActionResult> {
  try {
    const checked = parseActionInput(DeletePromptTemplateSchema, input);
    if (!checked.ok) return checked;
    await deletePromptTemplate(await guard(checked.data.clientId), checked.data.id);
    return { ok: true };
  } catch (e) {
    return toActionError(e);
  }
}

const SendResearchSchema = ResearchSchema.safeExtend({
  finalText: z.string().min(1).max(LIMITS.finalText),
  finalPrompt: z.string().max(LIMITS.prompt).nullable(),
  finalRechtsfrage: z
    .string()
    .trim()
    .min(1, 'Bitte eine Rechtsfrage angeben.')
    .max(LIMITS.finalField),
  finalNormAnker: z.array(z.string().max(LIMITS.finalField)).max(200),
  finalGovernanceTyp: z.string().max(LIMITS.finalField).nullable(),
});

/** Sendet den (geprüften) anonymisierten Auftrag an n8n. */
export async function sendResearchAction(
  input: z.infer<typeof SendResearchSchema>,
): Promise<OkActionResult<{ requestId: string; eventId: string; deliveryStatus: 'PENDING' }>> {
  try {
    const checked = parseActionInput(SendResearchSchema, input);
    if (!checked.ok) return checked;
    const parsed = checked.data;
    const { ctx, clientId, scope } = await guardResearch(parsed);
    const res = await sendResearchToN8n(ctx, parsed, scope);
    revalidatePath(`/staff/clients/${clientId}/subsumtion/${parsed.analysisId}`);
    if (res.delivery.status !== 'PENDING' || !res.delivery.eventId) {
      const message =
        res.delivery.status === 'UNROUTED'
          ? 'Kein aktiver n8n-Workflow ist dem Recherche-Event zugeordnet. Bitte das n8n-Setup prüfen.'
          : res.delivery.status === 'SKIPPED'
            ? `Die n8n-Zustellung ist nicht möglich: ${res.delivery.error ?? 'Integration deaktiviert oder unvollständig konfiguriert.'}`
            : 'Der Rechercheauftrag wurde gespeichert, konnte aber nicht zur n8n-Zustellung eingeplant werden.';
      throw new ActionError(message);
    }
    return {
      ok: true,
      requestId: res.requestId,
      eventId: res.delivery.eventId,
      deliveryStatus: res.delivery.status,
    };
  } catch (e) {
    return toActionError(e);
  }
}

/**
 * Ergebnis als geprüft-und-unbrauchbar kennzeichnen.
 *
 * Gegenstück zu `assignResultAction`: Beides sind Prüfentscheidungen. Wer an
 * einer Markierung recherchieren darf, darf das Ergebnis auch verwerfen —
 * `markingId` ist deshalb Pflicht und bindet die Entscheidung an genau die
 * Markierung, zu der das Ergebnis gehört.
 */
export async function setResultVerworfenAction(input: {
  clientId: string;
  analysisId: string;
  resultId: string;
  markingId: string;
}): Promise<OkActionResult> {
  try {
    // Komplette Pruefkette (Zugriff, Recherche-Recht, Ergebnis-Bindung,
    // Ziel-Analyse) in EINER Guard-Tx — siehe guardResultReview.
    const target = await guardResultReview(
      input.resultId,
      input.markingId,
      'verwerfen',
      setResearchResultVerworfenTx,
    );
    revalidatePath(`/staff/clients/${target.clientId}/subsumtion/${target.analysisId}`);
    return { ok: true };
  } catch (e) {
    return toActionError(e);
  }
}

export async function assignResultAction(input: {
  clientId: string;
  analysisId: string;
  resultId: string;
  markingId: string;
}): Promise<OkActionResult> {
  try {
    // Ergebnis der eigenen zugewiesenen Markierung zuordnen darf auch die
    // recherchierende Person; fremde Markierungen nur die volle Stufe.
    // Pruefkette inkl. Ergebnis-Bindung + Ziel-Analyse in EINER Guard-Tx.
    const target = await guardResultReview(
      input.resultId,
      input.markingId,
      'uebernehmen',
      assignResultToMarkingTx,
    );
    revalidatePath(`/staff/clients/${target.clientId}/subsumtion/${target.analysisId}`);
    return { ok: true };
  } catch (e) {
    return toActionError(e);
  }
}

export async function archiveResultAction(input: {
  resultId: string;
  archived: boolean;
}): Promise<OkActionResult> {
  try {
    const target = await guardResultWrite(input.resultId);
    await setResearchResultArchived(target.ctx, target, input.archived);
    revalidatePath(`/staff/clients/${target.clientId}/subsumtion/${target.analysisId}`);
    return { ok: true };
  } catch (e) {
    return toActionError(e);
  }
}

export async function deleteResultAction(input: { resultId: string }): Promise<OkActionResult> {
  try {
    const target = await guardResultWrite(input.resultId);
    await deleteResearchResult(target.ctx, target);
    revalidatePath(`/staff/clients/${target.clientId}/subsumtion/${target.analysisId}`);
    return { ok: true };
  } catch (e) {
    return toActionError(e);
  }
}

/**
 * Legt ein Rechercheergebnis als Markdown-Dokument im Aktenregal des
 * Sachverhalts ab (Ein-Klick-Ablage). Die Bytes sind app-generiert
 * (kein Nutzer-Upload) → skipScan; Schutzstufe NONE, Klassifikation GENERAL.
 */
export async function saveResultToShelfAction(input: {
  resultId: string;
}): Promise<OkActionResult<{ documentId: string | null; alreadySaved: boolean }>> {
  try {
    const target = await guardResultWrite(input.resultId);
    const saved = await saveResearchResultToShelf(target.ctx, target);

    revalidatePath(`/staff/clients/${target.clientId}/subsumtion/${target.analysisId}`);
    return { ok: true, ...saved };
  } catch (e) {
    return toActionError(e);
  }
}
