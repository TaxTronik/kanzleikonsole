import 'server-only';

// =============================================================================
// Aktions-Helfer der Tax-CMS-Oberflächen (TCMS Stufe 3): tcmsKanzleiAktion und
// tcmsPortalAktion bauen auf staffAction/portalAction auf (Gate mit
// `module: 'tcms'`, optional nur Admin/Partner). Der Ablauf dahinter
// (Transaktion mit Akteur, Dienstaufruf außerhalb, Fehlertabelle, Wartezeit,
// Revalidierung) steht in server/dienstanbindung/aktion.ts; Texte und
// Zuordnungen in ./zustand.ts.
//
// Guards: server-action-authz.test.ts und server-action-style.test.ts erkennen
// beide Helfer nur als Import aus diesem Modul.
// =============================================================================

import type { TcmsAkteurAngaben } from '@taxtronik/tcms-client';
import type { Endpunkt } from '@taxtronik/tcms-contract';
import type { ActionOutcome, ActionRunResult } from '@/server/actions/action-runner';
import { portalAction, type PortalCtx } from '@/server/actions/portal-action';
import { staffAction, type StaffCtx } from '@/server/actions/staff-action';
import {
  aktionsablauf,
  revalidiereKanzlei,
  type Aktionsdienst,
  type AktionsKontext,
  type AktionsSpec,
} from '@/server/dienstanbindung/aktion';
import { kanzleiAkteurTx, portalAkteurTx } from './akteur';
import { TCMS } from './anbindung';
import { aktionsFehlerAus, type TcmsAktionsAbbildung } from './zustand';

export type { AktionsEingabe as TcmsAktionsEingabe } from '@/server/dienstanbindung/aktion';

/** An den Akteur und Mandanten der Aktion gebundener Aufruf. */
export type TcmsDienst = Aktionsdienst<Endpunkt>;

type Kontext<G, M extends string | null> = AktionsKontext<G, TcmsAkteurAngaben, M>;

export interface TcmsKanzleiAktionSpec<TData, V, TRun>
  extends
    TcmsAktionsAbbildung,
    AktionsSpec<Endpunkt, Kontext<StaffCtx, string | null>, TData, V, TRun> {
  /**
   * Mandant der Aktion – als gebundenes Argument der Server Action
   * (`aktion.bind(null, mandantId)`), nie ungeprüft aus dem Formular. Der
   * Zugriff wird über die Akteursbestätigung geprüft (kein Zugriff: keine
   * Bestätigung, kein Aufruf). `null`: kanzleiweite Aktion ohne Mandant.
   */
  mandantId: string | null;
  /** Nur Admin/Partner (kanzleiweite Verwaltung, z. B. Audit-Prüfung). */
  nurAdmin?: boolean;
}

/** Revalidiert den TCMS-Bereich eines Mandanten und das Portfolio. */
export const revalidiereTcmsMandant = (mandantId: string): void =>
  revalidiereKanzlei(TCMS, mandantId);

/** Kanzlei-Aktion gegen das TCMS. */
export function tcmsKanzleiAktion<
  TData = undefined,
  V = undefined,
  TRun extends ActionRunResult = void,
>(spec: TcmsKanzleiAktionSpec<TData, V, TRun>): Promise<ActionOutcome<TRun>> {
  const ablauf = aktionsablauf(TCMS, 'KANZLEI', spec, (fehler, schreibend) =>
    aktionsFehlerAus(fehler, { ...spec, schreibend }),
  );
  return staffAction<TRun, TData>({
    guard: { module: 'tcms', ...(spec.nurAdmin ? { requireAdmin: true } : {}) },
    ...(spec.parse ? { parse: spec.parse } : {}),
    run: (g, data) =>
      ablauf.run(g, data, async (tx) => ({
        akteur: await kanzleiAkteurTx(tx, g.session, { mandantId: spec.mandantId }),
      })),
    onError: ablauf.onError,
  });
}

export interface TcmsPortalAktionSpec<TData, V, TRun>
  extends TcmsAktionsAbbildung, AktionsSpec<Endpunkt, Kontext<PortalCtx, string>, TData, V, TRun> {
  /** Angezeigter Mandant bei Neuanlagen, nur zum Abgleich mit der Sitzung (portal-action.ts). */
  shownClientId?: FormDataEntryValue | null;
}

/** Portal-Aktion gegen das TCMS; nur Portal-Endpunkte des eigenen Mandanten. */
export function tcmsPortalAktion<
  TData = undefined,
  V = undefined,
  TRun extends ActionRunResult = void,
>(spec: TcmsPortalAktionSpec<TData, V, TRun>): Promise<ActionOutcome<TRun>> {
  const ablauf = aktionsablauf(TCMS, 'MANDANT', spec, (fehler, schreibend) =>
    aktionsFehlerAus(fehler, { ...spec, schreibend }),
  );
  return portalAction<TRun, TData>({
    guard: {
      module: 'tcms',
      ...(spec.shownClientId !== undefined ? { shownClientId: spec.shownClientId } : {}),
    },
    ...(spec.parse ? { parse: spec.parse } : {}),
    run: (g, data) =>
      ablauf.run(g, data, async (tx) => ({ akteur: await portalAkteurTx(tx, g.session) })),
    onError: ablauf.onError,
  });
}
