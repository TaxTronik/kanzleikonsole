// Anstöße der Webprozesse: Der Worker löscht nur Schalter und startet Jobs ohne Daten; ein
// gestörtes Redis einer Quelle bleibt deren Sache.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ANSTOESSE, JOB_QUEUES, type Anstoss } from '@taxtronik/config/job-queues';

const h = vi.hoisted(() => ({ warn: vi.fn() }));
vi.mock('../logger', () => ({ log: { warn: h.warn, info: vi.fn(), error: vi.fn() } }));

import { holeAnstoesse, starteAnstoesse } from '../anstoesse';

function redis(gesetzt: string[] = []) {
  const schalter = new Set(gesetzt);
  return {
    del: vi.fn(async (schluessel: string) => (schalter.delete(schluessel) ? 1 : 0)),
    set: vi.fn(async () => 'OK'),
  };
}
function warteschlangen(wartend: Partial<Record<Anstoss, number>> = {}) {
  const add = vi.fn(async (..._auftrag: unknown[]) => undefined);
  return {
    add,
    queueVon: (anstoss: Anstoss) => ({
      getWaitingCount: async () => wartend[anstoss] ?? 0,
      add: (...rest: [string, object, object]) => add(anstoss, ...rest),
    }),
  };
}
const MAIL = `taxtronik:anstoss:${JOB_QUEUES.mailOutboxDeliver.name}`;

beforeEach(() => vi.clearAllMocks());

describe('holeAnstoesse', () => {
  it('startet je gesetztem Schalter einen Job ohne Daten', async () => {
    const { add, queueVon } = warteschlangen();
    const r = redis([MAIL]);
    expect(await holeAnstoesse(r, queueVon)).toEqual(['mailOutboxDeliver']);
    expect(add).toHaveBeenCalledExactlyOnceWith(
      'mailOutboxDeliver',
      'kick',
      {},
      ANSTOESSE.mailOutboxDeliver,
    );
    expect(await holeAnstoesse(r, queueVon)).toEqual([]);
  });

  it('reiht neben einem wartenden Lauf keinen zweiten ein', async () => {
    const { add, queueVon } = warteschlangen({ mailOutboxDeliver: 1 });
    await holeAnstoesse(redis([MAIL]), queueVon);
    expect(add).not.toHaveBeenCalled();
  });
});

describe('starteAnstoesse', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('meldet den Worker und fragt weiter ab, bis die Schleife endet', async () => {
    const { add, queueVon } = warteschlangen();
    const r = redis();
    const beende = starteAnstoesse('kanzlei', r, queueVon, () => true);
    await vi.advanceTimersByTimeAsync(31_000);
    expect(r.set.mock.calls).toEqual([
      ['taxtronik:worker:aktiv', '1', 'EX', 120],
      ['taxtronik:worker:aktiv', '1', 'EX', 120],
    ]);
    r.del.mockResolvedValueOnce(1);
    await vi.advanceTimersByTimeAsync(500);
    expect(add).toHaveBeenCalledOnce();
    beende();
    const abfragen = r.del.mock.calls.length;
    await vi.advanceTimersByTimeAsync(10_000);
    expect(r.del).toHaveBeenCalledTimes(abfragen);
  });

  it('fragt nach einem Fehler seltener, meldet ihn gedrosselt und erholt sich', async () => {
    const { add, queueVon } = warteschlangen();
    const r = redis([MAIL]);
    r.set.mockRejectedValue(new Error('Command timed out'));
    const beende = starteAnstoesse('portal', r, queueVon, () => true);
    await vi.advanceTimersByTimeAsync(59_000);
    expect(r.set.mock.calls.length).toBeLessThanOrEqual(12);
    expect(h.warn).toHaveBeenCalledOnce();
    r.set.mockResolvedValue('OK');
    await vi.advanceTimersByTimeAsync(5_000);
    expect(add).toHaveBeenCalledOnce();
    beende();
  });

  it('lässt den Schalter stehen, solange die Warteschlangen fehlen', async () => {
    const { add, queueVon } = warteschlangen();
    const r = redis([MAIL]);
    let bereit = false;
    const beende = starteAnstoesse('portal', r, queueVon, () => bereit);
    await vi.advanceTimersByTimeAsync(2_000);
    expect(r.del).not.toHaveBeenCalled();
    bereit = true;
    await vi.advanceTimersByTimeAsync(500);
    expect(add).toHaveBeenCalledOnce();
    beende();
  });
});
