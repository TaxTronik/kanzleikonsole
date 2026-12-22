/** @vitest-environment jsdom */
// Fachkatalog: RISK-AI-SUGGESTION-001
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ llmStatusAction: vi.fn() }));
vi.mock('../actions', () => ({ llmStatusAction: mocks.llmStatusAction }));

import { useSubsumtionLlm } from '../use-subsumtion-llm';

const stand = (rest: Record<string, unknown>) => ({
  ok: true,
  status: null,
  enrichedAt: null,
  jobRunning: true,
  jobState: 'active',
  workerAvailable: true,
  jobFailed: false,
  jobError: null,
  ...rest,
});

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('Statusabfrage der KI-Vertiefung', () => {
  it('hält einen Verbindungsabbruch weder für das Ende noch für ein Scheitern des Laufs', async () => {
    const onRefresh = vi.fn();
    mocks.llmStatusAction.mockResolvedValue(stand({}));
    const { result } = renderHook(() =>
      useSubsumtionLlm({
        clientId: 'c',
        analysisId: 'a',
        engineConfigured: true,
        enriched: null,
        onRefresh,
        onInfo: vi.fn(),
      }),
    );
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(result.current.pollLlm).toBe(true);

    // Mehrere Abfragen hintereinander: Ein Abbruch, der den Lauf beendet, fiele
    // bei nur einer nicht auf, weil die nächste Abfrage ihn wieder aufnimmt.
    mocks.llmStatusAction.mockRejectedValue(new TypeError('Failed to fetch'));
    await act(() => vi.advanceTimersByTimeAsync(15_000));
    expect(result.current).toMatchObject({
      pollLlm: true,
      llmJobState: 'active',
      llmFailed: null,
      highlightLlm: false,
    });
    expect(onRefresh).not.toHaveBeenCalled();

    mocks.llmStatusAction.mockResolvedValue(
      stand({ jobRunning: false, jobState: null, enrichedAt: '2026-07-15T10:00:00.000Z' }),
    );
    await act(() => vi.advanceTimersByTimeAsync(5000));
    expect(result.current).toMatchObject({ pollLlm: false, highlightLlm: true, llmFailed: null });
    expect(onRefresh).toHaveBeenCalledOnce();
  });
});
