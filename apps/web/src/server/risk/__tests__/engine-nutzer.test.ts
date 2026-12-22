// Fachkatalog: RISK-AI-SUGGESTION-001
//
// Persönliche Katalog-Kuratierung greift nur, wenn die Engine die auslösende
// Person kennt: Erstanalyse, „Neu analysieren“ und KI-Vertiefung nennen dieselbe.
import { beforeEach, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ add: vi.fn() }));
const tx = {
  $queryRaw: vi.fn(async () => [{ id: 'analyse', sourceText: 'Sachverhalt', archivedAt: null }]),
  riskMarking: { findMany: vi.fn(async () => []), createMany: vi.fn() },
  riskAnalysis: { update: vi.fn() },
};
vi.mock('@taxtronik/db', () => ({
  withTenantContext: async (_ctx: unknown, run: (t: unknown) => unknown) => run(tx),
}));
vi.mock('@/server/container', () => ({ evidenceService: { record: vi.fn() } }));
vi.mock('@/server/logger', () => ({ log: { info: vi.fn(), warn: vi.fn() } }));
vi.mock('../persistence', () => ({
  saveAnalysis: vi.fn(async () => ({ analysisId: 'analyse', markingCount: 0 })),
}));
vi.mock('@/server/jobs/bullmq', () => ({
  WEB_QUEUE_TIMEOUT_MS: 2_000,
  getWebQueue: () => ({ add: h.add, remove: async () => 1 }),
}));

import { enqueueRiskAnalyseLlm } from '@/server/jobs/risk-analyse-queue';
import { reanalyzeAnalysis } from '../reanalyze';
import { runDeterministicAnalysis } from '../run-analysis';

const ANNA = '22222222-2222-4222-8222-222222222222';
const ctx = { tenantId: 'kanzlei', actorId: ANNA, actorType: 'STAFF' as const };
const analyse = vi.fn(async () => ({
  sourceHash: null,
  katalogVersion: 'test',
  engineVersion: 'test',
  markings: [],
  raw: {},
}));

beforeEach(() => vi.clearAllMocks());

it('nennt der Engine bei allen drei Läufen die auslösende Person', async () => {
  const engine = { analyse } as unknown as Parameters<typeof reanalyzeAnalysis>[2];
  await runDeterministicAnalysis(ctx, { text: 'Sachverhalt', staffId: ANNA }, engine);
  await reanalyzeAnalysis(ctx, 'analyse', engine);
  expect(analyse.mock.calls).toEqual([
    [expect.objectContaining({ mitLLM: false, nutzer: ANNA })],
    [expect.objectContaining({ mitLLM: false, nutzer: ANNA })],
  ]);

  // Die KI-Vertiefung läuft im Worker; er übernimmt die Person aus dem Auftrag
  // (apps/worker/src/jobs/__tests__/risk-analyse-llm.test.ts).
  await enqueueRiskAnalyseLlm({
    tenantId: 'kanzlei',
    analysisId: 'analyse',
    sourceText: 'Sachverhalt',
    staffId: ANNA,
  });
  expect(h.add.mock.calls[0]![1]).toMatchObject({ staffId: ANNA });
});
