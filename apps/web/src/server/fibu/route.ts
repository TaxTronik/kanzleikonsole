import 'server-only';

// =============================================================================
// Route-Handler-Einstieg der fibu-Oberflächen (F5, ADR 0016; die Handler
// folgen mit F6). Muster: server/tcms/route.ts.
//
// Abrufe, die keine Seite sind (Dateien, JSON für Client-Komponenten), laufen
// über Route Handler. Für sie gilt dieselbe Prüfkette wie für die Seiten-Helfer
// (./seite.ts), nur mit HTTP-Antworten statt Redirect/404-Seite:
//
//   fibuMandantRoute(id)   /api/staff/**/fibu/**
//     staffAuth ZUERST → gültige Mandanten-ID → Modulbereich `fibu` →
//     Dienst konfiguriert → in EINER Tenant-Transaktion: Mandant im Tenant,
//     canAccessClientTx (ACCESS-CLIENT-MODE-001), fibu aktiv,
//     kanzleiAkteurTx(…, { mandantId }).
//   fibuPortalRoute(id)    /api/portal/taxone/[mandantId]/**
//     portalAuth ZUERST → angezeigter Mandant = Mandant der Sitzung →
//     Modulbereich `fibu` → Dienst konfiguriert → fibu aktiv, portalAkteurTx;
//     der Mandant kommt nur aus der Sitzung. Die ID im Pfad nennt den Mandanten,
//     den die Seite zeigt (lib/shown-client.ts): Die Sitzung gilt für alle Tabs;
//     nach einem Profilwechsel in einem anderen Tab gibt es 409 statt Daten oder
//     Ablage beim neuen Mandanten.
//
// Danach liest der Handler über `fibuRouteLesen` (JSON) bzw. `fibuRouteDatei`
// (Bytes; im Vertrag nur Portal-Endpunkte) – nur GET-Endpunkte mit Mandant im
// Pfad, deren `akteure` die Art der Route nennen. Akteur und `mandantId` setzt
// der Helfer. Dateien aus fibu gibt der Handler mit eigenen Kopfzeilen aus
// (Content-Disposition, nosniff, no-store); Belege der Konsole liefert weiter
// ausschließlich die Dokumentauslieferung (server/documents/delivery.ts).
//
// Antworten: `{ ok: false, antwort }` mit fester JSON-Antwort (`error`-Code und
// deutscher Text, nie ein Text des Dienstes), `Cache-Control: private,
// no-store`. Ohne Sitzung 401; fremder, unbekannter oder nicht zugänglicher
// Mandant, Modul aus, Dienst nicht konfiguriert oder fibu inaktiv: 404 ohne
// Hinweis auf die Existenz; veraltete Sitzung 401; 403 des Dienstes 403;
// Ausfall 503 mit Vorgangsnummer.
// =============================================================================

import { NextResponse } from 'next/server';
import { withTenantContext } from '@taxtronik/db/tenant-context';
import {
  FibuFehler,
  FibuNichtBerechtigt,
  FibuNichtGefunden,
  FibuUngueltig,
  type FibuAkteurAngaben,
  type FibuDatei,
  type FibuQuery,
} from '@taxtronik/fibu-client';
import type { Endpunkt } from '@taxtronik/fibu-contract';
import type { z } from 'zod';
import { isModuleAreaEnabled } from '@/lib/module-registry';
import { PROFILE_SWITCHED } from '@/lib/shown-client';
import { canAccessClientTx } from '@/server/auth/rbac';
import { portalAuth, type PortalSession } from '@/server/auth/portal';
import { staffAuth, type StaffSession } from '@/server/auth/staff';
import { readModules } from '@/server/settings/modules';
import { FibuAkteurVerweigert, kanzleiAkteurTx, portalAkteurTx } from './akteur';
import { fibuAktivTx, fibuClient, fibuKonfiguriert } from './dienst';
import { wartezeitFuer } from './zeitlimits';
import { NEU_ANMELDEN_GRUENDE, protokolliereFibuFehler } from './zustand';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** requestId nur im Format des Clients (wie ./zustand.ts). */
const REQUEST_ID = /^[A-Za-z0-9._:-]{1,128}$/;

/** Mandantenbereich der Kanzlei (`/api/staff/…/fibu/…`). */
export interface FibuMandantRoute {
  ok: true;
  art: 'MANDANT';
  session: StaffSession;
  akteur: FibuAkteurAngaben;
  /** Geprüfter Mandant (kanonisch klein), einzige Quelle für `mandantId` im Pfad. */
  mandantId: string;
}

/** Portal (`/api/portal/…/taxone/…`): Mandant ausschließlich aus der Sitzung. */
export interface FibuPortalRoute {
  ok: true;
  art: 'PORTAL';
  session: PortalSession;
  akteur: FibuAkteurAngaben;
  mandantId: string;
}

export type FibuRoute = FibuMandantRoute | FibuPortalRoute;

/** Abbruch mit fertiger HTTP-Antwort. */
export interface FibuRouteAbbruch {
  ok: false;
  antwort: NextResponse;
}

export type FibuRouteErgebnis<R extends FibuRoute> = R | FibuRouteAbbruch;

/** Feste Antworten der Route-Einstiege (Code, Status, Text; nie Texte des Dienstes). */
export const FIBU_ROUTE_ANTWORTEN = {
  NICHT_ANGEMELDET: { status: 401, error: 'unauthorized', message: 'Bitte melden Sie sich an.' },
  NEU_ANMELDEN: {
    status: 401,
    error: 'session_stale',
    message: 'Bitte melden Sie sich erneut an, damit Ihre aktuellen Rechte gelten.',
  },
  NICHT_GEFUNDEN: { status: 404, error: 'not_found', message: 'Nicht gefunden.' },
  KEIN_RECHT: {
    status: 403,
    error: 'forbidden',
    message: 'Sie haben keinen Zugriff auf diese Daten der Finanzbuchführung.',
  },
  PROFIL_GEWECHSELT: { status: 409, error: 'profile_switched', message: PROFILE_SWITCHED },
  ANFRAGE_UNGUELTIG: {
    status: 400,
    error: 'invalid_request',
    message: 'Die Anfrage konnte nicht bearbeitet werden.',
  },
  NICHT_ERREICHBAR: {
    status: 503,
    error: 'fibu_unavailable',
    message:
      'Die Finanzbuchführung ist derzeit nicht erreichbar. Bitte versuchen Sie es später erneut.',
  },
} as const;

export type FibuRouteAntwortArt = keyof typeof FIBU_ROUTE_ANTWORTEN;

/** Kopfzeilen jeder Antwort eines fibu-Route-Handlers ohne Datei. */
export const FIBU_ROUTE_KOPF: Readonly<Record<string, string>> = {
  'Cache-Control': 'private, no-store',
  'X-Content-Type-Options': 'nosniff',
};

/** Feste JSON-Antwort; `requestId` des Dienstes nur im Format des Clients. */
export function fibuRouteAntwort(
  art: FibuRouteAntwortArt,
  requestId: string | null = null,
): NextResponse {
  const { status, error, message } = FIBU_ROUTE_ANTWORTEN[art];
  const vorgang = requestId !== null && REQUEST_ID.test(requestId) ? { requestId } : {};
  return NextResponse.json({ error, message, ...vorgang }, { status, headers: FIBU_ROUTE_KOPF });
}

function abbruch(art: FibuRouteAntwortArt, requestId: string | null = null): FibuRouteAbbruch {
  return { ok: false, antwort: fibuRouteAntwort(art, requestId) };
}

/** Keine Bestätigung → veraltete Sitzung 401, sonst 404 (keine Existenz verraten). */
function verweigerung(fehler: FibuAkteurVerweigert): FibuRouteAbbruch {
  protokolliereFibuFehler({ komponente: 'fibu-route', endpunkt: null }, fehler);
  return abbruch(NEU_ANMELDEN_GRUENDE.has(fehler.grund) ? 'NEU_ANMELDEN' : 'NICHT_GEFUNDEN');
}

/**
 * Einstieg für Route Handler unter `/api/staff/…/fibu/…` mit Mandant im
 * Pfad. Muss der erste Aufruf des Handlers sein (nach `await params`).
 */
export async function fibuMandantRoute(
  clientId: string,
): Promise<FibuRouteErgebnis<FibuMandantRoute>> {
  const session = await staffAuth();
  if (!session?.user) return abbruch('NICHT_ANGEMELDET');
  if (typeof clientId !== 'string' || !UUID.test(clientId)) return abbruch('NICHT_GEFUNDEN');
  const mandantId = clientId.toLowerCase();
  const { tenantId, staffId } = session.user;
  const kontext = { tenantId, actorId: staffId, actorType: 'STAFF' as const };
  if (!isModuleAreaEnabled(await readModules(kontext), 'fibu')) return abbruch('NICHT_GEFUNDEN');
  if (!fibuKonfiguriert()) return abbruch('NICHT_GEFUNDEN');
  try {
    return await withTenantContext(
      kontext,
      async (tx): Promise<FibuRouteErgebnis<FibuMandantRoute>> => {
        const mandant = await tx.client.findFirst({
          where: { id: mandantId, tenantId },
          select: { id: true },
        });
        if (!mandant) return abbruch('NICHT_GEFUNDEN');
        // Zugriff nach den Regeln der Konsole vor jeder Bestätigung.
        if (!(await canAccessClientTx(tx, session, mandantId))) return abbruch('NICHT_GEFUNDEN');
        if (!(await fibuAktivTx(tx, tenantId))) return abbruch('NICHT_GEFUNDEN');
        const akteur = await kanzleiAkteurTx(tx, session, { mandantId });
        return { ok: true, art: 'MANDANT', session, akteur, mandantId };
      },
    );
  } catch (fehler) {
    if (fehler instanceof FibuAkteurVerweigert) return verweigerung(fehler);
    throw fehler;
  }
}

/**
 * Einstieg für Route Handler unter `/api/portal/taxone/[mandantId]/…`; Mandant
 * aus der Sitzung. `angezeigterMandant` ist die ID aus dem Pfad und dient nur
 * dem Vergleich (Kopf dieser Datei).
 */
export async function fibuPortalRoute(
  angezeigterMandant: string,
): Promise<FibuRouteErgebnis<FibuPortalRoute>> {
  const session = await portalAuth();
  if (!session?.user) return abbruch('NICHT_ANGEMELDET');
  const { tenantId, contactId, clientId } = session.user;
  if (angezeigterMandant !== clientId) return abbruch('PROFIL_GEWECHSELT');
  const kontext = { tenantId, actorId: contactId, actorType: 'CLIENT_CONTACT' as const };
  if (!isModuleAreaEnabled(await readModules(kontext), 'fibu')) return abbruch('NICHT_GEFUNDEN');
  if (!fibuKonfiguriert()) return abbruch('NICHT_GEFUNDEN');
  try {
    return await withTenantContext(
      kontext,
      async (tx): Promise<FibuRouteErgebnis<FibuPortalRoute>> => {
        if (!(await fibuAktivTx(tx, tenantId))) return abbruch('NICHT_GEFUNDEN');
        const akteur = await portalAkteurTx(tx, session);
        const mandantId = akteur.cli?.id;
        if (!mandantId) return abbruch('NICHT_GEFUNDEN');
        return { ok: true, art: 'PORTAL', session, akteur, mandantId };
      },
    );
  } catch (fehler) {
    if (fehler instanceof FibuAkteurVerweigert) return verweigerung(fehler);
    throw fehler;
  }
}

// ---------------------------------------------------------------------------
// Lesen
// ---------------------------------------------------------------------------

/** Programmierfehler (falscher Endpunkt für einen Route Handler): nie als Antwort abbilden. */
export class FibuRouteFehler extends Error {
  constructor(text: string) {
    super(`fibuRoute: ${text}`);
    this.name = 'FibuRouteFehler';
  }
}

export interface FibuRouteLeseEingabe<E extends Endpunkt> {
  /** Pfadparameter außer `mandantId` (den setzt der Helfer aus der geprüften Route). */
  params?: Omit<z.input<E['paramsSchema']>, 'mandantId'>;
  query?: FibuQuery;
}

export type FibuRouteLeseErgebnis<T> =
  { ok: true; daten: T; requestId: string | null } | FibuRouteAbbruch;

function pruefeRouteEndpunkt(route: FibuRoute, endpunkt: Endpunkt, art: 'json' | 'datei'): void {
  if (endpunkt.methode !== 'GET' || endpunkt.bodyArt !== null) {
    throw new FibuRouteFehler(`${endpunkt.name} ist kein Lesepfad`);
  }
  if (!endpunkt.mandantenbezogen) {
    throw new FibuRouteFehler(`${endpunkt.name} hat keinen Mandanten im Pfad`);
  }
  if (endpunkt.antwortArt !== art) {
    throw new FibuRouteFehler(
      `${endpunkt.name} liefert ${endpunkt.antwortArt === 'datei' ? 'eine Datei' : 'JSON'}`,
    );
  }
  // Zulassung nur aus `akteure` des Registers: Portal-Routen erreichen nur
  // MANDANT-Endpunkte, Kanzlei-Routen nur KANZLEI-Endpunkte.
  const portalRoute = route.art === 'PORTAL';
  if (!endpunkt.akteure.includes(portalRoute ? 'MANDANT' : 'KANZLEI')) {
    throw new FibuRouteFehler(
      `${endpunkt.name} ist kein ${portalRoute ? 'Portal' : 'Kanzlei'}-Endpunkt`,
    );
  }
}

function eingabeFuer<E extends Endpunkt>(
  route: FibuRoute,
  endpunkt: E,
  eingabe: FibuRouteLeseEingabe<E>,
) {
  // Der Mandant kommt nur aus der geprüften Route, nie aus der Eingabe.
  return {
    params: { ...(eingabe.params ?? {}), mandantId: route.mandantId },
    ...(eingabe.query === undefined ? {} : { query: eingabe.query }),
    ...wartezeitFuer(endpunkt),
    akteur: route.akteur,
  };
}

/** Fehler eines Route-Abrufs → feste Antwort (404/403/400/503). */
function routeFehler(endpunkt: Endpunkt, fehler: unknown): FibuRouteAbbruch {
  if (!(fehler instanceof FibuFehler)) throw fehler;
  protokolliereFibuFehler({ komponente: 'fibu-route', endpunkt: endpunkt.name }, fehler);
  if (fehler instanceof FibuNichtGefunden) return abbruch('NICHT_GEFUNDEN');
  if (fehler instanceof FibuUngueltig && fehler.lokal) return abbruch('NICHT_GEFUNDEN');
  if (fehler instanceof FibuNichtBerechtigt) return abbruch('KEIN_RECHT');
  if (fehler instanceof FibuUngueltig || fehler.status === 409) {
    return abbruch('ANFRAGE_UNGUELTIG', fehler.requestId);
  }
  return abbruch('NICHT_ERREICHBAR', fehler.requestId);
}

/**
 * Liest einen JSON-GET-Endpunkt mit Mandant im Pfad für die geprüfte Route,
 * außerhalb jeder Transaktion.
 */
export async function fibuRouteLesen<E extends Endpunkt>(
  route: FibuRoute,
  endpunkt: E,
  eingabe: FibuRouteLeseEingabe<E> = {},
): Promise<FibuRouteLeseErgebnis<z.output<E['antwortSchema']>>> {
  pruefeRouteEndpunkt(route, endpunkt, 'json');
  const client = fibuClient();
  if (!client) return abbruch('NICHT_GEFUNDEN');
  try {
    const { daten, requestId } = await client.rufe(
      endpunkt,
      eingabeFuer(route, endpunkt, eingabe) as never,
    );
    return { ok: true, daten: daten as z.output<E['antwortSchema']>, requestId };
  } catch (fehler) {
    return routeFehler(endpunkt, fehler);
  }
}

/**
 * Holt eine Datei aus fibu (Endpunkt mit `antwortArt: 'datei'`, im Vertrag
 * nur Portal) für die geprüfte Route: Metadaten und Bytes mit geprüfter Länge
 * und SHA-256. Die HTTP-Antwort baut der Handler.
 */
export async function fibuRouteDatei<E extends Endpunkt>(
  route: FibuRoute,
  endpunkt: E,
  eingabe: FibuRouteLeseEingabe<E> = {},
): Promise<FibuRouteLeseErgebnis<FibuDatei>> {
  pruefeRouteEndpunkt(route, endpunkt, 'datei');
  const client = fibuClient();
  if (!client) return abbruch('NICHT_GEFUNDEN');
  try {
    const { daten, requestId } = await client.holeDatei(
      endpunkt,
      eingabeFuer(route, endpunkt, eingabe) as never,
    );
    return { ok: true, daten, requestId };
  } catch (fehler) {
    return routeFehler(endpunkt, fehler);
  }
}
