import 'server-only';

// =============================================================================
// Route-Handler-Einstieg von taxone (F5, ADR 0016).
//
//   fibuPortalRoute(id)    /api/portal/taxone/[mandantId]/**
//     portalAuth ZUERST → angezeigter Mandant = Mandant der Sitzung. Der Mandant
//     kommt nur aus der Sitzung; die ID im Pfad nennt den, den die Seite zeigt
//     (lib/shown-client.ts): Die Sitzung gilt für alle Tabs; nach einem
//     Profilwechsel in einem anderen Tab gibt es 409 statt Daten oder Ablage beim
//     neuen Mandanten.
//
// Prüfkette, Kopfzeilen und Guards wie ./route.ts.
// =============================================================================

import { portalAuth } from '@/server/auth/portal';
import { portalRoute, type RouteAbbruch } from '@/server/dienstanbindung/route';
import { portalAkteurTx } from './akteur';
import { FIBU_ROUTENDIENST, type FibuPortalRoute } from './routenabruf';

export {
  FIBU_ROUTE_KOPF,
  fibuRouteAntwort,
  fibuRouteDatei,
  fibuRouteLesen,
  type FibuPortalRoute,
} from './routenabruf';

/**
 * Einstieg für Route Handler unter `/api/portal/taxone/[mandantId]/…`; Mandant
 * aus der Sitzung. `angezeigterMandant` ist die ID aus dem Pfad und dient nur
 * dem Vergleich (Kopf dieser Datei).
 */
export async function fibuPortalRoute(
  angezeigterMandant: string,
): Promise<FibuPortalRoute | RouteAbbruch> {
  const session = await portalAuth();
  if (session?.user && angezeigterMandant !== session.user.clientId) {
    return FIBU_ROUTENDIENST.antworten.abbruch('PROFIL_GEWECHSELT');
  }
  return portalRoute(FIBU_ROUTENDIENST, session, (tx, sitzung) => portalAkteurTx(tx, sitzung));
}
