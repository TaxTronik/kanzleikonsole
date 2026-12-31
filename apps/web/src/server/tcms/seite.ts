import 'server-only';

// =============================================================================
// Seiten-Helfer der Tax-CMS-Oberflächen (TCMS Stufe 3).
//
// Jede TCMS-Seite beginnt mit genau einem dieser Einstiege:
//
//   /staff/clients/[id]/tcms/**  tcmsMandantSeite(id)
//     requireClientPageAccess(id) ZUERST (Guard: client-page-authz.test.ts),
//     dann requireModulePage('staff','tcms')
//   /staff/tcms/**               tcmsKanzleiSeite()  (Portfolio, Arbeitskorb:
//     Akteur + Mandantenliste über kanzleiMandantenListeTx)
//                                tcmsAdminSeite()    (Audit: nur Admin/Partner,
//     Akteur ohne Mandantenbezug)
//   /portal/tcms/**              tcmsPortalSeite()
//     portalAuth → requireModulePage('portal','tcms'); der Mandant kommt nur aus
//     der Sitzung
//
// Danach liest die Seite über `tcmsLesen(seite, ENDPUNKTE.x, …)`; Namen löst
// `tcmsNamenLesen(seite, ids)` auf. Prüfkette nach dem Einstieg, Bindung,
// Wartezeit und Fehlerfälle: server/dienstanbindung/seite.ts. `if (!x.ok) return
// <TcmsZustand zustand={x.zustand} />;`
// =============================================================================

import { cache } from 'react';
import { redirect } from 'next/navigation';
import type { TcmsAkteurAngaben } from '@taxtronik/tcms-client';
import type { MandantenListe } from '@taxtronik/tcms-contract';
import { requireClientPageAccess } from '@/server/auth/client-page-access';
import { loginPath } from '@/server/auth/login-path';
import { portalAuth } from '@/server/auth/portal';
import { requireStaffPage } from '@/server/auth/staff-page';
import {
  seitenrahmen,
  tenantLesen,
  type AdminSeite,
  type KanzleiSeite,
  type LeseErgebnis,
  type MandantSeite,
  type PortalSeite,
  type SeitenErgebnis,
} from '@/server/dienstanbindung/seite';
import { requireModulePage } from '@/server/settings/module-page';
import { kanzleiAkteurTx, kanzleiMandantenListeTx, portalAkteurTx } from './akteur';
import { TCMS } from './anbindung';
import { tcmsNamen, type TcmsNamen } from './namen';
import type { TcmsSeitenZustand } from './zustand';

/** Mandantenbereich der Kanzlei (`/staff/clients/[id]/tcms/**`). */
export type TcmsMandantSeite = MandantSeite<TcmsAkteurAngaben>;
/** Portfolio und Arbeitskorb: zugreifbare Mandanten mit `bt`/`hb` (ADR 0001 §3.3). */
export type TcmsKanzleiSeite = KanzleiSeite<TcmsAkteurAngaben, Required<MandantenListe>>;
export type TcmsAdminSeite = AdminSeite<TcmsAkteurAngaben>;
export type TcmsPortalSeite = PortalSeite<TcmsAkteurAngaben>;
export type TcmsSeite = TcmsMandantSeite | TcmsKanzleiSeite | TcmsAdminSeite | TcmsPortalSeite;
export type TcmsLeseErgebnis<T> = LeseErgebnis<T, TcmsSeitenZustand>;
type Ergebnis<S> = SeitenErgebnis<S, TcmsSeitenZustand>;

const rahmen = seitenrahmen(TCMS);

/**
 * Einstieg für `/staff/clients/[id]/tcms/**`. Muss der erste Aufruf der
 * Seite (bzw. des Layouts) sein, mit der ID aus `params`.
 */
export const tcmsMandantSeite = cache(async function tcmsMandantSeite(
  clientId: string,
): Promise<Ergebnis<TcmsMandantSeite>> {
  const session = await requireClientPageAccess(clientId);
  await requireModulePage('staff', 'tcms');
  return rahmen.mandantSeite(session, clientId, (tx, mandantId) =>
    kanzleiAkteurTx(tx, session, { mandantId }),
  );
});

/** Einstieg für `/staff/tcms` (Portfolio) und Arbeitskorb-Seiten. */
export const tcmsKanzleiSeite = cache(async function tcmsKanzleiSeite(): Promise<
  Ergebnis<TcmsKanzleiSeite>
> {
  const session = await requireStaffPage();
  await requireModulePage('staff', 'tcms');
  return rahmen.kanzleiSeite<TcmsKanzleiSeite>(session, async (tx) => ({
    art: 'KANZLEI',
    ...(await kanzleiMandantenListeTx(tx, session)),
  }));
});

/** Einstieg für kanzleiweite Verwaltungsseiten (Audit) unter `/staff/tcms/**`. */
export const tcmsAdminSeite = cache(async function tcmsAdminSeite(): Promise<
  Ergebnis<TcmsAdminSeite>
> {
  const session = await requireStaffPage({ admin: true, deniedRedirect: '/staff/tcms' });
  await requireModulePage('staff', 'tcms');
  return rahmen.kanzleiSeite<TcmsAdminSeite>(session, async (tx) => ({
    art: 'ADMIN',
    akteur: await kanzleiAkteurTx(tx, session, { mandantId: null }),
  }));
});

/** Einstieg für `/portal/tcms/**`. */
export const tcmsPortalSeite = cache(async function tcmsPortalSeite(): Promise<
  Ergebnis<TcmsPortalSeite>
> {
  const session = await portalAuth();
  if (!session?.user) redirect(await loginPath('portal'));
  await requireModulePage('portal', 'tcms');
  return rahmen.portalSeite(session, (tx) => portalAkteurTx(tx, session));
});

export const tcmsLesen = rahmen.lesen;

/** 404 ergibt `daten: null` (Cockpit: Mandant nicht im Tax-CMS). */
export const tcmsLesenOptional = rahmen.lesenOptional;

export const tcmsTenantLesen = tenantLesen;

/**
 * Namen zu Personen-IDs aus TCMS-Antworten, in einer eigenen kurzen
 * Tenant-Transaktion nach dem Dienstaufruf. Jede ID wird als Mitarbeiter des
 * Tenants und – bei Mandanten- und Portalseiten – als Kontakt genau dieses
 * Mandanten gesucht (die Antwort sagt nicht, welche Art von Person gemeint ist).
 */
export async function tcmsNamenLesen(
  seite: TcmsSeite,
  ids: Iterable<string | null | undefined>,
): Promise<TcmsNamen> {
  const liste = [...ids];
  const tenantId = seite.session.user.tenantId;
  const kontakte =
    seite.art === 'MANDANT' || seite.art === 'PORTAL'
      ? { kontakte: { mandantId: seite.mandantId, ids: liste } }
      : {};
  return tcmsTenantLesen(seite, (tx) => tcmsNamen(tx, { tenantId, staffIds: liste, ...kontakte }));
}
