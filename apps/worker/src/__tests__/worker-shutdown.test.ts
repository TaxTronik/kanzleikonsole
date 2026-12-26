import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { closeWorkers, REDIS_GRACE_MS } from '../worker-shutdown';

const haengt = { close: () => new Promise<void>(() => {}) };

describe('closeWorkers', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  /** Ergebnis nach `ms` Millisekunden, `undefined`, solange noch gewartet wird. */
  async function nach(ms: number, lauf: Promise<boolean>): Promise<boolean | undefined> {
    let ergebnis: boolean | undefined;
    void lauf.then((wert) => (ergebnis = wert));
    await vi.advanceTimersByTimeAsync(ms);
    return ergebnis;
  }

  it('schließt mit Redis alle Worker und räumt den Zeitgeber ab', async () => {
    const workers = [{ close: vi.fn(async () => {}) }, { close: vi.fn(async () => {}) }];
    expect(
      await nach(
        0,
        closeWorkers(workers, { status: 'ready' }, () => 0),
      ),
    ).toBe(true);
    for (const { close } of workers) expect(close).toHaveBeenCalledExactlyOnceWith();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('gibt einen Fehler beim Schließen weiter', async () => {
    const kaputt = { close: () => Promise.reject(new Error('Schließen gescheitert')) };
    await expect(closeWorkers([kaputt], { status: 'ready' }, () => 0)).rejects.toThrow(
      'Schließen gescheitert',
    );
  });

  it('wartet mit Redis beliebig lange auf laufende Jobs', async () => {
    const lauf = closeWorkers([haengt], { status: 'ready' }, () => 0);
    expect(await nach(10 * REDIS_GRACE_MS, lauf)).toBeUndefined();
  });

  it('gibt ohne Redis erst nach der Karenz auf, in jedem Zustand der Verbindung', async () => {
    const redis = { status: 'connecting' };
    const lauf = closeWorkers([haengt], redis, () => 0);
    for (const status of ['connect', 'reconnecting', 'connecting', 'close', 'end']) {
      expect(await nach(REDIS_GRACE_MS / 5 - 1, lauf)).toBeUndefined();
      redis.status = status;
      if (status !== 'end') await nach(1, lauf);
    }
    expect(await nach(1, lauf)).toBe(false);
  });

  it('gibt lange vor dem SIGKILL durch Docker auf', () => {
    const compose = readFileSync(
      new URL('../../../../infra/compose/docker-compose.app.yml', import.meta.url),
      'utf8',
    );
    const frist = /^ {2}worker:$[^]*?^ {4}stop_grace_period: (\d+)s$/m.exec(compose)?.[1];
    expect(REDIS_GRACE_MS * 4).toBeLessThanOrEqual(Number(frist) * 1_000);
  });

  it('lässt einen laufenden Job ohne Redis zu Ende arbeiten', async () => {
    let laufend = 1;
    const lauf = closeWorkers([haengt], { status: 'reconnecting' }, () => laufend);
    expect(await nach(5 * REDIS_GRACE_MS, lauf)).toBeUndefined();
    laufend = 0;
    expect(await nach(REDIS_GRACE_MS, lauf)).toBe(false);
  });

  it('beginnt die Karenz neu, wenn Redis zwischendurch wiederkommt', async () => {
    const redis = { status: 'reconnecting' };
    const lauf = closeWorkers([haengt], redis, () => 0);
    expect(await nach(REDIS_GRACE_MS - 1_000, lauf)).toBeUndefined();
    redis.status = 'ready';
    expect(await nach(1_000, lauf)).toBeUndefined();
    redis.status = 'reconnecting';
    expect(await nach(REDIS_GRACE_MS - 1_000, lauf)).toBeUndefined();
    expect(await nach(1_000, lauf)).toBe(false);
  });
});
