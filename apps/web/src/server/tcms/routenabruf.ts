import 'server-only';

// Lesen und feste Antworten der Tax-CMS-Routen beider Oberflächen; die Einstiege stehen in
// ./route.ts (Kanzlei) und ./portal-route.ts (Portal) und reichen diese Teile weiter.

import type { TcmsAkteurAngaben } from '@taxtronik/tcms-client';
import {
  routenantworten,
  routenlesen,
  type MandantRoute,
  type PortalRoute,
} from '@/server/dienstanbindung/route';
import { TCMS } from './anbindung';

export { ROUTE_KOPF as TCMS_ROUTE_KOPF } from '@/server/dienstanbindung/route';

export type TcmsMandantRoute = MandantRoute<TcmsAkteurAngaben>;
export type TcmsPortalRoute = PortalRoute<TcmsAkteurAngaben>;

const antworten = routenantworten('tcms', {
  keinRecht: 'Sie haben keinen Zugriff auf diese Datei des Tax-CMS.',
  nichtErreichbar:
    'Das Tax-CMS ist derzeit nicht erreichbar. Bitte versuchen Sie es später erneut.',
});
export const TCMS_ROUTENDIENST = { anbindung: TCMS, antworten };
const abrufe = routenlesen(TCMS_ROUTENDIENST);

/** Feste JSON-Antwort, auch für Bereichs-Helfer (z. B. Abgleichsfehler eines Nachweises). */
export const tcmsRouteAntwort = antworten.antwort;

/** Liest einen GET-Endpunkt mit Mandant im Pfad für die geprüfte Route. */
export const tcmsRouteLesen = abrufe.lesen;
