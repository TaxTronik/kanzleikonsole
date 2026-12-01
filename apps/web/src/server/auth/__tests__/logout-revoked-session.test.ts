// Fachkatalog: ACCESS-TENANT-RLS-001.
// Logout-Routen mit echter Session-Fabrik, echter Widerrufsprüfung und echtem
// Widerrufsschreiber; simuliert sind nur Request-, DB- und Redis-Grenze.
// Ein bereits widerrufenes oder überholtes Token darf den Widerrufsstichtag
// des Kontos nicht erneut vorschieben (sonst beendet sein Besitzer beliebig oft
// jede neue Sitzung); die Cookies werden trotzdem gelöscht.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { NextAuthConfig } from 'next-auth';
import { NextRequest } from 'next/server';

const h = vi.hoisted(() => ({
  configs: {} as Record<'staff' | 'portal', NextAuthConfig>,
  cookie: '',
  cutoffs: new Map<string, string>(),
  advanced: [] as string[],
  redisFailure: false,
  dbFailure: false,
  accountActive: true,
  authRevision: 0,
}));
vi.mock('react', () => ({ cache: <T>(fn: T) => fn }));
vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: () => ({ value: h.cookie }),
    getAll: () => [],
    set: vi.fn(),
  }),
}));
vi.mock('next-auth', () => ({
  default: (config: NextAuthConfig) => {
    h.configs[config.basePath?.endsWith('staff') ? 'staff' : 'portal'] = config;
    return { handlers: {}, signIn: vi.fn(), signOut: vi.fn() };
  },
}));
vi.mock('@taxtronik/config', () => ({
  env: {
    AUTH_SECRET: 'logout-revocation-local-fixture-secret-32chars',
    NEXTAUTH_URL: 'http://localhost:3000',
    NEXTAUTH_TRUST_HOST: true,
    NODE_ENV: 'test',
  },
  portalBaseUrl: 'http://localhost:3000',
}));
vi.mock('../magic-link', () => ({ verifyMagicLink: vi.fn() }));
vi.mock('../staff-login', () => ({ DEV_SKIP_TOTP: false, completeStaffLogin: vi.fn() }));
vi.mock('../webauthn', () => ({ authenticateStaffHardwareCredential: vi.fn() }));
vi.mock('@/server/logger', () => ({ log: { warn: vi.fn(), info: vi.fn(), error: vi.fn() } }));
vi.mock('@/server/rate-limit', () => ({
  getClientIp: vi.fn(),
  checkIpOrGlobalLimit: vi.fn(),
  resetRateLimit: vi.fn(),
}));
vi.mock('@/server/redis', () => ({
  getRedis: () => ({
    // Zwei Keys: Lesen des Stichtags (persönlich, global, Redis-Uhr).
    // Ein Key: atomares Vorschieben des Stichtags (revokeAllSessions).
    eval: async (_script: string, keyCount: number, key: string, globalKey: string) => {
      if (h.redisFailure) throw new Error('fixture Redis unavailable');
      if (keyCount === 2) {
        return [h.cutoffs.get(key) ?? null, h.cutoffs.get(globalKey) ?? null, Date.now()];
      }
      h.advanced.push(key);
      h.cutoffs.set(key, String(Date.now()));
      return 'OK';
    },
    get: async (key: string) => {
      if (h.redisFailure) throw new Error('fixture Redis unavailable');
      return h.cutoffs.get(key) ?? null;
    },
  }),
}));
vi.mock('@/server/db/prisma-owner', () => ({
  prismaOwner: {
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
    clientContact: {
      findUnique: async () => {
        if (h.dbFailure) throw new Error('fixture DB unavailable');
        return {
          active: h.accountActive,
          tenantId: 'tenant',
          clientId: 'client',
          email: 'contact@example.test',
          client: { allowActive: true, anonymizedAt: null, mandateEndedAt: null },
        };
      },
    },
  },
}));

import { staffAuth } from '../staff';
import { portalAuth } from '../portal';
import { PORTAL_SESSION_COOKIE, STAFF_SESSION_COOKIE } from '../session-cookie';
import { POST as staffLogout } from '@/app/api/staff/force-logout/route';
import { POST as portalLogout } from '@/app/api/portal/logout/route';

const NOW = new Date('2026-09-06T12:00:00Z');
type Surface = 'staff' | 'portal';
const SURFACES = {
  staff: {
    auth: staffAuth,
    logout: staffLogout,
    path: '/api/staff/force-logout',
    cookie: STAFF_SESSION_COOKIE,
    key: 'revoke:staff:staff',
  },
  portal: {
    auth: portalAuth,
    logout: portalLogout,
    path: '/api/portal/logout',
    cookie: PORTAL_SESSION_COOKIE,
    key: 'revoke:portal:contact',
  },
};

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  h.cookie = '';
  h.cutoffs.clear();
  h.advanced = [];
  h.redisFailure = false;
  h.dbFailure = false;
  h.accountActive = true;
  h.authRevision = 0;
});
afterEach(() => vi.useRealTimers());

/** Cookie wie von der Session-Fabrik, ausgestellt `ageMs` vor NOW. */
async function issueCookie(surface: Surface, ageMs = 60_000) {
  const config = h.configs[surface];
  vi.setSystemTime(new Date(NOW.getTime() - ageMs));
  h.cookie = await config.jwt!.encode!({
    secret: config.secret!,
    salt: config.cookies!.sessionToken!.name!,
    maxAge: 86_400,
    token: {
      sessionIssuedAt: Math.floor(Date.now() / 1000),
      sessionIssuedAtMs: Date.now(),
      sub: surface,
      tenantId: 'tenant',
      fullName: 'Fixture',
      ...(surface === 'staff'
        ? {
            staffId: 'staff',
            roles: ['EMPLOYEE'],
            permissions: [],
            authMethod: 'totp',
            authRevision: 0,
          }
        : {
            contactId: 'contact',
            sessionOriginContactId: 'contact',
            clientId: 'client',
            email: 'contact@example.test',
          }),
    },
  });
  vi.setSystemTime(NOW);
}

function logout(surface: Surface) {
  const { logout: post, path, cookie } = SURFACES[surface];
  return post(
    new NextRequest(`http://localhost:3000${path}`, {
      method: 'POST',
      headers: {
        'sec-fetch-site': 'same-origin',
        origin: 'http://localhost:3000',
        cookie: `${cookie}=${h.cookie}`,
      },
    }),
  );
}

describe.each<Surface>(['staff', 'portal'])('%s-Logout und Sitzungswiderruf', (surface) => {
  const { auth, cookie, key } = SURFACES[surface];

  it('gültige Sitzung: widerruft alle Sitzungen und löscht die Cookies', async () => {
    await issueCookie(surface);
    expect(await auth()).not.toBeNull();

    const response = await logout(surface);

    expect(response.status).toBe(303);
    expect(h.advanced).toEqual([key]);
    expect(response.cookies.get(cookie)?.value).toBe('');
    expect(await auth()).toBeNull();
  });

  it('Token vor dem Widerrufsstichtag: Cookies gelöscht, kein erneuter Widerruf', async () => {
    await issueCookie(surface);
    const cutoff = String(NOW.getTime() - 30_000);
    h.cutoffs.set(key, cutoff);
    expect(await auth()).toBeNull();

    const response = await logout(surface);

    expect(response.status).toBe(303);
    expect(response.cookies.get(cookie)?.value).toBe('');
    expect(h.advanced).toEqual([]);
    // Eine nach dem Stichtag begonnene Sitzung bleibt unberührt.
    expect(h.cutoffs.get(key)).toBe(cutoff);
  });

  it('Token vor dem globalen Stichtag (revoke:all): kein erneuter Widerruf', async () => {
    await issueCookie(surface);
    h.cutoffs.set('revoke:all', String(NOW.getTime() - 30_000));

    const response = await logout(surface);

    expect(response.status).toBe(303);
    expect(response.cookies.get(cookie)?.value).toBe('');
    expect(h.advanced).toEqual([]);
  });

  it('deaktiviertes Konto: kein erneuter Widerruf', async () => {
    await issueCookie(surface);
    h.accountActive = false;

    const response = await logout(surface);

    expect(response.status).toBe(303);
    expect(response.cookies.get(cookie)?.value).toBe('');
    expect(h.advanced).toEqual([]);
  });

  it('Redis-Ausfall: meldet keinen Erfolg (503), löscht aber die Cookies', async () => {
    await issueCookie(surface);
    h.redisFailure = true;

    const response = await logout(surface);

    expect(response.status).toBe(503);
    await expect(response.json()).resolves.toEqual({ error: 'session_revocation_unavailable' });
    expect(response.cookies.get(cookie)?.value).toBe('');
    expect(h.advanced).toEqual([]);
  });

  it('DB-Ausfall: meldet keinen Erfolg (503) statt den Widerruf still zu überspringen', async () => {
    await issueCookie(surface);
    h.dbFailure = true;

    const response = await logout(surface);

    expect(response.status).toBe(503);
    expect(response.cookies.get(cookie)?.value).toBe('');
    expect(h.advanced).toEqual([]);
  });
});

describe('staff-Logout: überholte authRevision', () => {
  it('Token mit älterer authRevision schiebt den Stichtag nicht vor', async () => {
    await issueCookie('staff');
    h.authRevision = 1;
    expect(await staffAuth()).toBeNull();

    const response = await logout('staff');

    expect(response.status).toBe(303);
    expect(response.cookies.get(STAFF_SESSION_COOKIE)?.value).toBe('');
    expect(h.advanced).toEqual([]);
  });
});
