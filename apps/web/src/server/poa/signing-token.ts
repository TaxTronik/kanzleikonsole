// =============================================================================
// Signatur-Token der Vollmachten: Gültigkeit und Ausgabe.
//
// Fachkatalog: POA-SIGNING-CONFIRMATION-001
//
// Quelle für den Versand durch die Kanzlei. Den Link öffnet das Portal über
// server/poa/signing-link.ts mit demselben Hash.
// =============================================================================

import { randomBytes } from 'node:crypto';
import { hashToken } from '@/server/auth/token-hash';

export const SIGNING_TOKEN_TTL_HOURS = 72;

export interface IssuedSigningToken {
  /** Klartext — nur für den Link in der Einladung, nie in der Datenbank. */
  rawToken: string;
  /** SHA-256 (hex) des Klartexts — wird an der Vollmacht gespeichert. */
  tokenHash: string;
  expiresAt: Date;
}

/** Neuer Signatur-Token: Klartext für den Link, Hash und Ablauf für die Datenbank. */
export function issueSigningToken(now: number = Date.now()): IssuedSigningToken {
  const rawToken = randomBytes(32).toString('base64url');
  return {
    rawToken,
    tokenHash: hashToken(rawToken),
    expiresAt: new Date(now + SIGNING_TOKEN_TTL_HOURS * 60 * 60 * 1000),
  };
}
