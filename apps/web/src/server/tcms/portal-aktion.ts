import 'server-only';

// Aktions-Helfer der Tax-CMS-Seiten im Portal (TCMS Stufe 3): tcmsPortalAktion baut auf
// portalAction auf (Gate mit `module: 'tcms'`). Ablauf dahinter und Guards wie ./aktion.ts.

import type { TcmsAkteurAngaben } from '@taxtronik/tcms-client';
import type { Endpunkt } from '@taxtronik/tcms-contract';
import type { ActionOutcome, ActionRunResult } from '@/server/actions/action-runner';
import { portalAction, type PortalCtx } from '@/server/actions/portal-action';
import {
  aktionsablauf,
  type AktionsKontext,
  type AktionsSpec,
} from '@/server/dienstanbindung/aktion';
import { portalAkteurTx } from './akteur';
import { TCMS } from './anbindung';
import { aktionsFehlerAus, type TcmsAktionsAbbildung } from './zustand';

export type { AktionsEingabe as TcmsAktionsEingabe } from '@/server/dienstanbindung/aktion';

type TcmsPortalKontext = AktionsKontext<PortalCtx, TcmsAkteurAngaben, string>;

export interface TcmsPortalAktionSpec<TData, V, TRun>
  extends TcmsAktionsAbbildung, AktionsSpec<Endpunkt, TcmsPortalKontext, TData, V, TRun> {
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
