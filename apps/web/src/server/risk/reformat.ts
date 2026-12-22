// =============================================================================
// Formatierung des gespeicherten Sachverhalts aktualisieren (sourceDoc), OHNE
// den analysierten Text zu verändern.
//
// Nur-Format-Edits (fett, Überschrift, Listen …) lassen den Plaintext — und
// damit die Markierungs-Offsets — unberührt: Markierungen bleiben verankert.
// Ändert sich der Plaintext (Textinhalt), wird NICHT gespeichert; inhaltliche
// Änderungen verschieben Offsets und verlangen eine neue Analyse. Der Aufrufer
// liefert den Plaintext über DIESELBE Serialisierung (doc-text), damit der
// Vergleich deckungsgleich mit dem gespeicherten sourceText ist.
//
// Der Formatwechsel wird in der TaxTronik-Hash-Chain (audit_log) verankert.
// =============================================================================

import { createHash } from 'node:crypto';
import { canonicalJson } from '@taxtronik/evidence';
import { withTenantContext, type TenantContext } from '@taxtronik/db';
import { requireWritableRiskAnalysisTx } from '@taxtronik/db/risk-analysis';
import { evidenceService } from '@/server/container';
import { ActionError } from '@/server/actions/action-error';
import { assertFormRevision, formRevision } from '@/server/actions/form-revision';

export interface ReformatInput {
  analysisId: string;
  /** Neuer formatierter Sachverhalt (Tiptap/ProseMirror-JSON). */
  doc: unknown;
  /** Stand (`sourceDocRevision`), auf dem die Formatierung beruht. */
  expectedRevision: string | undefined;
  /** Plaintext-Serialisierung von `doc` (vom Aufrufer via jsonDocToText). */
  newText: string;
  /** StaffUser, der die Formatierung ändert. */
  actorId: string;
}

/** `format` = gespeichert (nur Formatierung); `text` = abgelehnt (Inhalt geändert). */
export type ReformatResult = { changed: 'format'; revision: string } | { changed: 'text' };

/** Vergleichswert des formatierten Sachverhalts: Das Speichern ersetzt ihn ganz. */
export function sourceDocRevision(doc: unknown): string {
  return formRevision({ doc });
}

/** Schlüsselsortiert: JSONB liefert die Schlüssel in anderer Reihenfolge als der Editor. */
function docHash(doc: unknown): string {
  return createHash('sha256').update(canonicalJson(doc), 'utf8').digest('hex');
}

export async function reformatSourceDoc(
  ctx: TenantContext,
  input: ReformatInput,
): Promise<ReformatResult> {
  return withTenantContext(ctx, async (tx) => {
    await requireWritableRiskAnalysisTx(tx, ctx.tenantId, input.analysisId);
    const analysis = await tx.riskAnalysis.findUnique({
      where: { id: input.analysisId },
      select: { sourceText: true, sourceDoc: true, archivedAt: true },
    });
    if (!analysis) throw new ActionError('Analyse nicht gefunden.');
    // Defense in depth — guardAnalysisWrite wirft bereits bei archivierten Analysen.
    if (analysis.archivedAt)
      throw new ActionError('Diese Subsumtion ist archiviert (schreibgeschützt).');

    // Inhaltliche Änderung? Dann NICHT speichern — die Offsets der Markierungen
    // hängen am exakt analysierten Text; in diesem Modus darf sich nur die
    // Formatierung ändern.
    if (input.newText !== analysis.sourceText) return { changed: 'text' };

    const beforeHash = docHash(analysis.sourceDoc);
    const afterHash = docHash(input.doc);
    // Identisches Doc (z. B. Format-Änderung + Rückgängig) → kein Write/Audit.
    // Hält die Hash-Chain frei von No-Op-„reformatted"-Einträgen aus dem Auto-Save.
    const revision = sourceDocRevision(input.doc);
    if (beforeHash === afterHash) return { changed: 'format', revision };

    assertFormRevision(
      input.expectedRevision,
      { doc: analysis.sourceDoc },
      'Die Formatierungen des Sachverhalts',
    );

    await tx.riskAnalysis.update({
      where: { id: input.analysisId },
      data: { sourceDoc: input.doc != null ? (input.doc as object) : undefined },
    });

    await evidenceService.record(tx, {
      tenantId: ctx.tenantId,
      actorType: 'STAFF',
      actorId: input.actorId,
      action: 'risk.analysis.reformatted',
      resourceType: 'risk_analysis',
      resourceId: input.analysisId,
      before: { sourceDocHash: beforeHash },
      after: { sourceDocHash: afterHash, formattingOnly: true },
    });

    return { changed: 'format', revision };
  });
}
