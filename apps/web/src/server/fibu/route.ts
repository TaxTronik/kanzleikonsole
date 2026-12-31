import 'server-only';

// =============================================================================
// Route-Handler-Einstieg der fibu-Oberflächen (F5, ADR 0016): Abrufe, die keine
// Seite sind (Dateien, JSON für Client-Komponenten).
//
//   fibuMandantRoute(id)   /api/staff/**/fibu/**    staffAuth ZUERST
//   fibuPortalRoute(id)    /api/portal/taxone/[mandantId]/**
//     portalAuth ZUERST → angezeigter Mandant = Mandant der Sitzung. Der Mandant
//     kommt nur aus der Sitzung; die ID im Pfad nennt den, den die Seite zeigt
//     (lib/shown-client.ts): Die Sitzung gilt für alle Tabs; nach einem
//     Profilwechsel in einem anderen Tab gibt es 409 statt Daten oder Ablage beim
//     neuen Mandanten.
//
// Prüfkette, Lesen und Antworten: server/dienstanbindung/route.ts. Dateien aus
// fibu gibt der Handler mit eigenen Kopfzeilen aus (Content-Disposition, nosniff,
// no-store).
//
// Guards: src/__tests__/fibu-route-authz.test.ts und api-route-authz.test.ts.
// =============================================================================

import type { FibuAkteurAngaben, FibuDatei } from '@taxtronik/fibu-client';
import type { Endpunkt } from '@taxtronik/fibu-contract';
import { portalAuth } from '@/server/auth/portal';
import { staffAuth } from '@/server/auth/staff';
import {
  mandantRoute,
  portalRoute,
  routenantworten,
  routenlesen,
  type MandantRoute,
  type PortalRoute,
  type RouteAbbruch,
  type RouteLeseEingabe,
  type RouteLeseErgebnis,
} from '@/server/dienstanbindung/route';
import { kanzleiAkteurTx, portalAkteurTx } from './akteur';
import { FIBU } from './anbindung';
import { fibuClient } from './dienst';

export { ROUTE_KOPF as FIBU_ROUTE_KOPF } from '@/server/dienstanbindung/route';

export type FibuMandantRoute = MandantRoute<FibuAkteurAngaben>;
export type FibuPortalRoute = PortalRoute<FibuAkteurAngaben>;
export type FibuRoute = FibuMandantRoute | FibuPortalRoute;

const antworten = routenantworten('fibu', {
  keinRecht: 'Sie haben keinen Zugriff auf diese Daten der Finanzbuchführung.',
  nichtErreichbar:
    'Die Finanzbuchführung ist derzeit nicht erreichbar. Bitte versuchen Sie es später erneut.',
});
const DIENST = { anbindung: FIBU, antworten };
const abrufe = routenlesen(DIENST);

/** Feste JSON-Antwort; `requestId` des Dienstes nur im Format des Clients. */
export const fibuRouteAntwort = antworten.antwort;

/**
 * Einstieg für Route Handler unter `/api/staff/…/fibu/…` mit Mandant im
 * Pfad. Muss der erste Aufruf des Handlers sein (nach `await params`).
 */
export async function fibuMandantRoute(clientId: string): Promise<FibuMandantRoute | RouteAbbruch> {
  const session = await staffAuth();
  return mandantRoute(DIENST, session, clientId, (tx, sitzung, mandantId) =>
    kanzleiAkteurTx(tx, sitzung, { mandantId }),
  );
}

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
    return antworten.abbruch('PROFIL_GEWECHSELT');
  }
  return portalRoute(DIENST, session, (tx, sitzung) => portalAkteurTx(tx, sitzung));
}

/** Liest einen JSON-GET-Endpunkt mit Mandant im Pfad für die geprüfte Route. */
export const fibuRouteLesen = abrufe.lesen;

/**
 * Holt eine Datei aus fibu (Endpunkt mit `antwortArt: 'datei'`, im Vertrag
 * nur Portal) für die geprüfte Route: Metadaten und Bytes mit geprüfter Länge
 * und SHA-256. Die HTTP-Antwort baut der Handler.
 */
export function fibuRouteDatei<E extends Endpunkt>(
  route: FibuRoute,
  endpunkt: E,
  eingabe: RouteLeseEingabe<E> = {},
): Promise<RouteLeseErgebnis<FibuDatei>> {
  return abrufe.abruf(route, endpunkt, 'datei', eingabe, (mit) =>
    fibuClient()?.holeDatei(endpunkt, mit),
  );
}
