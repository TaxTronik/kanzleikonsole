// F-05: Ein gescheitertes Zurücksetzen oder Zurückbuchen eines Rate-Limit-Zählers
// wird geloggt — ohne IP, E-Mail oder Konto aus dem Schlüssel.
import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  del: vi.fn(),
  eval: vi.fn(),
  logWarn: vi.fn(),
}));
vi.mock('@/server/redis', () => ({ getRedis: () => ({ del: h.del, eval: h.eval }) }));
vi.mock('@/server/logger', () => ({ log: { warn: h.logWarn, error: vi.fn() } }));

import { releaseRateLimit, resetRateLimit } from '../index';

beforeEach(() => {
  h.del.mockReset();
  h.eval.mockReset();
  h.logWarn.mockReset();
});

describe('F-05 resetRateLimit', () => {
  it('setzt den Zähler zurück', async () => {
    h.del.mockResolvedValue(1);
    await resetRateLimit('staff-authorize:203.0.113.7');
    expect(h.del).toHaveBeenCalledWith('rl:staff-authorize:203.0.113.7');
    expect(h.logWarn).not.toHaveBeenCalled();
  });

  it('loggt einen Redis-Fehler nur mit der Art des Schlüssels', async () => {
    h.del.mockRejectedValue(new Error('redis down'));
    await expect(resetRateLimit('staff-authorize:203.0.113.7')).resolves.toBeUndefined();
    expect(h.logWarn).toHaveBeenCalledExactlyOnceWith(
      { component: 'rate-limit', keyKind: 'staff-authorize', err: 'redis down' },
      'rate-limit: Zurücksetzen fehlgeschlagen',
    );
    expect(JSON.stringify(h.logWarn.mock.calls)).not.toContain('203.0.113.7');
  });
});

describe('releaseRateLimit', () => {
  it('bucht einen Verbrauch zurück, ohne einen abgelaufenen Zähler neu anzulegen', async () => {
    h.eval.mockResolvedValue(0);
    await releaseRateLimit('poa-otp-cap:0123456789abcdef');
    const [script, keys, key] = h.eval.mock.calls[0]!;
    expect([keys, key]).toEqual([1, 'rl:poa-otp-cap:0123456789abcdef']);
    expect(script).toContain("tonumber(redis.call('GET', KEYS[1]) or '0') > 0");
    expect(script).toContain("redis.call('DECR', KEYS[1])");
  });

  it('loggt einen Redis-Fehler nur mit der Art des Schlüssels', async () => {
    h.eval.mockRejectedValue(new Error('redis down'));
    await expect(releaseRateLimit('poa-otp-cap:0123456789abcdef')).resolves.toBeUndefined();
    expect(h.logWarn).toHaveBeenCalledExactlyOnceWith(
      { component: 'rate-limit', keyKind: 'poa-otp-cap', err: 'redis down' },
      'rate-limit: Zurückbuchen fehlgeschlagen',
    );
  });
});
