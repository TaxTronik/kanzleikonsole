import type { Client, GwgCheck } from '@prisma/client';
import {
  inviteIdentityProblems,
  type InviteIdentityClient,
  type InviteIdentitySource,
} from './invite-identity';

/** Warum es gerade keine Einladung zur Selbstauskunft geben kann. */
export type GwgInviteBlocker =
  | 'MANDATE_ENDED'
  | 'DESTROYED'
  | 'IN_REVIEW'
  | 'CLOSED'
  | 'AMBIGUOUS_IDENTITY'
  | 'TOO_MANY_IDENTITY_FILES'
  | 'PRIVACY_INCOMPLETE';

export function isRunningMandate(client: Pick<Client, 'mandateEndedAt' | 'anonymizedAt'>): boolean {
  return !client.mandateEndedAt && !client.anonymizedAt;
}

/**
 * GWG-SELF-ONBOARDING-001, GWG-RETENTION-DESTRUCTION-001: Eine Einladung setzt ein laufendes
 * Mandat voraus und entweder noch keine Prüfung oder einen bearbeitbaren Entwurf mit höchstens
 * einem aktuellen Ausweis je Person und zwei Dateien je Ausweis. Dazu vollständige
 * Datenschutzangaben der Kanzlei: Ohne sie sperrt sich das Formular für den Mandanten. Der Server
 * und die Seiten fragen dieselbe Regel, damit keine Seite anbietet, was er immer abweist.
 * Eine vernichtete Prüfung behält ihren Status; `destroyedAt` geht deshalb vor.
 */
export function gwgInviteBlocker(
  mandateRunning: boolean,
  client: InviteIdentityClient,
  latestCheck:
    (Pick<GwgCheck, 'status' | 'verifiedAt' | 'destroyedAt'> & InviteIdentitySource) | null,
  privacyComplete: boolean,
): GwgInviteBlocker | null {
  if (!mandateRunning) return 'MANDATE_ENDED';
  const blocker = latestCheck && checkBlocker(client, latestCheck);
  return blocker ?? (privacyComplete ? null : 'PRIVACY_INCOMPLETE');
}

function checkBlocker(
  client: InviteIdentityClient,
  latestCheck: Pick<GwgCheck, 'status' | 'verifiedAt' | 'destroyedAt'> & InviteIdentitySource,
): GwgInviteBlocker | null {
  if (latestCheck.destroyedAt) return 'DESTROYED';
  if (latestCheck.status === 'IN_REVIEW') return 'IN_REVIEW';
  if (latestCheck.status !== 'DRAFT' || latestCheck.verifiedAt) return 'CLOSED';
  const problems = inviteIdentityProblems(client, latestCheck);
  if (problems.has('MULTIPLE_SETS')) return 'AMBIGUOUS_IDENTITY';
  return problems.has('TOO_MANY_FILES') ? 'TOO_MANY_IDENTITY_FILES' : null;
}

/** Mit der Prüfung verliert ihre Einladung Name und Adresse; es bleiben nur Platzhalter. */
export function isDestroyedGwgInvite(invite: {
  gwgCheck?: Pick<GwgCheck, 'destroyedAt'> | null;
}): boolean {
  return Boolean(invite.gwgCheck?.destroyedAt);
}
