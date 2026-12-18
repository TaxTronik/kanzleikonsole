// =============================================================================
// Name der Instanz für die angemeldete Portal-Sitzung (E21).
//
// Für Seiten und Server-Actions des Portals, die den Tenant nur über die
// Sitzung kennen (z. B. Meldungen des Tax-CMS). Liest über readInstanzName
// (instanz-name.ts); ohne Sitzung gilt der zentrale Rückfall. Eigene Datei,
// damit instanz-name.ts keine Abhängigkeit zur Anmeldung bekommt.
// =============================================================================

import { portalAuth } from '@/server/auth/portal';
import { INSTANZ_NAME_RUECKFALL, readInstanzName } from './instanz-name';

/** Angezeigter Name der Instanz der angemeldeten Portal-Sitzung. */
export async function readPortalInstanzName(): Promise<string> {
  const session = await portalAuth();
  if (!session?.user) return INSTANZ_NAME_RUECKFALL;
  const { tenantId, contactId } = session.user;
  return readInstanzName({ tenantId, actorId: contactId, actorType: 'CLIENT_CONTACT' });
}
