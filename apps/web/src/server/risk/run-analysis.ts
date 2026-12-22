// =============================================================================
// Erstanalyse: schnell/deterministisch (mitLLM:false) für die sofortige UX. Ruft
// die Engine über @taxtronik/risk-layer und persistiert via saveAnalysis. Die
// zweite Phase mit LLM-Schicht (15–30 s) läuft im Worker (risk-analyse-llm).
//
// Der Client ist injizierbar (Tests) — Default: ein frischer RiskLayerClient
// (liest URL/Token aus @taxtronik/config; wirft RiskLayerNotConfiguredError,
// wenn die Engine nicht deployt ist).
// =============================================================================

import { RiskLayerClient, type RiskAnalysisResult } from '@taxtronik/risk-layer';
import type { TenantContext } from '@taxtronik/db';
import { saveAnalysis } from './persistence';

/** Minimaler Client-Vertrag für DI/Tests. */
export type AnalyseCapableClient = Pick<RiskLayerClient, 'analyse'>;

export interface RunAnalysisInput {
  text: string;
  /** StaffUser, der die Analyse auslöst. */
  staffId: string;
  title?: string | null;
  clientId?: string | null;
  documentId?: string | null;
  /** Formatierter Sachverhalt (Tiptap-JSON); `text` ist dessen Serialisierung. */
  sourceDoc?: unknown;
  optionen?: Record<string, unknown>;
}

export interface RunAnalysisOutput {
  analysisId: string;
  markingCount: number;
  result: RiskAnalysisResult;
}

/** Phase 1: schnell/deterministisch (ohne LLM). */
export async function runDeterministicAnalysis(
  ctx: TenantContext,
  input: RunAnalysisInput,
  client?: AnalyseCapableClient,
): Promise<RunAnalysisOutput> {
  const c = client ?? new RiskLayerClient();
  // nutzer = auslösender Berater → personal-scoped Katalog-Kuratierung greift.
  const result = await c.analyse({
    text: input.text,
    mitLLM: false,
    optionen: input.optionen,
    nutzer: input.staffId,
  });
  const saved = await saveAnalysis(ctx, {
    result,
    sourceText: input.text,
    sourceDoc: input.sourceDoc,
    title: input.title ?? null,
    clientId: input.clientId ?? null,
    documentId: input.documentId ?? null,
    createdById: input.staffId,
  });
  return { ...saved, result };
}
