import 'server-only';

// =============================================================================
// Route-Handler-Einstieg der Tax-CMS-Oberflächen der Kanzlei (TCMS Stufe 3):
// Datei-Abrufe (Nachweise einer Durchführung, Anlagen einer Meldung) unter
// `app/api/**/tcms/**/route.ts`.
//
//   tcmsMandantRoute(id)   /api/staff/**/tcms/**    staffAuth ZUERST
//
// Das Gegenstück des Portals ist ./portal-route.ts. Prüfkette, Lesen und Antworten:
// server/dienstanbindung/route.ts. Die Bytes liefert danach ausschließlich die
// Dokumentauslieferung der kanzleikonsole mit ihren eigenen Rechten und dem
// SHA-256-Abgleich gegen den Verweis des Tax-CMS.
//
// Guards: src/__tests__/tcms-route-authz.test.ts (jeder Route Handler unter
// `/tcms/` beginnt mit genau einem dieser Einstiege, nur GET, kein direkter
// Client) und api-route-authz.test.ts (erkennt die Einstiege nur als Import
// aus ihrem Modul).
// =============================================================================

import { staffAuth } from '@/server/auth/staff';
import { mandantRoute, type RouteAbbruch } from '@/server/dienstanbindung/route';
import { kanzleiAkteurTx } from './akteur';
import { TCMS_ROUTENDIENST, type TcmsMandantRoute } from './routenabruf';

export {
  TCMS_ROUTE_KOPF,
  tcmsRouteAntwort,
  tcmsRouteLesen,
  type TcmsMandantRoute,
} from './routenabruf';

/**
 * Einstieg für Route Handler unter `/api/staff/…/tcms/…` mit Mandant im
 * Pfad. Muss der erste Aufruf des Handlers sein (nach `await params`).
 */
export async function tcmsMandantRoute(clientId: string): Promise<TcmsMandantRoute | RouteAbbruch> {
  const session = await staffAuth();
  return mandantRoute(TCMS_ROUTENDIENST, session, clientId, (tx, sitzung, mandantId) =>
    kanzleiAkteurTx(tx, sitzung, { mandantId }),
  );
}
