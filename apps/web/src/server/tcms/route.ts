import 'server-only';

// =============================================================================
// Route-Handler-Einstieg der Tax-CMS-Oberflächen (TCMS Stufe 3): Datei-Abrufe
// (Nachweise einer Durchführung, Anlagen einer Meldung) unter
// `app/api/**/tcms/**/route.ts`.
//
//   tcmsMandantRoute(id)   /api/staff/**/tcms/**    staffAuth ZUERST
//   tcmsPortalRoute()      /api/portal/**/tcms/**   portalAuth ZUERST; der
//                          Mandant kommt nur aus der Sitzung
//
// Prüfkette, Lesen und Antworten: server/dienstanbindung/route.ts. Die Bytes
// liefert danach ausschließlich die Dokumentauslieferung der kanzleikonsole mit
// ihren eigenen Rechten und dem SHA-256-Abgleich gegen den Verweis des Tax-CMS.
//
// Guards: src/__tests__/tcms-route-authz.test.ts (jeder Route Handler unter
// `/tcms/` beginnt mit genau einem dieser Einstiege, nur GET, kein direkter
// Client) und api-route-authz.test.ts (erkennt die Einstiege nur als Import
// aus diesem Modul).
// =============================================================================

import type { TcmsAkteurAngaben } from '@taxtronik/tcms-client';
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
} from '@/server/dienstanbindung/route';
import { kanzleiAkteurTx, portalAkteurTx } from './akteur';
import { TCMS } from './anbindung';

export { ROUTE_KOPF as TCMS_ROUTE_KOPF } from '@/server/dienstanbindung/route';

export type TcmsMandantRoute = MandantRoute<TcmsAkteurAngaben>;
export type TcmsPortalRoute = PortalRoute<TcmsAkteurAngaben>;

const antworten = routenantworten('tcms', {
  keinRecht: 'Sie haben keinen Zugriff auf diese Datei des Tax-CMS.',
  nichtErreichbar:
    'Das Tax-CMS ist derzeit nicht erreichbar. Bitte versuchen Sie es später erneut.',
});
const DIENST = { anbindung: TCMS, antworten };
const abrufe = routenlesen(DIENST);

export const TCMS_ROUTE_ANTWORTEN = antworten.tabelle;
export type TcmsRouteAntwortArt = keyof typeof TCMS_ROUTE_ANTWORTEN;

/** Feste JSON-Antwort, auch für Bereichs-Helfer (z. B. Abgleichsfehler eines Nachweises). */
export const tcmsRouteAntwort = antworten.antwort;

/**
 * Einstieg für Route Handler unter `/api/staff/…/tcms/…` mit Mandant im
 * Pfad. Muss der erste Aufruf des Handlers sein (nach `await params`).
 */
export async function tcmsMandantRoute(clientId: string): Promise<TcmsMandantRoute | RouteAbbruch> {
  const session = await staffAuth();
  return mandantRoute(DIENST, session, clientId, (tx, sitzung, mandantId) =>
    kanzleiAkteurTx(tx, sitzung, { mandantId }),
  );
}

/** Einstieg für Route Handler unter `/api/portal/…/tcms/…`; Mandant aus der Sitzung. */
export async function tcmsPortalRoute(): Promise<TcmsPortalRoute | RouteAbbruch> {
  const session = await portalAuth();
  return portalRoute(DIENST, session, (tx, sitzung) => portalAkteurTx(tx, sitzung));
}

/** Liest einen GET-Endpunkt mit Mandant im Pfad für die geprüfte Route. */
export const tcmsRouteLesen = abrufe.lesen;
