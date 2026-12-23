import 'server-only';

// =============================================================================
// Aktions-Helfer der fibu-Oberflächen (F5, ADR 0016). Muster:
// server/tcms/aktion.ts.
//
// fibuKanzleiAktion / fibuPortalAktion bauen auf staffAction/portalAction auf
// (Gate mit `module: 'fibu'`, Feldfehler aus `parse`, zentrales
// Fehler-Mapping) und erzwingen die Reihenfolge jeder schreibenden
// fibu-Aktion:
//
//   1. Gate (Sitzung, Modul `fibu`; im Portal dazu der angezeigte Mandant).
//   2. EINE Tenant-Transaktion: assertFibuAktivTx, Akteur aus der geprüften
//      Sitzung (kanzleiAkteurTx mit dem Mandanten der Aktion bzw.
//      portalAkteurTx), bei einer kritischen Aktion die erneute Anmeldung
//      (erneuteAnmeldungTx: Grant prüfen, verbrauchen, Audit, Claim `stp`),
//      optional `vorbereiten` – Daten der Konsole laden und prüfen.
//   3. Dienstaufruf AUSSERHALB der Transaktion über `dienst.rufe(ENDPUNKTE.x,
//      …)`: Akteur und Mandant setzt der Helfer, die Aktion kann sie nicht
//      überschreiben. `stp` geht nur an den einen Aufruf, dessen Endpunkt sie
//      laut Vertrag verlangt (`verlangtStp`), und nur einmal (fibu nimmt jede
//      `gid` nur einmal an).
//   4. Fehler → ActionResult über eine feste Tabelle (./zustand.ts); fehlt die
//      erneute Anmeldung, liefert das zentrale Mapping STEP_UP_REQUIRED.
//   5. Revalidierung nur des fibu-Bereichs: `/staff/clients/<id>/fibu`
//      (Layout) und `/staff/fibu` bzw. `/portal/taxone` (Layout).
//
// Eine Aktion antwortet erst am Ende. Damit ihre Meldung vor dem Zeitlimit von nginx
// (60 s) ankommt, teilen sich alle langen Aufrufe einer Aktion AKTION_WARTEZEIT_MS;
// sonst sähe die Person „fehlgeschlagen, bitte erneut versuchen“, obwohl der Ausgang
// offen ist (FP-A4-02).
//
// Sucht oder blättert die Oberfläche über eine Aktion, setzt diese
// `nurLesen`: Der Helfer ruft dann nur lesende Endpunkte, lädt die Seite nicht
// neu und meldet einen Ausfall als „nicht erreichbar“ statt als offenen Ausgang. Dasselbe
// gilt, wenn eine schreibende Aktion schon beim Lesen davor scheitert.
//
// Was der Dienst entscheidet (Rechte, Vier-Augen-Prinzip, Sperren,
// Statusübergänge, Prüferfreigaben), prüft die Konsole nicht nach; sie bildet
// die Antwort ab. Ist die erneute Anmeldung eingelöst und der Aufruf scheitert
// danach (Ausfall, Ablehnung), bleibt sie verbraucht; die Person bestätigt neu.
// =============================================================================

import { revalidatePath } from 'next/cache';
import { withTenantContext } from '@taxtronik/db/tenant-context';
import type { TxClient } from '@taxtronik/db';
import {
  STANDARD_ZEITLIMIT_MS,
  type FibuAkteurAngaben,
  type FibuErgebnis,
  type FibuQuery,
} from '@taxtronik/fibu-client';
import { verlangtStp, type Endpunkt, type StpAktion } from '@taxtronik/fibu-contract';
import type { z } from 'zod';
import type {
  ActionOutcome,
  ActionParseResult,
  ActionRunResult,
} from '@/server/actions/action-runner';
import { portalAction, type PortalCtx } from '@/server/actions/portal-action';
import { staffAction, type StaffCtx } from '@/server/actions/staff-action';
import { log } from '@/server/logger';
import { erneuteAnmeldungTx, kanzleiAkteurTx, portalAkteurTx } from './akteur';
import { assertFibuAktivTx, fibuClient, FibuInaktivError, hoechstensMs } from './dienst';
import { aktionsFehlerAus, protokolliereFibuFehler, type FibuAktionsAbbildung } from './zustand';

/**
 * So lange wartet eine Aktion insgesamt auf fibu. Die Vorgabe des Clients (10 s) bekommt
 * jeder Aufruf; so bleibt auch nach einem abgelaufenen Zeit, den Stand nachzulesen.
 */
export const AKTION_WARTEZEIT_MS = 45_000;

/** Eingabe eines Dienstaufrufs in einer Aktion; `mandantId` setzt der Helfer. */
export interface FibuAktionsEingabe<E extends Endpunkt> {
  params?: Omit<z.input<E['paramsSchema']>, 'mandantId'>;
  query?: FibuQuery;
  /** JSON-Body (`bodyArt: 'json'`). */
  body?: unknown;
  /** Bytes (`bodyArt: 'datei'`). */
  datei?: Uint8Array;
}

/** An den Akteur und Mandanten der Aktion gebundener Aufruf. */
export interface FibuDienst {
  rufe<E extends Endpunkt>(
    endpunkt: E,
    eingabe?: FibuAktionsEingabe<NoInfer<E>>,
  ): Promise<FibuErgebnis<z.output<E['antwortSchema']>>>;
}

/** Programmierfehler (falscher Endpunkt für die Aktion): nie als Nutzerfehler abbilden. */
export class FibuAktionsFehler extends Error {
  constructor(text: string) {
    super(`fibu-aktion: ${text}`);
    this.name = 'FibuAktionsFehler';
  }
}

/** Was eine Aktion bisher an fibu gesendet hat. */
interface Verlauf {
  /** Name des zuletzt gerufenen Endpunkts (Protokoll). */
  zuletzt: string | null;
  /** Ein ändernder Aufruf ging hinaus; erst danach kann der Ausgang offen sein. */
  geschrieben: boolean;
}

interface Bindung {
  /** Akteur ohne `stp`. */
  akteur: FibuAkteurAngaben;
  /** Erneute Anmeldung der Aktion (eingelöst) oder `null`. */
  stp: FibuAkteurAngaben['stp'] | null;
  /** `stp` schon an einen Aufruf vergeben (einmalig). */
  stpVergeben: boolean;
  /** Mandant der Aktion (aus dem geprüften Akteur) oder null (kanzleiweit). */
  mandantId: string | null;
  portal: boolean;
  verlauf: Verlauf;
  /** Bis dahin wartet die Aktion auf fibu (AKTION_WARTEZEIT_MS). */
  frist: number;
  /** Die Aktion ändert nichts: nur GET-Endpunkte. */
  nurLesen?: boolean;
}

function pruefeEndpunkt(endpunkt: Endpunkt, bindung: Bindung): void {
  const art = bindung.portal ? 'MANDANT' : 'KANZLEI';
  if (!endpunkt.akteure.includes(art)) {
    throw new FibuAktionsFehler(
      `${endpunkt.name} ist kein ${bindung.portal ? 'Portal' : 'Kanzlei'}-Endpunkt`,
    );
  }
  if (endpunkt.antwortArt !== 'json') {
    throw new FibuAktionsFehler(`${endpunkt.name} liefert eine Datei (server/fibu/route.ts)`);
  }
  if (bindung.nurLesen && endpunkt.methode !== 'GET') {
    throw new FibuAktionsFehler(`${endpunkt.name} ändert etwas, die Aktion liest nur`);
  }
  if (endpunkt.name === 'arbeitslisteLesen') {
    throw new FibuAktionsFehler(`${endpunkt.name} ist ein Lesepfad (fibuLesen)`);
  }
  if (endpunkt.mandantenbezogen !== (bindung.mandantId !== null)) {
    throw new FibuAktionsFehler(
      bindung.mandantId === null
        ? `${endpunkt.name} braucht eine Aktion mit Mandant`
        : `${endpunkt.name} ist nicht mandantenbezogen`,
    );
  }
}

/**
 * Akteur für genau diesen Aufruf: mit `stp`, wenn der Endpunkt laut Vertrag
 * eine erneute Anmeldung verlangt (Bedingung mit dem geprüften Body), sonst
 * ohne. Verlangt der Endpunkt sie und die Aktion hat keine passende oder schon
 * vergeben, ist das ein Programmierfehler (die Aktion deklariert
 * `erneuteAnmeldung`).
 */
function akteurFuer(endpunkt: Endpunkt, body: unknown, bindung: Bindung): FibuAkteurAngaben {
  const geprueft = endpunkt.bodySchema?.safeParse(body);
  // Ungültiger Body: Der Client sendet nichts (lokaler FibuUngueltig), also
  // auch kein `stp`; die Bedingung des Vertrags sieht nur geprüfte Bodys.
  if (geprueft && !geprueft.success) return bindung.akteur;
  if (!verlangtStp(endpunkt, geprueft ? geprueft.data : body)) return bindung.akteur;
  if (!bindung.stp || bindung.stp.akt !== endpunkt.stp) {
    throw new FibuAktionsFehler(
      `${endpunkt.name} verlangt die erneute Anmeldung ${String(endpunkt.stp)} (erneuteAnmeldung der Aktion)`,
    );
  }
  if (bindung.stpVergeben) {
    throw new FibuAktionsFehler(`${endpunkt.name}: erneute Anmeldung gilt nur für einen Aufruf`);
  }
  bindung.stpVergeben = true;
  return { ...bindung.akteur, stp: bindung.stp };
}

function dienstFuer(bindung: Bindung): FibuDienst {
  return {
    async rufe(endpunkt, eingabe) {
      pruefeEndpunkt(endpunkt, bindung);
      const akteur = akteurFuer(endpunkt, eingabe?.body, bindung);
      const client = fibuClient();
      if (!client) throw new FibuInaktivError();
      bindung.verlauf.zuletzt = endpunkt.name;
      bindung.verlauf.geschrieben ||= endpunkt.methode !== 'GET';
      const params = {
        ...(eingabe?.params ?? {}),
        ...(bindung.mandantId === null ? {} : { mandantId: bindung.mandantId }),
      };
      return client.rufe(endpunkt, {
        params,
        ...(eingabe?.query === undefined ? {} : { query: eingabe.query }),
        ...(eingabe?.body === undefined ? {} : { body: eingabe.body }),
        ...(eingabe?.datei === undefined ? {} : { datei: eingabe.datei }),
        ...hoechstensMs(endpunkt, Math.max(bindung.frist - Date.now(), STANDARD_ZEITLIMIT_MS)),
        akteur,
      } as never) as Promise<FibuErgebnis<z.output<(typeof endpunkt)['antwortSchema']>>>;
    },
  };
}

function abbilden(fehler: unknown, abbildung: FibuAktionsAbbildung, verlauf: Verlauf) {
  const ergebnis = aktionsFehlerAus(fehler, { ...abbildung, schreibend: verlauf.geschrieben });
  if (ergebnis) {
    protokolliereFibuFehler({ komponente: 'fibu-aktion', endpunkt: verlauf.zuletzt }, fehler);
  }
  return ergebnis;
}

function istFehlschlag(wert: unknown): boolean {
  return typeof wert === 'object' && wert !== null && (wert as { ok?: unknown }).ok === false;
}

/** Eingelöste erneute Anmeldung ohne Aufruf, der sie trug: nur protokollieren. */
function warneUnbenutzteAnmeldung(bindung: Bindung): void {
  if (!bindung.stp || bindung.stpVergeben) return;
  log.warn(
    { component: 'fibu-aktion', endpunkt: bindung.verlauf.zuletzt, stpAktion: bindung.stp.akt },
    'Erneute Anmeldung eingelöst, aber an keinen fibu-Aufruf gebunden',
  );
}

// ---------------------------------------------------------------------------
// Kanzlei
// ---------------------------------------------------------------------------

export interface FibuKanzleiKontext {
  g: StaffCtx;
  akteur: FibuAkteurAngaben;
  /** Mandant der Aktion nach Zugriffsprüfung (kanzleiAkteurTx) oder null. */
  mandantId: string | null;
}

export interface FibuKanzleiAktionSpec<TData, V, TRun> extends FibuAktionsAbbildung {
  /**
   * Mandant der Aktion – als gebundenes Argument der Server Action
   * (`aktion.bind(null, mandantId)`), nie ungeprüft aus dem Formular. Kein
   * Zugriff: keine Bestätigung, kein Aufruf. `null`: kanzleiweite Aktion.
   */
  mandantId: string | null;
  /** Suche oder weiterer Ausschnitt einer Liste (Kopf). */
  nurLesen?: boolean;
  /**
   * Kritische Aktion mit erneuter Anmeldung (Schlüssel aus `STP_AKTIONEN` des
   * Vertrags), fest oder abhängig von den geprüften Daten (z. B.
   * `stpBedingung` des Endpunkts). Muss zur `stp` des gerufenen Endpunkts
   * passen; sonst Programmierfehler vor dem Senden.
   */
  erneuteAnmeldung?: StpAktion | ((data: TData) => StpAktion | null);
  /** Eingabeprüfung nach dem Gate (parseFormData/parseActionInput). */
  parse?: () => ActionParseResult<TData>;
  /** In der Tenant-Transaktion nach dem Akteur: Daten der Konsole laden und prüfen. */
  vorbereiten?: (tx: TxClient, k: FibuKanzleiKontext, data: TData) => Promise<V>;
  /** Außerhalb jeder Transaktion: der Dienstaufruf; Rückgabe = Nutzlast des Ergebnisses. */
  aufruf: (dienst: FibuDienst, data: TData, vorbereitet: V) => Promise<TRun>;
}

/** Revalidiert den fibu-Bereich eines Mandanten und die Arbeitsliste. */
export function revalidiereFibuMandant(mandantId: string): void {
  revalidatePath(`/staff/clients/${encodeURIComponent(mandantId)}/fibu`, 'layout');
  revalidatePath('/staff/fibu', 'layout');
}

function stpAktionVon<TData>(
  erneuteAnmeldung: FibuKanzleiAktionSpec<TData, unknown, never>['erneuteAnmeldung'],
  data: TData,
): StpAktion | null {
  if (typeof erneuteAnmeldung === 'function') return erneuteAnmeldung(data);
  return erneuteAnmeldung ?? null;
}

/** Kanzlei-Aktion gegen fibu, schreibend oder mit `nurLesen` (Ablauf im Kopf dieser Datei). */
export function fibuKanzleiAktion<
  TData = undefined,
  V = undefined,
  TRun extends ActionRunResult = void,
>(spec: FibuKanzleiAktionSpec<TData, V, TRun>): Promise<ActionOutcome<TRun>> {
  const frist = Date.now() + AKTION_WARTEZEIT_MS;
  const verlauf: Verlauf = { zuletzt: null, geschrieben: false };
  const nurLesen = spec.nurLesen === true;
  return staffAction<TRun, TData>({
    guard: { module: 'fibu' },
    ...(spec.parse ? { parse: spec.parse } : {}),
    run: async (g, data) => {
      const stpAktion = stpAktionVon(spec.erneuteAnmeldung, data);
      const { akteur, stp, vorbereitet } = await withTenantContext(g.ctx, async (tx) => {
        await assertFibuAktivTx(tx, g.tenantId);
        const basis = await kanzleiAkteurTx(
          tx,
          g.session,
          spec.mandantId === null ? {} : { mandantId: spec.mandantId },
        );
        const mitStp = stpAktion ? await erneuteAnmeldungTx(tx, g, basis, stpAktion) : null;
        const kontext: FibuKanzleiKontext = {
          g,
          akteur: basis,
          mandantId: basis.cli?.id ?? null,
        };
        const vorbereitet = spec.vorbereiten
          ? await spec.vorbereiten(tx, kontext, data)
          : (undefined as V);
        return { akteur: basis, stp: mitStp?.stp ?? null, vorbereitet };
      });
      const mandantId = akteur.cli?.id ?? null;
      const bindung: Bindung = {
        akteur,
        stp,
        stpVergeben: false,
        mandantId,
        portal: false,
        verlauf,
        frist,
        nurLesen,
      };
      try {
        const ergebnis = await spec.aufruf(dienstFuer(bindung), data, vorbereitet);
        if (!nurLesen && !istFehlschlag(ergebnis)) {
          if (mandantId === null) revalidatePath('/staff/fibu', 'layout');
          else revalidiereFibuMandant(mandantId);
        }
        return ergebnis;
      } finally {
        warneUnbenutzteAnmeldung(bindung);
      }
    },
    onError: (fehler) => abbilden(fehler, spec, verlauf),
  });
}

// ---------------------------------------------------------------------------
// Portal (taxone)
// ---------------------------------------------------------------------------

export interface FibuPortalKontext {
  g: PortalCtx;
  akteur: FibuAkteurAngaben;
  /** Mandant der Portal-Sitzung (einzige Quelle). */
  mandantId: string;
}

export interface FibuPortalAktionSpec<TData, V, TRun> extends FibuAktionsAbbildung {
  /**
   * Mandant, den die Seite beim Aufruf zeigte (lib/shown-client.ts). Das Gate
   * vergleicht ihn mit der Sitzung, die für alle Tabs gilt; weicht er ab oder
   * fehlt er, läuft nichts. Für wen geschrieben wird, bestimmt nur die Sitzung.
   */
  shownClientId: string;
  /** Suche oder weiterer Ausschnitt einer Liste (Kopf). */
  nurLesen?: boolean;
  parse?: () => ActionParseResult<TData>;
  vorbereiten?: (tx: TxClient, k: FibuPortalKontext, data: TData) => Promise<V>;
  aufruf: (dienst: FibuDienst, data: TData, vorbereitet: V) => Promise<TRun>;
}

/** Portal-Aktion gegen fibu; nur Portal-Endpunkte des eigenen Mandanten. */
export function fibuPortalAktion<
  TData = undefined,
  V = undefined,
  TRun extends ActionRunResult = void,
>(spec: FibuPortalAktionSpec<TData, V, TRun>): Promise<ActionOutcome<TRun>> {
  const frist = Date.now() + AKTION_WARTEZEIT_MS;
  const verlauf: Verlauf = { zuletzt: null, geschrieben: false };
  const nurLesen = spec.nurLesen === true;
  return portalAction<TRun, TData>({
    // `undefined` hieße am Gate „kein Abgleich“; ein fehlender Wert muss scheitern.
    guard: { module: 'fibu', shownClientId: spec.shownClientId ?? null },
    ...(spec.parse ? { parse: spec.parse } : {}),
    run: async (g, data) => {
      const { akteur, vorbereitet } = await withTenantContext(g.ctx, async (tx) => {
        await assertFibuAktivTx(tx, g.tenantId);
        const akteur = await portalAkteurTx(tx, g.session);
        const kontext: FibuPortalKontext = { g, akteur, mandantId: akteur.cli!.id };
        const vorbereitet = spec.vorbereiten
          ? await spec.vorbereiten(tx, kontext, data)
          : (undefined as V);
        return { akteur, vorbereitet };
      });
      const ergebnis = await spec.aufruf(
        dienstFuer({
          akteur,
          stp: null,
          stpVergeben: false,
          mandantId: akteur.cli!.id,
          portal: true,
          verlauf,
          frist,
          nurLesen,
        }),
        data,
        vorbereitet,
      );
      if (!nurLesen && !istFehlschlag(ergebnis)) revalidatePath('/portal/taxone', 'layout');
      return ergebnis;
    },
    onError: (fehler) => abbilden(fehler, spec, verlauf),
  });
}
