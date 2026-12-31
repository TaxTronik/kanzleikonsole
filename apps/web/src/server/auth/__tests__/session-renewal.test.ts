// Fachkatalog: ACCESS-TENANT-RLS-001.
// Exercise the real Auth.js HTTP session action and JWT codec across renewal. The portal renews
// nothing; its sessions live in the database (portal-anmeldung-db.test.ts).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Auth } from '@auth/core';
import type { NextAuthConfig } from 'next-auth';
import { encode as legacyEncode, type JWT } from 'next-auth/jwt';
import { NextRequest } from 'next/server';

const h = vi.hoisted(() => ({
  config: null as unknown as NextAuthConfig,
  cookie: '',
  cutoff: null as string | null,
  redisOffsetMs: 0,
  redisFailure: false,
  accountActive: true,
  dbFailure: false,
  authRevision: 0,
  checkPasswordAction: vi.fn(),
  completeStaffLogin: vi.fn(),
}));
vi.mock('react', () => ({ cache: <T>(fn: T) => fn }));
vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: () => ({ value: h.cookie }),
    getAll: () => [],
    set: (_name: string, value: string) => {
      h.cookie = value;
    },
  }),
}));
vi.mock('next-auth', () => ({
  default: (config: NextAuthConfig) => {
    h.config = config;
    return { handlers: {}, signIn: vi.fn(), signOut: vi.fn() };
  },
}));
vi.mock('@taxtronik/config', () => ({
  env: {
    AUTH_SECRET: 'session-renewal-local-fixture-secret-32chars',
    NEXTAUTH_URL: 'http://localhost:3000',
    NEXTAUTH_TRUST_HOST: true,
    NODE_ENV: 'test',
  },
}));
vi.mock('@/app/staff/(auth)/login/actions', () => ({
  checkPasswordAction: h.checkPasswordAction,
}));
// R-04: Der Formularpfad löst das Ticket über den Staff-Login-Service ein; hier
// zählt nur das daraus ausgestellte Cookie.
vi.mock('../staff-login', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../staff-login')>()),
  completeStaffLogin: h.completeStaffLogin,
}));
vi.mock('../totp', () => ({ decryptTotpSecret: vi.fn(), verifyTotpCode: vi.fn() }));
vi.mock('../lockout', () => ({ resetFailedLogin: vi.fn() }));
vi.mock('../login-audit', () => ({ recordFailedLoginAudited: vi.fn(), auditIp: vi.fn() }));
vi.mock('../totp-replay', () => ({ consumeTotpCode: vi.fn() }));
vi.mock('../webauthn', () => ({ authenticateStaffHardwareCredential: vi.fn() }));
vi.mock('@/server/container', () => ({ evidenceService: { record: vi.fn() } }));
vi.mock('@/server/logger', () => ({ log: { warn: vi.fn(), info: vi.fn() } }));
vi.mock('@/server/rate-limit', () => ({
  getClientIp: vi.fn(),
  checkIpOrGlobalLimit: vi.fn(),
  checkStaffPasswordAccountLimit: vi.fn(),
  resetRateLimit: vi.fn(),
  staffPasswordAccountRateLimitKey: vi.fn(),
}));
vi.mock('@/server/redis', () => ({
  getRedis: () => ({
    eval_ro: async () => {
      if (h.redisFailure) throw new Error('fixture Redis unavailable');
      // Persönlicher und globaler Stichtag (revoke:all), dann die Redis-Uhr.
      return [h.cutoff, null, Date.now() + h.redisOffsetMs];
    },
    time: async () => {
      if (h.redisFailure) throw new Error('fixture Redis unavailable');
      const time = Date.now() + h.redisOffsetMs;
      return [String(Math.floor(time / 1000)), String((time % 1000) * 1000)];
    },
    get: async () => {
      if (h.redisFailure) throw new Error('fixture Redis unavailable');
      return h.cutoff;
    },
  }),
}));
vi.mock('@taxtronik/db/tenant-context', async () =>
  (await import('./anmelde-kontext')).anmeldeKontext({
    tx: {
      staffUser: {
        findUnique: async () => {
          if (h.dbFailure) throw new Error('fixture DB unavailable');
          return {
            active: h.accountActive,
            tenantId: 'tenant',
            authRevision: h.authRevision,
            hardwareOnlyEnabledAt: null,
            roles: [{ role: 'EMPLOYEE' }],
            permissions: [],
          };
        },
      },
    },
  }),
);

import { staffAuth } from '../staff';
import { POST as staffPasswordPost } from '@/app/staff/(auth)/login/password/route';
import { STAFF_SESSION_COOKIE } from '../session-cookie';

const NOW = new Date('2026-09-06T12:00:00Z');

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  h.cutoff = null;
  h.redisOffsetMs = 0;
  h.redisFailure = false;
  h.dbFailure = false;
  h.accountActive = true;
  h.authRevision = 0;
  h.cookie = '';
  h.checkPasswordAction.mockResolvedValue({ ok: true, devSkip: true, loginTicket: 't'.repeat(43) });
  h.completeStaffLogin.mockResolvedValue({
    id: 'staff',
    email: 'staff@example.test',
    name: 'Fixture',
    staffId: 'staff',
    tenantId: 'tenant',
    fullName: 'Fixture',
    roles: ['EMPLOYEE'],
    permissions: [],
    authMethod: 'dev_skip_totp',
    authRevision: 0,
  });
});
afterEach(() => vi.useRealTimers());

/**
 * Cookie wie von der Session-Fabrik ausgestellt (`current`) oder wie von
 * früheren Versionen (`legacy`: Auth.js-encode ohne Laufzeitgrenze, etwa ohne
 * Anmeldeanker oder nach einer früheren gleitenden Erneuerung).
 */
async function issueCookie(
  extra: JWT = {},
  ageMs = 60_000,
  issuer: 'current' | 'legacy' = 'current',
) {
  const { config } = h;
  vi.setSystemTime(new Date(NOW.getTime() - ageMs));
  const encode = issuer === 'legacy' ? legacyEncode : config.jwt!.encode!;
  h.cookie = await encode({
    secret: config.secret!,
    salt: config.cookies!.sessionToken!.name!,
    maxAge: 86_400,
    token: {
      sessionIssuedAt: Math.floor(Date.now() / 1000),
      sub: 'staff',
      tenantId: 'tenant',
      fullName: 'Fixture',
      staffId: 'staff',
      roles: ['EMPLOYEE'],
      permissions: [],
      authMethod: 'totp',
      authRevision: 0,
      ...extra,
    },
  });
  vi.setSystemTime(NOW);
}

async function decodeCookie() {
  const { config } = h;
  return config.jwt!.decode!({
    token: h.cookie,
    secret: config.secret!,
    salt: config.cookies!.sessionToken!.name!,
  });
}

async function renew() {
  const { config } = h;
  const name = config.cookies!.sessionToken!.name!;
  const response = await Auth(
    new Request(`http://localhost:3000${config.basePath}/session`, {
      headers: { cookie: `${name}=${h.cookie}` },
    }),
    {
      ...config,
      providers: [],
      trustHost: true,
      logger: { error: vi.fn(), warn: vi.fn(), debug: vi.fn() },
    },
  );
  const cookie = response.headers.getSetCookie().find((value) => value.startsWith(`${name}=`));
  if (cookie) h.cookie = cookie.split(';')[0]!.slice(name.length + 1);
  return response.json();
}

describe('staff session renewal', () => {
  it('accepts a directly issued login cookie and preserves its revocation time after renewal', async () => {
    // ACCESS-TENANT-RLS-001: Abmeldung und erneute Anmeldung in derselben Sekunde.
    const loginMs = NOW.getTime() + 501;
    h.redisOffsetMs = 750;
    vi.setSystemTime(new Date(loginMs - h.redisOffsetMs));
    h.cutoff = String(loginMs - 1);
    const response = await staffPasswordPost(
      new NextRequest('http://localhost:3000/staff/login/password', {
        method: 'POST',
        body: new URLSearchParams({
          email: 'staff@example.test',
          password: 'synthetic-password',
        }),
      }),
    );
    expect(response.status).toBe(303);
    h.cookie = response.cookies.get(STAFF_SESSION_COOKIE)!.value;

    expect(await staffAuth()).not.toBeNull();
    expect(await decodeCookie()).toMatchObject({ sessionIssuedAtMs: loginMs });
    vi.setSystemTime(new Date(NOW.getTime() + 60_000));
    expect(await renew()).not.toBeNull();
    expect(await decodeCookie()).toMatchObject({ sessionIssuedAtMs: loginMs });
    h.cutoff = String(loginMs);
    expect(await staffAuth()).toBeNull();
    expect(await renew()).toBeNull();
    expect(h.cookie).toBe('');
  });

  it('deletes a revoked unexpired cookie instead of renewing it', async () => {
    await issueCookie();
    h.cutoff = String(NOW.getTime() - 30_000);
    expect(await staffAuth()).toBeNull();
    expect(await renew()).toBeNull();
    expect(h.cookie).toBe('');
    expect(await staffAuth()).toBeNull();
  });

  it('preserves the initial issue time when a healthy cookie is renewed', async () => {
    await issueCookie();
    expect(await renew()).not.toBeNull();
    h.cutoff = String(NOW.getTime() - 30_000);
    expect(await staffAuth()).toBeNull();
    expect(await renew()).toBeNull();
  });

  it('retains a valid session across repeated refreshes', async () => {
    await issueCookie();
    expect(await renew()).not.toBeNull();
    vi.setSystemTime(new Date(NOW.getTime() + 10_000));
    expect(await renew()).not.toBeNull();
    expect(await staffAuth()).not.toBeNull();
  });

  it.each([null, String(NOW.getTime() - 120_000)])(
    'requires a new login for legacy cookies even when iat follows the cutoff %s',
    async (cutoff) => {
      await issueCookie({ sessionIssuedAt: undefined }, 60_000, 'legacy');
      h.cutoff = cutoff;
      expect(await staffAuth()).toBeNull();
      expect(await renew()).toBeNull();
      expect(h.cookie).toBe('');
    },
  );

  it('does not issue a replacement when Redis cannot establish the current state', async () => {
    await issueCookie();
    h.redisFailure = true;
    expect(await renew()).toBeNull();
    expect(h.cookie).toBe('');
  });

  it.each(['inactive', 'database'] as const)(
    'does not renew an %s account state',
    async (reason) => {
      await issueCookie();
      h.accountActive = reason !== 'inactive';
      h.dbFailure = reason === 'database';
      expect(await renew()).toBeNull();
      expect(h.cookie).toBe('');
    },
  );

  it('rejects malformed original issue times without falling back to a newer iat', async () => {
    await issueCookie({ sessionIssuedAt: 'invalid' }, 60_000, 'legacy');
    expect(await renew()).toBeNull();
  });

  it.each(['invalid', NOW.getTime() - 1_000, NOW.getTime() + 1])(
    'rejects a malformed, inconsistent or future millisecond login anchor %s',
    async (sessionIssuedAtMs) => {
      await issueCookie({ sessionIssuedAtMs }, 0, 'legacy');
      expect(await staffAuth()).toBeNull();
      expect(await renew()).toBeNull();
    },
  );

  it('clears expired cookies', async () => {
    await issueCookie({}, 2 * 86_400_000);
    expect(await renew()).toBeNull();
    expect(h.cookie).toBe('');
  });

  // S-05 (a): absolute Laufzeit von 24 h ab der ursprünglichen Anmeldung.
  it('does not extend a renewal at 23 h beyond the original login + 24 h', async () => {
    await issueCookie({}, 23 * 3_600_000);
    const loginAt = Math.floor(NOW.getTime() / 1000) - 23 * 3_600;

    const session = await renew();
    expect(session).not.toBeNull();
    expect(session.expires).toBe(new Date((loginAt + 86_400) * 1000).toISOString());
    await expect(decodeCookie()).resolves.toMatchObject({
      sessionIssuedAt: loginAt,
      exp: loginAt + 86_400,
    });

    vi.setSystemTime(new Date((loginAt + 86_400 + 1) * 1000));
    expect(await staffAuth()).toBeNull();
    expect(await renew()).toBeNull();
    expect(h.cookie).toBe('');
  });

  it('rejects a cookie 24 h after login even if a former renewal extended its exp', async () => {
    const loginAt = Math.floor(NOW.getTime() / 1000) - 86_400 - 60;
    await issueCookie({ sessionIssuedAt: loginAt }, 60_000, 'legacy');
    expect(await staffAuth()).toBeNull();
    expect(await renew()).toBeNull();
    expect(h.cookie).toBe('');
  });
});

it('does not renew a staff cookie with an obsolete authentication revision', async () => {
  await issueCookie();
  h.authRevision = 1;
  expect(await renew()).toBeNull();
});
