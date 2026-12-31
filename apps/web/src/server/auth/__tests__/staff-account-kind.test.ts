// Fachkatalog: FIBU-AKTEUR-001
// Fachkatalog: ACCESS-TENANT-RLS-001
// Quelle 76ca3380; Vertragsregel FIBU-AUDITOR-ACCESS-001 von fibu (F5: Kontoart in
// der Konsole, Freigaben in fibu).
// Prüferkonten (staff_user.account_kind = FIBU_AUDITOR) melden sich über die
// Staff-Anmeldung an, erhalten aber nie eine Staff-Sitzung: staffAuth() weist sie
// ab, nur fibuAuditorAuth() liefert ihre Sitzung, mit denselben Gates.
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  returnTo: '',
  config: null as unknown,
  cookies: vi.fn(),
  decode: vi.fn(),
  isTokenRevoked: vi.fn(),
  staffFindUnique: vi.fn(),
}));

vi.mock('react', () => ({ cache: <T>(fn: T) => fn }));
vi.mock('next/headers', () => ({
  cookies: mocks.cookies,
  headers: async () => new Headers({ 'x-taxtronik-return-to': mocks.returnTo }),
}));
vi.mock('next-auth/jwt', () => ({ decode: mocks.decode }));
vi.mock('next-auth/providers/credentials', () => ({ default: (config: unknown) => config }));
vi.mock('next-auth', () => ({
  default: (config: unknown) => {
    mocks.config = config;
    return { handlers: {}, signIn: vi.fn(), signOut: vi.fn() };
  },
}));
vi.mock('bcryptjs', () => ({ compare: vi.fn() }));
vi.mock('@taxtronik/config', () => ({
  env: {
    AUTH_SECRET: 'test-auth-secret',
    NEXTAUTH_TRUST_HOST: true,
    NEXTAUTH_URL: 'https://kanzlei.example.test',
    NODE_ENV: 'test',
    STAFF_COOKIE_DOMAIN: undefined,
  },
}));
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
vi.mock('@/server/container', () => ({ evidenceService: { record: vi.fn() } }));
vi.mock('../totp-replay', () => ({ consumeTotpCode: vi.fn() }));
vi.mock('@taxtronik/db/tenant-context', async () =>
  (await import('./anmelde-kontext')).anmeldeKontext({
    tx: { staffUser: { findUnique: mocks.staffFindUnique } },
  }),
);
vi.mock('@/server/logger', () => ({ log: { warn: vi.fn(), info: vi.fn() } }));
vi.mock('@/server/rate-limit', () => ({
  getClientIp: vi.fn(),
  checkIpOrGlobalLimit: vi.fn(),
  checkStaffPasswordAccountLimit: vi.fn(),
  resetRateLimit: vi.fn(),
  staffPasswordAccountRateLimitKey: vi.fn(),
}));
vi.mock('../webauthn', () => ({ authenticateStaffHardwareCredential: vi.fn() }));

import { fibuAuditorAuth, staffAuth } from '../staff';
import { requireFibuAuditorPage } from '../fibu-auditor-page';

vi.mock('next/navigation', () => ({
  redirect: (href: string) => {
    throw new Error(`redirect:${href}`);
  },
}));

const STAFF_ID = '22222222-2222-4222-8222-222222222222';
const TENANT_ID = '11111111-1111-4111-8111-111111111111';

function token() {
  return {
    sub: STAFF_ID,
    email: 'pruefer@finanzamt.example',
    name: 'Prüfer Test',
    staffId: STAFF_ID,
    tenantId: TENANT_ID,
    fullName: 'Prüfer Test',
    roles: [],
    permissions: [],
    authMethod: 'totp',
    authRevision: 0,
    iat: Math.floor(Date.now() / 1000) - 60,
    sessionIssuedAt: Math.floor(Date.now() / 1000) - 60,
    exp: Math.floor(Date.now() / 1000) + 3600,
  };
}

function account(accountKind: 'STAFF' | 'FIBU_AUDITOR' | undefined, active = true) {
  return {
    active,
    tenantId: TENANT_ID,
    authRevision: 0,
    hardwareOnlyEnabledAt: null,
    ...(accountKind === undefined ? {} : { accountKind }),
    roles: accountKind === 'FIBU_AUDITOR' ? [] : [{ role: 'EMPLOYEE' }],
    permissions: [],
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.cookies.mockResolvedValue({ get: () => ({ value: 'encoded-token' }) });
  mocks.isTokenRevoked.mockResolvedValue(false);
  mocks.decode.mockResolvedValue(token());
});

describe('FIBU-AUDITOR-ACCESS-001: Kontoart trennt Staff-Sitzung und Prüferansicht', () => {
  it('liefert einem Prüferkonto keine Staff-Sitzung, nur die Prüfersitzung', async () => {
    mocks.staffFindUnique.mockResolvedValue(account('FIBU_AUDITOR'));
    await expect(staffAuth()).resolves.toBeNull();
    await expect(fibuAuditorAuth()).resolves.toMatchObject({
      user: { staffId: STAFF_ID, accountKind: 'FIBU_AUDITOR', roles: [], permissions: [] },
    });
  });

  it('liefert einem Mitarbeiterkonto keine Prüfersitzung', async () => {
    mocks.staffFindUnique.mockResolvedValue(account('STAFF'));
    await expect(staffAuth()).resolves.toMatchObject({ user: { accountKind: 'STAFF' } });
    await expect(fibuAuditorAuth()).resolves.toBeNull();
  });

  it('liest die Kontoart frisch aus der Datenbank, nicht aus dem Token', async () => {
    mocks.decode.mockResolvedValue({ ...token(), accountKind: 'STAFF' });
    mocks.staffFindUnique.mockResolvedValue(account('FIBU_AUDITOR'));
    await expect(staffAuth()).resolves.toBeNull();
    expect(mocks.staffFindUnique).toHaveBeenCalledWith(
      expect.objectContaining({
        select: expect.objectContaining({ accountKind: true }),
      }),
    );
  });

  it('weist ein deaktiviertes oder widerrufenes Prüferkonto ab', async () => {
    mocks.staffFindUnique.mockResolvedValue(account('FIBU_AUDITOR', false));
    await expect(fibuAuditorAuth()).resolves.toBeNull();
    mocks.staffFindUnique.mockResolvedValue(account('FIBU_AUDITOR'));
    mocks.isTokenRevoked.mockResolvedValue(true);
    await expect(fibuAuditorAuth()).resolves.toBeNull();
  });

  it('behandelt nur ein Test-Double ohne Kontoart als Mitarbeiterkonto', async () => {
    mocks.staffFindUnique.mockResolvedValue(account(undefined));
    await expect(staffAuth()).resolves.not.toBeNull();
    await expect(fibuAuditorAuth()).resolves.toBeNull();
  });

  it('schickt Staff zurück und ohne Prüfersitzung zur Anmeldung', async () => {
    mocks.staffFindUnique.mockResolvedValue(account('FIBU_AUDITOR'));
    await expect(requireFibuAuditorPage()).resolves.toMatchObject({
      user: { accountKind: 'FIBU_AUDITOR' },
    });
    mocks.staffFindUnique.mockResolvedValue(account('STAFF'));
    await expect(requireFibuAuditorPage()).rejects.toThrow('redirect:/staff/dashboard');
    mocks.cookies.mockResolvedValue({ get: () => undefined });
    // P15: nach der Anmeldung zurück zur aufgerufenen Seite.
    mocks.returnTo = '/staff/pruefer/f1/journal?seite=3';
    await expect(requireFibuAuditorPage()).rejects.toThrow(
      new Error('redirect:/staff/login?returnTo=%2Fstaff%2Fpruefer%2Ff1%2Fjournal%3Fseite%3D3'),
    );
  });
});
