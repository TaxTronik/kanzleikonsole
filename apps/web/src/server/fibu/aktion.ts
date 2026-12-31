import 'server-only';

// =============================================================================
// Aktions-Helfer der fibu-Oberflächen der Kanzlei (F5, ADR 0016): fibuKanzleiAktion
// baut auf staffAction auf (Gate mit `module: 'fibu'`); das Gegenstück des Portals
// ist ./portal-aktion.ts. Der Ablauf dahinter (Transaktion mit Akteur, Dienstaufruf
// außerhalb, Fehlertabelle, Wartezeit, Revalidierung) steht in
// server/dienstanbindung/aktion.ts; Texte und Zuordnungen in ./zustand.ts.
//
// Nur fibu kennt kritische Aktionen mit erneuter Anmeldung: Der Helfer löst sie
// in der Transaktion ein (erneuteAnmeldungTx: Grant prüfen, verbrauchen, Audit,
// Claim `stp`). `stp` geht nur an den einen Aufruf, dessen Endpunkt sie laut
// Vertrag verlangt (./stp-bindung.ts), und nur einmal (fibu nimmt jede `gid` nur
// einmal an). Fehlt sie, liefert das zentrale Mapping STEP_UP_REQUIRED.
// Scheitert der Aufruf danach (Ausfall, Ablehnung), bleibt sie verbraucht; die
// Person bestätigt neu.
// =============================================================================

import type { FibuAkteurAngaben } from '@taxtronik/fibu-client';
import type { Endpunkt, StpAktion } from '@taxtronik/fibu-contract';
import type { ActionOutcome, ActionRunResult } from '@/server/actions/action-runner';
import { staffAction, type StaffCtx } from '@/server/actions/staff-action';
import {
  aktionsablauf,
  revalidiereKanzlei,
  type Aktionsdienst,
  type AktionsKontext,
  type AktionsSpec,
} from '@/server/dienstanbindung/aktion';
import { kanzleiAkteurTx } from './akteur';
import { FIBU } from './anbindung';
import { erneuteAnmeldungTx } from './erneute-anmeldung';
import { mitAnmeldung } from './stp-bindung';
import { aktionsFehlerAus, type FibuAktionsAbbildung } from './zustand';

/** An den Akteur und Mandanten der Aktion gebundener Aufruf. */
export type FibuDienst = Aktionsdienst<Endpunkt>;
export type FibuKanzleiKontext = AktionsKontext<StaffCtx, FibuAkteurAngaben, string | null>;

export interface FibuKanzleiAktionSpec<TData, V, TRun>
  extends FibuAktionsAbbildung, AktionsSpec<Endpunkt, FibuKanzleiKontext, TData, V, TRun> {
  /**
   * Mandant der Aktion – als gebundenes Argument der Server Action
   * (`aktion.bind(null, mandantId)`), nie ungeprüft aus dem Formular. Kein
   * Zugriff: keine Bestätigung, kein Aufruf. `null`: kanzleiweite Aktion.
   */
  mandantId: string | null;
  /**
   * Kritische Aktion mit erneuter Anmeldung (Schlüssel aus `STP_AKTIONEN` des
   * Vertrags), fest oder abhängig von den geprüften Daten (z. B.
   * `stpBedingung` des Endpunkts). Muss zur `stp` des gerufenen Endpunkts
   * passen; sonst Programmierfehler vor dem Senden.
   */
  erneuteAnmeldung?: StpAktion | ((data: TData) => StpAktion | null);
}

/** Revalidiert den fibu-Bereich eines Mandanten und die Arbeitsliste. */
export const revalidiereFibuMandant = (mandantId: string): void =>
  revalidiereKanzlei(FIBU, mandantId);

/** Kanzlei-Aktion gegen fibu, schreibend oder mit `nurLesen`. */
export function fibuKanzleiAktion<
  TData = undefined,
  V = undefined,
  TRun extends ActionRunResult = void,
>(spec: FibuKanzleiAktionSpec<TData, V, TRun>): Promise<ActionOutcome<TRun>> {
  const ablauf = aktionsablauf(FIBU, 'KANZLEI', spec, (fehler, schreibend) =>
    aktionsFehlerAus(fehler, { ...spec, schreibend }),
  );
  return staffAction<TRun, TData>({
    guard: { module: 'fibu' },
    ...(spec.parse ? { parse: spec.parse } : {}),
    run: (g, data) => {
      const { erneuteAnmeldung: fest = null } = spec;
      const stpAktion = typeof fest === 'function' ? fest(data) : fest;
      return ablauf.run(g, data, async (tx) => {
        const akteur = await kanzleiAkteurTx(tx, g.session, { mandantId: spec.mandantId });
        const mitStp = stpAktion ? await erneuteAnmeldungTx(tx, g, akteur, stpAktion) : null;
        return mitAnmeldung(akteur, mitStp?.stp ?? null);
      });
    },
    onError: ablauf.onError,
  });
}
