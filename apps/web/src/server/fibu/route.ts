import 'server-only';

// =============================================================================
// Route-Handler-Einstieg der fibu-Oberflächen der Kanzlei (F5, ADR 0016): Abrufe,
// die keine Seite sind (Dateien, JSON für Client-Komponenten).
//
//   fibuMandantRoute(id)   /api/staff/**/fibu/**    staffAuth ZUERST
//
// Das Gegenstück des Portals ist ./portal-route.ts. Prüfkette, Lesen und Antworten:
// server/dienstanbindung/route.ts. Dateien aus fibu gibt der Handler mit eigenen
// Kopfzeilen aus (Content-Disposition, nosniff, no-store).
//
// Guards: src/__tests__/fibu-route-authz.test.ts und api-route-authz.test.ts.
// =============================================================================

import { staffAuth } from '@/server/auth/staff';
import { mandantRoute, type RouteAbbruch } from '@/server/dienstanbindung/route';
import { kanzleiAkteurTx } from './akteur';
import { FIBU_ROUTENDIENST, type FibuMandantRoute } from './routenabruf';

export { fibuRouteAntwort, fibuRouteDatei, fibuRouteLesen } from './routenabruf';

/**
 * Einstieg für Route Handler unter `/api/staff/…/fibu/…` mit Mandant im
 * Pfad. Muss der erste Aufruf des Handlers sein (nach `await params`).
 */
export async function fibuMandantRoute(clientId: string): Promise<FibuMandantRoute | RouteAbbruch> {
  const session = await staffAuth();
  return mandantRoute(FIBU_ROUTENDIENST, session, clientId, (tx, sitzung, mandantId) =>
    kanzleiAkteurTx(tx, sitzung, { mandantId }),
  );
}
