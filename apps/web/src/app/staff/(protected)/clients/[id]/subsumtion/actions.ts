'use server';

import { z } from 'zod';
import { revalidatePath } from 'next/cache';
import { headers } from 'next/headers';
import { ActionError, ForbiddenError, toActionError } from '@/server/auth/rbac';
import { requireStaffSession } from '@/server/auth/staff-gate';
import { parseActionInput } from '@/server/actions/form-data';
import { withTenantContext } from '@taxtronik/db';
import { documentVersionMime } from '@taxtronik/db/document-version-mime';
import { lockRiskAnalysisTx, requireWritableRiskAnalysisTx } from '@taxtronik/db/risk-analysis';
import { fetchVerifiedObjectBytes } from '@taxtronik/storage';
import { documentVersionReadiness } from '@/server/documents/delivery-readiness';
import { readUploadFile } from '@/server/documents/upload-file';
import { getClientIp } from '@/server/rate-limit';
import {
  runDeterministicAnalysis,
  updateMarking,
  addManualMarking,
  deleteMarking,
  delegateMarking,
  extractText,
  UnsupportedDocumentTypeError,
  archiveAnalysis,
  reformatSourceDoc,
  reanalyzeAnalysis,
  getLlmStatus,
  type RiskStatus,
  type LlmStatusDTO,
} from '@/server/risk';
import { enqueueRiskAnalyseLlm, getRiskAnalyseJobState } from '@/server/jobs/risk-analyse-queue';
import { jsonDocToText } from './doc-text';
import { PENDING_JOB_STATES } from '@/lib/job-states';
import { canStartLlm, llmCapabilityError } from '@/lib/risk-llm';
import { readModules } from '@/server/settings/modules';
import {
  guard,
  guardWrite,
  guardAnalysisWrite,
  guardMarkingWrite,
  requireEngine,
  type OkActionResult,
  guardAnalysisVertraulich,
} from './_guards';
import { audit } from '@/server/actions/audit';
import { log } from '@/server/logger';
import { storageReadError } from '@/server/storage/storage-failure';
import { SUBSUMTION_TEXT_LIMITS as LIMITS } from '@/lib/text-limits';
// Aufgeteilt aus actions.ts (1272 Zeilen) — Guards in ./_guards.ts.

const AnalyzeSchema = z.object({
  clientId: z.string().uuid(),
  text: z.string().min(1, 'Bitte einen Sachverhalt eingeben.').max(LIMITS.sourceText),
  title: z.string().max(LIMITS.title).optional(),
  // Formatierter Sachverhalt (Tiptap/ProseMirror-JSON) — optional; wird als
  // sourceDoc gespeichert. text ist die daraus abgeleitete Plaintext-Serialisierung.
  doc: z.unknown().optional(),
});

export async function analyzeAction(
  input: z.infer<typeof AnalyzeSchema>,
): Promise<OkActionResult<{ analysisId: string; markingCount: number }>> {
  try {
    const checked = parseActionInput(AnalyzeSchema, input);
    if (!checked.ok) return checked;
    const parsed = checked.data;
    const { ctx, staffId } = await guardWrite(parsed.clientId);
    requireEngine();
    const res = await runDeterministicAnalysis(ctx, {
      text: parsed.text,
      title: parsed.title?.trim() || null,
      clientId: parsed.clientId,
      staffId,
      sourceDoc: parsed.doc,
    });
    revalidatePath(`/staff/clients/${parsed.clientId}/subsumtion`);
    return { ok: true, analysisId: res.analysisId, markingCount: res.markingCount };
  } catch (e) {
    return toActionError(e);
  }
}

const UpdateAnalysisSchema = z.object({
  clientId: z.string().uuid(),
  analysisId: z.string().uuid(),
  title: z.string().max(LIMITS.title).nullable(),
});

/** Ändert den Titel/die Bezeichnung einer Subsumtion (auch im Review-Modus). */
export async function updateAnalysisAction(
  input: z.infer<typeof UpdateAnalysisSchema>,
): Promise<OkActionResult<{ title: string | null }>> {
  try {
    const checked = parseActionInput(UpdateAnalysisSchema, input);
    if (!checked.ok) return checked;
    const parsed = checked.data;
    const { ctx, clientId } = await guardAnalysisWrite(parsed.analysisId);
    const title = parsed.title?.trim() || null;
    await withTenantContext(ctx, async (tx) => {
      await requireWritableRiskAnalysisTx(tx, ctx.tenantId, parsed.analysisId);
      await tx.riskAnalysis.update({ where: { id: parsed.analysisId }, data: { title } });
    });
    revalidatePath(`/staff/clients/${clientId}/subsumtion/${parsed.analysisId}`);
    revalidatePath(`/staff/clients/${clientId}/subsumtion`);
    return { ok: true, title };
  } catch (e) {
    return toActionError(e);
  }
}

const ReformatSchema = z.object({
  clientId: z.string().uuid(),
  analysisId: z.string().uuid(),
  // Formatierter Sachverhalt (Tiptap/ProseMirror-JSON).
  doc: z.unknown(),
  expectedRevision: z.string().optional(),
});

/** Speichert die Formatierung des Sachverhalts (sourceDoc), OHNE den
 *  analysierten Text zu ändern. Nur-Format-Edits halten die Markierungen
 *  verankert; eine inhaltliche Textänderung wird abgelehnt (Offsets). Hat eine
 *  andere Person die Formatierung inzwischen geändert, bleibt ihr Stand. */
export async function reformatAnalysisAction(
  input: z.infer<typeof ReformatSchema>,
): Promise<OkActionResult<{ revision: string }>> {
  try {
    const checked = parseActionInput(ReformatSchema, input);
    if (!checked.ok) return checked;
    const parsed = checked.data;
    const { ctx, staffId, clientId } = await guardAnalysisWrite(parsed.analysisId);
    // Plaintext über DIESELBE Serialisierung wie beim Anlegen/Review berechnen,
    // damit der Vergleich gegen den gespeicherten sourceText deckungsgleich ist.
    const newText = jsonDocToText(parsed.doc);
    const res = await reformatSourceDoc(ctx, {
      analysisId: parsed.analysisId,
      doc: parsed.doc,
      expectedRevision: parsed.expectedRevision,
      newText,
      actorId: staffId,
    });
    if (res.changed === 'text') {
      return {
        ok: false,
        error:
          'Der Textinhalt wurde geändert — in diesem Modus sind nur Formatierungen erlaubt. Für inhaltliche Änderungen bitte eine neue Analyse anlegen.',
      };
    }
    revalidatePath(`/staff/clients/${clientId}/subsumtion/${parsed.analysisId}`);
    return { ok: true, revision: res.revision };
  } catch (e) {
    return toActionError(e);
  }
}

/** Archiviert eine Subsumtion revisionssicher (GoBD-Snapshot, schreibgeschützt). */
export async function archiveAnalysisAction(input: {
  clientId: string;
  analysisId: string;
}): Promise<OkActionResult<{ archiveKey: string }>> {
  try {
    // guardAnalysisWrite wirft, wenn bereits archiviert → kein Re-Archivieren.
    const { ctx, clientId } = await guardAnalysisWrite(input.analysisId);
    const res = await archiveAnalysis(ctx, input.analysisId);
    revalidatePath(`/staff/clients/${clientId}/subsumtion/${input.analysisId}`);
    revalidatePath(`/staff/clients/${clientId}/subsumtion`);
    return { ok: true, archiveKey: res.key };
  } catch (e) {
    return toActionError(e);
  }
}

/**
 * Kennzeichnet eine Subsumtion als vertraulich — oder hebt das auf.
 *
 * Folge: Wer keine Schreibrechte am Mandanten hat und nur eine einzelne
 * Markierung zur Recherche zugewiesen bekam, sieht ab dann ausschliesslich
 * diese Textstelle statt des ganzen Sachverhalts (siehe `redactSachverhalt`).
 * Für alle anderen gibt es die Analyse nicht; ihre Dokumente sperrt die Datenbank.
 *
 * Bewusst NICHT ueber `guardAnalysisWrite`: das lehnt archivierte Analysen ab.
 * Vertraulichkeit ist aber eine Zugriffs-, keine Inhaltsentscheidung — sie
 * muss auch nachtraeglich noch setzbar sein, ohne den Snapshot zu beruehren.
 * Daher der eigene Guard `guardAnalysisVertraulich` (eine Tx, ohne Archiv-Sperre).
 */
export async function setAnalysisVertraulichAction(input: {
  analysisId: string;
  vertraulich: boolean;
}): Promise<OkActionResult> {
  try {
    const { ctx, clientId } = await guardAnalysisVertraulich(input.analysisId);

    await withTenantContext(ctx, async (tx) => {
      const current = await lockRiskAnalysisTx(tx, ctx.tenantId, input.analysisId);
      if (!current) throw new ActionError('Analyse nicht gefunden.');
      if (current.vertraulich !== input.vertraulich) {
        await tx.riskAnalysis.update({
          where: { id: input.analysisId },
          data: { vertraulich: input.vertraulich },
        });
        // Wiedervorlagen lesen alle mit Mandantenzugriff: Begriff, Zitat und Titel
        // aus früheren Aufträgen und Stichproben entfallen mit der Kennzeichnung.
        const neutralisiert = input.vertraulich
          ? await tx.$queryRaw<Array<{ anzahl: number }>>`
              SELECT app.neutralize_confidential_risk_reminders(
                ${ctx.tenantId}::uuid, ${input.analysisId}::uuid
              ) AS anzahl
            `
          : [];
        await audit(tx, ctx, {
          action: input.vertraulich
            ? 'subsumtion.vertraulich.gesetzt'
            : 'subsumtion.vertraulich.aufgehoben',
          resourceType: 'risk_analysis',
          resourceId: input.analysisId,
          before: { vertraulich: current.vertraulich },
          after: {
            vertraulich: input.vertraulich,
            clientId,
            ...(neutralisiert[0] && {
              neutralisierteWiedervorlagen: neutralisiert[0].anzahl,
            }),
          },
        });
      }
    });

    revalidatePath(`/staff/clients/${clientId}/subsumtion/${input.analysisId}`);
    return { ok: true };
  } catch (e) {
    return toActionError(e);
  }
}

/** Liest den LLM-Status (Schicht 2) für die Anzeige im Workspace (verfügbar/lädt
 *  + Queue) UND — falls analysisId gesetzt — ob die LLM-Phase fertig ist
 *  (`enrichedAt`). Der Engine-Status ist best-effort (Fehler ⇒ null), damit die
 *  Fertig-Erkennung (reiner DB-Read) auch bei wackliger Engine funktioniert. */
// `analysisId` landet in findFirst: ohne Laufzeitprüfung wäre ein Objekt wie
// `{ not: '' }` ein Prisma-Operator statt einer Kennung.
const LlmStatusSchema = z.object({
  clientId: z.string().uuid(),
  analysisId: z.string().uuid().optional(),
});

export async function llmStatusAction(rawInput: z.infer<typeof LlmStatusSchema>): Promise<
  OkActionResult<{
    status: LlmStatusDTO | null;
    enrichedAt: string | null;
    jobRunning: boolean;
    jobState: string | null;
    workerAvailable: boolean | null;
    jobFailed: boolean;
    jobError: string | null;
  }>
> {
  try {
    const checked = parseActionInput(LlmStatusSchema, rawInput);
    if (!checked.ok) return checked;
    const input = checked.data;
    const { ctx } = await guard(input.clientId);
    let status: LlmStatusDTO | null = null;
    try {
      status = await getLlmStatus();
    } catch (error) {
      // Statusabfrage im Polling: debug statt warn, sonst je Takt eine Zeile.
      log.debug(
        { component: 'subsumtion', err: error instanceof Error ? error.message : String(error) },
        'subsumtion: KI-Status nicht lesbar',
      );
      status = null;
    }
    let enrichedAt: string | null = null;
    let jobRunning = false;
    let jobState: string | null = null;
    let workerAvailable: boolean | null = null;
    let jobFailed = false;
    let jobError: string | null = null;
    if (input.analysisId) {
      const a = await withTenantContext(ctx, (tx) =>
        tx.riskAnalysis.findFirst({
          where: { id: input.analysisId, clientId: input.clientId },
          select: { llmEnrichedAt: true },
        }),
      );
      enrichedAt = a?.llmEnrichedAt ? a.llmEnrichedAt.toISOString() : null;
      // BullMQ-Jobzustand abfragen: `jobRunning` lässt die UI „läuft …" zeigen +
      // den Trigger sperren — auch nach einem Page-Reload (Client-State ist dann
      // weg, der Job-Zustand aber serverseitig bekannt). `failed` beendet „lädt"
      // und bietet Retry an. Best-effort (Queue down ⇒ kein Signal).
      if (a) {
        try {
          const jobInfo = await getRiskAnalyseJobState(input.analysisId);
          if (jobInfo) {
            workerAvailable = jobInfo.workers > 0;
          }
          if (jobInfo?.state === 'failed') {
            jobFailed = true;
            jobError = jobInfo.failedReason;
          } else if (jobInfo && PENDING_JOB_STATES.has(jobInfo.state)) {
            jobRunning = true;
            jobState = jobInfo.state;
          }
        } catch (error) {
          // Queue nicht erreichbar → kein Signal, normaler Poll-Lauf (debug, s. o.).
          log.debug(
            {
              component: 'subsumtion',
              err: error instanceof Error ? error.message : String(error),
            },
            'subsumtion: Job-Status der KI-Vertiefung nicht lesbar',
          );
        }
      }
    }
    return {
      ok: true,
      status,
      enrichedAt,
      jobRunning,
      jobState,
      workerAvailable,
      jobFailed,
      jobError,
    };
  } catch (e) {
    return toActionError(e);
  }
}

/** Lässt die Engine erneut (deterministisch) laufen und ergänzt NUR neue
 *  Markierungen (zusammenführend, nicht-destruktiv — Bewertungen bleiben); stößt
 *  anschließend die KI-Phase (mitLLM) async im Worker an. */
export async function reanalyzeAction(input: {
  clientId: string;
  analysisId: string;
}): Promise<OkActionResult<{ added: number; total: number; llmQueued: boolean }>> {
  try {
    const { ctx, clientId, staffId } = await guardAnalysisWrite(input.analysisId);
    requireEngine();
    const res = await reanalyzeAnalysis(ctx, input.analysisId);
    // KI-Phase ebenfalls anstoßen (async). sourceText aus der gespeicherten
    // Analyse (NICHT vom Client) — Offsets müssen passen.
    let llmQueued = false;
    try {
      const status = await getLlmStatus();
      if (canStartLlm(status)) {
        const analysis = await withTenantContext(ctx, (tx) =>
          tx.riskAnalysis.findUnique({
            where: { id: input.analysisId },
            select: { sourceText: true },
          }),
        );
        if (analysis) {
          await enqueueRiskAnalyseLlm({
            tenantId: ctx.tenantId,
            analysisId: input.analysisId,
            sourceText: analysis.sourceText,
            staffId,
          });
          llmQueued = true;
        }
      }
    } catch (error) {
      // Die deterministische Neuanalyse bleibt erfolgreich, wenn Schicht 2 fehlt.
      // F-05: dass die KI-Vertiefung nicht eingereiht wurde, steht im Log.
      log.warn(
        {
          component: 'subsumtion',
          analysisId: input.analysisId,
          err: error instanceof Error ? error.message : String(error),
        },
        'subsumtion: KI-Vertiefung nach Neuanalyse nicht eingereiht',
      );
    }
    revalidatePath(`/staff/clients/${clientId}/subsumtion/${input.analysisId}`);
    return { ok: true, added: res.added, total: res.total, llmQueued };
  } catch (e) {
    return toActionError(e);
  }
}

export async function requestLlmAction(input: {
  clientId: string;
  analysisId: string;
}): Promise<OkActionResult> {
  try {
    const { ctx, staffId } = await guardAnalysisWrite(input.analysisId);
    requireEngine();
    const status = await getLlmStatus();
    if (!canStartLlm(status)) return { ok: false, error: llmCapabilityError(status) };
    // sourceText NICHT vom Client übernehmen — aus der gespeicherten Analyse
    // laden (Offsets der LLM-Markierungen müssen zum gespeicherten Text passen;
    // Determinismus/Audit; keine Manipulation des analysierten Texts).
    const analysis = await withTenantContext(ctx, (tx) =>
      tx.riskAnalysis.findUnique({ where: { id: input.analysisId }, select: { sourceText: true } }),
    );
    if (!analysis) return { ok: false, error: 'Analyse nicht gefunden.' };
    await enqueueRiskAnalyseLlm({
      tenantId: ctx.tenantId,
      analysisId: input.analysisId,
      sourceText: analysis.sourceText,
      staffId,
    });
    return { ok: true };
  } catch (e) {
    return toActionError(e);
  }
}

const ManualMarkingSchema = z.object({
  clientId: z.string().uuid(),
  analysisId: z.string().uuid(),
  start: z.number().int().nonnegative(),
  end: z.number().int().nonnegative(),
  // matchedText wird serverseitig aus dem Sachverhalt abgeleitet (Audit-Treue) —
  // NICHT vom Client übernommen.
  begriff: z.string().min(1).max(LIMITS.begriff),
  // Strikt Hex (#rrggbb) — die UI sendet feste Swatches; verhindert, dass ein
  // beliebiger String gespeichert wird (Daten-Integrität + Defense gegen ein
  // späteres CSS-Interpolieren der Farbe).
  farbe: z
    .string()
    .regex(/^#[0-9a-fA-F]{6}$/, 'Ungültige Farbe.')
    .nullable()
    .optional(),
  label: z.string().max(LIMITS.label).nullable().optional(),
  notiz: z.string().max(LIMITS.notiz).nullable().optional(),
  normAnker: z.array(z.string().max(LIMITS.norm)).max(50).optional(),
});

export async function addManualMarkingAction(
  input: z.infer<typeof ManualMarkingSchema>,
): Promise<OkActionResult<{ markingId: string }>> {
  try {
    const checked = parseActionInput(ManualMarkingSchema, input);
    if (!checked.ok) return checked;
    const parsed = checked.data;
    if (parsed.end <= parsed.start) return { ok: false, error: 'Ungültige Markierung.' };
    const { ctx, clientId } = await guardAnalysisWrite(parsed.analysisId);
    const res = await addManualMarking(ctx, parsed);
    revalidatePath(`/staff/clients/${clientId}/subsumtion/${parsed.analysisId}`);
    return { ok: true, markingId: res.markingId };
  } catch (e) {
    return toActionError(e);
  }
}

const MarkingFieldsSchema = z.object({
  governanceTyp: z.enum(['FP', 'FF', 'IN']).nullable().optional(),
  schadensintensitaet: z.enum(['NIEDRIG', 'MITTEL', 'HOCH']).nullable().optional(),
  wahrscheinlichkeit: z
    .enum(['SELTEN', 'MOEGLICH', 'WAHRSCHEINLICH', 'HAEUFIG'])
    .nullable()
    .optional(),
  kaskadenreichweite: z.number().int().min(0).max(99).nullable().optional(),
  kontrolle: z.string().max(LIMITS.kontrolle).nullable().optional(),
  status: z.enum(['OFFEN', 'IN_PRUEFUNG', 'KONTROLLIERT', 'AKZEPTIERT']).optional(),
  notiz: z.string().max(LIMITS.notiz).nullable().optional(),
  verantwortlichId: z.string().uuid().nullable().optional(),
  // Strikt Hex (#rrggbb) — die UI sendet feste Swatches; verhindert, dass ein
  // beliebiger String gespeichert wird (Daten-Integrität + Defense gegen ein
  // späteres CSS-Interpolieren der Farbe).
  farbe: z
    .string()
    .regex(/^#[0-9a-fA-F]{6}$/, 'Ungültige Farbe.')
    .nullable()
    .optional(),
  label: z.string().max(LIMITS.label).nullable().optional(),
});

const UpdateMarkingSchema = MarkingFieldsSchema.extend({
  clientId: z.string().uuid(),
  analysisId: z.string().uuid(),
  markingId: z.string().uuid(),
  /** Gespeicherte Werte, aus denen die Eingaben entstanden sind. */
  loaded: z.record(z.string(), z.unknown()),
});

export async function updateMarkingAction(
  input: z.infer<typeof UpdateMarkingSchema>,
): Promise<OkActionResult> {
  try {
    // clientId/analysisId aus dem Payload nur Routing — Autorisierung + echte IDs
    // kommen aus guardMarkingWrite; sie dürfen NICHT als Markierungsfelder durchsickern.
    const checked = parseActionInput(UpdateMarkingSchema, input);
    if (!checked.ok) return checked;
    const { markingId, clientId: _c, analysisId: _a, loaded, ...fields } = checked.data;
    const { ctx, clientId, analysisId } = await guardMarkingWrite(markingId);
    await updateMarking(ctx, markingId, fields as { status?: RiskStatus }, loaded);
    revalidatePath(`/staff/clients/${clientId}/subsumtion/${analysisId}`);
    return { ok: true };
  } catch (e) {
    return toActionError(e);
  }
}

export async function deleteMarkingAction(input: {
  clientId: string;
  analysisId: string;
  markingId: string;
}): Promise<OkActionResult> {
  try {
    const { ctx, clientId, analysisId } = await guardMarkingWrite(input.markingId);
    await deleteMarking(ctx, input.markingId);
    revalidatePath(`/staff/clients/${clientId}/subsumtion/${analysisId}`);
    return { ok: true };
  } catch (e) {
    return toActionError(e);
  }
}

const DelegateSchema = z.object({
  clientId: z.string().uuid(),
  analysisId: z.string().uuid(),
  markingId: z.string().uuid(),
  assigneeStaffId: z.string().uuid(),
  dueDate: z.string().optional(),
  notes: z.string().max(LIMITS.notiz).optional(),
});

export async function delegateAction(
  input: z.infer<typeof DelegateSchema>,
): Promise<OkActionResult<{ reminderId: string }>> {
  try {
    const checked = parseActionInput(DelegateSchema, input);
    if (!checked.ok) return checked;
    const parsed = checked.data;
    const { ctx, staffId, clientId, analysisId } = await guardMarkingWrite(parsed.markingId);
    const session = await requireStaffSession();
    if (!(await readModules(ctx)).reminders) {
      throw new ForbiddenError('Das Wiedervorlagen-Modul ist deaktiviert.');
    }
    const res = await delegateMarking(
      ctx,
      {
        markingId: parsed.markingId,
        createdByStaffId: staffId,
        assigneeStaffId: parsed.assigneeStaffId,
        dueDate: parsed.dueDate ? new Date(parsed.dueDate) : undefined,
        notes: parsed.notes,
      },
      session,
    );
    revalidatePath(`/staff/clients/${clientId}/subsumtion/${analysisId}`);
    return { ok: true, reminderId: res.reminderId };
  } catch (e) {
    return toActionError(e);
  }
}

const ImportDocSchema = z.object({ clientId: z.string().uuid(), documentId: z.string().uuid() });

const SCAN_PENDING_MESSAGE =
  'Die Virenprüfung dieses Dokuments läuft noch. Bitte versuchen Sie es später erneut.';
const SCAN_REJECTED_MESSAGE =
  'Das Dokument wurde von der Virenprüfung nicht freigegeben und wird nicht eingelesen.';

/** Holt ein vorhandenes Mandanten-Dokument aus dem Object-Store (SeaweedFS) und
 *  extrahiert den Text. Der Zugriff wird wie ein Download auditiert.
 *
 *  Welle 15 (Entscheidung 5, RISK-AI-SUGGESTION-001): nur aus der neuesten
 *  Fassung mit abgeschlossenem, sauberem Virenscan — dieselbe Freigabe wie
 *  Download und Vorschau (isDocumentVersionReady). Läuft die Prüfung noch,
 *  bleibt es bei einer Meldung; eine nicht freigegebene Fassung wird ohne
 *  Lesen und Parsen abgewiesen und die Abweisung auditiert. */
export async function importClientDocAction(
  input: z.infer<typeof ImportDocSchema>,
): Promise<OkActionResult<{ text: string; suggestedTitle: string | null }>> {
  try {
    const checked = parseActionInput(ImportDocSchema, input);
    if (!checked.ok) return checked;
    const parsed = checked.data;
    const { ctx } = await guardWrite(parsed.clientId);
    const h = await headers();
    const ip = getClientIp(h);
    const userAgent = h.get('user-agent');

    const doc = await withTenantContext(ctx, async (tx) => {
      // Defense in Depth: expliziter Tenant-/Client-Filter zusätzlich zu RLS.
      const d = await tx.document.findFirst({
        where: {
          id: parsed.documentId,
          clientId: parsed.clientId,
          tenantId: ctx.tenantId,
          deletedAt: null,
        },
        include: { versions: { orderBy: { versionNo: 'desc' }, take: 1 } },
      });
      const v = d?.versions[0];
      if (!d || !v) return null;
      const readiness = documentVersionReadiness(v);
      if (readiness === 'scan_pending') return { readiness } as const;
      if (readiness === 'scan_rejected') {
        // Wie andere abgewiesene Zugriffe (backup.download_denied): Nachweis
        // mit Grund, ohne Inhalt; die Bytes werden nicht gelesen.
        await audit(tx, ctx, {
          action: 'document.text_extract_denied',
          resourceType: 'document',
          resourceId: d.id,
          ip,
          userAgent,
          after: { reason: 'scan_not_clean', scanStatus: v.scanStatus },
        });
        return { readiness } as const;
      }
      await audit(tx, ctx, {
        action: 'document.text_extract',
        resourceType: 'document',
        resourceId: d.id,
        ip,
        userAgent,
      });
      return {
        readiness,
        mimeType: documentVersionMime(d, v),
        bucket: v.storageBucket,
        key: v.storageKey,
        storageVersionId: v.storageVersionId,
        sha256: v.sha256,
        sizeBytes: v.sizeBytes,
        title: d.title,
      };
    });
    if (!doc) return { ok: false, error: 'Dokument nicht gefunden.' };
    if (doc.readiness === 'scan_pending') return { ok: false, error: SCAN_PENDING_MESSAGE };
    if (doc.readiness === 'scan_rejected') return { ok: false, error: SCAN_REJECTED_MESSAGE };

    // App-proxied: Bytes intern aus SeaweedFS holen (Store nie öffentlich).
    // R-05: nur nach Größen- und SHA-256-Prüfung der gebundenen Fassung; eine
    // Abweichung ordnet toActionError zentral ein (StoredObjectError).
    const bytes = await fetchVerifiedObjectBytes(
      { bucket: doc.bucket, key: doc.key, versionId: doc.storageVersionId },
      { sizeBytes: doc.sizeBytes, sha256: doc.sha256 },
    ).catch((error: unknown) => {
      throw storageReadError(error, { component: 'risk-text-import', storageKey: doc.key });
    });
    const text = await extractText(bytes, doc.mimeType || 'application/octet-stream');
    if (!text.trim())
      return { ok: false, error: 'Das Dokument enthält keinen extrahierbaren Text.' };
    return { ok: true, text, suggestedTitle: doc.title?.trim() || null };
  } catch (e) {
    if (e instanceof UnsupportedDocumentTypeError) return { ok: false, error: e.message };
    return toActionError(e);
  }
}

/** Extrahiert Text aus einem hochgeladenen Dokument (PDF/DOCX/Text). */
export async function importDocTextAction(
  formData: FormData,
): Promise<OkActionResult<{ text: string; suggestedTitle: string | null }>> {
  try {
    const clientId = String(formData.get('clientId') ?? '');
    await guardWrite(clientId);
    // F-09: Grenze aus src/lib/upload-limits.mjs (wie das Server-Action-Body-Limit).
    const read = await readUploadFile(formData, 'file', 'subsumtionImport', {
      missing: 'Keine Datei übergeben.',
    });
    if (!read.ok) return { ok: false, error: read.error };
    const { file, bytes } = read;
    const text = await extractText(bytes, file.type || 'application/octet-stream');
    if (!text.trim())
      return { ok: false, error: 'Das Dokument enthält keinen extrahierbaren Text.' };
    // Dateiname ohne Endung als Titel-Vorschlag (Pfadanteile/Extension entfernt).
    const base = (file.name || '')
      .replace(/\.[^.]+$/, '')
      .replace(/[\\/]/g, ' ')
      .trim();
    return { ok: true, text, suggestedTitle: base || null };
  } catch (e) {
    if (e instanceof UnsupportedDocumentTypeError) return { ok: false, error: e.message };
    return toActionError(e);
  }
}
