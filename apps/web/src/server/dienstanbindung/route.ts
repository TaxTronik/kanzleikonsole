import 'server-only';

// =============================================================================
// Route Handler der angebundenen Dienste (Dateien, JSON für Client-Komponenten).
// Die Einstiege in server/tcms/route.ts und server/fibu/route.ts lesen die
// Sitzung und übergeben hierher; dann gilt dieselbe Prüfkette wie für Seiten
// (./seite.ts), nur mit HTTP-Antworten statt Redirect/404-Seite:
//
//   Kanzlei: gültige Mandanten-ID → Modulbereich → Dienst konfiguriert → in EINER
//     Tenant-Transaktion: Mandant im Tenant, canAccessClientTx
//     (ACCESS-CLIENT-MODE-001), Dienst aktiv, Akteur mit diesem Mandanten.
//   Portal: Modulbereich → Dienst konfiguriert → Dienst aktiv, Akteur; der
//     Mandant kommt nur aus der Sitzung.
//   Beide zuerst: Bedient dieser Prozess die Oberfläche (lib/prozess.ts)? Sonst 404.
//
// Danach liest der Handler nur GET-Endpunkte mit Mandant im Pfad, deren `akteure`
// die Art der Route nennen; Akteur und `mandantId` setzt der Rahmen. Belege und
// Nachweise der Konsole liefert weiter ausschließlich die Dokumentauslieferung
// (server/documents/delivery.ts).
//
// Antworten: `{ ok: false, antwort }` mit fester JSON-Antwort (`error`-Code und
// deutscher Text, nie ein Text des Dienstes), `Cache-Control: private,
// no-store`. Ohne Sitzung 401; fremder, unbekannter oder nicht zugänglicher
// Mandant, Modul aus, Dienst nicht konfiguriert oder inaktiv: 404 ohne Hinweis
// auf die Existenz; veraltete Sitzung 401 („neu anmelden“); 403 des Dienstes 403;
// Ausfall 503 mit Vorgangsnummer.
// =============================================================================

import { NextResponse } from 'next/server';
import { withTenantContext } from '@taxtronik/db/tenant-context';
import type { TxClient } from '@taxtronik/db';
import type {
  Ausgang,
  DienstAkteur,
  DienstEingabe,
  DienstErgebnis,
  Eingang,
} from '@taxtronik/http-utils/dienst-client';
import { isModuleAreaEnabled } from '@/lib/module-registry';
import { bedient } from '@/lib/prozess';
import { PROFILE_SWITCHED } from '@/lib/shown-client';
import { isUuid } from '@/lib/uuid';
import { canAccessClientTx } from '@/server/auth/rbac';
import type { PortalSession } from '@/server/auth/portal';
import type { StaffSession } from '@/server/auth/staff';
import { readModules } from '@/server/settings/modules';
import {
  Einbaufehler,
  pruefeAkteursart,
  type Anbindung,
  type Seitenzustand,
  type WebEndpunkt,
} from './anbindung';

/** requestId nur im Format des Clients (wie in zustand.ts der Dienste). */
const REQUEST_ID = /^[A-Za-z0-9._:-]{1,128}$/;

/** Mandantenbereich der Kanzlei (`/api/staff/…`). */
export interface MandantRoute<A> {
  ok: true;
  art: 'MANDANT';
  session: StaffSession;
  akteur: A;
  /** Geprüfter Mandant (kanonisch klein), einzige Quelle für `mandantId` im Pfad. */
  mandantId: string;
}

/** Portal (`/api/portal/…`): Mandant ausschließlich aus der Sitzung. */
export interface PortalRoute<A> {
  ok: true;
  art: 'PORTAL';
  session: PortalSession;
  akteur: A;
  mandantId: string;
}

/** Abbruch mit fertiger HTTP-Antwort. */
export interface RouteAbbruch {
  ok: false;
  antwort: NextResponse;
}

export type RouteLeseErgebnis<T> = { ok: true; daten: T; requestId: string | null } | RouteAbbruch;

export interface RouteLeseEingabe<E extends WebEndpunkt> {
  /** Pfadparameter außer `mandantId` (den setzt der Rahmen aus der geprüften Route). */
  params?: Omit<Eingang<E['paramsSchema']>, 'mandantId'>;
  query?: DienstEingabe<E, DienstAkteur>['query'];
}

/** Kopfzeilen jeder Antwort ohne Datei. */
export const ROUTE_KOPF: Readonly<Record<string, string>> = {
  'Cache-Control': 'private, no-store',
  'X-Content-Type-Options': 'nosniff',
};

/** Feste Antworten (Code, Status, Text; nie Texte des Dienstes). */
const ANTWORTEN = {
  NICHT_ANGEMELDET: { status: 401, error: 'unauthorized', message: 'Bitte melden Sie sich an.' },
  NEU_ANMELDEN: {
    status: 401,
    error: 'session_stale',
    message: 'Bitte melden Sie sich erneut an, damit Ihre aktuellen Rechte gelten.',
  },
  NICHT_GEFUNDEN: { status: 404, error: 'not_found', message: 'Nicht gefunden.' },
  /** Der Mandant im Pfad ist nicht mehr der der Portal-Sitzung (lib/shown-client.ts). */
  PROFIL_GEWECHSELT: { status: 409, error: 'profile_switched', message: PROFILE_SWITCHED },
  ANFRAGE_UNGUELTIG: {
    status: 400,
    error: 'invalid_request',
    message: 'Die Anfrage konnte nicht bearbeitet werden.',
  },
  /** Objektspeicher der Konsole gestört. */
  SPEICHER: {
    status: 503,
    error: 'storage_unavailable',
    message: 'Die Datei ist derzeit nicht abrufbar. Bitte versuchen Sie es später erneut.',
  },
} as const;

export type Routenantworten = ReturnType<typeof routenantworten>;

/** Antworten eines Dienstes: die gemeinsamen und zwei mit seinem Namen. */
export function routenantworten(
  modul: 'tcms' | 'fibu',
  texte: { keinRecht: string; nichtErreichbar: string },
) {
  const tabelle = {
    ...ANTWORTEN,
    KEIN_RECHT: { status: 403, error: 'forbidden', message: texte.keinRecht },
    NICHT_ERREICHBAR: {
      status: 503,
      error: `${modul}_unavailable`,
      message: texte.nichtErreichbar,
    },
  } as const;

  /** Feste JSON-Antwort; `requestId` des Dienstes nur im Format des Clients. */
  function antwort(art: keyof typeof tabelle, requestId: string | null = null): NextResponse {
    const { status, error, message } = tabelle[art];
    const vorgang = requestId !== null && REQUEST_ID.test(requestId) ? { requestId } : {};
    return NextResponse.json({ error, message, ...vorgang }, { status, headers: ROUTE_KOPF });
  }

  function abbruch(art: keyof typeof tabelle, requestId: string | null = null): RouteAbbruch {
    return { ok: false, antwort: antwort(art, requestId) };
  }

  return { antwort, abbruch };
}

type Akteur = DienstAkteur;
type Route<A> = MandantRoute<A> | PortalRoute<A>;

/** Ein Dienst mit seinen Antworten. */
export interface Routendienst<E extends WebEndpunkt, A extends Akteur, Z extends Seitenzustand> {
  readonly anbindung: Anbindung<E, A, Z>;
  readonly antworten: Routenantworten;
}

/** Prüfungen in der Transaktion, die `einstieg` öffnet; `null`: nicht gefunden. */
type PruefungTx<R> = (tx: TxClient) => Promise<R | null>;

/** Modul, Bereitstellung und Tenant-Transaktion; ohne Bestätigung nie ein Hinweis auf mehr. */
async function einstieg<R, E extends WebEndpunkt, A extends Akteur, Z extends Seitenzustand>(
  { anbindung, antworten: { abbruch } }: Routendienst<E, A, Z>,
  kontext: { tenantId: string; actorId: string; actorType: 'STAFF' | 'CLIENT_CONTACT' },
  pruefeTx: PruefungTx<R>,
): Promise<R | RouteAbbruch> {
  if (!isModuleAreaEnabled(await readModules(kontext), anbindung.modul)) {
    return abbruch('NICHT_GEFUNDEN');
  }
  if (!anbindung.konfiguriert()) return abbruch('NICHT_GEFUNDEN');
  try {
    return (await withTenantContext(kontext, pruefeTx)) ?? abbruch('NICHT_GEFUNDEN');
  } catch (fehler) {
    // Keine Bestätigung → veraltete Sitzung 401, sonst 404 (keine Existenz verraten).
    const zustand = anbindung.seitenZustandAus(fehler);
    if (zustand === null || zustand === 'NICHT_GEFUNDEN' || zustand.art !== 'KEIN_ZUGRIFF') {
      throw fehler;
    }
    anbindung.protokolliere({ rahmen: 'route', endpunkt: null }, fehler);
    return abbruch(zustand.neuAnmelden ? 'NEU_ANMELDEN' : 'NICHT_GEFUNDEN');
  }
}

/** Kanzlei: `session` aus staffAuth(), `clientId` aus dem Pfad. */
export async function mandantRoute<
  E extends WebEndpunkt,
  A extends Akteur,
  Z extends Seitenzustand,
>(
  dienst: Routendienst<E, A, Z>,
  session: StaffSession | null,
  clientId: string,
  akteurTx: (tx: TxClient, session: StaffSession, mandantId: string) => Promise<A>,
): Promise<MandantRoute<A> | RouteAbbruch> {
  const { anbindung, antworten } = dienst;
  if (!bedient('kanzlei')) return antworten.abbruch('NICHT_GEFUNDEN');
  if (!session?.user) return antworten.abbruch('NICHT_ANGEMELDET');
  if (typeof clientId !== 'string' || !isUuid(clientId)) return antworten.abbruch('NICHT_GEFUNDEN');
  const mandantId = clientId.toLowerCase();
  const { tenantId, staffId } = session.user;
  const kontext = { tenantId, actorId: staffId, actorType: 'STAFF' } as const;
  return einstieg<MandantRoute<A>, E, A, Z>(dienst, kontext, async (tx) => {
    const mandant = await tx.client.findFirst({
      where: { id: mandantId, tenantId },
      select: { id: true },
    });
    if (!mandant) return null;
    // Zugriff nach den Regeln der Konsole vor jeder Bestätigung.
    if (!(await canAccessClientTx(tx, session, mandantId))) return null;
    if (!(await anbindung.aktivTx(tx, tenantId))) return null;
    const akteur = await akteurTx(tx, session, mandantId);
    return { ok: true, art: 'MANDANT', session, akteur, mandantId };
  });
}

/** Portal: `session` aus portalAuth(). */
export async function portalRoute<E extends WebEndpunkt, A extends Akteur, Z extends Seitenzustand>(
  dienst: Routendienst<E, A, Z>,
  session: PortalSession | null,
  akteurTx: (tx: TxClient, session: PortalSession) => Promise<A>,
): Promise<PortalRoute<A> | RouteAbbruch> {
  if (!bedient('portal')) return dienst.antworten.abbruch('NICHT_GEFUNDEN');
  if (!session?.user) return dienst.antworten.abbruch('NICHT_ANGEMELDET');
  const { tenantId, contactId } = session.user;
  const kontext = { tenantId, actorId: contactId, actorType: 'CLIENT_CONTACT' } as const;
  return einstieg<PortalRoute<A>, E, A, Z>(dienst, kontext, async (tx) => {
    if (!(await dienst.anbindung.aktivTx(tx, tenantId))) return null;
    const akteur = await akteurTx(tx, session);
    const mandantId = akteur.cli?.id;
    return mandantId ? { ok: true, art: 'PORTAL', session, akteur, mandantId } : null;
  });
}

/** Lesen für eine geprüfte Route. */
export function routenlesen<E extends WebEndpunkt, A extends Akteur, Z extends Seitenzustand>({
  anbindung,
  antworten: { abbruch },
}: Routendienst<E, A, Z>) {
  function pruefeEndpunkt(route: Route<A>, endpunkt: E, art: 'json' | 'datei'): void {
    const einbaufehler = (text: string) =>
      new Einbaufehler(anbindung.modul, 'route', `${endpunkt.name} ${text}`);
    if (endpunkt.methode !== 'GET') throw einbaufehler('ist kein Lesepfad');
    if (!endpunkt.mandantenbezogen) throw einbaufehler('hat keinen Mandanten im Pfad');
    if ((endpunkt.antwortArt ?? 'json') !== art) {
      throw einbaufehler(`liefert ${art === 'json' ? 'eine Datei' : 'JSON'}`);
    }
    pruefeAkteursart(anbindung, 'route', endpunkt, route.art === 'PORTAL' ? 'MANDANT' : 'KANZLEI');
  }

  /** Fehler eines Abrufs → feste Antwort (404/403/400/503). */
  function antwortAuf(endpunkt: E, fehler: unknown): RouteAbbruch {
    const { Fehler, NichtBerechtigt, NichtGefunden, Ungueltig } = anbindung.fehler;
    if (!(fehler instanceof Fehler)) throw fehler;
    anbindung.protokolliere({ rahmen: 'route', endpunkt: endpunkt.name }, fehler);
    if (fehler instanceof NichtGefunden) return abbruch('NICHT_GEFUNDEN');
    if (fehler instanceof Ungueltig && fehler.lokal) return abbruch('NICHT_GEFUNDEN');
    if (fehler instanceof NichtBerechtigt) return abbruch('KEIN_RECHT');
    const ungueltig = fehler instanceof Ungueltig || fehler.status === 409;
    return abbruch(ungueltig ? 'ANFRAGE_UNGUELTIG' : 'NICHT_ERREICHBAR', fehler.requestId);
  }

  /** Abruf außerhalb jeder Transaktion; `hole` ruft den Client. */
  async function abruf<X extends E, T>(
    route: Route<A>,
    endpunkt: X,
    art: 'json' | 'datei',
    { params, query }: RouteLeseEingabe<X>,
    hole: (eingabe: never) => Promise<DienstErgebnis<T>> | undefined,
  ): Promise<RouteLeseErgebnis<T>> {
    pruefeEndpunkt(route, endpunkt, art);
    try {
      const ergebnis = await hole({
        // Der Mandant kommt nur aus der geprüften Route, nie aus der Eingabe.
        params: { ...params, mandantId: route.mandantId },
        ...(query === undefined ? {} : { query }),
        akteur: route.akteur,
      } as never);
      if (!ergebnis) return abbruch('NICHT_GEFUNDEN');
      return { ok: true, daten: ergebnis.daten, requestId: ergebnis.requestId };
    } catch (fehler) {
      return antwortAuf(endpunkt, fehler);
    }
  }

  /** Liest einen JSON-Endpunkt. */
  const lesen = <X extends E>(
    route: Route<A>,
    endpunkt: X,
    eingabe: RouteLeseEingabe<X> = {},
  ): Promise<RouteLeseErgebnis<Ausgang<X['antwortSchema']>>> =>
    abruf(route, endpunkt, 'json', eingabe, (mit) => anbindung.client()?.rufe(endpunkt, mit));

  return { abruf, lesen };
}
