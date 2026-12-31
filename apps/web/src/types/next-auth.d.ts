// =============================================================================
// next-auth Module-Augmentation — gemeinsame Definition für beide Surfaces
//
// Wir haben zwei Auth-Surfaces (staff + portal) im selben Prozess. Wenn jede
// Datei ihr eigenes `declare module 'next-auth'` mitbringt, mergen die
// Interfaces zu einem unmöglichen Shape (alle Felder beider Surfaces als
// required). Stattdessen: alle Felder optional auf Session.user — die echte
// Narrowing passiert in den Wrapper-Typen `StaffSession` und `PortalSession`,
// die `staffAuth()` bzw. `portalAuth()` zurückgeben.
// =============================================================================

import 'next-auth';
import 'next-auth/jwt';

declare module 'next-auth' {
  interface Session {
    user: {
      // Gemeinsame Basis
      id: string;
      email: string;
      name: string;
      fullName: string;
      tenantId: string;
      // Staff-Surface
      staffId?: string;
      roles?: string[];
      permissions?: string[];
      authMethod?: 'totp' | 'backup_code' | 'dev_skip_totp' | 'security_key';
      authRevision?: number;
      // F5 (ADR 0016): Kontoart (STAFF oder FIBU_AUDITOR), frisch aus der DB.
      accountKind?: 'STAFF' | 'FIBU_AUDITOR';
      // Portal-Surface
      contactId?: string;
      clientId?: string;
      sessionIssuedAt?: number;
      sessionIssuedAtMs?: number;
    };
  }
}

declare module 'next-auth/jwt' {
  interface JWT {
    tenantId?: string;
    fullName?: string;
    staffId?: string;
    roles?: string[];
    permissions?: string[];
    authMethod?: 'totp' | 'backup_code' | 'dev_skip_totp' | 'security_key';
    authRevision?: number;
    // Portal: Geheimnis der Sitzung (server/auth/portal-session.ts)
    portalSession?: string;
  }
}
