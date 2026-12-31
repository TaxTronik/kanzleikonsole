import 'server-only';

// =============================================================================
// Route-Handler-Einstieg der Tax-CMS-Seiten im Portal (TCMS Stufe 3).
//
//   tcmsPortalRoute()      /api/portal/**/tcms/**   portalAuth ZUERST; der
//                          Mandant kommt nur aus der Sitzung
//
// Prüfkette, Auslieferung und Guards wie ./route.ts.
// =============================================================================

import { portalAuth } from '@/server/auth/portal';
import { portalRoute, type RouteAbbruch } from '@/server/dienstanbindung/route';
import { portalAkteurTx } from './akteur';
import { TCMS_ROUTENDIENST, type TcmsPortalRoute } from './routenabruf';

export {
  TCMS_ROUTE_KOPF,
  tcmsRouteAntwort,
  tcmsRouteLesen,
  type TcmsPortalRoute,
} from './routenabruf';

/** Einstieg für Route Handler unter `/api/portal/…/tcms/…`; Mandant aus der Sitzung. */
export async function tcmsPortalRoute(): Promise<TcmsPortalRoute | RouteAbbruch> {
  const session = await portalAuth();
  return portalRoute(TCMS_ROUTENDIENST, session, (tx, sitzung) => portalAkteurTx(tx, sitzung));
}
