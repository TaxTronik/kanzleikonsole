// Fachkatalog: FIBU-AKTEUR-001
//
// Regressionstest aus 76ca3380 (Vertragsregel FIBU-POST-STEPUP-001 von fibu);
// die Aktionsschlüssel kommen seit F5 aus dem vendorten Vertrag (STP_AKTIONEN).
//
// Erneute Anmeldung vor kritischen Aktionen: Ausstellen (TOTP und
// Sicherheitsschlüssel) und Einlösen (requireStepUp) mit der echten Logik aus
// step-up.ts und step-up-grant.ts. Ersetzt sind nur die Grenzen: Datenbank
// (Tenant-Transaktion mit Rollback, Bestätigungstabelle mit den Regeln der
// Migration: Bindung, Ablauf per Uhr, einmaliges Einlösen), Audit-Kette,
// Redis (Kontingente, TOTP-Replay, Zeremonien) und die WebAuthn-Kryptoprüfung.
// Die SQL-Seite derselben Regeln prüft packages/db staff-step-up-grant.test.ts
// gegen PostgreSQL unter RLS.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  HardwareAccessUnavailableError,
  HardwareAccessVerificationError,
} from '../webauthn-shared';

type Grant = {
  id: string;
  tenantId: string;
  staffUserId: string;
  sessionRef: string;
  action: string;
  method: string;
  confirmedAt: Date;
  expiresAt: Date;
  consumedAt: Date | null;
};
type Ceremony = {
  id: string;
  purpose: string;
  staffId: string;
  tenantId: string;
  authRevision?: number;
  binding?: string;
};
type AuditEvent = {
  action: string;
  resourceType: string;
  resourceId: string;
  after?: Record<string, unknown>;
};

const h = vi.hoisted(() => ({
  now: 0,
  grants: [] as Grant[],
  audits: [] as AuditEvent[],
  ceremonies: new Map<string, Ceremony>(),
  usedTotp: new Set<string>(),
  totpStoreDown: false,
  validCode: '123456',
  secondFactorOk: true,
  beginLimitOk: true,
  resets: [] as string[],
  account: null as null | Record<string, unknown>,
  keyUpdateCount: 1,
  assertionError: null as Error | null,
  metadataLocks: [] as bigint[],
  sequence: 0,
}));

vi.mock('@taxtronik/config', () => ({ env: { AUTH_SECRET: 'test-only-step-up-secret' } }));
vi.mock('@/server/logger', () => ({ log: { warn: vi.fn(), error: vi.fn(), info: vi.fn() } }));
vi.mock('../staff-login', () => ({ DEV_SKIP_TOTP: false }));

// Tenant-Transaktion: alles innerhalb (Bestätigungen, Audit) rollt bei einem
// Fehler zurück, wie bei PostgreSQL.
vi.mock('@taxtronik/db/tenant-context', () => ({
  withTenantContext: async (_ctx: unknown, fn: (tx: unknown) => Promise<unknown>) => {
    const grants = structuredClone(h.grants);
    const audits = h.audits.length;
    const tx = {
      staffUser: { findFirst: async () => structuredClone(h.account) },
      staffWebAuthnCredential: { updateMany: async () => ({ count: h.keyUpdateCount }) },
    };
    try {
      return await fn(tx);
    } catch (error) {
      h.grants = grants;
      h.audits.length = audits;
      throw error;
    }
  },
}));

vi.mock('@taxtronik/db/staff-step-up', () => ({
  insertStaffStepUpGrant: async (
    _tx: unknown,
    input: Omit<Grant, 'id' | 'confirmedAt' | 'expiresAt' | 'consumedAt'> & { ttlSeconds: number },
  ) => {
    const grant: Grant = {
      id: `grant-${++h.sequence}`,
      tenantId: input.tenantId,
      staffUserId: input.staffUserId,
      sessionRef: input.sessionRef,
      action: input.action,
      method: input.method,
      confirmedAt: new Date(h.now),
      expiresAt: new Date(h.now + input.ttlSeconds * 1000),
      consumedAt: null,
    };
    h.grants.push(grant);
    return { id: grant.id, confirmedAt: grant.confirmedAt, expiresAt: grant.expiresAt };
  },
  consumeStaffStepUpGrant: async (
    _tx: unknown,
    b: { tenantId: string; staffUserId: string; sessionRef: string; action: string },
  ) => {
    const grant = h.grants
      .filter(
        (g) =>
          g.tenantId === b.tenantId &&
          g.staffUserId === b.staffUserId &&
          g.sessionRef === b.sessionRef &&
          g.action === b.action &&
          g.consumedAt === null &&
          g.expiresAt.getTime() > h.now,
      )
      .at(-1);
    if (!grant) return null;
    grant.consumedAt = new Date(h.now);
    return {
      id: grant.id,
      method: grant.method,
      confirmedAt: grant.confirmedAt,
      consumedAt: grant.consumedAt,
    };
  },
}));

vi.mock('@/server/actions/audit', () => ({
  audit: async (_tx: unknown, _g: unknown, event: AuditEvent) => {
    h.audits.push(event);
    return {};
  },
}));

vi.mock('@/server/rate-limit', () => ({
  checkRateLimit: async () => ({ ok: h.beginLimitOk, remaining: 0, retryAfter: 0 }),
  checkStaffSecondFactorAccountLimit: async () => ({
    ok: h.secondFactorOk,
    remaining: 0,
    retryAfter: 0,
  }),
  resetRateLimit: async (key: string) => {
    h.resets.push(key);
  },
  staffSecondFactorAccountRateLimitKey: (id: string) => `staff-second-factor-account:${id}`,
}));

vi.mock('../totp', () => ({
  decryptTotpSecret: () => 'secret',
  verifyTotpCode: (code: string) => code === h.validCode,
}));
vi.mock('../totp-replay', () => ({
  consumeTotpCode: async (staffId: string, code: string) => {
    if (h.totpStoreDown) return null;
    const key = `${staffId}:${code}`;
    if (h.usedTotp.has(key)) return false;
    h.usedTotp.add(key);
    return true;
  },
}));

// Zeremonien wie in webauthn-ceremony.ts: einmalig, alle Bindungsfelder müssen
// exakt passen. Die Kryptoprüfung selbst ist ersetzt.
vi.mock('../webauthn', async () => {
  const shared = await import('../webauthn-shared');
  return {
    HardwareAccessUnavailableError: shared.HardwareAccessUnavailableError,
    HardwareAccessVerificationError: shared.HardwareAccessVerificationError,
    beginHardwareModeAssertion: async (input: Ceremony & { credentials: unknown[] }) => {
      const id = `ceremony-${++h.sequence}`;
      h.ceremonies.set(id, { ...input, id });
      return { ceremonyId: id, options: { challenge: 'c', allowCredentials: input.credentials } };
    },
    consumeHardwareCeremony: async (input: Omit<Ceremony, 'id'> & { ceremonyId: string }) => {
      const stored = h.ceremonies.get(input.ceremonyId);
      h.ceremonies.delete(input.ceremonyId);
      if (!stored) {
        throw new shared.HardwareAccessVerificationError(
          'Die Schlüssel-Anfrage ist ungültig oder abgelaufen.',
        );
      }
      if (
        stored.purpose !== input.purpose ||
        stored.staffId !== input.staffId ||
        stored.tenantId !== input.tenantId ||
        stored.authRevision !== input.authRevision ||
        stored.binding !== input.binding
      ) {
        throw new shared.HardwareAccessVerificationError(
          'Die Schlüssel-Anfrage passt nicht zu diesem Vorgang.',
        );
      }
      return { ...stored, version: 1, challenge: 'c', origin: 'https://x', rpID: 'x' };
    },
    verifyHardwareAssertion: async (input: { credential: { signCount: bigint } }) => {
      if (h.assertionError) throw h.assertionError;
      return { newSignCount: input.credential.signCount + 1n, metadataSerial: 7n };
    },
    lockMatchingHardwareMetadataSerial: async (_tx: unknown, serial: bigint) => {
      h.metadataLocks.push(serial);
    },
    isAuthenticationResponse: (value: unknown) =>
      !!value && typeof value === 'object' && typeof (value as { id?: unknown }).id === 'string',
  };
});

import { toActionError } from '@/server/actions/to-action-error';
import type { StaffCtx } from '@/server/actions/staff-action';
import {
  beginStepUp,
  confirmStepUp,
  requireStepUp,
  resolveStepUpMethod,
  STEP_UP_TTL_SECONDS,
  StepUpRejectedError,
  StepUpRequiredError,
  stepUpSessionRef,
} from '../step-up';

const TENANT = '11111111-1111-4111-8111-111111111111';
const ALICE = '22222222-2222-4222-8222-222222222222';
const BOB = '33333333-3333-4333-8333-333333333333';
const LOGIN_MS = 1_800_000_000_123;
const KEY_ID = 'credential-id-alice-0001';

function ctx(
  overrides: Partial<StaffCtx['session']['user']> = {},
  staffId: string = ALICE,
): StaffCtx {
  const user = {
    id: staffId,
    email: 'a@example.test',
    name: 'A',
    fullName: 'A',
    tenantId: TENANT,
    staffId,
    roles: [],
    permissions: [],
    authMethod: 'totp' as const,
    authRevision: 3,
    sessionIssuedAt: Math.floor(LOGIN_MS / 1000),
    sessionIssuedAtMs: LOGIN_MS,
    ...overrides,
  };
  return {
    session: { user, expires: '' } as StaffCtx['session'],
    ctx: { tenantId: TENANT, actorId: staffId, actorType: 'STAFF' },
    tenantId: TENANT,
    staffId,
  };
}

const key = {
  id: 'key-row-1',
  credentialId: KEY_ID,
  aaguid: '00000000-0000-4000-8000-000000000001',
  publicKey: new Uint8Array([1]),
  signCount: 10n,
  webauthnUserId: 'w',
  transports: ['usb'],
  deviceType: 'singleDevice',
  backedUp: false,
  attestationFormat: 'packed',
  attestationVerifiedAt: new Date(0),
  authenticatorVersion: 1n,
};

function totpAccount() {
  return {
    authRevision: 3,
    hardwareOnlyEnabledAt: null,
    lockedUntil: null,
    totpSecretEnc: 'enc',
    totpEnrolledAt: new Date(0),
    hardwareCredentials: [],
  };
}

function hardwareAccount() {
  return { ...totpAccount(), hardwareOnlyEnabledAt: new Date(0), hardwareCredentials: [key] };
}

const keyCtx = () => ctx({ authMethod: 'security_key' });
const failures = () => h.audits.filter((a) => a.action === 'auth.step_up.failure');
const lastFailureReason = () => failures().at(-1)?.after?.['reason'];

async function rejected(promise: Promise<unknown>): Promise<StepUpRejectedError> {
  const error = await promise.then(
    () => null,
    (caught: unknown) => caught,
  );
  expect(error).toBeInstanceOf(StepUpRejectedError);
  return error as StepUpRejectedError;
}

async function requireFails(promise: Promise<unknown>) {
  const error = await promise.then(
    () => null,
    (caught: unknown) => caught,
  );
  expect(error).toBeInstanceOf(StepUpRequiredError);
  expect(toActionError(error)).toMatchObject({ ok: false, errorCode: 'STEP_UP_REQUIRED' });
}

beforeEach(() => {
  h.now = Date.UTC(2026, 11, 16, 9, 0, 0);
  h.grants = [];
  h.audits = [];
  h.ceremonies.clear();
  h.usedTotp.clear();
  h.totpStoreDown = false;
  h.secondFactorOk = true;
  h.beginLimitOk = true;
  h.resets = [];
  h.account = totpAccount();
  h.keyUpdateCount = 1;
  h.assertionError = null;
  h.metadataLocks = [];
});

describe('Bestätigungsweg folgt dem Anmeldeweg', () => {
  const totp = { hardwareOnlyEnabledAt: null, totpSecretEnc: 'e', totpEnrolledAt: new Date(0) };
  const hardware = { ...totp, hardwareOnlyEnabledAt: new Date(0) };

  it.each([
    ['security_key', hardware, false, 'security_key'],
    ['totp', hardware, false, null],
    ['backup_code', hardware, false, null],
    ['totp', totp, false, 'totp'],
    ['backup_code', totp, false, 'totp'],
    [undefined, totp, false, 'totp'],
    ['security_key', totp, false, null],
    ['dev_skip_totp', totp, false, null],
    ['dev_skip_totp', totp, true, 'dev_skip_totp'],
    ['totp', { ...totp, totpEnrolledAt: null }, false, null],
  ] as const)('Sitzung %s, Konto %o, DEV_SKIP_TOTP %s → %s', (method, account, dev, expected) => {
    expect(resolveStepUpMethod(method, account, dev)).toBe(expected);
  });
});

describe('Bindung an die Sitzung', () => {
  it('ist stabil je Sitzung und unterscheidet Person, Anmeldung, Revision und Anmeldeart', () => {
    const ref = stepUpSessionRef(ctx().session);
    expect(ref).toMatch(/^[0-9a-f]{64}$/);
    expect(stepUpSessionRef(ctx().session)).toBe(ref);
    expect(stepUpSessionRef(ctx({}, BOB).session)).not.toBe(ref);
    expect(stepUpSessionRef(ctx({ sessionIssuedAtMs: LOGIN_MS + 1 }).session)).not.toBe(ref);
    expect(stepUpSessionRef(ctx({ authRevision: 4 }).session)).not.toBe(ref);
    expect(stepUpSessionRef(ctx({ authMethod: 'backup_code' }).session)).not.toBe(ref);
  });

  it('gibt Altsitzungen ohne präzisen Anmeldezeitpunkt keine Kennung', () => {
    expect(stepUpSessionRef(ctx({ sessionIssuedAtMs: undefined }).session)).toBeNull();
  });
});

describe('TOTP-Weg', () => {
  it('stellt nach gültigem Code eine einmalige, fünf Minuten gültige Bestätigung aus', async () => {
    const g = ctx();
    expect(await beginStepUp(g, 'FIBU_BATCH_POST')).toEqual({ method: 'totp' });
    const confirmed = await confirmStepUp(g, 'FIBU_BATCH_POST', { method: 'totp', code: '123456' });

    expect(confirmed).toEqual({
      action: 'FIBU_BATCH_POST',
      method: 'totp',
      expiresAt: new Date(h.now + STEP_UP_TTL_SECONDS * 1000).toISOString(),
    });
    expect(h.grants).toEqual([
      expect.objectContaining({
        tenantId: TENANT,
        staffUserId: ALICE,
        sessionRef: stepUpSessionRef(g.session),
        action: 'FIBU_BATCH_POST',
        method: 'totp',
      }),
    ]);
    expect(h.audits).toEqual([
      expect.objectContaining({
        action: 'auth.step_up.confirm',
        resourceType: 'staff_step_up_grant',
        resourceId: h.grants[0]!.id,
        after: expect.objectContaining({ action: 'FIBU_BATCH_POST', method: 'totp' }),
      }),
    ]);
    // Wie nach einer Anmeldung: der bewiesene Faktor setzt das Kontingent zurück.
    expect(h.resets).toEqual([`staff-second-factor-account:${ALICE}`]);
  });

  it('lehnt einen falschen Code ab und protokolliert das ohne den Code', async () => {
    const error = await rejected(
      confirmStepUp(ctx(), 'FIBU_BATCH_POST', { method: 'totp', code: '654321' }),
    );
    expect(error.reason).toBe('invalid_code');
    expect(toActionError(error)).toEqual({
      ok: false,
      error: 'Der Code ist ungültig oder abgelaufen.',
    });
    expect(h.grants).toEqual([]);
    expect(failures()).toEqual([
      expect.objectContaining({
        resourceType: 'staff_user',
        resourceId: ALICE,
        after: { action: 'FIBU_BATCH_POST', method: 'totp', reason: 'invalid_code' },
      }),
    ]);
    expect(JSON.stringify(h.audits)).not.toContain('654321');
  });

  it('nimmt denselben Code kein zweites Mal an (Wiederholung)', async () => {
    const g = ctx();
    await confirmStepUp(g, 'FIBU_BATCH_POST', { method: 'totp', code: '123456' });
    const error = await rejected(
      confirmStepUp(g, 'FIBU_EXPORT', { method: 'totp', code: '123456' }),
    );
    expect(error.reason).toBe('replay');
    expect(h.grants).toHaveLength(1);
  });

  it('teilt den Replay-Speicher mit der Anmeldung', async () => {
    h.usedTotp.add(`${ALICE}:123456`); // Code hat schon die Anmeldung getragen
    const error = await rejected(
      confirmStepUp(ctx(), 'FIBU_BATCH_POST', { method: 'totp', code: '123456' }),
    );
    expect(error.reason).toBe('replay');
  });

  it('prüft nichts mehr, wenn das gemeinsame Zweitfaktor-Kontingent erschöpft ist', async () => {
    h.secondFactorOk = false;
    const error = await rejected(
      confirmStepUp(ctx(), 'FIBU_BATCH_POST', { method: 'totp', code: '123456' }),
    );
    expect(error.reason).toBe('rate_limited');
    expect(toActionError(error)).toMatchObject({ errorCode: 'RATE_LIMITED' });
    expect(h.usedTotp.size).toBe(0);
  });

  it('weist ab, wenn der Replay-Speicher nicht erreichbar ist (fail-closed)', async () => {
    h.totpStoreDown = true;
    const error = await rejected(
      confirmStepUp(ctx(), 'FIBU_BATCH_POST', { method: 'totp', code: '123456' }),
    );
    expect(error.reason).toBe('unavailable');
    expect(h.grants).toEqual([]);
  });

  it.each(['', '12345', '1234567', 'ABCDEFGHIJ', 123456])(
    'weist das Format %j ab (auch keine Wiederherstellungscodes)',
    async (code) => {
      const error = await rejected(
        confirmStepUp(ctx(), 'FIBU_BATCH_POST', { method: 'totp', code }),
      );
      expect(error.reason).toBe('invalid_code');
    },
  );
});

describe('Sicherheitsschlüssel-Weg', () => {
  beforeEach(() => {
    h.account = hardwareAccount();
  });

  const response = (id = KEY_ID) => ({ id, type: 'public-key', response: {} });

  it('startet eine an Aktion und Sitzung gebundene Zeremonie mit den eigenen Schlüsseln', async () => {
    const g = keyCtx();
    const challenge = await beginStepUp(g, 'FIBU_REVERSAL');
    expect(challenge).toMatchObject({ method: 'security_key', ceremonyId: expect.any(String) });
    const ceremony = [...h.ceremonies.values()][0]!;
    expect(ceremony).toMatchObject({
      purpose: 'step-up',
      staffId: ALICE,
      tenantId: TENANT,
      authRevision: 3,
      binding: `step-up:FIBU_REVERSAL:${stepUpSessionRef(g.session)}`,
    });
  });

  it('stellt nach gültiger Assertion aus und schreibt den Zähler unter dem MDS-Stand fort', async () => {
    const g = keyCtx();
    const challenge = await beginStepUp(g, 'FIBU_REVERSAL');
    if (challenge.method !== 'security_key') throw new Error('Schlüssel erwartet');
    const confirmed = await confirmStepUp(g, 'FIBU_REVERSAL', {
      method: 'security_key',
      ceremonyId: challenge.ceremonyId,
      response: response(),
    });
    expect(confirmed).toMatchObject({ action: 'FIBU_REVERSAL', method: 'security_key' });
    expect(h.metadataLocks).toEqual([7n]);
    expect(h.grants).toEqual([expect.objectContaining({ method: 'security_key' })]);
    expect(h.audits.map((a) => a.action)).toEqual(['auth.step_up.confirm']);
  });

  it('verbraucht die Zeremonie: dieselbe Antwort gilt nicht zweimal', async () => {
    const g = keyCtx();
    const challenge = await beginStepUp(g, 'FIBU_REVERSAL');
    if (challenge.method !== 'security_key') throw new Error('Schlüssel erwartet');
    const proof = {
      method: 'security_key',
      ceremonyId: challenge.ceremonyId,
      response: response(),
    } as const;
    await confirmStepUp(g, 'FIBU_REVERSAL', proof);
    const error = await rejected(confirmStepUp(g, 'FIBU_REVERSAL', proof));
    expect(error.reason).toBe('verification_failed');
    expect(h.grants).toHaveLength(1);
  });

  it('lehnt eine Zeremonie für eine andere Aktion ab (falsche Aktion)', async () => {
    const g = keyCtx();
    const challenge = await beginStepUp(g, 'FIBU_EXPORT');
    if (challenge.method !== 'security_key') throw new Error('Schlüssel erwartet');
    const error = await rejected(
      confirmStepUp(g, 'FIBU_AUDITOR_GRANT', {
        method: 'security_key',
        ceremonyId: challenge.ceremonyId,
        response: response(),
      }),
    );
    expect(error.reason).toBe('verification_failed');
    expect(error.message).toBe('Die Schlüssel-Anfrage passt nicht zu diesem Vorgang.');
    expect(h.grants).toEqual([]);
  });

  it('lehnt eine Zeremonie aus einer anderen Sitzung ab', async () => {
    const challenge = await beginStepUp(keyCtx(), 'FIBU_EXPORT');
    if (challenge.method !== 'security_key') throw new Error('Schlüssel erwartet');
    const otherSession = ctx({ authMethod: 'security_key', sessionIssuedAtMs: LOGIN_MS + 5 });
    const error = await rejected(
      confirmStepUp(otherSession, 'FIBU_EXPORT', {
        method: 'security_key',
        ceremonyId: challenge.ceremonyId,
        response: response(),
      }),
    );
    expect(error.reason).toBe('verification_failed');
  });

  it('protokolliert eine gescheiterte Prüfung und stellt nichts aus', async () => {
    h.assertionError = new HardwareAccessVerificationError();
    const g = keyCtx();
    const challenge = await beginStepUp(g, 'FIBU_SETTINGS');
    if (challenge.method !== 'security_key') throw new Error('Schlüssel erwartet');
    const error = await rejected(
      confirmStepUp(g, 'FIBU_SETTINGS', {
        method: 'security_key',
        ceremonyId: challenge.ceremonyId,
        response: response(),
      }),
    );
    expect(error.reason).toBe('verification_failed');
    expect(lastFailureReason()).toBe('verification_failed');
    expect(h.grants).toEqual([]);
  });

  it('rollt bei parallel verwendetem Schlüssel zurück (Zähler-CAS)', async () => {
    h.keyUpdateCount = 0;
    const g = keyCtx();
    const challenge = await beginStepUp(g, 'FIBU_SETTINGS');
    if (challenge.method !== 'security_key') throw new Error('Schlüssel erwartet');
    const error = await rejected(
      confirmStepUp(g, 'FIBU_SETTINGS', {
        method: 'security_key',
        ceremonyId: challenge.ceremonyId,
        response: response(),
      }),
    );
    expect(error.reason).toBe('counter_conflict');
    expect(h.grants).toEqual([]);
    expect(h.audits.map((a) => a.action)).toEqual(['auth.step_up.failure']);
  });

  it('nimmt nur aktive Schlüssel des eigenen Kontos', async () => {
    const g = keyCtx();
    const challenge = await beginStepUp(g, 'FIBU_SETTINGS');
    if (challenge.method !== 'security_key') throw new Error('Schlüssel erwartet');
    const error = await rejected(
      confirmStepUp(g, 'FIBU_SETTINGS', {
        method: 'security_key',
        ceremonyId: challenge.ceremonyId,
        response: response('credential-id-of-bob-0001'),
      }),
    );
    expect(error.reason).toBe('unknown_key');
  });

  it('meldet einen nicht verfügbaren Hardware-Zugang', async () => {
    h.assertionError = new HardwareAccessUnavailableError();
    const g = keyCtx();
    const challenge = await beginStepUp(g, 'FIBU_SETTINGS');
    if (challenge.method !== 'security_key') throw new Error('Schlüssel erwartet');
    const error = await rejected(
      confirmStepUp(g, 'FIBU_SETTINGS', {
        method: 'security_key',
        ceremonyId: challenge.ceremonyId,
        response: response(),
      }),
    );
    expect(error.reason).toBe('unavailable');
  });
});

describe('Ablehnungen vor jeder Prüfung', () => {
  it('kennt nur Aktionen aus dem Katalog', async () => {
    const error = await rejected(beginStepUp(ctx(), 'DELETE_EVERYTHING'));
    expect(error.reason).toBe('unknown_action');
    expect(failures().at(-1)?.after).toEqual({
      action: null,
      method: null,
      reason: 'unknown_action',
    });
  });

  it('verlangt den Weg der Sitzung: TOTP-Nachweis für ein Hardware-Konto gilt nicht', async () => {
    h.account = hardwareAccount();
    const error = await rejected(
      confirmStepUp(keyCtx(), 'FIBU_EXPORT', { method: 'totp', code: '123456' }),
    );
    expect(error.reason).toBe('method_mismatch');
    expect(h.usedTotp.size).toBe(0);
  });

  it('lehnt eine Passwort-Sitzung für ein inzwischen Hardware-only-Konto ab', async () => {
    h.account = hardwareAccount();
    expect((await rejected(beginStepUp(ctx(), 'FIBU_EXPORT'))).reason).toBe('method_mismatch');
  });

  it('lehnt eine veraltete Sitzung ab (Auth-Revision)', async () => {
    h.account = { ...totpAccount(), authRevision: 4 };
    expect((await rejected(beginStepUp(ctx(), 'FIBU_EXPORT'))).reason).toBe('session');
  });

  it('lehnt eine Sitzung ohne präzisen Anmeldezeitpunkt ab', async () => {
    const g = ctx({ sessionIssuedAtMs: undefined });
    expect((await rejected(beginStepUp(g, 'FIBU_EXPORT'))).reason).toBe('session');
  });

  it('lehnt gesperrte und deaktivierte Konten ab', async () => {
    h.account = { ...totpAccount(), lockedUntil: new Date(Date.now() + 60_000) };
    expect((await rejected(beginStepUp(ctx(), 'FIBU_EXPORT'))).reason).toBe('account');
    h.account = null;
    expect((await rejected(beginStepUp(ctx(), 'FIBU_EXPORT'))).reason).toBe('session');
  });

  it('begrenzt die Anzahl der Dialogstarts', async () => {
    h.beginLimitOk = false;
    expect((await rejected(beginStepUp(ctx(), 'FIBU_EXPORT'))).reason).toBe('rate_limited');
  });
});

describe('requireStepUp (Einlösen in der kritischen Aktion)', () => {
  const issue = (g: StaffCtx, action = 'FIBU_BATCH_POST') =>
    confirmStepUp(g, action, { method: 'totp', code: '123456' }).finally(() => h.usedTotp.clear());
  const tx = {} as never;

  it('löst die Bestätigung ein und protokolliert das im selben Schritt', async () => {
    const g = ctx();
    await issue(g);
    const grant = await requireStepUp(tx, g, 'FIBU_BATCH_POST');
    expect(grant).toMatchObject({ id: h.grants[0]!.id, method: 'totp' });
    expect(h.audits.at(-1)).toMatchObject({
      action: 'auth.step_up.consume',
      resourceType: 'staff_step_up_grant',
      resourceId: h.grants[0]!.id,
      after: expect.objectContaining({ action: 'FIBU_BATCH_POST', method: 'totp' }),
    });
  });

  it('verlangt eine Bestätigung, wenn keine vorliegt (STEP_UP_REQUIRED)', async () => {
    await requireFails(requireStepUp(tx, ctx(), 'FIBU_BATCH_POST'));
    expect(toActionError(new StepUpRequiredError('FIBU_BATCH_POST'))).toEqual({
      ok: false,
      error:
        'Bitte bestätigen Sie „Buchungsstapel festschreiben“ erneut mit Ihrem Anmeldeverfahren.',
      errorCode: 'STEP_UP_REQUIRED',
    });
  });

  it('gilt genau einmal (Wiederholung)', async () => {
    const g = ctx();
    await issue(g);
    await requireStepUp(tx, g, 'FIBU_BATCH_POST');
    await requireFails(requireStepUp(tx, g, 'FIBU_BATCH_POST'));
  });

  it('läuft nach fünf Minuten ab', async () => {
    const g = ctx();
    await issue(g);
    h.now += STEP_UP_TTL_SECONDS * 1000;
    await requireFails(requireStepUp(tx, g, 'FIBU_BATCH_POST'));
  });

  it('gilt kurz vor Ablauf noch', async () => {
    const g = ctx();
    await issue(g);
    h.now += STEP_UP_TTL_SECONDS * 1000 - 1;
    await expect(requireStepUp(tx, g, 'FIBU_BATCH_POST')).resolves.toMatchObject({
      method: 'totp',
    });
  });

  it('gilt nicht für eine andere Aktion', async () => {
    const g = ctx();
    await issue(g, 'FIBU_EXPORT');
    await requireFails(requireStepUp(tx, g, 'FIBU_BATCH_POST'));
    await expect(requireStepUp(tx, g, 'FIBU_EXPORT')).resolves.toBeTruthy();
  });

  it('gilt nicht für eine andere Person', async () => {
    await issue(ctx());
    await requireFails(requireStepUp(tx, ctx({}, BOB), 'FIBU_BATCH_POST'));
  });

  it('gilt nicht für eine andere Sitzung derselben Person', async () => {
    await issue(ctx());
    await requireFails(
      requireStepUp(tx, ctx({ sessionIssuedAtMs: LOGIN_MS + 1 }), 'FIBU_BATCH_POST'),
    );
  });

  it('weist unbekannte Aktionsschlüssel als Programmierfehler zurück', async () => {
    await expect(requireStepUp(tx, ctx(), 'UNKNOWN' as never)).rejects.toBeInstanceOf(TypeError);
  });
});
