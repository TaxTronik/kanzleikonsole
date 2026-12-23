import 'server-only';

// =============================================================================
// Seiten-Helfer der fibu-Oberflächen (F5, ADR 0016; die Seiten folgen mit F6).
// Muster: server/tcms/seite.ts.
//
// Jede fibu-Seite beginnt mit genau einem dieser Einstiege; sie bündeln die
// Prüfkette, die sonst jede Seite selbst schreiben müsste:
//
//   /staff/clients/[id]/fibu/**  fibuMandantSeite(id)
//     requireClientPageAccess(id) ZUERST, requireModulePage('staff','fibu'),
//     Dienst konfiguriert, dann in EINER Tenant-Transaktion: Mandant im Tenant,
//     assertFibuAktivTx, kanzleiAkteurTx(…, { mandantId }).
//   /staff/fibu/**               fibuKanzleiSeite()  (Arbeitsliste: Akteur +
//     Mandantenliste über kanzleiMandantenListeTx)
//   /portal/taxone/**            fibuPortalSeite()
//     portalAuth → requireModulePage('portal','fibu') → portalAkteurTx; der
//     Mandant kommt nur aus der Sitzung.
//   /staff/pruefer/**            fibuPrueferSeite(freigabeId?)
//     requireFibuAuditorPage → Akteur PRUEFER (Konto, Kontoart, Modul,
//     Dienst), mit Freigabe samt `pfg`. fibu nennt dazu genau diese Freigabe
//     (`prueferFreigabeLesen`) oder lehnt ab; ihr Mandant muss im Tenant und
//     nicht anonymisiert sein, erst dann entsteht die Seite. Die Liste aller
//     Freigaben liest nur die Seite der Freigaben: Der Abruf steht in der
//     Prüfkette jedes Mandanten, für den das Konto eine hat (FP-A9-14). Das
//     Modul prüft prueferAkteurTx selbst: requireModulePage kennt nur Staff-
//     und Portal-Sitzungen.
//
// Danach liest die Seite über `fibuLesen(seite, ENDPUNKTE.x, …)`: Akteur,
// Mandanten-ID, Freigabe-ID und (Arbeitsliste) die Mandantenliste setzt der
// Helfer selbst; der Aufruf läuft außerhalb jeder Transaktion. Alle Aufrufe einer
// Seite enden nach SEITE_WARTEZEIT_MS, vor dem Zeitlimit von nginx.
//
// Ergebnisse sind unterscheidbare Unions (`if (!x.ok) …`): TypeScript erzwingt,
// dass eine Seite den Fehlerfall behandelt. Redirect (keine Sitzung, kein
// Mandantenzugriff) und 404 (Modul aus, Objekt nicht gefunden) laufen wie in
// der übrigen Konsole über next/navigation. Nichts wird über einen Request
// hinaus zwischengespeichert (`cache()` gilt nur innerhalb eines Requests).
// =============================================================================

import { cache } from 'react';
import { notFound, redirect } from 'next/navigation';
import { withTenantContext } from '@taxtronik/db/tenant-context';
import type { TxClient } from '@taxtronik/db';
import {
  FibuFehler,
  FibuNichtBerechtigt,
  FibuNichtGefunden,
  type FibuAkteurAngaben,
  type FibuQuery,
} from '@taxtronik/fibu-client';
import {
  EigeneFreigabeAntwortSchema,
  EigeneFreigabenAntwortSchema,
  ENDPUNKTE,
  type Endpunkt,
} from '@taxtronik/fibu-contract';
import type { z } from 'zod';
import { requireClientPageAccess } from '@/server/auth/client-page-access';
import { requireFibuAuditorPage } from '@/server/auth/fibu-auditor-page';
import { notFoundUnlessUuid } from '@/lib/page-uuid';
import { loginPath } from '@/server/auth/login-path';
import { portalAuth, type PortalSession } from '@/server/auth/portal';
import type { StaffSession } from '@/server/auth/staff';
import { requireStaffPage } from '@/server/auth/staff-page';
import { requireModulePage } from '@/server/settings/module-page';
import {
  FibuAkteurVerweigert,
  kanzleiAkteurTx,
  kanzleiMandantenListeTx,
  portalAkteurTx,
  prueferAkteurTx,
} from './akteur';
import {
  assertFibuAktivTx,
  fibuClient,
  fibuKonfiguriert,
  FibuInaktivError,
  hoechstensMs,
} from './dienst';
import { protokolliereFibuFehler, seitenZustandAus, type FibuSeitenZustand } from './zustand';

/**
 * So lange wartet eine Seite insgesamt auf fibu, auch wenn ein Endpunkt laut Vertrag länger
 * dauern darf (Gesamtprüfung in taxone: 60 s). nginx bricht nach 60 s ab; davor steht noch
 * der Hinweis „nicht erreichbar“ auf der Seite.
 */
export const SEITE_WARTEZEIT_MS = 50_000;

/** Ende der Wartezeit je Seite, gerechnet ab ihrem Einstieg. */
const FRISTEN = new WeakMap<FibuSeite, number>();

/** Mandant aus den Daten der Konsole (Anzeige; Quelle der Namen ist nie fibu). */
export interface FibuMandantInfo {
  id: string;
  name: string;
  datevNo: string | null;
}

interface SeiteBasis {
  ok: true;
  akteur: FibuAkteurAngaben;
}

/** Mandantenbereich der Kanzlei (`/staff/clients/[id]/fibu/**`). */
export interface FibuMandantSeite extends SeiteBasis {
  art: 'MANDANT';
  session: StaffSession;
  mandantId: string;
  mandant: FibuMandantInfo;
  /** `/staff/clients/<id>/fibu` – Basis aller Links des Bereichs. */
  basis: string;
}

/** Kanzleiweite Seite mit Mandantenliste (Arbeitsliste). */
export interface FibuKanzleiSeite extends SeiteBasis {
  art: 'KANZLEI';
  session: StaffSession;
  /** Zugreifbare Mandanten, gebunden über `req.b` (Body der Arbeitsliste). */
  liste: { mandantIds: string[] };
}

/** Portal (`/portal/taxone/**`): Mandant ausschließlich aus der Sitzung. */
export interface FibuPortalSeite extends SeiteBasis {
  art: 'PORTAL';
  session: PortalSession;
  mandantId: string;
  mandant: FibuMandantInfo;
}

/** Prüferfreigabe einer Seite und ihr Mandant (aus der Antwort von fibu). */
interface PrueferFreigabe {
  id: string;
  mandantId: string;
}

/** Prüferansicht (`/staff/pruefer/**`): mit oder ohne Freigabe. */
export interface FibuPrueferSeite extends SeiteBasis {
  art: 'PRUEFER';
  session: StaffSession;
  /** Freigabe der Seite (ihr Akteur trägt `pfg`) oder `null` (eigene Freigaben). */
  freigabe: PrueferFreigabe | null;
}

export type FibuSeite = FibuMandantSeite | FibuKanzleiSeite | FibuPortalSeite | FibuPrueferSeite;

export type FibuSeitenErgebnis<S extends FibuSeite> = S | { ok: false; zustand: FibuSeitenZustand };

function staffKontext(session: StaffSession) {
  return {
    tenantId: session.user.tenantId,
    actorId: session.user.staffId,
    actorType: 'STAFF' as const,
  };
}

/**
 * Gemeinsamer Abschluss: Verweigerung und „nicht aktiv“ werden zum
 * Seitenzustand, 404 des Dienstes zu notFound(), alles andere (auch
 * notFound/redirect) geht weiter.
 */
async function mitZustand<S extends FibuSeite>(
  laden: () => Promise<S>,
): Promise<FibuSeitenErgebnis<S>> {
  if (!fibuKonfiguriert()) return { ok: false, zustand: { art: 'NICHT_KONFIGURIERT' } };
  const frist = Date.now() + SEITE_WARTEZEIT_MS;
  try {
    const seite = await laden();
    FRISTEN.set(seite, frist);
    return seite;
  } catch (fehler) {
    const zustand = seitenZustandAus(fehler);
    if (zustand === null) throw fehler;
    if (zustand === 'NICHT_GEFUNDEN') notFound();
    protokolliereFibuFehler({ komponente: 'fibu-seite', endpunkt: null }, fehler);
    return { ok: false, zustand };
  }
}

async function mandantImTenant(
  tx: TxClient,
  tenantId: string,
  mandantId: string,
): Promise<FibuMandantInfo> {
  const mandant = await tx.client.findFirst({
    where: { id: mandantId, tenantId },
    select: { id: true, name: true, datevNo: true },
  });
  if (!mandant) notFound();
  return mandant;
}

/**
 * Einstieg für `/staff/clients/[id]/fibu/**`. Muss der erste Aufruf der
 * Seite (bzw. des Layouts) sein, mit der ID aus `params`.
 */
export const fibuMandantSeite = cache(async function fibuMandantSeite(
  clientId: string,
): Promise<FibuSeitenErgebnis<FibuMandantSeite>> {
  const session = await requireClientPageAccess(clientId);
  await requireModulePage('staff', 'fibu');
  notFoundUnlessUuid(clientId);
  const mandantId = clientId.toLowerCase();
  return mitZustand(() =>
    withTenantContext(staffKontext(session), async (tx) => {
      const mandant = await mandantImTenant(tx, session.user.tenantId, mandantId);
      await assertFibuAktivTx(tx, session.user.tenantId);
      const akteur = await kanzleiAkteurTx(tx, session, { mandantId });
      return {
        ok: true as const,
        art: 'MANDANT' as const,
        session,
        akteur,
        mandantId,
        mandant,
        basis: `/staff/clients/${encodeURIComponent(mandantId)}/fibu`,
      };
    }),
  );
});

/** Einstieg für `/staff/fibu/**` (Arbeitsliste über alle zugreifbaren Mandanten). */
export const fibuKanzleiSeite = cache(async function fibuKanzleiSeite(): Promise<
  FibuSeitenErgebnis<FibuKanzleiSeite>
> {
  const session = await requireStaffPage();
  await requireModulePage('staff', 'fibu');
  return mitZustand(() =>
    withTenantContext(staffKontext(session), async (tx) => {
      await assertFibuAktivTx(tx, session.user.tenantId);
      const { akteur, liste } = await kanzleiMandantenListeTx(tx, session);
      return { ok: true as const, art: 'KANZLEI' as const, session, akteur, liste };
    }),
  );
});

/** Einstieg für `/portal/taxone/**`. */
export const fibuPortalSeite = cache(async function fibuPortalSeite(): Promise<
  FibuSeitenErgebnis<FibuPortalSeite>
> {
  const session = await portalAuth();
  if (!session?.user) redirect(await loginPath('portal'));
  await requireModulePage('portal', 'fibu');
  const { tenantId, contactId } = session.user;
  return mitZustand(() =>
    withTenantContext({ tenantId, actorId: contactId, actorType: 'CLIENT_CONTACT' }, async (tx) => {
      await assertFibuAktivTx(tx, tenantId);
      const akteur = await portalAkteurTx(tx, session);
      const mandantId = akteur.cli!.id;
      const mandant = await mandantImTenant(tx, tenantId, mandantId);
      return { ok: true as const, art: 'PORTAL' as const, session, akteur, mandantId, mandant };
    }),
  );
});

/** Welche Mandanten ein Prüfer sehen darf: im Tenant vorhanden und nicht anonymisiert. */
async function sichtbareMandanten(
  session: StaffSession,
  mandantIds: readonly string[],
): Promise<ReadonlySet<string>> {
  const zeilen = await withTenantContext(staffKontext(session), (tx) =>
    tx.client.findMany({
      where: {
        tenantId: session.user.tenantId,
        id: { in: [...new Set(mandantIds)] },
        anonymizedAt: null,
      },
      select: { id: true },
    }),
  );
  return new Set(zeilen.map((z) => z.id));
}

/**
 * Eigene, für die Konsole nutzbare Freigaben des Prüfers: was fibu als eigene
 * Freigaben liefert, eingeschränkt auf sichtbare Mandanten. Ein Fehler des
 * Dienstes wirft (`FibuFehler`).
 */
async function nutzbareFreigaben(
  session: StaffSession,
  akteur: FibuAkteurAngaben,
): Promise<Array<z.output<typeof EigeneFreigabenAntwortSchema>['grants'][number]>> {
  const client = fibuClient();
  if (!client) throw new FibuInaktivError();
  const { daten } = await client.rufe(ENDPUNKTE.prueferFreigabenLesen, { params: {}, akteur });
  const { grants } = EigeneFreigabenAntwortSchema.parse(daten);
  if (grants.length === 0) return [];
  const erlaubt = await sichtbareMandanten(
    session,
    grants.map((g) => g.mandantId.toLowerCase()),
  );
  return grants.filter((g) => erlaubt.has(g.mandantId.toLowerCase()));
}

/**
 * Eine Freigabe, die fibu nicht (mehr) gelten lässt (widerrufen, abgelaufen, fremd),
 * ist für den Prüfer nicht da: 404, keine Sperrseite mit 200 (E3, Prüfbericht K-R04).
 */
function istFreigabeUngueltig(fehler: unknown): boolean {
  return fehler instanceof FibuNichtBerechtigt && fehler.grund === 'FREIGABE_NICHT_GUELTIG';
}

/**
 * Freigabe der Seite aus fibu, gebunden über `pfg` des Akteurs. Erst die Antwort nennt
 * den Mandanten; ohne sichtbaren Mandanten gibt es die Seite nicht.
 */
async function freigabeDerSeite(
  session: StaffSession,
  akteur: FibuAkteurAngaben,
  freigabeId: string,
): Promise<PrueferFreigabe> {
  const params = { freigabeId };
  if (!kennungMoeglich(ENDPUNKTE.prueferFreigabeLesen, params, undefined)) notFound();
  const client = fibuClient();
  if (!client) throw new FibuInaktivError();
  const { daten } = await client
    .rufe(ENDPUNKTE.prueferFreigabeLesen, { params, akteur })
    .catch((fehler: unknown) => {
      if (istFreigabeUngueltig(fehler)) notFound();
      throw fehler;
    });
  const { grant } = EigeneFreigabeAntwortSchema.parse(daten);
  const mandantId = grant.mandantId.toLowerCase();
  if (grant.id.toLowerCase() !== freigabeId) notFound();
  if (!(await sichtbareMandanten(session, [mandantId])).has(mandantId)) notFound();
  return { id: freigabeId, mandantId };
}

/**
 * Einstieg für `/staff/pruefer/**`. Ohne `freigabeId`: Akteur ohne `pfg`
 * (Liste der eigenen Freigaben, `fibuPrueferFreigaben`). Mit `freigabeId`:
 * nur eine eigene, gültige Freigabe eines sichtbaren Mandanten; sonst 404.
 */
export const fibuPrueferSeite = cache(async function fibuPrueferSeite(
  freigabeId?: string,
): Promise<FibuSeitenErgebnis<FibuPrueferSeite>> {
  const session = await requireFibuAuditorPage();
  if (freigabeId !== undefined) notFoundUnlessUuid(freigabeId);
  return mitZustand(async () => {
    const id = freigabeId?.toLowerCase();
    const akteur = await withTenantContext(staffKontext(session), (tx) =>
      prueferAkteurTx(tx, session, id === undefined ? {} : { freigabeId: id }),
    ).catch(nichtGefundenOhneModul);
    const freigabe = id === undefined ? null : await freigabeDerSeite(session, akteur, id);
    return { ok: true as const, art: 'PRUEFER' as const, session, akteur, freigabe };
  });
});

/**
 * Prüferansicht bei ausgeschaltetem Modul `fibu` (E3, Prüfbericht K-R04): 404 statt
 * „Kein Zugriff“, wie jede Seite eines ausgeschalteten Moduls (FIBU-DIENST-001).
 * Ohne bereitgestellten Dienst bleibt der feste Hinweis (`NICHT_KONFIGURIERT`).
 */
function nichtGefundenOhneModul(fehler: unknown): never {
  if (fehler instanceof FibuAkteurVerweigert && fehler.grund === 'NICHT_AKTIV') notFound();
  throw fehler;
}

/** Eigene, nutzbare Freigaben für die Liste der Prüferansicht (ohne Mandantennamen). */
export async function fibuPrueferFreigaben(
  seite: FibuPrueferSeite,
): Promise<FibuLeseErgebnis<z.output<typeof EigeneFreigabenAntwortSchema>['grants']>> {
  if (seite.freigabe !== null) throw new FibuSeitenFehler('Freigabeliste nur ohne Freigabe');
  try {
    return {
      ok: true,
      daten: await nutzbareFreigaben(seite.session, seite.akteur),
      requestId: null,
    };
  } catch (fehler) {
    const zustand = seitenZustandAus(fehler);
    if (zustand === null) throw fehler;
    if (zustand === 'NICHT_GEFUNDEN') notFound();
    protokolliereFibuFehler(
      { komponente: 'fibu-seite', endpunkt: 'prueferFreigabenLesen' },
      fehler,
    );
    return { ok: false, zustand };
  }
}

// ---------------------------------------------------------------------------
// Lesen
// ---------------------------------------------------------------------------

type ParamsOhneBindung<E extends Endpunkt> = Omit<
  z.input<E['paramsSchema']>,
  'mandantId' | 'freigabeId'
>;

/**
 * Eingabe eines Lesezugriffs. `mandantId`, `freigabeId`, Akteur und – bei
 * der Arbeitsliste – der Body setzt der Helfer aus der Seite.
 */
export interface FibuLeseEingabe<E extends Endpunkt> {
  params?: ParamsOhneBindung<E>;
  query?: FibuQuery;
}

export type FibuLeseErgebnis<T> =
  { ok: true; daten: T; requestId: string | null } | { ok: false; zustand: FibuSeitenZustand };

/** POST-Endpunkte, die nur lesen (Body = Mandantenliste der Seite). */
const LESENDE_POST = new Set(['arbeitslisteLesen']);

/** Programmierfehler (falsche Seite für den Endpunkt): nie in einen Seitenzustand verwandeln. */
export class FibuSeitenFehler extends Error {
  constructor(text: string) {
    super(`fibuLesen: ${text}`);
    this.name = 'FibuSeitenFehler';
  }
}

const AKTEURSART = {
  MANDANT: 'KANZLEI',
  KANZLEI: 'KANZLEI',
  PORTAL: 'MANDANT',
  PRUEFER: 'PRUEFER',
} as const satisfies Record<FibuSeite['art'], FibuAkteurAngaben['knd']>;

function pruefeLesepfad(seite: FibuSeite, endpunkt: Endpunkt): void {
  if (endpunkt.methode !== 'GET' && !LESENDE_POST.has(endpunkt.name)) {
    throw new FibuSeitenFehler(
      `${endpunkt.name} ist kein Lesepfad (Aktionen: server/fibu/aktion.ts)`,
    );
  }
  if (endpunkt.stp !== null) {
    throw new FibuSeitenFehler(`${endpunkt.name} verlangt eine erneute Anmeldung (Aktion)`);
  }
  if (endpunkt.antwortArt !== 'json') {
    throw new FibuSeitenFehler(`${endpunkt.name} liefert eine Datei (server/fibu/route.ts)`);
  }
  if (!endpunkt.akteure.includes(AKTEURSART[seite.art])) {
    throw new FibuSeitenFehler(`${endpunkt.name} ist nicht für ${seite.art}-Seiten`);
  }
}

function bindungsParams(seite: FibuSeite, endpunkt: Endpunkt): Record<string, string> {
  if (endpunkt.mandantenbezogen) {
    if (seite.art !== 'MANDANT' && seite.art !== 'PORTAL') {
      throw new FibuSeitenFehler(`${endpunkt.name} braucht eine Mandanten- oder Portalseite`);
    }
    return { mandantId: seite.mandantId };
  }
  if (endpunkt.freigabeGebunden) {
    if (seite.art !== 'PRUEFER' || seite.freigabe === null) {
      throw new FibuSeitenFehler(`${endpunkt.name} braucht eine Prüferseite mit Freigabe`);
    }
    return { freigabeId: seite.freigabe.id };
  }
  return {};
}

function aufrufFuer<E extends Endpunkt>(
  seite: FibuSeite,
  endpunkt: E,
  eingabe: FibuLeseEingabe<E>,
) {
  pruefeLesepfad(seite, endpunkt);
  const eigene = { ...(eingabe.params ?? {}) } as Record<string, unknown>;
  if ('mandantId' in eigene || 'freigabeId' in eigene) {
    throw new FibuSeitenFehler(`${endpunkt.name}: Mandant und Freigabe setzt der Helfer`);
  }
  const params = { ...eigene, ...bindungsParams(seite, endpunkt) };
  let body: unknown;
  if (LESENDE_POST.has(endpunkt.name)) {
    if (seite.art !== 'KANZLEI') {
      throw new FibuSeitenFehler(`${endpunkt.name} braucht fibuKanzleiSeite() (Mandantenliste)`);
    }
    body = seite.liste;
  }
  return {
    params,
    ...(eingabe.query === undefined ? {} : { query: eingabe.query }),
    ...(body === undefined ? {} : { body }),
    akteur: seite.akteur,
  };
}

/**
 * Kennungen aus der Adresse (Pfad, `id` in der Query), die der Vertrag nicht
 * zulässt, gibt es in fibu nicht. `notFoundUnlessUuid` in den Seiten prüft nur die
 * Schreibweise; der Vertrag verlangt zusätzlich eine gültige Version.
 */
function kennungMoeglich(endpunkt: Endpunkt, params: unknown, query: unknown): boolean {
  if (!endpunkt.paramsSchema.safeParse(params).success) return false;
  const fehler = query === undefined ? null : endpunkt.querySchema?.safeParse(query).error;
  return !fehler?.issues.some((issue) => issue.path[0] === 'id');
}

async function lesen<E extends Endpunkt>(
  seite: FibuSeite,
  endpunkt: E,
  eingabe: FibuLeseEingabe<E>,
  wennNichtGefunden: 'notFound' | 'null',
): Promise<FibuLeseErgebnis<z.output<E['antwortSchema']> | null>> {
  const aufruf = aufrufFuer(seite, endpunkt, eingabe);
  if (!kennungMoeglich(endpunkt, aufruf.params, eingabe.query)) {
    if (wennNichtGefunden === 'null') return { ok: true, daten: null, requestId: null };
    notFound();
  }
  const client = fibuClient();
  if (!client) return { ok: false, zustand: { art: 'NICHT_KONFIGURIERT' } };
  const restMs = (FRISTEN.get(seite) ?? Date.now() + SEITE_WARTEZEIT_MS) - Date.now();
  if (restMs <= 0) return { ok: false, zustand: { art: 'NICHT_ERREICHBAR', requestId: null } };
  try {
    // Außerhalb jeder Transaktion: keine DB-Verbindung wartet auf HTTP.
    const { daten, requestId } = await client.rufe(endpunkt, {
      ...aufruf,
      ...hoechstensMs(endpunkt, restMs),
    } as never);
    return { ok: true, daten: daten as z.output<E['antwortSchema']>, requestId };
  } catch (fehler) {
    if (!(fehler instanceof FibuFehler)) throw fehler;
    if (fehler instanceof FibuNichtGefunden) {
      if (wennNichtGefunden === 'null')
        return { ok: true, daten: null, requestId: fehler.requestId };
      notFound();
    }
    // Widerrufen oder abgelaufen, während die Seite schon offen war.
    if (seite.art === 'PRUEFER' && istFreigabeUngueltig(fehler)) notFound();
    const zustand = seitenZustandAus(fehler);
    if (zustand === null || zustand === 'NICHT_GEFUNDEN') throw fehler;
    protokolliereFibuFehler({ komponente: 'fibu-seite', endpunkt: endpunkt.name }, fehler);
    return { ok: false, zustand };
  }
}

/**
 * Liest einen Endpunkt für die Seite. 404 des Dienstes → notFound() (keine
 * Existenz verraten); 403 → „Kein Zugriff“; Ausfall → „nicht erreichbar“.
 */
export async function fibuLesen<E extends Endpunkt>(
  seite: FibuSeite,
  endpunkt: E,
  eingabe: FibuLeseEingabe<E> = {},
): Promise<FibuLeseErgebnis<z.output<E['antwortSchema']>>> {
  return lesen(seite, endpunkt, eingabe, 'notFound') as Promise<
    FibuLeseErgebnis<z.output<E['antwortSchema']>>
  >;
}

/** Wie `fibuLesen`, aber 404 ergibt `daten: null` (z. B. Buchhaltung noch nicht eingerichtet). */
export async function fibuLesenOptional<E extends Endpunkt>(
  seite: FibuSeite,
  endpunkt: E,
  eingabe: FibuLeseEingabe<E> = {},
): Promise<FibuLeseErgebnis<z.output<E['antwortSchema']> | null>> {
  return lesen(seite, endpunkt, eingabe, 'null');
}

/**
 * Kurze Tenant-Transaktion mit dem Akteur der Seite für Daten der Konsole
 * (Namen, Dokumente) – getrennt vom Dienstaufruf, nie um ihn herum.
 */
export function fibuTenantLesen<T>(seite: FibuSeite, lesenTx: (tx: TxClient) => Promise<T>) {
  if (seite.art === 'PORTAL') {
    const { tenantId, contactId } = seite.session.user;
    return withTenantContext(
      { tenantId, actorId: contactId, actorType: 'CLIENT_CONTACT' },
      lesenTx,
    );
  }
  return withTenantContext(staffKontext(seite.session), lesenTx);
}
