// Fachkatalog: ACCESS-TENANT-RLS-001, AUDIT-HASH-CHAIN-001
//
// Anmeldung des Personals mit der App-Rolle gegen PostgreSQL: Fehlversuch, Sperre,
// zweiter Faktor, Sicherheitsschlüssel und Sitzungsprüfung laufen im Kontext des
// Kontos. Jeder Fall gilt für ein Konto ohne Leitung, für die Leitung und für ein
// Prüferkonto, denn die Policies unterscheiden sie. Ersetzt sind Redis, die
// Rate-Limits und die Signaturprüfung des Schlüssels.
import { randomUUID } from 'node:crypto';
import { generateSync } from 'otplib';
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { anwendungAbgewiesen } from '@taxtronik/db/testing/db-fehler';
import { dbSuite } from '@taxtronik/db/testing/db-suite';
import { EvidenceService, LocalTimestampAdapter } from '@taxtronik/evidence';

const AAGUID = vi.hoisted(() => 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
const h = vi.hoisted(() => ({
  werte: new Map<string, string>(),
  mengen: new Map<string, Set<string>>(),
  kekse: new Map<string, string>(),
  warnungen: vi.fn(),
  signatur: vi.fn(),
}));

vi.mock('react', async (importOriginal) => ({
  ...(await importOriginal<typeof import('react')>()),
  cache: <T>(fn: T) => fn,
}));
vi.mock('next-auth', () => ({
  default: () => ({ handlers: {}, signIn: vi.fn(), signOut: vi.fn() }),
  AuthError: class AuthError extends Error {},
}));
vi.mock('next-auth/providers/credentials', () => ({ default: (config: unknown) => config }));
vi.mock('next/headers', () => ({
  headers: async () => new Headers({ 'x-forwarded-for': '203.0.113.7' }),
  cookies: async () => ({
    get: (name: string) => (h.kekse.has(name) ? { value: h.kekse.get(name)! } : undefined),
    getAll: () => [...h.kekse].map(([name, value]) => ({ name, value })),
    set: (name: string, value: string) => h.kekse.set(name, value),
  }),
}));
vi.mock('@taxtronik/config', async (importOriginal) => {
  const echt = await importOriginal<typeof import('@taxtronik/config')>();
  return {
    ...echt,
    env: {
      ...echt.env,
      WEBAUTHN_HARDWARE_AAGUID_ALLOWLIST: [AAGUID],
      WEBAUTHN_HARDWARE_POLICY_REVISION: 1,
    },
  };
});
vi.mock('@/server/logger', () => ({
  log: { error: h.warnungen, warn: h.warnungen, info: vi.fn(), debug: vi.fn() },
}));
vi.mock('@/server/redis', () => ({
  getRedis: () => ({
    set: async (key: string, value: string) => {
      if (key.startsWith('totp-used:') && h.werte.has(key)) return null;
      h.werte.set(key, value);
      return 'OK';
    },
    getdel: async (key: string) => {
      const value = h.werte.get(key) ?? null;
      h.werte.delete(key);
      return value;
    },
    sadd: async (key: string, value: string) => {
      h.mengen.set(key, (h.mengen.get(key) ?? new Set()).add(value));
      return 1;
    },
    scard: async (key: string) => h.mengen.get(key)?.size ?? 0,
    expire: async () => 1,
    del: async (key: string) => (h.mengen.delete(key) ? 1 : 0),
    time: async () => [String(Math.floor(Date.now() / 1000)), '0'],
  }),
}));
vi.mock('@/server/rate-limit', async (importOriginal) => {
  const frei = async () => ({ ok: true, remaining: 1, retryAfter: 0 });
  return {
    ...(await importOriginal<typeof import('@/server/rate-limit')>()),
    checkRateLimit: frei,
    checkIpOrGlobalLimit: frei,
    checkStaffPasswordAccountLimit: frei,
    checkStaffSecondFactorAccountLimit: frei,
    resetRateLimit: async () => undefined,
  };
});
vi.mock('../revocation', () => ({
  isTokenRevoked: async () => false,
  isTokenRevokedOrThrow: async () => false,
}));
vi.mock('../webauthn-ceremony', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../webauthn-ceremony')>()),
  consumeHardwareCeremony: async () => ({ purpose: 'login' }),
  parseAuthenticationResponse: (id: string) => ({ id }),
}));
vi.mock('../webauthn-verification', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../webauthn-verification')>()),
  verifyHardwareAssertion: h.signatur,
}));

import { prismaOwner as owner } from '@taxtronik/db/owner-client';
import { storeFidoMdsSnapshot } from '@taxtronik/db/fido-mds-snapshot';
import { env } from '@taxtronik/config';
import { checkPasswordAction, confirmTotpEnrollmentAction } from '@/app/staff/(auth)/login/actions';
import { fibuAuditorAuth, staffAuth, staffSessionSubject } from '../staff';
import {
  authenticateStaffPassword,
  completeStaffLogin,
  issueStaffLoginTicketFor,
} from '../staff-login';
import { hashStaffPassword } from '../staff-password';
import { staffSessionFactory, staffSessionToken, type StaffSessionUser } from '../staff-session';
import { encryptTotpSecret, generateTotpSecret } from '../totp';
import { authenticateStaffHardwareCredential } from '../webauthn-login';
import { initializeHardwareAccessPolicy } from '../webauthn-metadata';

const PASSWORT = 'Probe-Passwort-2026!';
const IP = '203.0.113.7';
const KONTOARTEN = [
  ['Mitarbeiter ohne Leitung', { roles: { create: { role: 'EMPLOYEE' as const } } }],
  ['Leitung', { roles: { create: { role: 'ADMIN' as const } } }],
  ['Prüferkonto', { accountKind: 'FIBU_AUDITOR' as const }],
] as const;

dbSuite('Anmeldung des Personals mit der App-Rolle', () => {
  const geheimnis = generateTotpSecret();
  const slug = `anmeldung-${randomUUID()}`;
  let tenantId = '';
  let passwordHash = '';
  let backupCode = '';

  type Daten = Partial<Parameters<typeof owner.staffUser.create>[0]['data']>;
  const konto = (art: object, daten: Daten = {}) =>
    owner.staffUser.create({
      data: {
        tenantId,
        email: `person-${randomUUID()}@example.test`,
        fullName: 'Person Probe',
        passwordHash,
        totpSecretEnc: encryptTotpSecret(geheimnis, tenantId, env.AUTH_SECRET),
        totpEnrolledAt: new Date(),
        totpBackupCodes: [backupCode],
        ...art,
        ...daten,
      } as Parameters<typeof owner.staffUser.create>[0]['data'],
    });
  const laden = (id: string) => owner.staffUser.findUniqueOrThrow({ where: { id } });
  const protokoll = async (resourceId: string) =>
    (
      await owner.auditLog.findMany({
        where: { tenantId, resourceId },
        orderBy: { id: 'asc' },
        select: { action: true, actorId: true, after: true },
      })
    ).map(({ action, actorId, after }) => {
      expect(actorId).toBe(resourceId);
      const { reason, method } = after as { reason?: string; method?: string };
      return [action, reason ?? method].filter(Boolean).join(' ');
    });
  const passwort = (email: string, password = PASSWORT, ip = IP) =>
    authenticateStaffPassword({ email, password, tenantSlug: slug, ip });
  async function anmelden(email: string, totpCode: string): Promise<StaffSessionUser | null> {
    const schritt = await passwort(email);
    if (!schritt.ok) throw new Error('Passwortschritt abgewiesen');
    const loginTicket = await issueStaffLoginTicketFor('second-factor', schritt.account);
    return completeStaffLogin({ loginTicket, totpCode, ip: IP });
  }
  const code = () => generateSync({ secret: geheimnis });

  async function schluessel(staffUserId: string) {
    const kennungen = [randomUUID(), randomUUID()].map((id) => `schluessel-${id}`);
    await owner.staffWebAuthnCredential.createMany({
      data: kennungen.map((credentialId) => ({
        tenantId,
        staffUserId,
        credentialId,
        publicKey: new Uint8Array([1]),
        signCount: 6n,
        webauthnUserId: Buffer.from(staffUserId).toString('base64url'),
        transports: ['usb'],
        deviceType: 'singleDevice',
        attestationVerifiedAt: new Date(),
        attestationFormat: 'packed',
        authenticatorVersion: 42n,
        aaguid: AAGUID,
        label: 'Probe',
      })),
    });
    await owner.staffUser.update({
      where: { id: staffUserId },
      data: { hardwareOnlyEnabledAt: new Date() },
    });
    return kennungen[0]!;
  }
  const schluesselLaden = (credentialId: string) =>
    owner.staffWebAuthnCredential.findUniqueOrThrow({ where: { credentialId } });
  const mitSchluessel = (kennung: string) =>
    authenticateStaffHardwareCredential({ ceremonyId: 'probe', responseJson: kennung, ip: IP });

  beforeAll(async () => {
    ({ id: tenantId } = await owner.tenant.create({ data: { slug, name: 'Kanzlei Probe' } }));
    passwordHash = await hashStaffPassword(PASSWORT);
    backupCode = await hashStaffPassword('PROBECODE1');
    // Die App bindet ihre Policy über die Funktion, der Worker legt den Stand ab.
    await initializeHardwareAccessPolicy();
    await storeFidoMdsSnapshot(owner, {
      serial: 7,
      nextUpdate: new Date('2099-01-01T00:00:00Z'),
      blobSha256: 'a'.repeat(64),
      entries: [{ aaguid: AAGUID }],
    });
  });
  beforeEach(() => {
    vi.clearAllMocks();
    h.werte.clear();
    h.mengen.clear();
    h.kekse.clear();
    h.signatur.mockResolvedValue({ metadataSerial: 7n, newSignCount: 7n });
  });
  afterAll(() => owner.$disconnect());

  it.each(KONTOARTEN)('%s: Erfolg setzt Zähler zurück und öffnet die Sitzung', async (_a, art) => {
    const { id, email } = await konto(art, { failedLoginCount: 3 });

    const user = await anmelden(email, code());

    expect(user).toMatchObject({ staffId: id, tenantId, authMethod: 'totp' });
    expect(await laden(id)).toMatchObject({
      failedLoginCount: 0,
      lockedUntil: null,
      lastLoginAt: expect.any(Date),
    });
    expect(await protokoll(id)).toEqual(['auth.login.success totp']);

    await staffSessionFactory.issue(await staffSessionToken(user!));
    const pruefer = 'accountKind' in art;
    const rollen = pruefer ? [] : [art.roles.create.role];
    const sitzung = { user: { staffId: id, tenantId, roles: rollen, authRevision: 0 } };
    const keine = null;
    expect(await staffAuth()).toEqual(pruefer ? keine : expect.objectContaining({}));
    expect(await (pruefer ? fibuAuditorAuth() : staffAuth())).toMatchObject(sitzung);
    expect(await staffSessionSubject()).toBe(id);
    expect(h.warnungen).not.toHaveBeenCalled();

    // Jede Anfrage liest den aktuellen Stand: Deaktivierung und neue Revision enden sofort.
    await owner.staffUser.update({ where: { id }, data: { authRevision: { increment: 1 } } });
    expect([await staffAuth(), await fibuAuditorAuth()]).toEqual([null, null]);
    await owner.staffUser.update({ where: { id }, data: { authRevision: 0, active: false } });
    expect([await staffAuth(), await fibuAuditorAuth()]).toEqual([null, null]);
    expect(await staffSessionSubject()).toBeNull();
  });

  it.each(KONTOARTEN)('%s: Fehlversuche zählen und stehen im Protokoll', async (_art, art) => {
    const { id, email } = await konto(art);

    await expect(passwort(email, 'falsch')).resolves.toEqual({ ok: false });
    expect(await anmelden(email, '000000')).toBeNull();

    expect(await laden(id)).toMatchObject({ failedLoginCount: 2, lockedUntil: null });
    expect(await protokoll(id)).toEqual(['auth.login.failure password', 'auth.login.failure totp']);
    const wiederholt = code();
    expect(await anmelden(email, wiederholt)).not.toBeNull();
    expect(await anmelden(email, wiederholt)).toBeNull();
    expect((await protokoll(id)).at(-1)).toBe('auth.login.failure totp_replay');
  });

  it.each(KONTOARTEN)('%s: fünf Anschlüsse sperren, danach zählt nichts', async (_art, art) => {
    const { id, email } = await konto(art);
    for (let i = 1; i <= 5; i += 1)
      await expect(passwort(email, 'falsch', `203.0.113.${i}`)).resolves.toEqual({ ok: false });

    const gesperrt = await laden(id);
    expect(gesperrt.failedLoginCount).toBe(0);
    expect(gesperrt.lockedUntil!.getTime()).toBeGreaterThan(Date.now() + 29 * 60_000);
    const eintraege = await protokoll(id);
    expect(eintraege).toEqual([
      ...Array(5).fill('auth.login.failure password'),
      'auth.login.lockout',
    ]);

    // Auch das richtige Passwort zählt nicht und hinterlässt keinen Eintrag.
    await expect(passwort(email)).resolves.toEqual({ ok: false });
    await expect(passwort(email, 'falsch')).resolves.toEqual({ ok: false });
    expect(await laden(id)).toMatchObject({ failedLoginCount: 0 });
    expect(await protokoll(id)).toEqual(eintraege);

    await owner.staffUser.update({ where: { id }, data: { lockedUntil: new Date(0) } });
    expect(await anmelden(email, code())).toMatchObject({ staffId: id });
  });

  it.each(KONTOARTEN)('%s: ein Backup-Code gilt genau einmal', async (_art, art) => {
    const { id, email } = await konto(art);
    expect(await anmelden(email, 'PROBECODE1')).toMatchObject({ authMethod: 'backup_code' });
    expect((await laden(id)).totpBackupCodes).toEqual([]);
    expect(await protokoll(id)).toEqual([
      'auth.backup_code.consume',
      'auth.login.success backup_code',
    ]);
    expect(await anmelden(email, 'PROBECODE1')).toBeNull();
  });

  it.each(KONTOARTEN)('%s: richtet den zweiten Faktor selbst ein', async (_art, art) => {
    const { id, email } = await konto(art, {
      totpSecretEnc: null,
      totpEnrolledAt: null,
      totpBackupCodes: [],
    });
    const schritt = await checkPasswordAction(email, PASSWORT, slug);
    expect(schritt).toMatchObject({ ok: true, totpSetupRequired: true });
    await expect(
      confirmTotpEnrollmentAction(
        schritt.loginTicket!,
        generateSync({ secret: schritt.setupSecret! }),
      ),
    ).resolves.toMatchObject({ ok: true });
    expect(await laden(id)).toMatchObject({ totpEnrolledAt: expect.any(Date) });
    expect(await protokoll(id)).toEqual(['auth.totp.enroll']);
  });

  it.each(KONTOARTEN)('%s: Anmeldung mit Sicherheitsschlüssel', async (_art, art) => {
    const { id } = await konto(art, { failedLoginCount: 2 });
    const kennung = await schluessel(id);

    expect(await mitSchluessel(kennung)).toMatchObject({
      staffId: id,
      tenantId,
      authMethod: 'security_key',
    });
    expect(await laden(id)).toMatchObject({ failedLoginCount: 0, lastLoginAt: expect.any(Date) });
    expect(await schluesselLaden(kennung)).toMatchObject({
      signCount: 7n,
      lastUsedAt: expect.any(Date),
    });
    expect(await protokoll(id)).toEqual(['auth.login.success security_key']);
  });

  it.each(KONTOARTEN)('%s: deaktiviert, Schlüssel öffnet nichts', async (_art, art) => {
    const { id } = await konto(art);
    const kennung = await schluessel(id);
    await owner.staffUser.update({ where: { id }, data: { active: false } });

    expect(await mitSchluessel(kennung)).toBeNull();

    expect(h.signatur).not.toHaveBeenCalled();
    expect(await laden(id)).toMatchObject({ lastLoginAt: null });
    expect(await schluesselLaden(kennung)).toMatchObject({ signCount: 6n, lastUsedAt: null });
    // Die Abweisung steht im Protokoll der Kanzlei, obwohl das Konto selbst nichts mehr darf.
    expect(await protokoll(id)).toEqual(['auth.login.failure security_key']);
    expect(h.warnungen).not.toHaveBeenCalled();
  });

  it('Schlüssel: überholter Metadatenstand und unbekannte Kennung melden niemanden an', async () => {
    const { id } = await konto(KONTOARTEN[0][1]);
    const kennung = await schluessel(id);
    h.signatur.mockResolvedValue({ metadataSerial: 6n, newSignCount: 7n });
    await anwendungAbgewiesen(mitSchluessel(kennung), /zwischenzeitlich aktualisiert/);
    expect(await schluesselLaden(kennung)).toMatchObject({ signCount: 6n });
    expect(await protokoll(id)).toEqual(['auth.login.failure security_key']);
    expect(await mitSchluessel(`${kennung}-x`)).toBeNull();
    expect(await protokoll(id)).toHaveLength(1);
  });

  it('dieselbe Adresse in zwei Kanzleien: Name und Ticket entscheiden', async () => {
    const hier = await konto(KONTOARTEN[0][1]);
    const andereKanzlei = `anmeldung-${randomUUID()}`;
    const { id: andere } = await owner.tenant.create({
      data: { slug: andereKanzlei, name: 'Kanzlei Muster' },
    });
    const dort = await konto(KONTOARTEN[0][1], { tenantId: andere, email: hier.email });

    await authenticateStaffPassword({
      email: hier.email,
      password: 'falsch',
      tenantSlug: andereKanzlei,
      ip: IP,
    });
    expect([
      (await laden(hier.id)).failedLoginCount,
      (await laden(dort.id)).failedLoginCount,
    ]).toEqual([0, 1]);
    // Ein Ticket, das Konto und Kanzlei falsch verbindet, findet unter RLS niemanden.
    const loginTicket = await issueStaffLoginTicketFor('second-factor', {
      ...hier,
      tenantId: andere,
    });
    expect(await completeStaffLogin({ loginTicket, totpCode: code(), ip: IP })).toBeNull();
    // Dasselbe gilt für eine Sitzung.
    const fremd = {
      id: hier.id,
      staffId: hier.id,
      tenantId: andere,
      email: hier.email,
      name: 'Person Probe',
      fullName: 'Person Probe',
      roles: ['EMPLOYEE'],
      authMethod: 'totp' as const,
      authRevision: 0,
    };
    await staffSessionFactory.issue(await staffSessionToken(fremd));
    expect(await staffAuth()).toBeNull();
  });

  it('die Prüfkette der Kanzlei bleibt nach allen Anmeldungen lückenlos', async () => {
    const pruefung = await new EvidenceService(new LocalTimestampAdapter()).verifyChain(
      owner,
      tenantId,
    );
    expect(pruefung).toMatchObject({ ok: true });
    expect(pruefung.checked).toBeGreaterThan(20);
  });
});
