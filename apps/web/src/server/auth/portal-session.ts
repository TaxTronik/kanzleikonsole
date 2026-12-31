// =============================================================================
// Portal-Session-Fabrik (S-05) — einzige Instanz für das Mandantenportal.
// Eine Sitzung stellt nur die Datenbank aus, beim Einlösen des Anmeldelinks; das Cookie trägt
// ihr Geheimnis verschlüsselt (ACCESS-TENANT-RLS-001). Ein Profilwechsel ändert die Sitzung in
// der Datenbank, nicht das Cookie. Auth.js stellt für das Portal keine Session aus.
// =============================================================================

import { env } from '@taxtronik/config';
import { setPortalSessionSource } from '@taxtronik/db/portal-session-source';
import { withEmptyContext } from '@taxtronik/db/tenant-context';
import {
  PORTAL_SESSION_COOKIE,
  PORTAL_SESSION_COOKIE_BASE,
  PORTAL_SESSION_JWT_DECODE_SALTS,
  PORTAL_SESSION_JWT_SALT,
  USE_SECURE_COOKIES,
} from './session-cookie';
import { createSessionFactory } from './session-factory';

export const portalSessionFactory = createSessionFactory({
  prozess: 'portal',
  cookieName: PORTAL_SESSION_COOKIE,
  cookieBase: PORTAL_SESSION_COOKIE_BASE,
  secure: USE_SECURE_COOKIES,
  domain: env.PORTAL_COOKIE_DOMAIN || undefined,
  jwtSalt: PORTAL_SESSION_JWT_SALT,
  jwtDecodeSalts: PORTAL_SESSION_JWT_DECODE_SALTS,
  secret: env.AUTH_SECRET,
});

/**
 * Geheimnis der Sitzung aus dem Cookie oder null. Wem sie gehört und ob sie noch gilt, weiß nur
 * die Datenbank (app.portal_session_open). Nie an den Browser weitergeben: Im Cookie steht es
 * verschlüsselt.
 */
export async function portalSessionSecret(): Promise<string | null> {
  return (await portalSessionFactory.read())?.portalSession ?? null;
}
setPortalSessionSource(portalSessionSecret);

/** Setzt das Cookie zu einer Sitzung, die die Datenbank eben ausgestellt hat. */
export async function writePortalSession(secret: string): Promise<void> {
  await portalSessionFactory.issue({
    portalSession: secret,
    sessionIssuedAt: Math.floor(Date.now() / 1000),
  });
}

/** Beendet alle Sitzungen des Kontakts, der sich mit dieser angemeldet hat. */
export async function endPortalSessions(): Promise<void> {
  const secret = await portalSessionSecret();
  if (!secret) return;
  await withEmptyContext((tx) => tx.$executeRaw`SELECT app.portal_session_end(${secret})`);
}
