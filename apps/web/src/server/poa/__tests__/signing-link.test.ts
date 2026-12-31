// Fachkatalog: POA-SIGNING-CONFIRMATION-001
//
// Auftrag an den Worker und Warten auf sein Ergebnis: Die Seite behauptet den Versand erst, wenn
// der Worker ihn vermerkt hat.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ query: vi.fn(), set: vi.fn(), logError: vi.fn() }));
vi.mock('@taxtronik/db/tenant-context', () => ({
  withEmptyContext: (work: (tx: unknown) => unknown) => work({ $queryRaw: h.query }),
}));
vi.mock('@/server/redis', () => ({ getRedis: () => ({ set: h.set }) }));
vi.mock('@/server/logger', () => ({ log: { error: h.logError, warn: vi.fn(), info: vi.fn() } }));

import { requestSigningCode } from '../signing-link';

const requestId = '713f53a9-0622-4c2e-9ef0-1a1151d9bed2';
const TOKEN = 'synthetisches-linktoken';

beforeEach(() => {
  vi.resetAllMocks();
  vi.useFakeTimers();
  h.set.mockResolvedValue('OK');
  h.query.mockResolvedValueOnce([{ requestId, denied: null, waitSeconds: null }]);
});
afterEach(() => vi.useRealTimers());

const staende = (...folge: string[]) => {
  for (const status of folge) h.query.mockResolvedValueOnce([{ status }]);
};
async function ergebnis() {
  const lauf = requestSigningCode(TOKEN);
  await vi.runAllTimersAsync();
  return lauf;
}

describe('requestSigningCode', () => {
  it('stößt den Worker an und gibt ihm nichts mit', async () => {
    staende('SENT');
    expect(await ergebnis()).toEqual({ result: 'SENT' });
    expect(h.set).toHaveBeenCalledExactlyOnceWith(
      'taxtronik:anstoss:poa-signing-code',
      '1',
      'EX',
      300,
    );
    expect(JSON.stringify(h.query.mock.calls)).not.toContain(TOKEN);
  });

  it.each(['SENT', 'FAILED', 'UNCERTAIN'])('wartet auf das Ergebnis %s', async (status) => {
    staende('REQUESTED', 'SENDING', 'SENDING', status);
    expect(await ergebnis()).toEqual({ result: status });
    expect(h.query).toHaveBeenCalledTimes(5);
  });

  it('meldet einen ungewissen Versand, wenn der Worker nicht antwortet', async () => {
    h.query.mockResolvedValue([{ status: 'REQUESTED' }]);
    const start = Date.now();
    expect(await ergebnis()).toEqual({ result: 'UNCERTAIN' });
    expect(Date.now() - start).toBeGreaterThanOrEqual(25_000);
  });

  // Antwortet Redis nicht, meldet die Verbindung nach zwei Sekunden einen Fehler (redis.ts).
  it('behauptet nichts, wenn Redis ausfällt', async () => {
    h.set.mockRejectedValue(new Error('redis down'));
    expect(await ergebnis()).toEqual({ result: 'UNCERTAIN' });
    expect(h.query).toHaveBeenCalledOnce();
    expect(h.logError).toHaveBeenCalledOnce();
  });

  it.each([
    [[], { result: 'INVALID_LINK' }],
    [[{ requestId: null, denied: 'WAIT', waitSeconds: 61 }], { result: 'WAIT', seconds: 61 }],
    [[{ requestId: null, denied: 'LINK_LIMIT', waitSeconds: null }], { result: 'LINK_LIMIT' }],
  ])('beauftragt ohne Anforderung nichts: %j', async (zeilen, erwartet) => {
    h.query.mockReset().mockResolvedValueOnce(zeilen);
    expect(await ergebnis()).toEqual(erwartet);
    expect(h.set).not.toHaveBeenCalled();
  });
});
