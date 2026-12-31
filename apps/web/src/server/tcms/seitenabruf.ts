import 'server-only';

// Seitenarten, Lesen und Namen der Tax-CMS-Seiten beider Oberflächen; die Einstiege
// stehen in ./seite.ts (Kanzlei) und ./portal-seite.ts (Portal) und reichen diese Teile
// weiter. Der Rahmen führt die Wartezeit je Seite und entsteht deshalb nur hier.

import type { TcmsAkteurAngaben } from '@taxtronik/tcms-client';
import type { MandantenListe } from '@taxtronik/tcms-contract';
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
export type TcmsSeitenErgebnis<S> = SeitenErgebnis<S, TcmsSeitenZustand>;

export const TCMS_SEITENRAHMEN = seitenrahmen(TCMS);

export const tcmsLesen = TCMS_SEITENRAHMEN.lesen;

/** 404 ergibt `daten: null` (Cockpit: Mandant nicht im Tax-CMS). */
export const tcmsLesenOptional = TCMS_SEITENRAHMEN.lesenOptional;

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
