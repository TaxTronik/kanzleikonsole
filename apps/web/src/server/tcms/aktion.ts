import 'server-only';

// =============================================================================
// Aktions-Helfer der Tax-CMS-Oberflächen der Kanzlei (TCMS Stufe 3):
// tcmsKanzleiAktion baut auf staffAction auf (Gate mit `module: 'tcms'`, optional
// nur Admin/Partner); das Gegenstück des Portals ist ./portal-aktion.ts. Der Ablauf
// dahinter (Transaktion mit Akteur, Dienstaufruf außerhalb, Fehlertabelle, Wartezeit,
// Revalidierung) steht in server/dienstanbindung/aktion.ts; Texte und Zuordnungen in
// ./zustand.ts.
//
// Guards: server-action-authz.test.ts und server-action-style.test.ts erkennen
// die Helfer nur als Import aus ihrem Modul.
// =============================================================================

import type { TcmsAkteurAngaben } from '@taxtronik/tcms-client';
import type { Endpunkt } from '@taxtronik/tcms-contract';
import type { ActionOutcome, ActionRunResult } from '@/server/actions/action-runner';
import { staffAction, type StaffCtx } from '@/server/actions/staff-action';
import {
  aktionsablauf,
  type Aktionsdienst,
  type AktionsKontext,
  type AktionsSpec,
} from '@/server/dienstanbindung/aktion';
import { kanzleiAkteurTx } from './akteur';
import { TCMS } from './anbindung';
import { aktionsFehlerAus, type TcmsAktionsAbbildung } from './zustand';

/** An den Akteur und Mandanten der Aktion gebundener Aufruf. */
export type TcmsDienst = Aktionsdienst<Endpunkt>;

type TcmsKanzleiKontext = AktionsKontext<StaffCtx, TcmsAkteurAngaben, string | null>;

export interface TcmsKanzleiAktionSpec<TData, V, TRun>
  extends TcmsAktionsAbbildung, AktionsSpec<Endpunkt, TcmsKanzleiKontext, TData, V, TRun> {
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
