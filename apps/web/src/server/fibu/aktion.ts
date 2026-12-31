import 'server-only';

// =============================================================================
// Aktions-Helfer der fibu-Oberflächen (F5, ADR 0016): fibuKanzleiAktion und
// fibuPortalAktion bauen auf staffAction/portalAction auf (Gate mit
// `module: 'fibu'`, im Portal dazu der angezeigte Mandant). Der Ablauf dahinter
// (Transaktion mit Akteur, Dienstaufruf außerhalb, Fehlertabelle, Wartezeit,
// Revalidierung) steht in server/dienstanbindung/aktion.ts; Texte und
// Zuordnungen in ./zustand.ts.
//
// Nur fibu kennt kritische Aktionen mit erneuter Anmeldung: Der Helfer löst sie
// in der Transaktion ein (erneuteAnmeldungTx: Grant prüfen, verbrauchen, Audit,
// Claim `stp`). `stp` geht nur an den einen Aufruf, dessen Endpunkt sie laut
// Vertrag verlangt (`verlangtStp`), und nur einmal (fibu nimmt jede `gid` nur
// einmal an). Fehlt sie, liefert das zentrale Mapping STEP_UP_REQUIRED.
// Scheitert der Aufruf danach (Ausfall, Ablehnung), bleibt sie verbraucht; die
// Person bestätigt neu.
// =============================================================================

import type { FibuAkteurAngaben } from '@taxtronik/fibu-client';
import { verlangtStp, type Endpunkt, type StpAktion } from '@taxtronik/fibu-contract';
import type { ActionOutcome, ActionRunResult } from '@/server/actions/action-runner';
import { portalAction, type PortalCtx } from '@/server/actions/portal-action';
import { staffAction, type StaffCtx } from '@/server/actions/staff-action';
import {
  aktionsablauf,
  revalidiereKanzlei,
  type Aktionsdienst,
  type AktionsKontext,
  type AktionsSpec,
  type Bindung,
} from '@/server/dienstanbindung/aktion';
import { Einbaufehler } from '@/server/dienstanbindung/anbindung';
import { log } from '@/server/logger';
import { erneuteAnmeldungTx, kanzleiAkteurTx, portalAkteurTx } from './akteur';
import { FIBU } from './anbindung';
import { aktionsFehlerAus, type FibuAktionsAbbildung } from './zustand';

/** An den Akteur und Mandanten der Aktion gebundener Aufruf. */
export type FibuDienst = Aktionsdienst<Endpunkt>;
export type FibuKanzleiKontext = AktionsKontext<StaffCtx, FibuAkteurAngaben, string | null>;
export type FibuPortalKontext = AktionsKontext<PortalCtx, FibuAkteurAngaben, string>;

const einbaufehler = (text: string) => new Einbaufehler('fibu', 'aktion', text);

/**
 * Bindet die eingelöste Anmeldung an genau einen Aufruf: Der Akteur trägt `stp`, wenn der
 * Endpunkt laut Vertrag eine erneute Anmeldung verlangt (Bedingung mit dem geprüften Body),
 * sonst nicht. Verlangt er sie und die Aktion hat keine passende oder schon vergeben, ist
 * das ein Programmierfehler (die Aktion deklariert `erneuteAnmeldung`).
 */
function mitAnmeldung(
  akteur: FibuAkteurAngaben,
  stp: FibuAkteurAngaben['stp'] | null,
): Bindung<FibuAkteurAngaben> {
  let vergeben = false;
  return {
    akteur,
    akteurFuer(eintrag, body) {
      const endpunkt = eintrag as Endpunkt;
      const geprueft = endpunkt.bodySchema?.safeParse(body);
      // Ungültiger Body: Der Client sendet nichts (lokaler FibuUngueltig), also
      // auch kein `stp`; die Bedingung des Vertrags sieht nur geprüfte Bodys.
      if (geprueft && !geprueft.success) return akteur;
      if (!verlangtStp(endpunkt, geprueft ? geprueft.data : body)) return akteur;
      if (!stp || stp.akt !== endpunkt.stp) {
        throw einbaufehler(
          `${endpunkt.name} verlangt die erneute Anmeldung ${String(endpunkt.stp)} (erneuteAnmeldung der Aktion)`,
        );
      }
      if (vergeben) {
        throw einbaufehler(`${endpunkt.name}: erneute Anmeldung gilt nur für einen Aufruf`);
      }
      vergeben = true;
      return { ...akteur, stp };
    },
    danach(endpunkt) {
      if (!stp || vergeben) return;
      log.warn(
        { component: 'fibu-aktion', endpunkt, stpAktion: stp.akt },
        'Erneute Anmeldung eingelöst, aber an keinen fibu-Aufruf gebunden',
      );
    },
  };
}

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
