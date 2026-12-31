// =============================================================================
// Unit-Tests: Account-Lockout (apps/web/src/server/auth/lockout.ts).
//
// Ersetzt sind die Transaktion im Kontext des Kontos und `getRedis`. Abgedeckt:
//   - Fallback-Semantik ohne Redis (IP bekannt): Lock bei failedLoginCount ≥ Schwelle
//   - L-4: mit Redis zählt die Anzahl DISTINKTER Quell-IPs — Single-IP-Spam
//     sperrt den Account NICHT (kein Lockout-DoS), erst ≥ 5 verschiedene IPs
//   - Redis-Fehler (IP bekannt) → Fallback auf den Count
//   - S-03: ip null/'unknown' → nur zählen, NIE sperren (sonst sperrten fünf
//     anonyme Fehlversuche jedes bekannte Konto 30 min)
//   - Lock setzt lockedUntil = now + LOCK_DURATION_MS und resettet den Zähler
//   - resetFailedLogin: Zähler + Distinct-IP-Set zurück, lockedUntil bleibt
//
// Fake-Clock macht lockedUntil deterministisch.
// =============================================================================

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const { getRedisMock, logWarn, tx } = vi.hoisted(() => ({
  getRedisMock: vi.fn<() => unknown>(),
  logWarn: vi.fn(),
  tx: { staffUser: { update: vi.fn() } },
}));

vi.mock('@/server/redis', () => ({
  getRedis: getRedisMock,
}));
vi.mock('@/server/logger', () => ({ log: { warn: logWarn } }));
vi.mock('@taxtronik/db/tenant-context', async () =>
  (await import('./anmelde-kontext')).anmeldeKontext({ tx }),
);

import { withTenantContext } from '@taxtronik/db/tenant-context';
import {
  recordFailedLogin,
  resetFailedLogin,
  MAX_FAILED_LOGIN_ATTEMPTS,
  LOCK_DURATION_MS,
} from '../lockout';

const USER_ID = 'staff-user-1';
const ACCOUNT = { tenantId: 'tenant-1', staffUserId: USER_ID };
const FIXED_NOW = new Date('2026-06-09T12:00:00.000Z');

function countIs(failedLoginCount: number) {
  return tx.staffUser.update.mockResolvedValue({ failedLoginCount });
}

function makeRedis(scardResult: number) {
  return {
    sadd: vi.fn().mockResolvedValue(1),
    expire: vi.fn().mockResolvedValue(1),
    scard: vi.fn().mockResolvedValue(scardResult),
    del: vi.fn().mockResolvedValue(1),
  };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(FIXED_NOW);
  getRedisMock.mockReset();
  getRedisMock.mockReturnValue(null);
  logWarn.mockReset();
  tx.staffUser.update.mockReset();
  vi.mocked(withTenantContext).mockClear();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('recordFailedLogin — Fallback ohne Redis (Count-Semantik)', () => {
  it('unter der Schwelle → nur Increment, kein Lock', async () => {
    const update = countIs(MAX_FAILED_LOGIN_ATTEMPTS - 1);
    await recordFailedLogin(ACCOUNT, '203.0.113.1');
    expect(update).toHaveBeenCalledTimes(1);
    expect(update).toHaveBeenCalledWith({
      where: { id: USER_ID },
      data: { failedLoginCount: { increment: 1 } },
      select: { failedLoginCount: true },
    });
  });

  it('Schwelle erreicht → Lock mit lockedUntil = now + LOCK_DURATION_MS, Zähler-Reset', async () => {
    const update = countIs(MAX_FAILED_LOGIN_ATTEMPTS);
    await recordFailedLogin(ACCOUNT, '203.0.113.1');
    expect(update).toHaveBeenCalledTimes(2);
    expect(update).toHaveBeenLastCalledWith({
      where: { id: USER_ID },
      data: {
        lockedUntil: new Date(FIXED_NOW.getTime() + LOCK_DURATION_MS),
        failedLoginCount: 0,
      },
    });
  });
});

describe('Kontext', () => {
  it('Zähler, Sperre und Reset laufen je für sich als das Konto selbst', async () => {
    countIs(MAX_FAILED_LOGIN_ATTEMPTS);
    await recordFailedLogin(ACCOUNT, '203.0.113.1');
    await resetFailedLogin(ACCOUNT);
    expect(vi.mocked(withTenantContext).mock.calls.map(([ctx]) => ctx)).toEqual(
      Array(3).fill({ tenantId: 'tenant-1', actorId: USER_ID, actorType: 'STAFF' }),
    );
  });
});

describe('recordFailedLogin — L-4: Distinct-IP-Semantik mit Redis', () => {
  it('viele Fehlversuche von EINER IP → KEIN Lock (kein Lockout-DoS)', async () => {
    getRedisMock.mockReturnValue(makeRedis(1)); // nur 1 distinkte IP
    const update = countIs(MAX_FAILED_LOGIN_ATTEMPTS + 2);
    await recordFailedLogin(ACCOUNT, '203.0.113.1');
    expect(update).toHaveBeenCalledTimes(1); // kein Lock-Update
  });

  it('≥ 5 distinkte IPs → Lock + Distinct-IP-Set wird geleert', async () => {
    const redis = makeRedis(MAX_FAILED_LOGIN_ATTEMPTS);
    getRedisMock.mockReturnValue(redis);
    const update = countIs(1); // Count selbst ist niedrig
    await recordFailedLogin(ACCOUNT, '203.0.113.5');
    expect(update).toHaveBeenCalledTimes(2);
    expect(redis.sadd).toHaveBeenCalledWith(`staff-fail-ips:${USER_ID}`, '203.0.113.5');
    expect(redis.del).toHaveBeenCalledWith(`staff-fail-ips:${USER_ID}`);
  });

  it('Redis-Ausfall nach der IP-Erfassung → Fallback auf Count bleibt mit bekannter IP', async () => {
    const redis = makeRedis(1);
    redis.scard.mockRejectedValue(new Error('redis down'));
    getRedisMock.mockReturnValue(redis);
    const update = countIs(MAX_FAILED_LOGIN_ATTEMPTS);
    await expect(recordFailedLogin(ACCOUNT, '203.0.113.1')).resolves.toEqual({
      locked: true,
    });
    expect(update).toHaveBeenCalledTimes(2);
    // F-05: der Redis-Ausfall bleibt nicht still — ohne Konto-ID und IP im Log.
    expect(logWarn).toHaveBeenCalledExactlyOnceWith(
      { component: 'lockout', err: 'redis down' },
      'lockout: Redis-Zählung der Fehlversuchs-IPs fehlgeschlagen',
    );
    expect(JSON.stringify(logWarn.mock.calls)).not.toMatch(/staff-user-1|203\.0\.113/);
  });

  it('Redis-Fehler beim sadd → Fallback auf Count (Layer bleibt aktiv)', async () => {
    const redis = makeRedis(1);
    redis.sadd.mockRejectedValue(new Error('redis down'));
    getRedisMock.mockReturnValue(redis);
    const update = countIs(MAX_FAILED_LOGIN_ATTEMPTS);
    await recordFailedLogin(ACCOUNT, '203.0.113.1');
    expect(update).toHaveBeenCalledTimes(2); // Lock trotz Redis-Ausfall
  });

  it('unter 5 distinkten IPs und Count unter Schwelle → kein Lock', async () => {
    getRedisMock.mockReturnValue(makeRedis(MAX_FAILED_LOGIN_ATTEMPTS - 1));
    const update = countIs(1);
    await recordFailedLogin(ACCOUNT, '203.0.113.4');
    expect(update).toHaveBeenCalledTimes(1);
  });
});

describe('recordFailedLogin — IPv6: ein /64 ist eine Quelle', () => {
  /** Zustandsbehaftetes Redis-Set wie SADD/SCARD. */
  function makeSetRedis() {
    const members = new Set<string>();
    return {
      members,
      sadd: vi.fn(async (_key: string, member: string) => (members.add(member), 1)),
      expire: vi.fn().mockResolvedValue(1),
      scard: vi.fn(async () => members.size),
      del: vi.fn(async () => (members.clear(), 1)),
    };
  }

  async function failFrom(ips: string[]) {
    const redis = makeSetRedis();
    getRedisMock.mockReturnValue(redis);
    countIs(1);
    const results = [];
    for (const ip of ips) results.push(await recordFailedLogin(ACCOUNT, ip));
    return { redis, locked: results.map((result) => result.locked) };
  }

  it('fünf Adressen aus einem /64 ergeben eine Quelle und keine Sperre', async () => {
    const { redis, locked } = await failFrom(
      [1, 2, 3, 4, 5].map((host) => `2001:db8:1:2::${host}`),
    );
    expect(locked).toEqual([false, false, false, false, false]);
    expect([...redis.members]).toEqual(['2001:db8:1:2::/64']);
  });

  it('fünf verschiedene /64 sperren wie fünf IPv4-Adressen', async () => {
    const expected = [false, false, false, false, true];
    const v6 = await failFrom([1, 2, 3, 4, 5].map((net) => `2001:db8:1:${net}::1`));
    const v4 = await failFrom([1, 2, 3, 4, 5].map((host) => `203.0.113.${host}`));
    expect(v6.locked).toEqual(expected);
    expect(v4.locked).toEqual(expected);
  });
});

describe('recordFailedLogin — S-03: ohne vertrauenswürdige Client-IP keine harte Sperre', () => {
  it('ip null → zählt den Fehlversuch, sperrt aber auch weit über der Schwelle nicht', async () => {
    const redis = makeRedis(MAX_FAILED_LOGIN_ATTEMPTS);
    getRedisMock.mockReturnValue(redis);
    const update = countIs(MAX_FAILED_LOGIN_ATTEMPTS * 10);
    await expect(recordFailedLogin(ACCOUNT, null)).resolves.toEqual({ locked: false });
    expect(update).toHaveBeenCalledExactlyOnceWith({
      where: { id: USER_ID },
      data: { failedLoginCount: { increment: 1 } },
      select: { failedLoginCount: true },
    });
    expect(redis.sadd).not.toHaveBeenCalled();
    expect(redis.del).not.toHaveBeenCalled();
  });

  it("ip 'unknown' (Legacy-Sentinel) → ebenfalls keine Sperre", async () => {
    const redis = makeRedis(1);
    getRedisMock.mockReturnValue(redis);
    const update = countIs(MAX_FAILED_LOGIN_ATTEMPTS);
    await expect(recordFailedLogin(ACCOUNT, 'unknown')).resolves.toEqual({
      locked: false,
    });
    expect(redis.sadd).not.toHaveBeenCalled();
    expect(update).toHaveBeenCalledTimes(1);
  });

  it('ohne IP und ohne Redis → keine Sperre (kein Count-Fallback für anonyme Versuche)', async () => {
    const update = countIs(MAX_FAILED_LOGIN_ATTEMPTS);
    await expect(recordFailedLogin(ACCOUNT)).resolves.toEqual({ locked: false });
    expect(update).toHaveBeenCalledTimes(1);
  });

  it('fünf und mehr anonyme Fehlversuche in Folge sperren das Konto nie', async () => {
    let failedLoginCount = 0;
    tx.staffUser.update.mockImplementation(async ({ data }: { data: Record<string, unknown> }) => {
      if (data['lockedUntil']) throw new Error('Konto darf ohne IP nicht gesperrt werden');
      failedLoginCount += 1;
      return { failedLoginCount };
    });
    getRedisMock.mockReturnValue(makeRedis(0));
    for (let attempt = 0; attempt < MAX_FAILED_LOGIN_ATTEMPTS * 4; attempt++) {
      await expect(recordFailedLogin(ACCOUNT, null)).resolves.toEqual({ locked: false });
    }
    expect(failedLoginCount).toBe(MAX_FAILED_LOGIN_ATTEMPTS * 4);
  });
});

describe('resetFailedLogin', () => {
  it('setzt den Zähler zurück, fasst lockedUntil NICHT an', async () => {
    const update = countIs(0);
    await resetFailedLogin(ACCOUNT);
    expect(update).toHaveBeenCalledTimes(1);
    expect(update).toHaveBeenCalledWith({
      where: { id: USER_ID },
      data: { failedLoginCount: 0 },
    });
  });

  it('leert das Distinct-IP-Set (L-4: legitime Mehrfach-Logins summieren sich nicht)', async () => {
    const redis = makeRedis(0);
    getRedisMock.mockReturnValue(redis);
    countIs(0);
    await resetFailedLogin(ACCOUNT);
    expect(redis.del).toHaveBeenCalledWith(`staff-fail-ips:${USER_ID}`);
  });

  it('ohne Redis → kein Fehler', async () => {
    countIs(0);
    await expect(resetFailedLogin(ACCOUNT)).resolves.toBeUndefined();
  });

  it('F-06: ein gescheitertes Leeren des Sets wird geloggt, der Reset gelingt trotzdem', async () => {
    const redis = makeRedis(0);
    redis.del.mockRejectedValue(new Error('redis down'));
    getRedisMock.mockReturnValue(redis);
    const update = countIs(0);
    await expect(resetFailedLogin(ACCOUNT)).resolves.toBeUndefined();
    expect(update).toHaveBeenCalledTimes(1);
    expect(logWarn).toHaveBeenCalledExactlyOnceWith(
      { component: 'lockout', err: 'redis down' },
      'lockout: Redis-DEL der Fehlversuchs-IPs fehlgeschlagen',
    );
  });
});
