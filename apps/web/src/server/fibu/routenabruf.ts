import 'server-only';

// Lesen und feste Antworten der fibu-Routen beider Oberflächen; die Einstiege stehen in
// ./route.ts (Kanzlei) und ./portal-route.ts (Portal) und reichen diese Teile weiter.

import type { FibuAkteurAngaben, FibuDatei } from '@taxtronik/fibu-client';
import type { Endpunkt } from '@taxtronik/fibu-contract';
import {
  routenantworten,
  routenlesen,
  type MandantRoute,
  type PortalRoute,
  type RouteLeseEingabe,
  type RouteLeseErgebnis,
} from '@/server/dienstanbindung/route';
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
export const FIBU_ROUTENDIENST = { anbindung: FIBU, antworten };
const abrufe = routenlesen(FIBU_ROUTENDIENST);

/** Feste JSON-Antwort; `requestId` des Dienstes nur im Format des Clients. */
export const fibuRouteAntwort = antworten.antwort;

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
