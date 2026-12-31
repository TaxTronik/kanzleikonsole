import 'server-only';

// Seitenarten und Lesen der fibu-Seiten beider Oberflächen; die Einstiege stehen in
// ./seite.ts (Kanzlei und Prüfer) und ./portal-seite.ts (Portal) und reichen diese Teile
// weiter. Der Rahmen führt die Wartezeit je Seite und entsteht deshalb nur hier.

import type { FibuAkteurAngaben } from '@taxtronik/fibu-client';
import {
  seitenrahmen,
  tenantLesen,
  type KanzleiSeite,
  type LeseErgebnis,
  type MandantSeite,
  type PortalSeite,
  type PrueferSeite,
  type SeitenErgebnis,
} from '@/server/dienstanbindung/seite';
import { FIBU } from './anbindung';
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
export type FibuLeseErgebnis<T> = LeseErgebnis<T, FibuSeitenZustand>;
export type FibuSeitenErgebnis<S> = SeitenErgebnis<S, FibuSeitenZustand>;

export const FIBU_SEITENRAHMEN = seitenrahmen(FIBU);

export const fibuLesen = FIBU_SEITENRAHMEN.lesen;

/** 404 ergibt `daten: null` (z. B. Buchhaltung noch nicht eingerichtet). */
export const fibuLesenOptional = FIBU_SEITENRAHMEN.lesenOptional;

export const fibuTenantLesen = tenantLesen;
