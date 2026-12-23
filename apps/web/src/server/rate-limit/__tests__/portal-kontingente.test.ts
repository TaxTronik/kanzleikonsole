// Kontingente im Portal: Eine Folge von Fragen (Kontoauszug, Belegstapel) hat ihren
// eigenen Zähler und trägt mehr als die 60 Vorgänge der übrigen Schreibpfade.
// Fachkatalog: FIBU-DIENST-001
import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ zaehler: new Map<string, number>() }));
vi.mock('@/server/redis', () => ({
  getRedis: () => ({
    // Wie INCR mit Ablauf: Zahl nach dem Aufruf und Rest des Fensters.
    eval: async (_skript: string, _anzahl: number, key: string, fenster: string) => {
      h.zaehler.set(key, (h.zaehler.get(key) ?? 0) + 1);
      return [h.zaehler.get(key), Number(fenster)];
    },
  }),
}));
vi.mock('@/server/logger', () => ({ log: { warn: vi.fn(), error: vi.fn() } }));

import { checkPortalAnswerLimit, checkPortalWriteLimit } from '../index';

const KONTAKT = '55555555-5555-4555-8555-555555555555';

async function erlaubt(pruefe: typeof checkPortalWriteLimit): Promise<number> {
  for (let anzahl = 0; ; anzahl += 1) if (!(await pruefe(KONTAKT)).ok) return anzahl;
}

beforeEach(() => h.zaehler.clear());

describe('Antworten auf eine Folge von Fragen', () => {
  it('300 Antworten in zehn Minuten, danach mit Wartezeit abgelehnt', async () => {
    expect(await erlaubt(checkPortalAnswerLimit)).toBe(300);
    expect(await checkPortalAnswerLimit(KONTAKT)).toEqual({
      ok: false,
      remaining: 0,
      retryAfter: 600,
    });
  });

  it('verbraucht nichts vom Schreiblimit und umgekehrt', async () => {
    await erlaubt(checkPortalAnswerLimit);
    expect(await erlaubt(checkPortalWriteLimit)).toBe(60);
    expect([...h.zaehler.keys()]).toEqual([
      `rl:portal-answer:${KONTAKT}`,
      `rl:portal-write:${KONTAKT}`,
    ]);
  });
});
