// Fachkatalog: FIBU-AKTEUR-001
// Fachkatalog: ACCESS-TENANT-RLS-001
// F6 (ADR 0016; Vertragsregel FIBU-AUDITOR-ACCESS-001 von fibu): Mit einer
// gültigen Sitzung eines Prüferkontos bleiben API-Routen, Server-Actions und
// Seiten-Guards der Staff-Oberfläche verschlossen. Echtes staffAuth() mit
// derselben Sitzungsprüfung wie in staff-account-kind.test.ts (Cookie, JWT und
// Datenbankzeile ersetzt); geprüft werden echte Route Handler. Gegenprobe: die
// Sitzung desselben Tokens als Mitarbeiterkonto kommt durch.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const mocks = vi.hoisted(() => ({
  cookies: vi.fn(),
  decode: vi.fn(),
  isTokenRevoked: vi.fn(),
  staffFindUnique: vi.fn(),
  withTenantContext: vi.fn(),
}));

vi.mock('react', async (importOriginal) => ({
  ...(await importOriginal<typeof import('react')>()),
  cache: <T>(fn: T) => fn,
}));
vi.mock('next/headers', () => ({ cookies: mocks.cookies, headers: async () => new Headers() }));
vi.mock('next-auth/jwt', () => ({ decode: mocks.decode }));
vi.mock('next-auth/providers/credentials', () => ({ default: (config: unknown) => config }));
vi.mock('next-auth', () => ({
  default: () => ({ handlers: {}, signIn: vi.fn(), signOut: vi.fn() }),
}));
vi.mock('bcryptjs', () => ({ compare: vi.fn(), hash: vi.fn() }));
vi.mock('../totp', () => ({ decryptTotpSecret: vi.fn(), verifyTotpCode: vi.fn() }));
vi.mock('../lockout', () => ({ resetFailedLogin: vi.fn() }));
vi.mock('../login-audit', () => ({ recordFailedLoginAudited: vi.fn(), auditIp: vi.fn() }));
vi.mock('../revocation', () => ({ isTokenRevoked: mocks.isTokenRevoked }));
vi.mock('../session-cookie', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../session-cookie')>()),
  STAFF_SESSION_COOKIE: 'staff-session',
  STAFF_SESSION_COOKIE_BASE: 'staff-session',
  STAFF_SESSION_JWT_DECODE_SALTS: ['staff-session'],
  STAFF_SESSION_JWT_SALT: 'staff-session',
  USE_SECURE_COOKIES: false,
  sessionCookieNameVariants: () => ['staff-session'],
  readSessionCookieValue: (
    jar: { get(name: string): { value: string } | undefined },
    names: string[],
  ) => names.map((name) => jar.get(name)?.value).find(Boolean) ?? null,
}));
vi.mock('../totp-replay', () => ({ consumeTotpCode: vi.fn() }));
// Die Sitzungsprüfung liest über den Unterpfad; `mocks.withTenantContext` unten zählt
// jeden Zugriff einer Route.
vi.mock('../staff-context', () => ({
  withStaffAccount: async (_account: unknown, fn: (tx: unknown) => unknown) =>
    fn({ staffUser: { findUnique: mocks.staffFindUnique } }),
}));
vi.mock('../webauthn', () => ({ authenticateStaffHardwareCredential: vi.fn() }));
// Kein Zugriff auf die Datenbank: Erreicht eine Route sie, scheitert der Test.
vi.mock('@taxtronik/db', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@taxtronik/db')>()),
  withTenantContext: mocks.withTenantContext,
}));
vi.mock('next/navigation', () => ({
  redirect: (href: string) => {
    throw new Error(`redirect:${href}`);
  },
  notFound: () => {
    throw new Error('NEXT_NOT_FOUND');
  },
}));

import { GET as benachrichtigungenGET } from '@/app/api/staff/notifications/count/route';
import { GET as dokumentGET } from '@/app/api/staff/documents/[id]/download/route';
import { staffActionGuard } from '@/server/actions/staff-action';
import { requireStaffSession } from '../staff-gate';
import { requireFibuAuditorPage } from '../fibu-auditor-page';
import { requireStaffPage } from '../staff-page';
import { UnauthorizedError } from '@/server/actions/action-error';

const STAFF_ID = '22222222-2222-4222-8222-222222222222';
const TENANT_ID = '11111111-1111-4111-8111-111111111111';
const DOKUMENT_ID = '33333333-3333-4333-8333-333333333333';

function token() {
  const jetzt = Math.floor(Date.now() / 1000);
  return {
    sub: STAFF_ID,
    email: 'erika.beispiel@example.test',
    name: 'Erika Beispiel',
    staffId: STAFF_ID,
    tenantId: TENANT_ID,
    fullName: 'Erika Beispiel',
    roles: [],
    permissions: [],
    authMethod: 'totp',
    authRevision: 0,
    iat: jetzt - 60,
    sessionIssuedAt: jetzt - 60,
    exp: jetzt + 3600,
  };
}

function konto(accountKind: 'STAFF' | 'FIBU_AUDITOR') {
  return {
    active: true,
    tenantId: TENANT_ID,
    authRevision: 0,
    hardwareOnlyEnabledAt: null,
    accountKind,
    roles: accountKind === 'FIBU_AUDITOR' ? [] : [{ role: 'EMPLOYEE' }],
    permissions: [],
  };
}

async function fehlerVon(aufruf: Promise<unknown>): Promise<unknown> {
  try {
    await aufruf;
    return null;
  } catch (fehler) {
    return fehler;
  }
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.cookies.mockResolvedValue({ get: () => ({ value: 'encoded-token' }) });
  mocks.isTokenRevoked.mockResolvedValue(false);
  mocks.decode.mockResolvedValue(token());
  mocks.staffFindUnique.mockResolvedValue(konto('FIBU_AUDITOR'));
  mocks.withTenantContext.mockRejectedValue(new Error('Datenbank erreicht'));
});

describe('F6: Prüferkonto mit gültiger Sitzung in der Staff-Oberfläche', () => {
  it('API-Routen unter /api/staff antworten 401, ohne die Datenbank zu erreichen', async () => {
    const zaehler = await benachrichtigungenGET();
    expect(zaehler.status).toBe(401);
    const download = await dokumentGET(
      new NextRequest(`https://kanzlei.example.test/api/staff/documents/${DOKUMENT_ID}/download`),
      { params: Promise.resolve({ id: DOKUMENT_ID }) },
    );
    expect(download.status).toBe(401);
    expect(mocks.withTenantContext).not.toHaveBeenCalled();
  });

  it('Server-Actions und Seiten-Guards weisen ab bzw. leiten in die Prüferansicht', async () => {
    expect(await fehlerVon(requireStaffSession())).toBeInstanceOf(UnauthorizedError);
    expect(await staffActionGuard()).toMatchObject({ ok: false });
    const seite = (await fehlerVon(requireStaffPage())) as Error;
    expect(seite.message).toMatch(/^redirect:/);
    await expect(requireFibuAuditorPage()).resolves.toMatchObject({
      user: { accountKind: 'FIBU_AUDITOR', staffId: STAFF_ID },
    });
  });

  it('Gegenprobe: dasselbe Token als Mitarbeiterkonto erreicht die Route', async () => {
    mocks.staffFindUnique.mockResolvedValue(konto('STAFF'));
    mocks.withTenantContext.mockResolvedValue({ unread: 0, latestUnreadAt: null });
    const zaehler = await benachrichtigungenGET();
    expect(zaehler.status).toBe(200);
    expect(mocks.withTenantContext).toHaveBeenCalledTimes(1);
  });
});
