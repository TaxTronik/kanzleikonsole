// =============================================================================
// Portal-Auth (Mandantenportal) — Magic-Link ohne Auth.js-Provider.
//
// Flow:
//   1. User gibt Email auf /portal/login ein → Server-Action ruft requestMagicLink
//      → Mail mit Token-Link wird verschickt.
//   2. User klickt Link → /portal/login/verify?token=... zeigt nur die
//      Profilauswahl (GET verbraucht den Einmal-Link nicht).
//   3. Der POST der Profilauswahl (confirmMagicLinkAction) verifiziert und
//      verbraucht den Token. Die Datenbank stellt dabei die Sitzung aus;
//      writePortalSession legt ihr Geheimnis verschlüsselt ins Cookie.
//   4. Wem die Sitzung gehört und ob sie noch gilt, sagt bei jeder Anfrage die
//      Datenbank (ACCESS-TENANT-RLS-001). Abmelden, gesperrte Kontakte,
//      geänderte Adressen und beendete Mandate beenden sie dort.
//
// Auth.js dient nur dem Abmelden (portalSignOut), aufgerufen auf dem Server. Es hat
// keinen Provider und keine Route: Ein zweiter Anmeldeweg entsteht so nicht.
// =============================================================================

import { cache } from 'react';
import NextAuth, { type NextAuthConfig, type Session } from 'next-auth';
import { env } from '@taxtronik/config';
import { readPortalSession } from '@taxtronik/db/tenant-context';
import { log } from '@/server/logger';
import { portalSessionFactory } from './portal-session';

// Narrower Session-Typ fuer das Portal-Surface. Module-Augmentation fuer
// Session.user liegt zentral in src/types/next-auth.d.ts.
export type PortalSession = Session & {
  user: {
    id: string;
    email: string;
    name: string;
    fullName: string;
    tenantId: string;
    contactId: string;
    clientId: string;
  };
};

const portalConfig: NextAuthConfig = {
  // Nur für die Adressen, die Auth.js intern bildet: Eine Route gibt es darunter nicht.
  basePath: '/api/auth/portal',
  // Auth.js v5 verlangt trustHost=true. Der vorgeschaltete Proxy pinnt den
  // Host auf den konfigurierten VHost; Production-Config erzwingt das Opt-in.
  trustHost: env.NEXTAUTH_TRUST_HOST ?? true,
  secret: env.AUTH_SECRET,

  // S-05: kein Provider — Portal-Sessions stellt ausschließlich
  // writePortalSession nach bestätigtem Magic-Link aus (portal-session.ts).
  providers: [],

  // Laufzeit, Codec und Cookie aus der Portal-Session-Fabrik; siehe
  // session-factory.ts.
  session: portalSessionFactory.authJs.session,
  jwt: portalSessionFactory.authJs.jwt,
  cookies: portalSessionFactory.authJs.cookies,

  callbacks: {
    // Auth.js meldet am Portal niemanden an und erneuert kein Cookie.
    jwt: () => null,
  },

  pages: {
    signIn: '/portal/login',
    // Fehler leiten auf die Anmeldung; die Fehlerseite von Auth.js gibt es nicht.
    error: '/portal/login',
  },
};

const _portal = NextAuth(portalConfig);

// Explizite typeof-Annotationen: ohne sie versucht TypeScript, die Typen
// rückwärts aus @auth/core zu inferieren und landet bei einem Pfad
// `.pnpm/@auth+core@.../...`, den der declaration-emitter als „nicht
// portabel" ablehnt (TS4023 in pnpm-Workspaces). `typeof _portal.signOut`
// schaltet die Inferenz ab — der Typ bleibt funktional identisch.
export const portalSignOut: typeof _portal.signOut = _portal.signOut;

/**
 * Die Sitzung der Anfrage oder null. Ist die Datenbank nicht erreichbar, gilt sie als ungültig.
 * React cache(): Layout und Seiten fragen mehrfach je Anfrage.
 */
export const portalAuth = cache(async (): Promise<PortalSession | null> => {
  const token = await portalSessionFactory.read();
  if (!token?.portalSession) return null;
  try {
    const contact = await readPortalSession(token.portalSession);
    if (!contact) return null;
    return {
      user: { ...contact, id: contact.contactId, name: contact.fullName },
      expires: portalSessionFactory.expiresAt(token),
    };
  } catch (err) {
    log.warn(
      { err: (err as Error).message },
      'portal-auth: Sitzung nicht prüfbar, erneute Anmeldung nötig',
    );
    return null;
  }
});
