// Fachkatalog: ACCESS-TENANT-RLS-001, CLIENT-MANDATE-LIFECYCLE-001.
// Real profile action, profile resolver, encrypted cookies and auth validation;
// only request/DB/Redis boundaries are simulated, including deliberate races.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  cookie: '',
  cutoffs: new Map<string, string>(),
  contacts: [] as Array<{
    id: string;
    tenantId: string;
    clientId: string;
    email: string;
    fullName: string;
    active: boolean;
    client: { name: string; allowActive: boolean; anonymizedAt: null; mandateEndedAt: null };
  }>,
  onTransaction: () => {},
  record: vi.fn(),
  update: vi.fn(),
}));
vi.mock('react', () => ({ cache: <T>(fn: T) => fn }));
vi.mock('next/navigation', () => ({
  redirect: (url: string) => {
    throw new Error(`REDIRECT:${url}`);
  },
}));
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
  default: () => ({ handlers: {}, signIn: vi.fn(), signOut: vi.fn() }),
}));
vi.mock('@taxtronik/config', () => ({
  env: {
    AUTH_SECRET: 'portal-profile-local-fixture-secret-32characters',
    NEXTAUTH_URL: 'http://localhost:3000',
    NEXTAUTH_TRUST_HOST: true,
    NODE_ENV: 'test',
  },
}));
vi.mock('../magic-link', () => ({ verifyMagicLink: vi.fn() }));
vi.mock('@/server/logger', () => ({ log: { warn: vi.fn() } }));
vi.mock('@/server/rate-limit', () => ({ getClientIp: vi.fn(), checkIpOrGlobalLimit: vi.fn() }));
vi.mock('@/server/container', () => ({ evidenceService: { record: h.record } }));
vi.mock('@/server/redis', () => ({
  getRedis: () => ({
    eval: async (_script: string, _keyCount: number, key: string, globalKey: string) => [
      h.cutoffs.get(key) ?? null,
      h.cutoffs.get(globalKey) ?? null,
      Date.now(),
    ],
    get: async (key: string) => h.cutoffs.get(key) ?? null,
    time: async () => [String(Math.floor(Date.now() / 1000)), String((Date.now() % 1000) * 1000)],
  }),
}));
vi.mock('@/server/db/prisma-owner', () => ({
  prismaOwner: {
    clientContact: {
      findUnique: async ({ where }: { where: { id: string } }) =>
        h.contacts.find((c) => c.id === where.id) ?? null,
    },
  },
}));
vi.mock('@taxtronik/db', () => ({
  withTenantContext: async (ctx: { actorId: string }, fn: (tx: unknown) => unknown) => {
    h.onTransaction();
    const matches = (
      contact: (typeof h.contacts)[number],
      where: { id?: string; tenantId?: string; email?: string },
    ) =>
      (!where.id || contact.id === where.id) &&
      (!where.tenantId || contact.tenantId === where.tenantId) &&
      (!where.email || contact.email === where.email) &&
      contact.active &&
      contact.client.allowActive;
    return fn({
      clientContact: {
        findFirst: async ({
          where,
        }: {
          where: { id?: string; tenantId?: string; email?: string };
        }) => h.contacts.find((c) => matches(c, where)) ?? null,
        findMany: async ({ where }: { where: { tenantId: string; email: string } }) =>
          h.contacts.filter((c) => matches(c, where)),
      },
      // app.portal_profile_switch: nur Ziele mit der Adresse des Kontakts im Kontext.
      $queryRaw: async (_sql: TemplateStringsArray, targetId: string) => {
        const { email } = h.contacts.find((c) => c.id === ctx.actorId)!;
        const target = h.contacts.find((c) => matches(c, { id: targetId, email }));
        if (!target) return [];
        h.update(target.id);
        return [
          {
            contactId: target.id,
            clientId: target.clientId,
            contactName: target.fullName,
            clientName: target.client.name,
          },
        ];
      },
    });
  },
}));

import { portalAuth, portalSessionSubject } from '../portal';
import { portalSessionFactory, writePortalSession } from '../portal-session';
import { switchPortalProfileAction } from '@/app/portal/(protected)/profile-actions';

const NOW = new Date('2026-09-06T12:00:00Z');
const A = '11111111-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222';
const VICTIM = '33333333-3333-4333-8333-333333333333';

async function login(id = A) {
  await writePortalSession(h.contacts.find((c) => c.id === id)!);
}
async function switchTo(id: string) {
  const data = new FormData();
  data.set('contactId', id);
  await expect(switchPortalProfileAction(data)).rejects.toThrow(/^REDIRECT:/);
}

beforeEach(async () => {
  vi.clearAllMocks();
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(NOW.getTime() - 60_000));
  h.cutoffs.clear();
  h.onTransaction = () => {};
  h.contacts = [A, B, VICTIM].map((id) => ({
    id,
    tenantId: 'tenant',
    clientId: `client-${id}`,
    fullName: `Contact ${id}`,
    active: true,
    email: id === VICTIM ? 'victim@example.test' : 'verified@example.test',
    client: { name: `Client ${id}`, allowActive: true, anonymizedAt: null, mandateEndedAt: null },
  }));
  await login();
  vi.setSystemTime(NOW);
});
afterEach(() => vi.useRealTimers());

describe('Portal profile switch retains its authenticated identity', () => {
  it('preserves a login following the cutoff in the same second across a switch', async () => {
    const loginMs = NOW.getTime() + 125;
    vi.setSystemTime(new Date(loginMs));
    h.cutoffs.set(`revoke:portal:${A}`, String(loginMs - 1));
    await login();
    vi.setSystemTime(new Date(loginMs + 300));
    await switchTo(B);
    expect((await portalAuth())?.user).toMatchObject({
      contactId: B,
      sessionOriginContactId: A,
      sessionIssuedAtMs: loginMs,
    });
    h.cutoffs.set(`revoke:portal:${B}`, String(loginMs + 1));
    expect(await portalAuth()).toBeNull();
  });

  it('cannot bypass an existing target cutoff without another Magic-Link login', async () => {
    h.cutoffs.set(`revoke:portal:${B}`, String(NOW.getTime() - 30_000));
    await switchTo(B);
    expect((await portalAuth())?.user.contactId).not.toBe(B);
    // A new proof of mailbox access after the cutoff can still log in.
    await login(B);
    expect((await portalAuth())?.user.contactId).toBe(B);
  });

  it('does not adopt another mailbox if the source email changes after authentication', async () => {
    h.onTransaction = () => {
      h.contacts[0]!.email = 'victim@example.test';
    };
    await switchTo(VICTIM);
    expect(await portalAuth()).toBeNull();
    expect(h.record).not.toHaveBeenCalled();
    expect(h.update).not.toHaveBeenCalled();
  });

  it('does not survive revocation of the login contact racing with the profile switch', async () => {
    h.onTransaction = () => {
      h.cutoffs.set(`revoke:portal:${A}`, String(NOW.getTime()));
    };
    await switchTo(B);
    expect(await portalAuth()).toBeNull();
  });

  it('retains the original login time and contact over repeated valid switches', async () => {
    await switchTo(B);
    expect((await portalAuth())?.user.contactId).toBe(B);
    expect(await portalSessionSubject()).toBe(A);
    vi.setSystemTime(new Date(NOW.getTime() + 60_000));
    await switchTo(A);
    expect((await portalAuth())?.user.contactId).toBe(A);
    h.cutoffs.set(`revoke:portal:${A}`, String(NOW.getTime() - 30_000));
    expect(await portalAuth()).toBeNull();
  });

  it('invalidates derived sessions when the verified login mailbox changes', async () => {
    await switchTo(B);
    h.contacts[0]!.email = 'new-owner@example.test';
    expect(await portalAuth()).toBeNull();
  });

  it('invalidates derived sessions when the original login contact is deactivated', async () => {
    await switchTo(B);
    h.contacts[0]!.active = false;
    expect(await portalAuth()).toBeNull();
  });

  // S-05 (a): Ein Profilwechsel übernimmt den Anmeldeanker und damit dessen
  // absolute 24-h-Grenze; er verlängert die Session nicht.
  it('keeps the original login anchor and 24 h limit across a profile switch at 23 h', async () => {
    const loginAt = Math.floor(NOW.getTime() / 1000) - 60;
    vi.setSystemTime(new Date((loginAt + 23 * 3_600) * 1000));
    await switchTo(B);
    expect((await portalAuth())?.user.contactId).toBe(B);
    await expect(portalSessionFactory.read()).resolves.toMatchObject({
      contactId: B,
      sessionIssuedAt: loginAt,
      sessionOriginContactId: A,
      exp: loginAt + 86_400,
    });

    vi.setSystemTime(new Date((loginAt + 86_400 + 1) * 1000));
    expect(await portalAuth()).toBeNull();
  });
});
