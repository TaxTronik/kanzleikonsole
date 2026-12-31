import 'server-only';

// Aktions-Helfer von taxone (F5, ADR 0016): fibuPortalAktion baut auf portalAction auf
// (Gate mit `module: 'fibu'` und dem angezeigten Mandanten). Ablauf dahinter wie in
// ./aktion.ts; kritische Aktionen mit erneuter Anmeldung gibt es im Portal nicht.

import type { FibuAkteurAngaben } from '@taxtronik/fibu-client';
import type { Endpunkt } from '@taxtronik/fibu-contract';
import type { ActionOutcome, ActionRunResult } from '@/server/actions/action-runner';
import { portalAction, type PortalCtx } from '@/server/actions/portal-action';
import {
  aktionsablauf,
  type AktionsKontext,
  type AktionsSpec,
} from '@/server/dienstanbindung/aktion';
import { portalAkteurTx } from './akteur';
import { FIBU } from './anbindung';
import { mitAnmeldung } from './stp-bindung';
import { aktionsFehlerAus, type FibuAktionsAbbildung } from './zustand';

export type FibuPortalKontext = AktionsKontext<PortalCtx, FibuAkteurAngaben, string>;

export interface FibuPortalAktionSpec<TData, V, TRun>
  extends FibuAktionsAbbildung, AktionsSpec<Endpunkt, FibuPortalKontext, TData, V, TRun> {
  /**
   * Mandant, den die Seite beim Aufruf zeigte (lib/shown-client.ts). Das Gate
   * vergleicht ihn mit der Sitzung, die für alle Tabs gilt; weicht er ab oder
   * fehlt er, läuft nichts. Für wen geschrieben wird, bestimmt nur die Sitzung.
   */
  shownClientId: string;
}

/** Portal-Aktion gegen fibu; nur Portal-Endpunkte des eigenen Mandanten. */
export function fibuPortalAktion<
  TData = undefined,
  V = undefined,
  TRun extends ActionRunResult = void,
>(spec: FibuPortalAktionSpec<TData, V, TRun>): Promise<ActionOutcome<TRun>> {
  const ablauf = aktionsablauf(FIBU, 'MANDANT', spec, (fehler, schreibend) =>
    aktionsFehlerAus(fehler, { ...spec, schreibend }),
  );
  return portalAction<TRun, TData>({
    // `undefined` hieße am Gate „kein Abgleich“; ein fehlender Wert muss scheitern.
    guard: { module: 'fibu', shownClientId: spec.shownClientId ?? null },
    ...(spec.parse ? { parse: spec.parse } : {}),
    run: (g, data) =>
      ablauf.run(g, data, async (tx) => mitAnmeldung(await portalAkteurTx(tx, g.session), null)),
    onError: ablauf.onError,
  });
}
