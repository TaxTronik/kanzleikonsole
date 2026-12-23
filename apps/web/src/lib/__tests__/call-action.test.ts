// Ergebnis eines Serveraufrufs und das Nachladen danach: Ohne Antwort vom Server
// bleibt die Seite stehen. `router.refresh()` lüde sie ohne Verbindung ganz neu.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { UnrecognizedActionError } from 'next/dist/client/components/unrecognized-action-error';
import {
  ACTION_OUTDATED,
  ACTION_UNCONFIRMED,
  callAction,
  refreshAfterAnswer,
  serverAnswered,
} from '../call-action';

const router = { refresh: vi.fn() };

beforeEach(() => {
  router.refresh.mockReset();
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => vi.restoreAllMocks());

describe('Nachladen nach einem Serveraufruf', () => {
  it.each([{ ok: true }, { ok: false, error: 'Bereits geändert.' }])(
    'lädt nach der Antwort %j nach',
    async (answer) => {
      const result = await callAction(async () => answer);
      expect(result).toBe(answer);
      expect(serverAnswered(result)).toBe(true);
      refreshAfterAnswer(router, result);
      expect(router.refresh).toHaveBeenCalledOnce();
    },
  );

  it.each([
    ['ohne Verbindung', new TypeError('Failed to fetch'), ACTION_UNCONFIRMED],
    ['nach einem Update der App', new UnrecognizedActionError('unbekannt'), ACTION_OUTDATED],
  ])('lädt %s nicht nach', async (_fall, error, text) => {
    const result = await callAction(() => Promise.reject(error));
    expect(result).toEqual({ ok: false, error: text });
    expect(serverAnswered(result)).toBe(false);
    refreshAfterAnswer(router, result);
    expect(router.refresh).not.toHaveBeenCalled();
  });

  it('hält eine gleichlautende Antwort des Servers nicht für eine fehlende', async () => {
    await callAction(() => Promise.reject(new TypeError('Failed to fetch')));
    expect(serverAnswered({ ok: false, error: ACTION_UNCONFIRMED })).toBe(true);
  });
});
