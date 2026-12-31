import 'server-only';

// =============================================================================
// Seiten-Helfer der fibu-Oberflächen (F5, ADR 0016).
//
// Jede fibu-Seite beginnt mit genau einem dieser Einstiege:
//
//   /staff/clients/[id]/fibu/**  fibuMandantSeite(id)
//     requireClientPageAccess(id) ZUERST, dann requireModulePage('staff','fibu')
//   /staff/fibu/**               fibuKanzleiSeite()  (Arbeitsliste: Akteur +
//     Mandantenliste über kanzleiMandantenListeTx)
//   /portal/taxone/**            fibuPortalSeite()
//     portalAuth → requireModulePage('portal','fibu'); der Mandant kommt nur aus
//     der Sitzung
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
// Danach liest die Seite über `fibuLesen(seite, ENDPUNKTE.x, …)`. Prüfkette nach
// dem Einstieg, Bindung, Wartezeit und Fehlerfälle: server/dienstanbindung/seite.ts.
// =============================================================================

import { cache } from 'react';
import { notFound, redirect } from 'next/navigation';
import { withTenantContext } from '@taxtronik/db/tenant-context';
import type { FibuAkteurAngaben } from '@taxtronik/fibu-client';
import { ENDPUNKTE, type EigeneFreigabenAntwortSchema } from '@taxtronik/fibu-contract';
import type { z } from 'zod';
import { notFoundUnlessUuid } from '@/lib/page-uuid';
import { requireClientPageAccess } from '@/server/auth/client-page-access';
import { requireFibuAuditorPage } from '@/server/auth/fibu-auditor-page';
import { loginPath } from '@/server/auth/login-path';
import { portalAuth } from '@/server/auth/portal';
import type { StaffSession } from '@/server/auth/staff';
import { requireStaffPage } from '@/server/auth/staff-page';
import { Einbaufehler } from '@/server/dienstanbindung/anbindung';
import {
  kennungMoeglich,
  seitenrahmen,
  staffKontext,
  tenantLesen,
  type KanzleiSeite,
  type LeseErgebnis,
  type MandantSeite,
  type PortalSeite,
  type PrueferSeite,
  type SeitenErgebnis,
} from '@/server/dienstanbindung/seite';
import { requireModulePage } from '@/server/settings/module-page';
import {
  FibuAkteurVerweigert,
  kanzleiAkteurTx,
  kanzleiMandantenListeTx,
  portalAkteurTx,
  prueferAkteurTx,
} from './akteur';
import { FIBU } from './anbindung';
import { fibuClient, FibuInaktivError } from './dienst';
import { prueferMandantenTx } from './pruefer-konsole';
import type { FibuSeitenZustand } from './zustand';

export type { LeseEingabe as FibuLeseEingabe } from '@/server/dienstanbindung/seite';

/** Mandantenbereich der Kanzlei (`/staff/clients/[id]/fibu/**`). */
export type FibuMandantSeite = MandantSeite<FibuAkteurAngaben>;
/** Kanzleiweite Seite mit Mandantenliste (Arbeitsliste). */
export type FibuKanzleiSeite = KanzleiSeite<FibuAkteurAngaben, { mandantIds: string[] }>;
/** Portal (`/portal/taxone/**`): Mandant ausschließlich aus der Sitzung. */
export type FibuPortalSeite = PortalSeite<FibuAkteurAngaben>;
/** Prüferansicht (`/staff/pruefer/**`): mit oder ohne Freigabe. */
export type FibuPrueferSeite = PrueferSeite<FibuAkteurAngaben>;
export type FibuSeite = FibuMandantSeite | FibuKanzleiSeite | FibuPortalSeite | FibuPrueferSeite;
export type FibuLeseErgebnis<T> = LeseErgebnis<T, FibuSeitenZustand>;
type Ergebnis<S> = SeitenErgebnis<S, FibuSeitenZustand>;

const rahmen = seitenrahmen(FIBU);

/**
 * Einstieg für `/staff/clients/[id]/fibu/**`. Muss der erste Aufruf der
 * Seite (bzw. des Layouts) sein, mit der ID aus `params`.
 */
export const fibuMandantSeite = cache(async function fibuMandantSeite(
  clientId: string,
): Promise<Ergebnis<FibuMandantSeite>> {
  const session = await requireClientPageAccess(clientId);
  await requireModulePage('staff', 'fibu');
  return rahmen.mandantSeite(session, clientId, (tx, mandantId) =>
    kanzleiAkteurTx(tx, session, { mandantId }),
  );
});

/** Einstieg für `/staff/fibu/**` (Arbeitsliste über alle zugreifbaren Mandanten). */
export const fibuKanzleiSeite = cache(async function fibuKanzleiSeite(): Promise<
  Ergebnis<FibuKanzleiSeite>
> {
  const session = await requireStaffPage();
  await requireModulePage('staff', 'fibu');
  return rahmen.kanzleiSeite<FibuKanzleiSeite>(session, async (tx) => ({
    art: 'KANZLEI',
    ...(await kanzleiMandantenListeTx(tx, session)),
  }));
});

/** Einstieg für `/portal/taxone/**`. */
export const fibuPortalSeite = cache(async function fibuPortalSeite(): Promise<
  Ergebnis<FibuPortalSeite>
> {
  const session = await portalAuth();
  if (!session?.user) redirect(await loginPath('portal'));
  await requireModulePage('portal', 'fibu');
  return rahmen.portalSeite(session, (tx) => portalAkteurTx(tx, session));
});

/** Welche Mandanten ein Prüfer sehen darf: im Tenant vorhanden und nicht anonymisiert. */
async function sichtbareMandanten(
  session: StaffSession,
  mandantIds: readonly string[],
): Promise<ReadonlySet<string>> {
  const namen = await withTenantContext(staffKontext(session), (tx) =>
    prueferMandantenTx(tx, mandantIds),
  );
  return new Set(namen.keys());
}

/**
 * Freigabe der Seite aus fibu, gebunden über `pfg` des Akteurs. Erst die Antwort nennt
 * den Mandanten; ohne sichtbaren Mandanten gibt es die Seite nicht.
 */
async function freigabeDerSeite(
  session: StaffSession,
  akteur: FibuAkteurAngaben,
  freigabeId: string,
): Promise<NonNullable<FibuPrueferSeite['freigabe']>> {
  const params = { freigabeId };
  if (!kennungMoeglich(ENDPUNKTE.prueferFreigabeLesen, params)) notFound();
  const client = fibuClient();
  if (!client) throw new FibuInaktivError();
  const { daten } = await client.rufe(ENDPUNKTE.prueferFreigabeLesen, { params, akteur });
  const mandantId = daten.grant.mandantId.toLowerCase();
  if (daten.grant.id.toLowerCase() !== freigabeId) notFound();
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
): Promise<Ergebnis<FibuPrueferSeite>> {
  const session = await requireFibuAuditorPage();
  if (freigabeId !== undefined) notFoundUnlessUuid(freigabeId);
  return rahmen.mitZustand(async () => {
    const id = freigabeId?.toLowerCase();
    const akteur = await withTenantContext(staffKontext(session), (tx) =>
      prueferAkteurTx(tx, session, id === undefined ? {} : { freigabeId: id }),
    ).catch(nichtGefundenOhneModul);
    const freigabe = id === undefined ? null : await freigabeDerSeite(session, akteur, id);
    return { ok: true, art: 'PRUEFER', session, akteur, freigabe } satisfies FibuPrueferSeite;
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

/**
 * Eigene, für die Konsole nutzbare Freigaben für die Liste der Prüferansicht (ohne
 * Mandantennamen): was fibu als eigene Freigaben liefert, eingeschränkt auf sichtbare
 * Mandanten.
 */
export async function fibuPrueferFreigaben(
  seite: FibuPrueferSeite,
): Promise<FibuLeseErgebnis<z.output<typeof EigeneFreigabenAntwortSchema>['grants']>> {
  if (seite.freigabe !== null) {
    throw new Einbaufehler('fibu', 'seite', 'Freigabeliste nur ohne Freigabe');
  }
  const gelesen = await fibuLesen(seite, ENDPUNKTE.prueferFreigabenLesen);
  if (!gelesen.ok) return gelesen;
  const { grants } = gelesen.daten;
  if (grants.length === 0) return { ok: true, daten: [], requestId: null };
  const ids = grants.map((g) => g.mandantId.toLowerCase());
  const erlaubt = await sichtbareMandanten(seite.session, ids);
  const daten = grants.filter((g) => erlaubt.has(g.mandantId.toLowerCase()));
  return { ok: true, daten, requestId: null };
}

export const fibuLesen = rahmen.lesen;

/** 404 ergibt `daten: null` (z. B. Buchhaltung noch nicht eingerichtet). */
export const fibuLesenOptional = rahmen.lesenOptional;

export const fibuTenantLesen = tenantLesen;
