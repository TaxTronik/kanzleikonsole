// =============================================================================
// Staff-Login-Service (R-04): die einzige Implementierung der Passwort-/TOTP-
// Anmeldung.
//
//   Schritt 1  authenticateStaffPassword (checkPasswordAction, darüber auch der
//              lokale Formularpfad): Konto-Lookup, Sperr-/Moduswahl, Limits,
//              für jedes Konto derselbe Passwortvergleich und zu jeder
//              Ablehnung dasselbe Antwortfenster (S-09), Fehlversuchs-Audit,
//              Erneuerung eines alten Passwort-Hashes.
//              Danach stellt issueStaffLoginTicketFor ein Einmal-Ticket aus.
//   Schritt 2  completeStaffLogin (Auth.js-authorize, lokaler DEV-Pfad) bzw.
//              redeemStaffLoginTicket (Erst-Enrollment): verbraucht das an
//              staffId, authRevision und Passwort-Hash gebundene Ticket,
//              prüft TOTP/Backup-Code (bzw. DEV_SKIP_TOTP) und schreibt Erfolg
//              und Audit. Das Passwort wird dort nicht erneut geprüft — eine
//              Anmeldung kostet eine Passwortprüfung statt zwei.
// =============================================================================

import type { StaffUser } from '@prisma/client';
import { env } from '@taxtronik/config';
import { isOutdatedPasswordHash } from '@taxtronik/crypto/password-hash';
import { withEmptyContext } from '@taxtronik/db/tenant-context';
import { evidenceService } from '@/server/container';
import { log } from '@/server/logger';
import {
  checkIpOrGlobalLimit,
  checkStaffPasswordAccountLimit,
  checkStaffSecondFactorAccountLimit,
  resetRateLimit,
  staffSecondFactorAccountRateLimitKey,
} from '@/server/rate-limit';
import { ipRateLimitKey } from '@/server/rate-limit/ip-key';
import { antiTimingDelay } from './anti-timing';
import { resetFailedLogin } from './lockout';
import { auditIp, recordFailedLoginAudited } from './login-audit';
import { decryptTotpSecret, verifyTotpCode } from './totp';
import { consumeTotpCode } from './totp-replay';
import type { StaffAuthMethod } from './staff-auth-state';
import { withStaffAccount } from './staff-context';
import type { StaffSessionUser } from './staff-session';
import {
  BCRYPT_HASH_PREFIX,
  compareStaffPassword,
  hashStaffPassword,
  passwordLoginAccount,
  verifyStaffPassword,
} from './staff-password';
import {
  comparePasswordHashes,
  PasswordHashPoolSaturatedError,
  PasswordHashPoolUnavailableError,
} from './password-hash-pool';
import {
  consumeStaffLoginTicket,
  issueStaffLoginTicket,
  staffLoginTicketMatches,
  type StaffLoginTicketAccount,
  type StaffLoginTicketPurpose,
} from './staff-login-ticket';

// DEV-/E2E-only: TOTP-Bypass fuer lokale Entwicklung und den lokalen CI-E2E-
// Lauf. In echter Produktion bleibt der Bypass aus; der CI-Sonderfall braucht
// zusaetzlich CI=true, E2E_ALLOW_DEV_SKIP_TOTP_IN_PRODUCTION=true und einen
// localhost-NEXTAUTH_URL.
function isLocalhostAuthUrl(raw: string): boolean {
  try {
    const hostname = new URL(raw).hostname;
    return hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '::1';
  } catch {
    return false;
  }
}

const ALLOW_CI_PRODUCTION_TOTP_SKIP =
  env.NODE_ENV === 'production' &&
  process.env['CI'] === 'true' &&
  process.env['E2E_ALLOW_DEV_SKIP_TOTP_IN_PRODUCTION'] === 'true' &&
  isLocalhostAuthUrl(env.NEXTAUTH_URL);

export const DEV_SKIP_TOTP =
  process.env['DEV_SKIP_TOTP'] === 'true' &&
  (env.NODE_ENV !== 'production' || ALLOW_CI_PRODUCTION_TOTP_SKIP);

// Backup-Codes bestehen aus genau zehn Zeichen des Enrollment-Alphabets
// (Großbuchstaben/Ziffern). Andere Eingaben — insbesondere ein falscher
// sechsstelliger TOTP — können keinen Code treffen und kosten deshalb keine
// bis zu acht Hashvergleiche.
const BACKUP_CODE_INPUT = /^[0-9A-Z]{10}$/;

/** So viel eines Passworts wertet bcrypt aus. */
const BCRYPT_MAX_BYTES = 72;

type StaffAccount = StaffUser & {
  roles: { role: string }[];
  permissions: { permission: string }[];
};

/** Was der Passwortschritt vom Konto kennt (Rückgabe von app.staff_login_account). */
type PasswordStepAccount = Pick<
  StaffUser,
  | 'id'
  | 'tenantId'
  | 'email'
  | 'passwordHash'
  | 'active'
  | 'lockedUntil'
  | 'hardwareOnlyEnabledAt'
  | 'authRevision'
>;

export type StaffPasswordStepResult =
  { ok: true; account: PasswordStepAccount; tenantId: string } | { ok: false };

/**
 * Sucht das Konto, bevor die Kanzlei feststeht, und fragt, ob sich noch irgendein
 * Konto der Instanz mit einem bcrypt-Hash anmelden kann. Jeder Versuch stellt
 * dieselben Abfragen, auch bei unbekannter Kanzlei oder Adresse (S-09).
 */
async function lookUpPasswordAccount(
  tenantSlug: string | null,
  email: string | null,
): Promise<{ candidate: PasswordStepAccount | null; bcryptInUse: boolean }> {
  return withEmptyContext(async (tx) => {
    const accounts = await tx.$queryRaw<PasswordStepAccount[]>`
      SELECT id, tenant_id AS "tenantId", email, password_hash AS "passwordHash", active,
             locked_until AS "lockedUntil", hardware_only_enabled_at AS "hardwareOnlyEnabledAt",
             auth_revision AS "authRevision"
        FROM app.staff_login_account(${tenantSlug}, ${email})
    `;
    const [bcrypt] = await tx.$queryRaw<Array<{ inUse: boolean }>>`
      SELECT app.staff_bcrypt_in_use() AS "inUse"
    `;
    return { candidate: accounts[0] ?? null, bcryptInUse: bcrypt?.inUse === true };
  });
}

/**
 * Ersetzt den Hash eines soeben bestätigten Passworts durch einen mit aktuellem
 * Verfahren. Das Passwort bleibt gleich, `authRevision` und Sitzungen auch.
 * Geschrieben wird nur über den geprüften Hash; das Ergebnis trägt den Hash, an
 * den das Anmeldeticket gebunden wird. Scheitert die Erneuerung, geht die
 * Anmeldung mit dem alten Hash weiter und die nächste versucht es erneut.
 */
async function renewPasswordHash(
  account: PasswordStepAccount,
  password: string,
  ip: string | null,
): Promise<PasswordStepAccount> {
  if (!isOutdatedPasswordHash(account.passwordHash)) return account;
  // bcrypt hat nur die ersten 72 Byte geprüft. Ein Tippfehler dahinter würde sonst
  // zum neuen Passwort und das richtige nicht mehr angenommen.
  if (
    account.passwordHash.startsWith(BCRYPT_HASH_PREFIX) &&
    Buffer.byteLength(password) > BCRYPT_MAX_BYTES
  ) {
    return account;
  }
  const self = { tenantId: account.tenantId, staffUserId: account.id };
  try {
    const passwordHash = await hashStaffPassword(password);
    const renewed = await withStaffAccount(self, async (tx) => {
      const { count } = await tx.staffUser.updateMany({
        where: { id: account.id, passwordHash: account.passwordHash },
        data: { passwordHash },
      });
      if (count !== 1) return false;
      await evidenceService.record(tx, {
        tenantId: account.tenantId,
        actorType: 'STAFF',
        actorId: account.id,
        action: 'auth.password_hash.renew',
        resourceType: 'staff_user',
        resourceId: account.id,
        after: { email: account.email },
        ip: auditIp(ip),
      });
      return true;
    });
    if (renewed) return { ...account, passwordHash };
    // Eine gleichzeitige Anmeldung war schneller. Ihr Hash gilt nur, wenn er zu
    // diesem Passwort gehört; sonst wurde es inzwischen geändert, und das Ticket
    // für den alten Stand scheitert.
    const current = await withStaffAccount(self, (tx) =>
      tx.staffUser.findFirst({ where: { id: account.id }, select: { passwordHash: true } }),
    );
    return current && (await compareStaffPassword(password, current.passwordHash))
      ? { ...account, passwordHash: current.passwordHash }
      : account;
  } catch (error) {
    log.warn(
      { staffId: account.id, err: error instanceof Error ? error.message : String(error) },
      'staff-auth: alter Passwort-Hash nicht erneuert',
    );
    return account;
  }
}

/**
 * Account-gebundener Lockout (S2 + L-4): erst bei N distinkten Quell-IPs; ohne
 * bekannte IP wird nur gezählt (S-03). RF-12: zählt UND schreibt
 * auth.login.failure(/.lockout) in die Audit-Chain.
 */
async function recordRejectedPassword(
  { id: staffUserId, tenantId, email }: PasswordStepAccount,
  ip: string | null,
): Promise<void> {
  try {
    await recordFailedLoginAudited({ tenantId, staffUserId, email, ip, reason: 'password' });
  } catch (error) {
    // F-05: Das generische Ergebnis bleibt; ein verlorener Lockout-Zähler
    // schwächt aber den Schutz für diesen Versuch und gehört ins Log.
    log.error(
      {
        component: 'staff-login',
        tenantId,
        staffId: staffUserId,
        reason: 'password',
        err: error instanceof Error ? error.message : String(error),
      },
      'staff-login: Fehlversuch weder gezählt noch auditiert (Lockout-Zähler)',
    );
  }
}

/**
 * Schritt 1. S-09/M2: unbekannte Kanzlei, unbekanntes, deaktiviertes,
 * gesperrtes oder Hardware-only-Konto und falsches Passwort sind nach außen
 * gleich: ein Ergebnis, derselbe Rechenaufwand, dasselbe Antwortfenster.
 * S-03: Ist das Passwortkontingent eines existierenden Kontos erschöpft, wird
 * sein Passwort nicht mehr geprüft; der Vergleich läuft dann wie bei einem
 * unbekannten Konto gegen den Dummy-Hash. Sonst verriete die schnelle Antwort
 * das Konto.
 */
export async function authenticateStaffPassword(input: {
  email: string;
  password: string;
  tenantSlug: string;
  ip: string | null;
}): Promise<StaffPasswordStepResult> {
  // Server-Action-Argumente sind zur Laufzeit nicht typisiert. Nicht-Strings
  // finden weder Kanzlei noch Konto und laufen wie jede andere Ablehnung über
  // genau einen Dummy-Vergleich.
  const tenantSlug = typeof input.tenantSlug === 'string' ? input.tenantSlug : null;
  const email = typeof input.email === 'string' ? input.email.toLowerCase() : null;
  const password = typeof input.password === 'string' ? input.password : '';
  const { candidate, bcryptInUse } = await lookUpPasswordAccount(tenantSlug, email);

  let account = passwordLoginAccount(candidate);
  if (account && !(await checkStaffPasswordAccountLimit(account.id)).ok) {
    log.warn({ staffId: account.id }, 'staff-auth: account password-rate-limit hit');
    account = null;
  }

  let passwordOk: boolean;
  try {
    passwordOk = await verifyStaffPassword(password, account, bcryptInUse);
  } catch (error) {
    // Pool ausgelastet oder gestört: dieselbe generische Ablehnung für jedes
    // Konto, aber kein Fehlversuch (das Passwort wurde nicht geprüft). Unter
    // Sättigung trägt die Antwortzeit keine Kontoinformation mehr.
    if (
      error instanceof PasswordHashPoolSaturatedError ||
      error instanceof PasswordHashPoolUnavailableError
    ) {
      return { ok: false };
    }
    throw error;
  }
  if (account && passwordOk) {
    return {
      ok: true,
      account: await renewPasswordHash(account, password, input.ip),
      tenantId: account.tenantId,
    };
  }
  // Nur zu einem Konto gibt es einen Fehlversuch zu schreiben. Das Fenster
  // beginnt erst nach dem Vergleich und überdeckt diese Arbeit; der Vergleich
  // selbst dauert unter Last länger als das Fenster.
  const answerWindow = antiTimingDelay();
  if (account) await recordRejectedPassword(account, input.ip);
  await answerWindow;
  return { ok: false };
}

/** Einmal-Ticket für den zweiten Schritt; null, wenn Redis es nicht speichern kann. */
export async function issueStaffLoginTicketFor(
  purpose: StaffLoginTicketPurpose,
  account: StaffLoginTicketAccount,
): Promise<string | null> {
  try {
    return await issueStaffLoginTicket(purpose, account);
  } catch (error) {
    log.warn(
      { staffId: account.id, err: (error as Error).message },
      'staff-auth: Anmeldeticket nicht verfügbar - Anmeldung abgewiesen',
    );
    return null;
  }
}

/**
 * Verbraucht das Ticket und lädt das Konto. ACCESS-TENANT-RLS-001: Nur exakt
 * der im Passwortschritt bewiesene Stand (Revision, Passwort-Hash, Tenant)
 * eines weiterhin aktiven, ungesperrten Passwortkontos wird angenommen.
 */
export async function redeemStaffLoginTicket(
  ticket: unknown,
  purpose: StaffLoginTicketPurpose,
): Promise<{ account: StaffAccount; tenantId: string } | null> {
  const binding = await consumeStaffLoginTicket(ticket, purpose);
  if (!binding) return null;
  const { staffId, tenantId } = binding;
  const account = passwordLoginAccount(
    await withStaffAccount({ tenantId, staffUserId: staffId }, (tx) =>
      tx.staffUser.findFirst({
        where: { id: staffId, tenantId },
        include: { roles: true, permissions: true },
      }),
    ),
  );
  if (!account || !staffLoginTicketMatches(binding, account)) {
    log.warn(
      { staffId },
      'staff-auth: Konto seit dem Passwortschritt geändert - Anmeldeticket verworfen',
    );
    return null;
  }
  return { account, tenantId };
}

async function mayVerifySecondFactor(staffId: string, code: string): Promise<boolean> {
  if (!code) return false;
  // ACCESS-TENANT-RLS-001: Kenntnis des Passworts genügt nicht, um
  // verteilte TOTP-/Backup-Code-Versuche zurückzusetzen. Dieser Bucket
  // ist unabhängig vom Passwortvorschritt und allen IP-Buckets.
  return (await checkStaffSecondFactorAccountLimit(staffId)).ok;
}

function sessionUser(
  account: StaffAccount,
  tenantId: string,
  authMethod: StaffAuthMethod,
): StaffSessionUser {
  return {
    id: account.id,
    email: account.email,
    name: account.fullName,
    staffId: account.id,
    tenantId,
    fullName: account.fullName,
    roles: account.roles.map((r) => r.role as string),
    // iter87: Einzelrechte MÜSSEN auch im Produktions-Login ins Token,
    // damit alte und neue JWT-Schemata sauber unterschieden werden.
    permissions: account.permissions.map((p) => p.permission as string),
    authMethod,
    authRevision: account.authRevision,
  };
}

type LoginContext = { account: StaffAccount; tenantId: string; ip: string | null };

function recordSecondFactorFailure(
  { account, tenantId, ip }: LoginContext,
  reason: 'totp' | 'totp_replay' | 'backup_code_race',
): Promise<void> {
  return recordFailedLoginAudited({
    tenantId,
    staffUserId: account.id,
    email: account.email,
    ip,
    reason,
  });
}

/**
 * V-1: Backup-Code-Recovery. Wenn TOTP nicht matched, prüfen wir gegen die
 * hashedTotpBackupCodes (8 one-time-use codes aus dem Enrollment).
 * S-09: Die Vergleiche laufen im Worker-Thread-Pool der Passwortprüfung statt
 * im Haupt-Thread, und zwar immer gegen alle Hashes — ohne Abbruch beim
 * ersten Treffer, damit Arbeit und Antwortzeit nicht verraten, welcher Code
 * passt. Ausgewertet wird wie zuvor der Reihe nach: erster Treffer, ein
 * Vergleichsfehler davor wird geworfen. Ist der Pool ausgelastet oder gestört,
 * wirft er PasswordHashPool*Error, ohne verglichen zu haben. Eingaben, die
 * kein Backup-Code sein können, vergleichen wir gar nicht erst (R-04).
 */
async function matchingBackupCodeHash(account: StaffAccount, code: string): Promise<string | null> {
  if (!BACKUP_CODE_INPUT.test(code)) return null;
  // totpBackupCodes ist im Schema Json? — wir holen die String-Liste raus.
  const backupCodes: string[] = Array.isArray(account.totpBackupCodes)
    ? (account.totpBackupCodes as unknown[]).filter((x): x is string => typeof x === 'string')
    : [];
  const results = await comparePasswordHashes(code, backupCodes);
  for (const [index, result] of results.entries()) {
    if (result.status === 'rejected') throw result.reason;
    if (result.value) return backupCodes[index]!;
  }
  return null;
}

/**
 * V-1/W-3: Backup-Code one-time-use atomar konsumieren: SELECT FOR UPDATE +
 * Re-Check innerhalb $transaction, dann UPDATE — awaited, damit weder ein
 * transienter Fehler noch ein paralleler Login den Code „zurückholt".
 */
async function consumeBackupCode(context: LoginContext, usedHash: string): Promise<boolean> {
  const { account, tenantId, ip } = context;
  const consumed = await withStaffAccount({ tenantId, staffUserId: account.id }, async (tx) => {
    const rows = await tx.$queryRaw<{ totp_backup_codes: unknown }[]>`
      SELECT totp_backup_codes FROM staff_user
      WHERE id = ${account.id}::uuid
      FOR UPDATE
    `;
    const current: string[] = Array.isArray(rows[0]?.totp_backup_codes)
      ? (rows[0]!.totp_backup_codes as unknown[]).filter((x): x is string => typeof x === 'string')
      : [];
    const idx = current.indexOf(usedHash);
    if (idx < 0) {
      // Anderer Login hat denselben Code zwischenzeitlich konsumiert.
      return false;
    }
    const remaining = current.filter((_, i) => i !== idx);
    await tx.staffUser.update({
      where: { id: account.id },
      data: { totpBackupCodes: remaining },
    });
    // RF-12: One-Time-Verbrauch eines Backup-Codes ist sicherheits-
    // relevant (umgeht TOTP) → in DERSELBEN Tx in die Audit-Chain.
    await evidenceService.record(tx, {
      tenantId,
      actorType: 'STAFF',
      actorId: account.id,
      action: 'auth.backup_code.consume',
      resourceType: 'staff_user',
      resourceId: account.id,
      after: { email: account.email, remainingBackupCodes: remaining.length },
      ip: auditIp(ip),
    });
    return remaining.length;
  });
  if (consumed === false) {
    log.warn(
      { staffId: account.id },
      'staff-auth: TOTP-Backup-Code Race verloren — Login abgewiesen',
    );
    await recordSecondFactorFailure(context, 'backup_code_race');
    return false;
  }
  log.warn(
    { staffId: account.id, remainingBackupCodes: consumed },
    'staff-auth: TOTP-Backup-Code verwendet (Recovery-Pfad)',
  );
  return true;
}

/** TOTP oder Backup-Code; liefert die Anmeldemethode oder null (abgewiesen). */
async function verifyStaffSecondFactor(
  context: LoginContext,
  code: string,
): Promise<'totp' | 'backup_code' | null> {
  const { account, tenantId } = context;
  // TOTP ist Pflicht — ohne Enrollment kein Login
  if (!account.totpSecretEnc || !account.totpEnrolledAt) return null;
  if (!(await mayVerifySecondFactor(account.id, code))) return null;

  const secret = decryptTotpSecret(account.totpSecretEnc, tenantId, env.AUTH_SECRET);
  if (verifyTotpCode(code, secret)) {
    // H5: Replay-Schutz. Auch wenn der Code mathematisch gültig ist, darf
    // er pro (staffId, code) nur einmal akzeptiert werden. Fail-closed bei
    // Redis-Ausfall (kein Redis → kein TOTP-Login).
    const fresh = await consumeTotpCode(account.id, code);
    if (fresh === null) {
      log.warn(
        { staffId: account.id },
        'staff-auth: TOTP-Replay-Store nicht erreichbar — Login abgewiesen',
      );
      return null;
    }
    if (!fresh) {
      await recordSecondFactorFailure(context, 'totp_replay');
      return null;
    }
    return 'totp';
  }

  let usedHash: string | null;
  try {
    usedHash = await matchingBackupCodeHash(account, code);
  } catch (error) {
    // Pool ausgelastet oder gestört: der Code wurde nicht (vollständig)
    // geprüft. Dieselbe generische Ablehnung, aber wie im Passwortschritt
    // kein Fehlversuch und kein Verbrauch.
    if (
      error instanceof PasswordHashPoolSaturatedError ||
      error instanceof PasswordHashPoolUnavailableError
    ) {
      return null;
    }
    throw error;
  }
  if (!usedHash) {
    await recordSecondFactorFailure(context, 'totp');
    return null;
  }
  return (await consumeBackupCode(context, usedHash)) ? 'backup_code' : null;
}

/**
 * Erfolg → Counter vollständig zurücksetzen, bevor der Login als erfolgreich
 * zurückgegeben wird. Sonst kann ein noch laufender Fehlversuch-Write den
 * erfolgreichen Reset zeitlich überholen. RF-12: der Login-Erfolg gehört in
 * die Audit-Hash-Chain (auth.login.success) — in DERSELBEN Tx wie der
 * lastLoginAt-Write (Record-Muster wie überall) und deshalb awaited statt
 * fire-and-forget.
 */
async function recordStaffLoginSuccess(
  { account, tenantId, ip }: LoginContext,
  method: 'totp' | 'backup_code',
): Promise<void> {
  const self = { tenantId, staffUserId: account.id };
  await resetFailedLogin(self);
  // Die gemeinsame Sturm-Obergrenze ohne IP leert ein Login nicht (S-03).
  if (ip) await resetRateLimit(`staff-authorize:${ipRateLimitKey(ip)}`);
  await withStaffAccount(self, async (tx) => {
    await tx.staffUser.update({
      where: { id: account.id },
      data: { lastLoginAt: new Date() },
    });
    await evidenceService.record(tx, {
      tenantId,
      actorType: 'STAFF',
      actorId: account.id,
      action: 'auth.login.success',
      resourceType: 'staff_user',
      resourceId: account.id,
      after: { email: account.email, method },
      ip: auditIp(ip),
    });
  });
  await resetRateLimit(staffSecondFactorAccountRateLimitKey(account.id));
}

/** DEV-ONLY: Login ohne zweiten Faktor; doppelt gegated über DEV_SKIP_TOTP. */
async function completeDevLogin({ account, tenantId, ip }: LoginContext): Promise<void> {
  log.warn(
    { staffId: account.id },
    'staff-auth: DEV_SKIP_TOTP aktiv — TOTP übersprungen (NUR Dev!)',
  );
  if (ip) await resetRateLimit(`staff-authorize:${ipRateLimitKey(ip)}`);
  const self = { tenantId, staffUserId: account.id };
  await resetFailedLogin(self);
  // RF-12: auch der Dev-Login landet in der Chain (method markiert ihn).
  await withStaffAccount(self, (tx) =>
    evidenceService.record(tx, {
      tenantId,
      actorType: 'STAFF',
      actorId: account.id,
      action: 'auth.login.success',
      resourceType: 'staff_user',
      resourceId: account.id,
      after: { email: account.email, method: 'dev_skip_totp' },
      ip: auditIp(ip),
    }),
  );
}

/**
 * Schritt 2: Ticket einlösen, zweiten Faktor prüfen, Erfolg protokollieren.
 * Gemeinsamer Pfad für den Auth.js-Credentials-Provider und den lokalen
 * DEV-Formularpfad. null = Anmeldung abgewiesen (das Ticket ist verbraucht).
 */
export async function completeStaffLogin(input: {
  loginTicket: unknown;
  totpCode: string;
  ip: string | null;
}): Promise<StaffSessionUser | null> {
  const { ip, totpCode } = input;
  // Ein fehlendes Ticket bzw. ein fehlender Code verbraucht weder IP-Kontingent
  // noch Ticket noch Second-Factor-Kontingent.
  if (typeof input.loginTicket !== 'string' || !input.loginTicket) return null;
  if (!DEV_SKIP_TOTP && !totpCode) return null;

  // K1+N3: IP-Limit vor jedem Lookup. Per-IP eng, bei null-IP nur die
  // großzügige Sturm-Obergrenze (S-03); pro Konto deckelt das
  // Second-Factor-Limit. Hintergrund siehe docs/compliance/tenancy-model.md.
  const rl = await checkIpOrGlobalLimit('staff-authorize', ip, { max: 10, windowSec: 600 });
  if (!rl.ok) {
    log.warn({ ip, bucket: ip ? 'per-ip' : 'global' }, 'staff-auth: authorize-rate-limit hit');
    return null;
  }

  const redeemed = await redeemStaffLoginTicket(input.loginTicket, 'second-factor');
  if (!redeemed) return null;
  const context: LoginContext = { ...redeemed, ip };

  if (DEV_SKIP_TOTP) {
    await completeDevLogin(context);
    return sessionUser(context.account, context.tenantId, 'dev_skip_totp');
  }

  const method = await verifyStaffSecondFactor(context, totpCode);
  if (!method) return null;
  await recordStaffLoginSuccess(context, method);
  return sessionUser(context.account, context.tenantId, method);
}
