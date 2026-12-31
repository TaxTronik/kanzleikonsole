// Fachkatalog: ACCESS-TENANT-RLS-001
// S-09: Staff-Konten dürfen weder über die Meldung noch über die Antwortzeit
// ermittelbar sein. Echte Passwort-Action, lokaler Formularpfad, Rate-Limiter
// und Lockout; ersetzt sind Persistenz, Redis und der Hashvergleich
// (gezählt, mit dem übergebenen Hash). Seit R-04 prüfen nur noch diese beiden
// Einstiege ein Passwort; Credentials-Provider und Enrollment lösen Tickets ein.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

interface Account {
  id: string;
  tenantId: string;
  email: string;
  fullName: string;
  active: boolean;
  passwordHash: string;
  authRevision: number;
  totpSecretEnc: string | null;
  totpEnrolledAt: Date | null;
  totpSetupStartedAt: Date | null;
  totpBackupCodes: string[];
  hardwareOnlyEnabledAt: Date | null;
  lockedUntil: Date | null;
  failedLoginCount: number;
  roles: { role: string }[];
  permissions: { permission: string }[];
}

const h = vi.hoisted(() => ({
  account: null as unknown as Account,
  compare: vi.fn(),
  evidence: vi.fn(),
  counters: new Map<string, { count: number; until: number }>(),
  // Fragen an die Datenbank vor dem Kanzleikontext, mit ihren Werten.
  lookups: [] as unknown[],
  // Irgendein Konto der Instanz trägt noch einen bcrypt-Hash.
  bcryptInUse: false,
  // Antwortfenster jeder Ablehnung; öffnet sofort, solange ein Test es nicht hält.
  answerWindow: vi.fn<() => Promise<void>>(),
}));

vi.mock('next/headers', () => ({
  headers: async () => new Headers({ 'x-forwarded-for': '203.0.113.9' }),
  cookies: vi.fn(),
}));
vi.mock('next/navigation', () => ({ redirect: vi.fn() }));
vi.mock('next-auth/providers/credentials', () => ({ default: (config: unknown) => config }));
vi.mock('next-auth', () => ({
  AuthError: class AuthError extends Error {},
  default: () => ({ handlers: {}, signIn: vi.fn(), signOut: vi.fn() }),
}));
vi.mock('bcryptjs', () => ({
  compare: h.compare,
  default: { compare: h.compare, hash: vi.fn() },
}));
// Der Passwortvergleich läuft im Worker-Thread-Pool; hier wie zuvor gegen die
// bcryptjs-Attrappe dieses Tests (gezählt), die Fehlerklassen bleiben echt.
vi.mock('../password-hash-pool', async (importOriginal) => {
  const bcrypt = (await import('bcryptjs')).default;
  return {
    ...(await importOriginal<typeof import('../password-hash-pool')>()),
    comparePasswordHash: (password: string, hash: string) => bcrypt.compare(password, hash),
  };
});
vi.mock('../anti-timing', () => ({ antiTimingDelay: h.answerWindow }));
vi.mock('qrcode', () => ({ default: { toDataURL: vi.fn() } }));
vi.mock('@taxtronik/config', () => ({
  env: {
    AUTH_SECRET: 'test-only-staff-enumeration-secret',
    NEXTAUTH_URL: 'https://staff.example.test',
    NODE_ENV: 'production',
    TRUST_PROXY_REQUIRED: true,
    TRUST_PROXY_HOPS: 1,
  },
}));
vi.mock('../totp', () => ({
  decryptTotpSecret: () => 'secret',
  verifyTotpCode: () => true,
  generateTotpSecret: vi.fn(),
  buildTotpUri: vi.fn(),
  encryptTotpSecret: vi.fn(),
}));
vi.mock('../totp-replay', () => ({ consumeTotpCode: async () => true }));
vi.mock('../revocation', () => ({ isTokenRevoked: vi.fn() }));
vi.mock('../webauthn', () => ({
  authenticateStaffHardwareCredential: vi.fn(),
  beginHardwareLogin: vi.fn(),
  isAuthenticationResponse: vi.fn(),
  isHardwareAccessConfigured: vi.fn(),
}));
vi.mock('@/server/container', () => ({ evidenceService: { record: h.evidence } }));
vi.mock('@/server/logger', () => ({ log: { warn: vi.fn(), error: vi.fn(), info: vi.fn() } }));
vi.mock('@/server/redis', () => ({
  getRedis: () => ({
    eval: async (_script: string, _keys: number, key: string, window: string) => {
      let entry = h.counters.get(key);
      if (!entry || entry.until <= Date.now()) {
        entry = { count: 0, until: Date.now() + Number(window) * 1000 };
        h.counters.set(key, entry);
      }
      entry.count++;
      return [entry.count, Math.ceil((entry.until - Date.now()) / 1000)];
    },
    sadd: async () => 1,
    scard: async () => 1,
    expire: async () => 1,
    del: async (key: string) => (h.counters.delete(key) ? 1 : 0),
  }),
}));

function update({ data }: { data: Record<string, unknown> }) {
  const { failedLoginCount, ...rest } = data;
  Object.assign(h.account, rest);
  if (typeof failedLoginCount === 'number') h.account.failedLoginCount = failedLoginCount;
  else if (failedLoginCount) h.account.failedLoginCount += 1;
  return structuredClone(h.account);
}

vi.mock('@taxtronik/db/tenant-context', async () => {
  const { anmeldeKontext } = await import('./anmelde-kontext');
  return anmeldeKontext({
    tx: { staffUser: { update, findFirst: async () => structuredClone(h.account) } },
    konto: (slug, email) => {
      h.lookups.push(slug, email);
      return slug === 'default' && email === h.account.email ? structuredClone(h.account) : null;
    },
    bcryptInUse: () => {
      h.lookups.push('bcrypt');
      return h.bcryptInUse;
    },
  });
});

import { ARGON2ID_PARAMETERS, decodeArgon2id } from '@taxtronik/crypto/password-hash';
import { probeHash } from '@/__tests__/probe-hash';
import { checkPasswordAction } from '@/app/staff/(auth)/login/actions';
import { POST as passwordFormRoute } from '@/app/staff/(auth)/login/password/route';
import { staffPasswordAccountRateLimitKey } from '@/server/rate-limit';
import { DUMMY_BCRYPT_HASH, DUMMY_PASSWORD_HASH } from '../staff-password';
import {
  PasswordHashPoolSaturatedError,
  PasswordHashPoolUnavailableError,
} from '../password-hash-pool';

const NOW = new Date('2026-10-05T09:00:00Z');
const ACCOUNT_HASH = probeHash('richtiges-passwort');

function account(overrides: Partial<Account> = {}): Account {
  return {
    id: '11111111-1111-4111-8111-111111111111',
    tenantId: 'tenant-1',
    email: 'ziel@example.test',
    fullName: 'Ziel',
    active: true,
    passwordHash: ACCOUNT_HASH,
    authRevision: 0,
    totpSecretEnc: 'encrypted-secret',
    totpEnrolledAt: null,
    totpSetupStartedAt: new Date(NOW.getTime() - 60_000),
    totpBackupCodes: [],
    hardwareOnlyEnabledAt: null,
    lockedUntil: null,
    failedLoginCount: 0,
    roles: [{ role: 'EMPLOYEE' }],
    permissions: [],
    ...overrides,
  };
}

interface Attempt {
  tenantSlug: string;
  email: string;
  password: string;
  account: Account;
  /** Das Konto hat sein Passwortkontingent (20 Versuche je zehn Minuten) verbraucht. */
  exhausted?: true;
}

// Bewusst mit RICHTIGEM Passwort für die unzulässigen Konten: auch dann
// unterscheidet sich weder Meldung noch Hashaufwand vom falschen Passwort.
const CASES: Record<string, Attempt> = {
  'unbekannte Kanzlei': {
    tenantSlug: 'andere-kanzlei',
    email: 'ziel@example.test',
    password: 'richtiges-passwort',
    account: account(),
  },
  'unbekanntes Konto': {
    tenantSlug: 'default',
    email: 'niemand@example.test',
    password: 'richtiges-passwort',
    account: account(),
  },
  'deaktiviertes Konto': {
    tenantSlug: 'default',
    email: 'ziel@example.test',
    password: 'richtiges-passwort',
    account: account({ active: false }),
  },
  'gesperrtes Konto': {
    tenantSlug: 'default',
    email: 'ziel@example.test',
    password: 'richtiges-passwort',
    account: account({ lockedUntil: new Date(NOW.getTime() + 60_000) }),
  },
  'Hardware-only-Konto': {
    tenantSlug: 'default',
    email: 'ziel@example.test',
    password: 'richtiges-passwort',
    account: account({ hardwareOnlyEnabledAt: NOW }),
  },
  'erschöpftes Passwortkontingent': {
    tenantSlug: 'default',
    email: 'ziel@example.test',
    password: 'richtiges-passwort',
    account: account(),
    exhausted: true,
  },
  'falsches Passwort': {
    tenantSlug: 'default',
    email: 'ziel@example.test',
    password: 'falsches-passwort',
    account: account(),
  },
};

/** Ausgangslage eines Falls; IP-Limits sind kontounabhängig und hier nicht Gegenstand. */
function prepare(attempt: Attempt) {
  h.account = attempt.account;
  h.counters.clear();
  if (attempt.exhausted) {
    h.counters.set(`rl:${staffPasswordAccountRateLimitKey(attempt.account.id)}`, {
      count: 20,
      until: NOW.getTime() + 600_000,
    });
  }
}

const ENTRY_POINTS = {
  checkPasswordAction: (a: Attempt) => checkPasswordAction(a.email, a.password, a.tenantSlug),
  'POST /staff/login/password': async (a: Attempt) => {
    const response = await passwordFormRoute(
      new NextRequest('https://staff.example.test/staff/login/password', {
        method: 'POST',
        body: new URLSearchParams({
          email: a.email,
          password: a.password,
          tenantSlug: a.tenantSlug,
        }),
      }),
    );
    return { status: response.status, location: response.headers.get('location') };
  },
};

const EXPECTED_REJECTION = {
  checkPasswordAction: { ok: false, error: 'Ungültige Anmeldedaten.' },
  'POST /staff/login/password': {
    status: 303,
    location: '/staff/login?error=password-invalid',
  },
};

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  vi.clearAllMocks();
  h.counters.clear();
  h.lookups.length = 0;
  h.bcryptInUse = false;
  h.compare.mockImplementation(
    async (plain: string, hashed: string) => hashed === probeHash(plain),
  );
  h.evidence.mockResolvedValue(undefined);
  h.answerWindow.mockResolvedValue(undefined);
});
afterEach(() => vi.useRealTimers());

describe('S-09: Staff-Konten sind weder über Meldung noch Antwortzeit ermittelbar', () => {
  it('Dummy-Hashes haben die Kosten der echten: aktuelle argon2id-Parameter, bcrypt 12', async () => {
    vi.useRealTimers(); // bcryptjs rechnet asynchron in setImmediate-Schritten
    expect(decodeArgon2id(DUMMY_PASSWORD_HASH)!.settings).toMatchObject(ARGON2ID_PARAMETERS);
    const bcrypt = await vi.importActual<typeof import('bcryptjs')>('bcryptjs');
    expect(bcrypt.getRounds(DUMMY_BCRYPT_HASH)).toBe(12);
    await expect(bcrypt.compare('richtiges-passwort', DUMMY_BCRYPT_HASH)).resolves.toBe(false);
  }, 30_000);

  describe.each(Object.keys(ENTRY_POINTS) as Array<keyof typeof ENTRY_POINTS>)('%s', (entry) => {
    it.each(Object.keys(CASES))(
      '%s: generische Ablehnung mit genau einem Hashvergleich',
      async (name) => {
        const attempt = CASES[name]!;
        prepare(attempt);

        await expect(ENTRY_POINTS[entry](attempt)).resolves.toEqual(EXPECTED_REJECTION[entry]);

        expect(h.compare).toHaveBeenCalledTimes(1);
        const [plain, hash] = h.compare.mock.calls[0]!;
        expect(plain).toBe(attempt.password);
        // Nur ein zulässiges Konto wird gegen seinen eigenen Hash geprüft.
        expect(hash).toBe(name === 'falsches Passwort' ? ACCOUNT_HASH : DUMMY_PASSWORD_HASH);
      },
    );

    it('liefert für alle Fälle dieselbe Antwort', async () => {
      const results = [];
      for (const attempt of Object.values(CASES)) {
        prepare(attempt);
        results.push(JSON.stringify(await ENTRY_POINTS[entry](attempt)));
      }
      expect(new Set(results).size).toBe(1);
      expect(h.compare).toHaveBeenCalledTimes(Object.keys(CASES).length);
    });
  });

  // Nur zu einem Konto gibt es Zähler und Protokolleintrag zu schreiben. Ohne das Fenster
  // käme die Ablehnung eines falschen Passworts um diese Arbeit später.
  it.each(Object.keys(CASES))(
    '%s: Die Ablehnung wartet das Antwortfenster ab, das nach dem Vergleich beginnt',
    async (name) => {
      const order: string[] = [];
      let open = () => {};
      prepare(CASES[name]!);
      h.compare.mockImplementation(async () => {
        order.push('Vergleich');
        return false;
      });
      h.evidence.mockImplementation(async () => {
        order.push('Protokoll');
      });
      h.answerWindow.mockImplementation(() => {
        order.push('Fenster');
        return new Promise<void>((resolve) => {
          open = resolve;
        });
      });

      const rejected = ENTRY_POINTS.checkPasswordAction(CASES[name]!).then((result) => {
        order.push('Antwort');
        return result;
      });
      const beforeAnswer = ['Vergleich', 'Fenster'];
      if (name === 'falsches Passwort') beforeAnswer.push('Protokoll');
      await vi.waitFor(() => expect(order).toEqual(beforeAnswer));
      await vi.advanceTimersByTimeAsync(60_000);
      expect(order).toEqual(beforeAnswer);

      open();
      await expect(rejected).resolves.toEqual(EXPECTED_REJECTION.checkPasswordAction);
      expect(order).toEqual([...beforeAnswer, 'Antwort']);
    },
  );

  it('stellt vor dem Passwortvergleich für jeden Fall dieselben Fragen', async () => {
    for (const attempt of Object.values(CASES)) {
      prepare(attempt);
      h.lookups.length = 0;
      await ENTRY_POINTS.checkPasswordAction(attempt);
      expect(h.lookups).toEqual([attempt.tenantSlug, attempt.email, 'bcrypt']);
    }
  });

  // Solange irgendein Konto noch einen bcrypt-Hash trägt, kostet jeder Versuch
  // einen argon2id- und einen bcrypt-Vergleich. Mit nur einem Vergleich verriete
  // die Antwortzeit, dass es das Konto mit dem alten Hash gibt.
  const altesKonto: Attempt = {
    ...CASES['falsches Passwort']!,
    account: account({ passwordHash: '$2b$12$hash-des-kontos' }),
  };
  it.each([...Object.entries(CASES), ['falsches Passwort, alter Hash', altesKonto] as const])(
    'Mischbestand, %s: je ein Vergleich argon2id und bcrypt',
    async (name, attempt) => {
      prepare(attempt);
      h.bcryptInUse = true;

      await expect(ENTRY_POINTS.checkPasswordAction(attempt)).resolves.toEqual(
        EXPECTED_REJECTION.checkPasswordAction,
      );

      expect(h.compare.mock.calls).toEqual([
        [attempt.password, name === 'falsches Passwort' ? ACCOUNT_HASH : DUMMY_PASSWORD_HASH],
        [attempt.password, attempt === altesKonto ? '$2b$12$hash-des-kontos' : DUMMY_BCRYPT_HASH],
      ]);
    },
  );

  it.each([
    ['ausgelastet', () => new PasswordHashPoolSaturatedError()],
    ['gestört', () => new PasswordHashPoolUnavailableError()],
  ])(
    'Passwortprüfung %s: dieselbe Ablehnung für jedes Konto, kein gezählter Fehlversuch',
    async (_case, error) => {
      const failedBefore = CASES['falsches Passwort']!.account.failedLoginCount;
      for (const entry of Object.keys(ENTRY_POINTS) as Array<keyof typeof ENTRY_POINTS>) {
        for (const attempt of Object.values(CASES)) {
          prepare(attempt);
          h.compare.mockRejectedValueOnce(error());
          await expect(ENTRY_POINTS[entry](attempt)).resolves.toEqual(EXPECTED_REJECTION[entry]);
        }
      }
      // Ungeprüfte Versuche zählen weder für den Lockout noch ins Audit.
      expect(h.evidence).not.toHaveBeenCalled();
      expect(CASES['falsches Passwort']!.account.failedLoginCount).toBe(failedBefore);
      expect(h.compare).toHaveBeenCalledTimes(2 * Object.keys(CASES).length);
    },
  );

  it('erschöpftes Kontingent: kein Passworttest, kein Fehlversuch, keine Sperre', async () => {
    const attempt = CASES['erschöpftes Passwortkontingent']!;
    prepare(attempt);
    // Auch das richtige Passwort wird nicht mehr gegen den Kontohash geprüft.
    for (const password of ['richtiges-passwort', 'geraten-1', 'geraten-2']) {
      await expect(ENTRY_POINTS.checkPasswordAction({ ...attempt, password })).resolves.toEqual(
        EXPECTED_REJECTION.checkPasswordAction,
      );
    }
    expect(h.compare.mock.calls.map(([, hash]) => hash)).toEqual(
      Array(3).fill(DUMMY_PASSWORD_HASH),
    );
    expect(h.evidence).not.toHaveBeenCalled();
    expect(attempt.account.failedLoginCount).toBe(0);
    expect(attempt.account.lockedUntil).toBeNull();
  });

  // ACCESS-TENANT-RLS-001: Server-Action-Argumente sind zur Laufzeit untypisiert.
  // Ein Objekt wie `{ not: '' }` statt eines Werts darf weder eine Kanzlei noch
  // ein Konto auswählen und ändert weder Meldung noch Hashaufwand.
  const OPERATOR = { not: '' } as unknown as string;
  it.each([
    [
      'Kanzlei',
      { tenantSlug: OPERATOR, email: 'ziel@example.test', password: 'richtiges-passwort' },
      DUMMY_PASSWORD_HASH,
    ],
    [
      'E-Mail',
      { tenantSlug: 'default', email: OPERATOR, password: 'richtiges-passwort' },
      DUMMY_PASSWORD_HASH,
    ],
    [
      'Passwort',
      { tenantSlug: 'default', email: 'ziel@example.test', password: OPERATOR },
      ACCOUNT_HASH,
    ],
  ])(
    'Operator-Objekt als %s: generische Ablehnung, kein Objekt erreicht die Datenbank',
    async (name, raw, expectedHash) => {
      h.account = account();
      await expect(checkPasswordAction(raw.email, raw.password, raw.tenantSlug)).resolves.toEqual(
        EXPECTED_REJECTION.checkPasswordAction,
      );
      expect(h.lookups.every((value) => value === null || typeof value === 'string')).toBe(true);
      expect(h.compare).toHaveBeenCalledTimes(1);
      const [plain, hash] = h.compare.mock.calls[0]!;
      expect(hash).toBe(expectedHash);
      // Nur ein nicht-String-Passwort wird durch die leere Zeichenkette ersetzt.
      expect(plain).toBe(name === 'Passwort' ? '' : raw.password);
    },
  );

  it('protokolliert Fehlversuche weiterhin nur für das existierende zulässige Konto', async () => {
    for (const attempt of Object.values(CASES)) {
      h.account = attempt.account;
      await checkPasswordAction(attempt.email, attempt.password, attempt.tenantSlug);
    }
    expect(h.evidence).toHaveBeenCalledTimes(1);
    expect(h.evidence.mock.calls[0]![1]).toMatchObject({
      action: 'auth.login.failure',
      after: { reason: 'password' },
    });
  });
});
