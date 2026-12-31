import 'server-only';

// =============================================================================
// Seiten der angebundenen Dienste. Jede beginnt mit einem Einstieg aus
// server/tcms/seite.ts bzw. server/fibu/seite.ts; der prüft Sitzung, Mandant und
// Modul und übergibt hierher. Danach gilt für beide Dienste:
//
//   Dienst konfiguriert → EINE Tenant-Transaktion: Mandant im Tenant, Dienst
//   aktiv, Akteur (im Portal mit dem Mandanten der Sitzung).
//
// `lesen(seite, ENDPUNKTE.x, …)` setzt Akteur, Mandanten-ID, Freigabe-ID und bei
// Listen-Endpunkten die Mandantenliste selbst; der Aufruf läuft außerhalb jeder
// Transaktion. Alle Aufrufe einer Seite enden nach SEITE_WARTEZEIT_MS, vor dem
// Zeitlimit von nginx.
//
// Ergebnisse sind unterscheidbare Unions (`if (!x.ok) …`): TypeScript erzwingt,
// dass eine Seite den Fehlerfall behandelt. Redirect (keine Sitzung, kein
// Mandantenzugriff) und 404 (Modul aus, Objekt nicht gefunden) laufen wie in der
// übrigen Konsole über next/navigation. Alle Seiten rendern dynamisch, der Client
// ruft mit `cache: 'no-store'`; hier wird bewusst nichts mit unstable_cache oder
// 'use cache' zwischengespeichert, `cache()` gilt nur innerhalb eines Requests.
// =============================================================================

import { notFound } from 'next/navigation';
import { withTenantContext } from '@taxtronik/db/tenant-context';
import type { TxClient } from '@taxtronik/db';
import type {
  Ausgang,
  DienstAkteur,
  DienstEingabe,
  Eingang,
} from '@taxtronik/http-utils/dienst-client';
import { notFoundUnlessUuid } from '@/lib/page-uuid';
import type { PortalSession } from '@/server/auth/portal';
import type { StaffSession } from '@/server/auth/staff';
import {
  Einbaufehler,
  pruefeAkteursart,
  type Anbindung,
  type Personenart,
  type Seitenzustand,
  type WebEndpunkt,
} from './anbindung';
import { hoechstensMs } from './dienst';

/**
 * So lange wartet eine Seite insgesamt auf den Dienst, auch wenn ein Endpunkt laut Vertrag
 * länger dauern darf (Gesamtprüfung in taxone: 60 s). nginx bricht nach 60 s ab; davor steht
 * noch der Hinweis „nicht erreichbar“ auf der Seite.
 */
export const SEITE_WARTEZEIT_MS = 50_000;

/** Mandant aus den Daten der Konsole (Anzeige; Quelle der Namen ist nie der Dienst). */
export interface MandantInfo {
  id: string;
  name: string;
  datevNo: string | null;
}

interface SeiteBasis<A> {
  ok: true;
  akteur: A;
}

/** Mandantenbereich der Kanzlei (`/staff/clients/[id]/<modul>/**`). */
export interface MandantSeite<A> extends SeiteBasis<A> {
  art: 'MANDANT';
  session: StaffSession;
  mandantId: string;
  mandant: MandantInfo;
  /** `/staff/clients/<id>/<modul>` – Basis aller Links des Bereichs. */
  basis: string;
}

/** Kanzleiweite Seite mit Mandantenliste. */
export interface KanzleiSeite<A, L = unknown> extends SeiteBasis<A> {
  art: 'KANZLEI';
  session: StaffSession;
  /** Zugreifbare Mandanten, gebunden über `req.b` (Body der Listen-Endpunkte). */
  liste: L;
}

/** Kanzleiweite Verwaltung ohne Mandantenbezug, nur Admin/Partner. */
export interface AdminSeite<A> extends SeiteBasis<A> {
  art: 'ADMIN';
  session: StaffSession;
}

/** Portal: Mandant ausschließlich aus der Sitzung. */
export interface PortalSeite<A> extends SeiteBasis<A> {
  art: 'PORTAL';
  session: PortalSession;
  mandantId: string;
  mandant: MandantInfo;
}

/** Prüferansicht: mit oder ohne Freigabe. */
export interface PrueferSeite<A> extends SeiteBasis<A> {
  art: 'PRUEFER';
  session: StaffSession;
  /** Freigabe der Seite (ihr Akteur trägt `pfg`) oder `null` (eigene Freigaben). */
  freigabe: { id: string; mandantId: string } | null;
}

export type Seite<A> =
  MandantSeite<A> | KanzleiSeite<A> | AdminSeite<A> | PortalSeite<A> | PrueferSeite<A>;

export type SeitenErgebnis<S, Z = Seitenzustand> = S | { ok: false; zustand: Z };

export type LeseErgebnis<T, Z = Seitenzustand> =
  { ok: true; daten: T; requestId: string | null } | { ok: false; zustand: Z };

/** `mandantId`, `freigabeId`, Akteur und Mandantenliste setzt der Rahmen aus der Seite. */
export interface LeseEingabe<E extends WebEndpunkt> {
  params?: Omit<Eingang<E['paramsSchema']>, 'mandantId' | 'freigabeId'>;
  query?: DienstEingabe<E, DienstAkteur>['query'];
}

const AKTEURSART = {
  MANDANT: 'KANZLEI',
  KANZLEI: 'KANZLEI',
  ADMIN: 'KANZLEI',
  PORTAL: 'MANDANT',
  PRUEFER: 'PRUEFER',
} as const satisfies Record<Seite<unknown>['art'], Personenart>;

export function staffKontext(session: StaffSession) {
  return {
    tenantId: session.user.tenantId,
    actorId: session.user.staffId,
    actorType: 'STAFF' as const,
  };
}

function portalKontext(session: PortalSession) {
  return {
    tenantId: session.user.tenantId,
    actorId: session.user.contactId,
    actorType: 'CLIENT_CONTACT' as const,
  };
}

/**
 * Kurze Tenant-Transaktion mit dem Akteur der Seite für Daten der Konsole
 * (Namen, Kontakte, Dokumente) – getrennt vom Dienstaufruf, nie um ihn herum.
 */
export function tenantLesen<T>(
  seite: Seite<unknown>,
  lesen: (tx: TxClient) => Promise<T>,
): Promise<T> {
  const kontext =
    seite.art === 'PORTAL' ? portalKontext(seite.session) : staffKontext(seite.session);
  return withTenantContext(kontext, lesen);
}

async function mandantImTenant(
  tx: TxClient,
  tenantId: string,
  mandantId: string,
): Promise<MandantInfo> {
  const mandant = await tx.client.findFirst({
    where: { id: mandantId, tenantId },
    select: { id: true, name: true, datevNo: true },
  });
  if (!mandant) notFound();
  return mandant;
}

/**
 * Kennungen aus der Adresse (Pfad, `id` in der Query), die der Vertrag nicht
 * zulässt, gibt es im Dienst nicht. `notFoundUnlessUuid` in den Seiten prüft nur
 * die Schreibweise; der Vertrag verlangt zusätzlich eine gültige Version.
 */
export function kennungMoeglich(endpunkt: WebEndpunkt, params: unknown, query?: unknown): boolean {
  if (!endpunkt.paramsSchema.safeParse(params).success) return false;
  const geprueft = query === undefined ? null : endpunkt.querySchema?.safeParse(query);
  return !(geprueft?.success === false && geprueft.error.issues.some((i) => i.path[0] === 'id'));
}

export function seitenrahmen<
  E extends WebEndpunkt,
  A extends DienstAkteur,
  Z extends Seitenzustand,
>(a: Anbindung<E, A, Z>) {
  type OhneDaten = { ok: false; zustand: Z };
  const ohneDienst = { ok: false, zustand: { art: 'NICHT_KONFIGURIERT' } } as OhneDaten;
  /** Ende der Wartezeit je Seite, gerechnet ab ihrem Einstieg. */
  const fristen = new WeakMap<Seite<A>, number>();
  const einbaufehler = (text: string) => new Einbaufehler(a.modul, 'seite', text);

  /** 404 des Dienstes wird zu notFound(), alles außer Fehlern von Dienst und Akteur geht weiter. */
  function ohneDaten(fehler: unknown, endpunkt: string | null): OhneDaten {
    const zustand = a.seitenZustandAus(fehler);
    if (zustand === null) throw fehler;
    if (zustand === 'NICHT_GEFUNDEN') notFound();
    a.protokolliere({ rahmen: 'seite', endpunkt }, fehler);
    return { ok: false, zustand };
  }

  /** Lädt eine Seite; Verweigerung und „nicht aktiv“ werden zum Seitenzustand. */
  async function mitZustand<S extends Seite<A>>(laden: () => Promise<S>): Promise<S | OhneDaten> {
    if (!a.konfiguriert()) return ohneDienst;
    const frist = Date.now() + SEITE_WARTEZEIT_MS;
    try {
      const seite = await laden();
      fristen.set(seite, frist);
      return seite;
    } catch (fehler) {
      return ohneDaten(fehler, null);
    }
  }

  /** Mandantenbereich der Kanzlei, nach `requireClientPageAccess(clientId)`. */
  function mandantSeite(
    session: StaffSession,
    clientId: string,
    akteurTx: (tx: TxClient, mandantId: string) => Promise<A>,
  ): Promise<MandantSeite<A> | OhneDaten> {
    notFoundUnlessUuid(clientId);
    const mandantId = clientId.toLowerCase();
    const { tenantId } = session.user;
    return mitZustand(() =>
      withTenantContext(staffKontext(session), async (tx) => {
        const mandant = await mandantImTenant(tx, tenantId, mandantId);
        await a.assertAktivTx(tx, tenantId);
        const akteur = await akteurTx(tx, mandantId);
        const basis = `/staff/clients/${encodeURIComponent(mandantId)}/${a.modul}`;
        return { ok: true, art: 'MANDANT', session, akteur, mandantId, mandant, basis };
      }),
    );
  }

  /** Kanzleiweite Seite; `akteurTx` liefert, was die Seite über die Sitzung hinaus trägt. */
  function kanzleiSeite<S extends KanzleiSeite<A> | AdminSeite<A>>(
    session: StaffSession,
    akteurTx: (tx: TxClient) => Promise<Omit<S, 'ok' | 'session'>>,
  ): Promise<S | OhneDaten> {
    return mitZustand(() =>
      withTenantContext(staffKontext(session), async (tx) => {
        await a.assertAktivTx(tx, session.user.tenantId);
        return { ok: true, session, ...(await akteurTx(tx)) } as S;
      }),
    );
  }

  /** Portal, nach Sitzung und Modul; der Mandant kommt aus dem Akteur der Sitzung. */
  function portalSeite(
    session: PortalSession,
    akteurTx: (tx: TxClient) => Promise<A>,
  ): Promise<PortalSeite<A> | OhneDaten> {
    const { tenantId } = session.user;
    return mitZustand(() =>
      withTenantContext(portalKontext(session), async (tx) => {
        await a.assertAktivTx(tx, tenantId);
        const akteur = await akteurTx(tx);
        const mandantId = akteur.cli!.id;
        const mandant = await mandantImTenant(tx, tenantId, mandantId);
        return { ok: true, art: 'PORTAL', session, akteur, mandantId, mandant };
      }),
    );
  }

  function pruefeLesepfad(seite: Seite<A>, endpunkt: E): void {
    const liste = a.listenEndpunkte.has(endpunkt.name);
    if (endpunkt.methode !== 'GET' && !liste) {
      const aktionen = `Aktionen: server/${a.modul}/aktion.ts`;
      throw einbaufehler(`${endpunkt.name} ist kein Lesepfad (${aktionen})`);
    }
    if (endpunkt.stp) {
      throw einbaufehler(`${endpunkt.name} verlangt eine erneute Anmeldung (Aktion)`);
    }
    if (endpunkt.antwortArt === 'datei') {
      throw einbaufehler(`${endpunkt.name} liefert eine Datei (server/${a.modul}/route.ts)`);
    }
    pruefeAkteursart(a, 'seite', endpunkt, AKTEURSART[seite.art]);
    if (liste && seite.art !== 'KANZLEI') {
      throw einbaufehler(`${endpunkt.name} braucht eine Kanzleiseite (Mandantenliste)`);
    }
  }

  /** Mandant und Freigabe kommen nur aus der geprüften Seite, nie aus der Eingabe. */
  function bindungsParams(seite: Seite<A>, endpunkt: E): Record<string, string> {
    if (endpunkt.mandantenbezogen) {
      if (seite.art !== 'MANDANT' && seite.art !== 'PORTAL') {
        throw einbaufehler(`${endpunkt.name} braucht eine Mandanten- oder Portalseite`);
      }
      return { mandantId: seite.mandantId };
    }
    if (endpunkt.freigabeGebunden) {
      if (seite.art !== 'PRUEFER' || seite.freigabe === null) {
        throw einbaufehler(`${endpunkt.name} braucht eine Prüferseite mit Freigabe`);
      }
      return { freigabeId: seite.freigabe.id };
    }
    return {};
  }

  function aufrufFuer<X extends E>(seite: Seite<A>, endpunkt: X, eingabe: LeseEingabe<X>) {
    pruefeLesepfad(seite, endpunkt);
    const eigene: Record<string, unknown> = { ...eingabe.params };
    if ('mandantId' in eigene || 'freigabeId' in eigene) {
      throw einbaufehler(`${endpunkt.name}: Mandant und Freigabe setzt der Helfer`);
    }
    return {
      params: { ...eigene, ...bindungsParams(seite, endpunkt) },
      ...(eingabe.query === undefined ? {} : { query: eingabe.query }),
      ...(a.listenEndpunkte.has(endpunkt.name) && seite.art === 'KANZLEI'
        ? { body: seite.liste }
        : {}),
      akteur: seite.akteur,
    };
  }

  async function rufe<X extends E>(
    seite: Seite<A>,
    endpunkt: X,
    eingabe: LeseEingabe<X>,
    wennNichtGefunden: (requestId: string | null) => LeseErgebnis<null, Z>,
  ): Promise<LeseErgebnis<Ausgang<X['antwortSchema']> | null, Z>> {
    const aufruf = aufrufFuer(seite, endpunkt, eingabe);
    if (!kennungMoeglich(endpunkt, aufruf.params, eingabe.query)) return wennNichtGefunden(null);
    const client = a.client();
    if (!client) return ohneDienst;
    const restMs = (fristen.get(seite) ?? Date.now() + SEITE_WARTEZEIT_MS) - Date.now();
    if (restMs <= 0) {
      return { ok: false, zustand: { art: 'NICHT_ERREICHBAR', requestId: null } as Z };
    }
    try {
      // Außerhalb jeder Transaktion: keine DB-Verbindung wartet auf HTTP.
      const { daten, requestId } = await client.rufe(endpunkt, {
        ...aufruf,
        ...hoechstensMs(endpunkt, restMs),
      } as never);
      return { ok: true, daten, requestId };
    } catch (fehler) {
      if (fehler instanceof a.fehler.NichtGefunden) return wennNichtGefunden(fehler.requestId);
      return ohneDaten(fehler, endpunkt.name);
    }
  }

  /**
   * Liest einen Endpunkt für die Seite. 404 des Dienstes → notFound() (keine
   * Existenz verraten); 403 → „Kein Zugriff“; Ausfall → „nicht erreichbar“.
   */
  const lesen = <X extends E>(seite: Seite<A>, endpunkt: X, eingabe: LeseEingabe<X> = {}) =>
    rufe(seite, endpunkt, eingabe, () => notFound()) as Promise<
      LeseErgebnis<Ausgang<X['antwortSchema']>, Z>
    >;

  /** Wie `lesen`, aber 404 ergibt `daten: null` – für Seiten, die „noch nicht angelegt“ zeigen. */
  const lesenOptional = <X extends E>(seite: Seite<A>, endpunkt: X, eingabe: LeseEingabe<X> = {}) =>
    rufe(seite, endpunkt, eingabe, (requestId) => ({ ok: true, daten: null, requestId }));

  return { mitZustand, mandantSeite, kanzleiSeite, portalSeite, lesen, lesenOptional };
}
