// =============================================================================
// Erneute Anmeldung vor kritischen Aktionen (Step-up)
//
// Fachkatalog: FIBU-AKTEUR-001 (Vertragsregel FIBU-POST-STEPUP-001 von fibu)
//
// Quelle: 76ca3380. Seit F5 (ADR 0016) kommen die Aktionsschlüssel aus dem
// vendorten Vertrag (lib/step-up-catalog.ts → STP_AKTIONEN); die Konsole löst
// die Bestätigung beim Ausstellen der Akteursbestätigung an fibu ein
// (server/fibu/aktion.ts, Claim `stp`).
//
// Eine bestehende Sitzung genügt für kritische Aktionen nicht. Die handelnde
// Person bestätigt passend zu ihrem Anmeldeweg (ADR 0003, ADR 0010):
//   • Hardware-only-Konto, mit Sicherheitsschlüssel angemeldet: frische
//     WebAuthn-Assertion mit User Verification gegen die eigenen, aktiven und
//     aktuell vertrauenswürdigen Schlüssel (dieselbe Prüfung wie beim
//     Moduswechsel, Zeremonie an Aktion und Sitzung gebunden, Zähler-CAS unter
//     dem geprüften MDS-Stand).
//   • Passwort + TOTP: frischer TOTP-Code mit derselben Prüfung wie die
//     Anmeldung (gemeinsames Versuchskontingent, Replay-Sperre je Code).
//     Wiederherstellungscodes gelten hier nicht: Sie sind für den Verlust des
//     Geräts gedacht, nicht für Routinebestätigungen.
//   • DEV_SKIP_TOTP-Sitzung (nur Entwicklung/lokales E2E, doppelt gegated wie
//     der Login): Bestätigung ohne Faktor, im Audit als dev_skip_totp markiert.
//
// Ergebnis ist eine Zeile in staff_step_up_grant: einmal einlösbar, fünf
// Minuten gültig, gebunden an Kanzlei, Person, Sitzung und Aktionsschlüssel.
// Eingelöst wird sie mit requireStepUp (step-up-grant.ts) in der Transaktion
// der kritischen Aktion (bei fibu: server/fibu/aktion.ts). Jede Bestätigung
// und jede Ablehnung schreibt ein
// Audit-Ereignis (auth.step_up.confirm / auth.step_up.failure).
// =============================================================================

import type {
  AuthenticationResponseJSON,
  PublicKeyCredentialRequestOptionsJSON,
} from '@simplewebauthn/server';
import { env } from '@taxtronik/config';
import type { TxClient } from '@taxtronik/db';
import { withTenantContext } from '@taxtronik/db/tenant-context';
import { insertStaffStepUpGrant } from '@taxtronik/db/staff-step-up';
import { ActionError } from '@/server/actions/action-error';
import { audit } from '@/server/actions/audit';
import type { StaffCtx } from '@/server/actions/staff-action';
import { log } from '@/server/logger';
import {
  checkRateLimit,
  checkStaffSecondFactorAccountLimit,
  resetRateLimit,
  staffSecondFactorAccountRateLimitKey,
} from '@/server/rate-limit';
import { isStepUpAction, type StepUpAction, type StepUpMethod } from '@/lib/step-up-catalog';
import { DEV_SKIP_TOTP } from './staff-login';
import { decryptTotpSecret, verifyTotpCode } from './totp';
import { consumeTotpCode } from './totp-replay';
import { stepUpSessionRef } from './step-up-grant';
import {
  beginHardwareModeAssertion,
  consumeHardwareCeremony,
  HardwareAccessUnavailableError,
  HardwareAccessVerificationError,
  isAuthenticationResponse,
  lockMatchingHardwareMetadataSerial,
  verifyHardwareAssertion,
} from './webauthn';

export { requireStepUp, StepUpRequiredError, stepUpSessionRef } from './step-up-grant';
export type { StepUpAction, StepUpMethod } from '@/lib/step-up-catalog';

/** Gültigkeit einer Bestätigung. Die Tabelle erlaubt höchstens 15 Minuten. */
export const STEP_UP_TTL_SECONDS = 5 * 60;
/** Begrenzt Zeremonien und Dialogaufrufe; TOTP-Versuche zählt das Anmeldekontingent. */
const STEP_UP_BEGIN_LIMIT = { max: 20, windowSec: 5 * 60 };
const TOTP_CODE = /^\d{6}$/;

/** Was der Dialog zeigen muss. */
export type StepUpChallenge =
  | { method: 'totp' }
  | { method: 'dev_skip_totp' }
  | {
      method: 'security_key';
      ceremonyId: string;
      options: PublicKeyCredentialRequestOptionsJSON;
    };

/** Was der Dialog zurückschickt. */
export type StepUpProof =
  | { method: 'totp'; code: string }
  | { method: 'dev_skip_totp' }
  | { method: 'security_key'; ceremonyId: string; response: AuthenticationResponseJSON };

export interface StepUpConfirmed {
  action: StepUpAction;
  method: StepUpMethod;
  expiresAt: string;
}

/** Gründe einer Ablehnung; gehen generisch ins Audit, nie Codes oder Schlüsseldaten. */
export type StepUpFailureReason =
  | 'unknown_action'
  | 'session'
  | 'account'
  | 'method_mismatch'
  | 'rate_limited'
  | 'invalid_code'
  | 'replay'
  | 'invalid_response'
  | 'unknown_key'
  | 'verification_failed'
  | 'counter_conflict'
  | 'unavailable'
  | 'error';

const FAILURE_MESSAGES: Record<StepUpFailureReason, string> = {
  unknown_action: 'Diese Aktion kennt keine Bestätigung.',
  session: 'Ihre Sitzung ist nicht mehr aktuell. Bitte melden Sie sich neu an.',
  account: 'Ihr Konto kann derzeit nichts bestätigen. Bitte melden Sie sich neu an.',
  method_mismatch: 'Die Bestätigung passt nicht zu Ihrer Anmeldeart. Bitte melden Sie sich neu an.',
  rate_limited: 'Zu viele Versuche. Bitte warten Sie einige Minuten.',
  invalid_code: 'Der Code ist ungültig oder abgelaufen.',
  replay: 'Dieser Code wurde bereits verwendet. Bitte warten Sie auf den nächsten Code.',
  invalid_response: 'Die Antwort des Sicherheitsschlüssels ist ungültig.',
  unknown_key: 'Dieser Sicherheitsschlüssel ist für Ihr Konto nicht aktiv.',
  verification_failed: 'Der Sicherheitsschlüssel konnte nicht verifiziert werden.',
  counter_conflict: 'Der Sicherheitsschlüssel wurde parallel verwendet. Bitte erneut bestätigen.',
  unavailable: 'Die Bestätigung ist derzeit nicht möglich. Bitte später erneut versuchen.',
  error: 'Die Bestätigung ist fehlgeschlagen. Bitte erneut versuchen.',
};

/** Abgelehnte Bestätigung; Meldung ist UI-tauglich, der Grund steht im Audit. */
export class StepUpRejectedError extends ActionError {
  readonly reason: StepUpFailureReason;

  constructor(reason: StepUpFailureReason, message = FAILURE_MESSAGES[reason]) {
    super(message, reason === 'rate_limited' ? 'RATE_LIMITED' : undefined);
    this.name = 'StepUpRejectedError';
    this.reason = reason;
  }
}

type StepUpAccount = NonNullable<Awaited<ReturnType<typeof loadStepUpAccount>>>;

function loadStepUpAccount(g: StaffCtx) {
  return withTenantContext(g.ctx, (tx) =>
    tx.staffUser.findFirst({
      where: { id: g.staffId, tenantId: g.tenantId, active: true },
      select: {
        authRevision: true,
        hardwareOnlyEnabledAt: true,
        lockedUntil: true,
        totpSecretEnc: true,
        totpEnrolledAt: true,
        hardwareCredentials: {
          where: { revokedAt: null },
          select: {
            id: true,
            credentialId: true,
            aaguid: true,
            publicKey: true,
            signCount: true,
            webauthnUserId: true,
            transports: true,
            deviceType: true,
            backedUp: true,
            attestationFormat: true,
            attestationVerifiedAt: true,
            authenticatorVersion: true,
          },
        },
      },
    }),
  );
}

/**
 * Der Bestätigungsweg folgt dem Anmeldeweg der Sitzung und dem aktuellen
 * Kontostand. Passen beide nicht zusammen, gibt es keinen Weg (null).
 */
export function resolveStepUpMethod(
  sessionMethod: StaffCtx['session']['user']['authMethod'],
  account: {
    hardwareOnlyEnabledAt: Date | null;
    totpSecretEnc: string | null;
    totpEnrolledAt: Date | null;
  },
  devSkipTotp: boolean = DEV_SKIP_TOTP,
): StepUpMethod | null {
  if (account.hardwareOnlyEnabledAt) {
    return sessionMethod === 'security_key' ? 'security_key' : null;
  }
  if (sessionMethod === 'security_key') return null;
  if (sessionMethod === 'dev_skip_totp') return devSkipTotp ? 'dev_skip_totp' : null;
  // totp, backup_code und Altsitzungen ohne Angabe (nur Passwort+TOTP-Konten,
  // siehe staffTokenMatchesCurrentAuthState): Bestätigung per TOTP.
  return account.totpSecretEnc && account.totpEnrolledAt ? 'totp' : null;
}

interface StepUpContext {
  g: StaffCtx;
  action: StepUpAction;
  sessionRef: string;
  account: StepUpAccount;
  method: StepUpMethod;
}

async function recordStepUpFailure(
  g: StaffCtx,
  action: StepUpAction | null,
  method: StepUpMethod | null,
  reason: StepUpFailureReason,
): Promise<void> {
  try {
    await withTenantContext(g.ctx, (tx) =>
      audit(tx, g, {
        action: 'auth.step_up.failure',
        resourceType: 'staff_user',
        resourceId: g.staffId,
        after: { action, method, reason },
      }),
    );
  } catch (error) {
    // Eine nicht verfügbare Audit-Kette darf die ohnehin abgelehnte
    // Bestätigung weder erfolgreich machen noch die Meldung verändern.
    log.warn(
      {
        component: 'step-up',
        staffId: g.staffId,
        reason,
        err: error instanceof Error ? error.message : String(error),
      },
      'Abgelehnte Step-up-Bestätigung konnte nicht auditiert werden',
    );
  }
}

async function reject(
  g: StaffCtx,
  action: StepUpAction | null,
  method: StepUpMethod | null,
  reason: StepUpFailureReason,
  message?: string,
): Promise<never> {
  await recordStepUpFailure(g, action, method, reason);
  throw new StepUpRejectedError(reason, message);
}

/** Gemeinsame Vorprüfung von Beginn und Bestätigung. */
async function stepUpContext(g: StaffCtx, rawAction: unknown): Promise<StepUpContext> {
  if (!isStepUpAction(rawAction)) return reject(g, null, null, 'unknown_action');
  const action = rawAction;
  const sessionRef = stepUpSessionRef(g.session);
  if (!sessionRef) return reject(g, action, null, 'session');
  const account = await loadStepUpAccount(g);
  if (!account || account.authRevision !== (g.session.user.authRevision ?? 0)) {
    return reject(g, action, null, 'session');
  }
  if (account.lockedUntil && account.lockedUntil > new Date()) {
    return reject(g, action, null, 'account');
  }
  const method = resolveStepUpMethod(g.session.user.authMethod, account);
  if (!method) return reject(g, action, null, 'method_mismatch');
  return { g, action, sessionRef, account, method };
}

function ceremonyBinding(action: StepUpAction, sessionRef: string): string {
  return `step-up:${action}:${sessionRef}`;
}

/**
 * Schritt 1: Welcher Weg gilt, und für den Sicherheitsschlüssel eine an
 * Aktion und Sitzung gebundene Zeremonie (fünf Minuten, einmalig).
 */
export async function beginStepUp(g: StaffCtx, rawAction: unknown): Promise<StepUpChallenge> {
  const context = await stepUpContext(g, rawAction);
  const limit = await checkRateLimit(`staff-step-up-begin:${g.staffId}`, STEP_UP_BEGIN_LIMIT);
  if (!limit.ok) return reject(g, context.action, context.method, 'rate_limited');
  if (context.method !== 'security_key') return { method: context.method };

  const credentials = context.account.hardwareCredentials;
  if (credentials.length === 0) return reject(g, context.action, 'security_key', 'unknown_key');
  try {
    const ceremony = await beginHardwareModeAssertion({
      purpose: 'step-up',
      staffId: g.staffId,
      tenantId: g.tenantId,
      authRevision: context.account.authRevision,
      binding: ceremonyBinding(context.action, context.sessionRef),
      credentials,
    });
    return { method: 'security_key', ...ceremony };
  } catch (error) {
    if (error instanceof HardwareAccessUnavailableError) {
      return reject(g, context.action, 'security_key', 'unavailable', error.message);
    }
    throw error;
  }
}

/** TOTP wie bei der Anmeldung: Kontingent, Code, Replay-Sperre (fail-closed). */
async function verifyStepUpTotp(context: StepUpContext, code: unknown): Promise<void> {
  const { g, action } = context;
  if (!(await checkStaffSecondFactorAccountLimit(g.staffId)).ok) {
    return reject(g, action, 'totp', 'rate_limited');
  }
  if (typeof code !== 'string' || !TOTP_CODE.test(code)) {
    return reject(g, action, 'totp', 'invalid_code');
  }
  const { totpSecretEnc } = context.account;
  if (!totpSecretEnc) return reject(g, action, 'totp', 'method_mismatch');
  const secret = decryptTotpSecret(totpSecretEnc, g.tenantId, env.AUTH_SECRET);
  if (!verifyTotpCode(code, secret)) return reject(g, action, 'totp', 'invalid_code');
  // H5: derselbe Replay-Speicher wie die Anmeldung. Ein Code, der eine
  // Anmeldung oder eine andere Bestätigung getragen hat, gilt nicht erneut.
  const fresh = await consumeTotpCode(g.staffId, code);
  if (fresh === null) return reject(g, action, 'totp', 'unavailable');
  if (!fresh) return reject(g, action, 'totp', 'replay');
}

/** Legt die Bestätigung an und protokolliert sie im selben Commit. */
async function issueGrant(
  context: StepUpContext,
  beforeIssue?: (tx: TxClient) => Promise<void>,
): Promise<StepUpConfirmed> {
  const { g, action, sessionRef, method } = context;
  const issued = await withTenantContext(g.ctx, async (tx) => {
    if (beforeIssue) await beforeIssue(tx);
    const grant = await insertStaffStepUpGrant(tx, {
      tenantId: g.tenantId,
      staffUserId: g.staffId,
      sessionRef,
      action,
      method,
      ttlSeconds: STEP_UP_TTL_SECONDS,
    });
    await audit(tx, g, {
      action: 'auth.step_up.confirm',
      resourceType: 'staff_step_up_grant',
      resourceId: grant.id,
      after: { action, method, expiresAt: grant.expiresAt.toISOString() },
    });
    return grant;
  });
  return { action, method, expiresAt: issued.expiresAt.toISOString() };
}

async function confirmWithSecurityKey(
  context: StepUpContext,
  proof: { ceremonyId?: unknown; response?: unknown },
): Promise<StepUpConfirmed> {
  const { g, action, sessionRef, account } = context;
  if (typeof proof.ceremonyId !== 'string' || !isAuthenticationResponse(proof.response)) {
    return reject(g, action, 'security_key', 'invalid_response');
  }
  const response = proof.response;
  try {
    const ceremony = await consumeHardwareCeremony({
      ceremonyId: proof.ceremonyId,
      purpose: 'step-up',
      staffId: g.staffId,
      tenantId: g.tenantId,
      authRevision: account.authRevision,
      binding: ceremonyBinding(action, sessionRef),
    });
    const key = account.hardwareCredentials.find(
      (credential) => credential.credentialId === response.id,
    );
    if (!key?.aaguid) return reject(g, action, 'security_key', 'unknown_key');
    const assertion = await verifyHardwareAssertion({
      response,
      ceremony,
      credential: {
        id: key.credentialId,
        aaguid: key.aaguid,
        publicKey: key.publicKey,
        signCount: key.signCount,
        webauthnUserId: key.webauthnUserId,
        transports: key.transports,
        deviceType: key.deviceType,
        backedUp: key.backedUp,
        attestationFormat: key.attestationFormat,
        attestationVerifiedAt: key.attestationVerifiedAt,
        authenticatorVersion: key.authenticatorVersion,
      },
      staffId: g.staffId,
    });
    // Zähler, Bestätigung und Audit nur unter dem exakt geprüften MDS-Stand
    // und nur, wenn kein paralleler Einsatz desselben Schlüssels dazwischenkam.
    return await issueGrant(context, async (tx) => {
      await lockMatchingHardwareMetadataSerial(tx, assertion.metadataSerial);
      const keyUpdated = await tx.staffWebAuthnCredential.updateMany({
        where: {
          id: key.id,
          tenantId: g.tenantId,
          staffUserId: g.staffId,
          revokedAt: null,
          signCount: key.signCount,
        },
        data: { signCount: assertion.newSignCount, lastUsedAt: new Date() },
      });
      if (keyUpdated.count !== 1) throw new StepUpRejectedError('counter_conflict');
    });
  } catch (error) {
    if (error instanceof StepUpRejectedError) {
      if (error.reason === 'counter_conflict') {
        await recordStepUpFailure(g, action, 'security_key', 'counter_conflict');
      }
      throw error;
    }
    if (error instanceof HardwareAccessUnavailableError) {
      return reject(g, action, 'security_key', 'unavailable', error.message);
    }
    if (error instanceof HardwareAccessVerificationError) {
      return reject(g, action, 'security_key', 'verification_failed', error.message);
    }
    throw error;
  }
}

/**
 * Schritt 2: Nachweis prüfen und Bestätigung ausstellen. Wirft
 * StepUpRejectedError (UI-taugliche Meldung) bei jeder Ablehnung; jede
 * Ablehnung und jeder Erfolg stehen im Audit.
 */
export async function confirmStepUp(
  g: StaffCtx,
  rawAction: unknown,
  proof: unknown,
): Promise<StepUpConfirmed> {
  const context = await stepUpContext(g, rawAction);
  const { action, method } = context;
  const claimed =
    proof && typeof proof === 'object' ? (proof as { method?: unknown }).method : undefined;
  if (claimed !== method) return reject(g, action, method, 'method_mismatch');

  try {
    if (method === 'security_key') {
      return await confirmWithSecurityKey(context, proof as Record<string, unknown>);
    }
    if (method === 'dev_skip_totp') {
      log.warn(
        { component: 'step-up', staffId: g.staffId, action },
        'DEV_SKIP_TOTP aktiv — Step-up ohne zweiten Faktor bestätigt (NUR Dev!)',
      );
      return await issueGrant(context);
    }
    await verifyStepUpTotp(context, (proof as { code?: unknown }).code);
    const confirmed = await issueGrant(context);
    // Wie nach einer Anmeldung: Ein bewiesener Faktor setzt das gemeinsame
    // Kontingent zurück, damit mehrere Bestätigungen hintereinander möglich sind.
    await resetRateLimit(staffSecondFactorAccountRateLimitKey(g.staffId));
    return confirmed;
  } catch (error) {
    if (error instanceof StepUpRejectedError) throw error;
    await recordStepUpFailure(g, action, method, 'error');
    throw error;
  }
}
