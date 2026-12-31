import 'server-only';

// =============================================================================
// Server-Aktionen gegen angebundene Dienste. Die Einstiege in
// server/tcms/aktion.ts und server/fibu/aktion.ts bauen auf
// staffAction/portalAction auf (Gate mit Modul, Feldfehler aus `parse`, zentrales
// Fehler-Mapping); der Ablauf dahinter ist für beide Dienste derselbe:
//
//   1. EINE Tenant-Transaktion: Dienst aktiv, Akteur aus der geprüften Sitzung,
//      optional `vorbereiten` – Daten der Konsole laden und prüfen.
//   2. Dienstaufruf AUSSERHALB der Transaktion über `dienst.rufe(ENDPUNKTE.x, …)`:
//      Akteur und Mandant setzt der Rahmen, die Aktion kann sie nicht
//      überschreiben.
//   3. Fehler → ActionResult über die feste Tabelle des Dienstes (zustand.ts).
//      Ging ein ändernder Aufruf hinaus, kann der Ausgang offen sein; ein
//      gestörtes Lesen davor heißt nur „nicht erreichbar“.
//   4. Revalidierung nur des Bereichs dieses Dienstes, nie des Layouts aller
//      Mandantenakten (Guard: client-revalidation-scope.test.ts): nach Erfolg und
//      ebenso, wenn eine mehrstufige Aktion scheitert, nachdem der Dienst schon
//      etwas angenommen hat. Der gespeicherte Teil ist sonst nicht zu sehen und
//      das nächste Absenden trüge ein altes Merkmal.
//
// Eine Aktion antwortet erst am Ende. Damit ihre Meldung auch vor dem Standard-
// Zeitlimit von nginx (60 s) ankommt, teilen sich alle langen Aufrufe einer Aktion AKTION_WARTEZEIT_MS;
// sonst sähe die Person „fehlgeschlagen, bitte erneut versuchen“, obwohl der Ausgang
// offen ist (FP-A4-02).
//
// Sucht oder blättert die Oberfläche über eine Aktion, setzt diese `nurLesen`: Der
// Rahmen ruft dann nur lesende Endpunkte, lädt die Seite nicht neu und meldet einen
// Ausfall als „nicht erreichbar“ statt als offenen Ausgang.
//
// Was der Dienst entscheidet (Rechte, Vier-Augen-Prinzip, Sperren, Vertraulichkeit,
// Statusübergänge), prüft die Konsole nicht nach; sie bildet die Antwort ab.
// =============================================================================

import { revalidatePath } from 'next/cache';
import { withTenantContext, type TenantContext } from '@taxtronik/db/tenant-context';
import type { TxClient } from '@taxtronik/db';
import {
  STANDARD_ZEITLIMIT_MS,
  type Ausgang,
  type DienstAkteur,
  type DienstBody,
  type DienstEingabe,
  type DienstErgebnis,
  type Eingang,
} from '@taxtronik/http-utils/dienst-client';

import type { ActionFailure, ActionParseResult } from '@/server/actions/action-runner';
import { Einbaufehler, pruefeAkteursart, type Anbindung, type WebEndpunkt } from './anbindung';
import { hoechstensMs } from './dienst';

/**
 * So lange wartet eine Aktion insgesamt auf den Dienst. Die Vorgabe des Clients (10 s)
 * bekommt jeder Aufruf; so bleibt auch nach einem abgelaufenen Zeit, den Stand nachzulesen.
 */
export const AKTION_WARTEZEIT_MS = 45_000;

/** Eingabe eines Dienstaufrufs in einer Aktion; `mandantId` setzt der Rahmen. */
export type AktionsEingabe<E extends WebEndpunkt> = DienstBody<E['bodySchema']> & {
  params?: Omit<Eingang<E['paramsSchema']>, 'mandantId'>;
  query?: DienstEingabe<E, DienstAkteur>['query'];
  /** Bytes (`bodyArt: 'datei'`). */
  datei?: Uint8Array;
};

/** An den Akteur und Mandanten der Aktion gebundener Aufruf. */
export interface Aktionsdienst<E extends WebEndpunkt> {
  rufe<X extends E>(
    endpunkt: X,
    ...args: null extends X['bodySchema']
      ? [eingabe?: AktionsEingabe<NoInfer<X>>]
      : [eingabe: AktionsEingabe<NoInfer<X>>]
  ): Promise<DienstErgebnis<Ausgang<X['antwortSchema']>>>;
}

export interface AktionsKontext<G, A, M extends string | null> {
  g: G;
  akteur: A;
  /** Mandant der Aktion nach Zugriffsprüfung (Akteur) oder null (kanzleiweit). */
  mandantId: M;
}

export interface AktionsSpec<E extends WebEndpunkt, K, TData, V, TRun> {
  /** Suche oder weiterer Ausschnitt einer Liste (Kopf). */
  nurLesen?: boolean;
  /** Eingabeprüfung nach dem Gate (parseFormData/parseActionInput). */
  parse?: () => ActionParseResult<TData>;
  /** In der Tenant-Transaktion nach dem Akteur: Daten der Konsole laden und prüfen. */
  vorbereiten?: (tx: TxClient, k: K, data: TData) => Promise<V>;
  /** Außerhalb jeder Transaktion: der Dienstaufruf; Rückgabe = Nutzlast des Ergebnisses. */
  aufruf: (dienst: Aktionsdienst<E>, data: TData, vorbereitet: V) => Promise<TRun>;
}

/** Wer die Aktion ausführt. */
export interface Bindung<A> {
  akteur: A;
  /** Akteur für genau diesen Aufruf, falls er sich davon unterscheidet (erneute Anmeldung). */
  akteurFuer?: (endpunkt: WebEndpunkt, body: unknown) => A;
  /** Läuft nach `aufruf`, auch nach einem Fehler, mit dem zuletzt gerufenen Endpunkt. */
  danach?: (endpunkt: string | null) => void;
}

/** Revalidiert den Bereich eines Mandanten und die kanzleiweiten Seiten des Dienstes. */
export function revalidiereKanzlei(
  { modul }: Pick<Anbindung<never, never>, 'modul'>,
  mandantId: string | null,
): void {
  if (mandantId !== null) {
    revalidatePath(`/staff/clients/${encodeURIComponent(mandantId)}/${modul}`, 'layout');
  }
  revalidatePath(`/staff/${modul}`, 'layout');
}

function istFehlschlag(wert: unknown): boolean {
  return typeof wert === 'object' && wert !== null && (wert as { ok?: unknown }).ok === false;
}

/** Ablauf einer Aktion hinter dem Gate (Kopf dieser Datei). */
export function aktionsablauf<
  E extends WebEndpunkt,
  A extends DienstAkteur,
  G extends { ctx: TenantContext; tenantId: string },
  M extends string | null,
  TData,
  V,
  TRun,
>(
  a: Anbindung<E, A>,
  art: 'KANZLEI' | 'MANDANT',
  spec: AktionsSpec<E, AktionsKontext<G, A, M>, TData, V, TRun>,
  fehlerAus: (fehler: unknown, schreibend: boolean) => ActionFailure | undefined,
) {
  const frist = Date.now() + AKTION_WARTEZEIT_MS;
  const verlauf = {
    /** Zuletzt gerufener Endpunkt (Protokoll). */
    endpunkt: null as string | null,
    /** Ein ändernder Aufruf ging hinaus; erst danach kann der Ausgang offen sein. */
    gesendet: false,
    /** Der Dienst hat einen ändernden Aufruf angenommen. */
    angenommen: false,
  };
  const einbaufehler = (text: string) => new Einbaufehler(a.modul, 'aktion', text);
  const aendert = ({ methode, name }: E) => methode !== 'GET' && !a.ohneAenderung?.has(name);

  function pruefeEndpunkt(endpunkt: E, mandantId: string | null): void {
    pruefeAkteursart(a, 'aktion', endpunkt, art);
    if (endpunkt.antwortArt === 'datei') {
      throw einbaufehler(`${endpunkt.name} liefert eine Datei (server/${a.modul}/route.ts)`);
    }
    if (spec.nurLesen && aendert(endpunkt)) {
      throw einbaufehler(`${endpunkt.name} ändert etwas, die Aktion liest nur`);
    }
    if (a.listenEndpunkte.has(endpunkt.name)) {
      throw einbaufehler(`${endpunkt.name} ist ein Lesepfad (server/${a.modul}/seite.ts)`);
    }
    if (endpunkt.mandantenbezogen !== (mandantId !== null)) {
      throw einbaufehler(
        mandantId === null
          ? `${endpunkt.name} braucht eine Aktion mit Mandant`
          : `${endpunkt.name} ist nicht mandantenbezogen`,
      );
    }
  }

  const dienstFuer = (bindung: Bindung<A>, mandantId: string | null): Aktionsdienst<E> => ({
    async rufe(endpunkt, ...[eingabe]) {
      pruefeEndpunkt(endpunkt, mandantId);
      const { params, query, body, datei } = eingabe ?? {};
      const akteur = bindung.akteurFuer?.(endpunkt, body) ?? bindung.akteur;
      const client = a.client();
      if (!client) throw new a.InaktivError();
      verlauf.endpunkt = endpunkt.name;
      verlauf.gesendet ||= aendert(endpunkt);
      const antwort = await client.rufe(endpunkt, {
        params: { ...params, ...(mandantId === null ? {} : { mandantId }) },
        ...(query === undefined ? {} : { query }),
        ...(body === undefined ? {} : { body }),
        ...(datei === undefined ? {} : { datei }),
        ...hoechstensMs(endpunkt, Math.max(frist - Date.now(), STANDARD_ZEITLIMIT_MS)),
        akteur,
      } as never);
      verlauf.angenommen ||= aendert(endpunkt);
      return antwort;
    },
  });

  function revalidiere(mandantId: string | null): void {
    if (art === 'KANZLEI') revalidiereKanzlei(a, mandantId);
    else revalidatePath(a.portalPfad, 'layout');
  }

  return {
    async run(g: G, data: TData, binde: (tx: TxClient) => Promise<Bindung<A>>): Promise<TRun> {
      const { bindung, mandantId, vorbereitet } = await withTenantContext(g.ctx, async (tx) => {
        await a.assertAktivTx(tx, g.tenantId);
        const bindung = await binde(tx);
        const { akteur } = bindung;
        const mandantId = (akteur.cli?.id ?? null) as M;
        const vorbereitet = (await spec.vorbereiten?.(tx, { g, akteur, mandantId }, data)) as V;
        return { bindung, mandantId, vorbereitet };
      });
      let erfolg = false;
      try {
        const ergebnis = await spec.aufruf(dienstFuer(bindung, mandantId), data, vorbereitet);
        erfolg = !istFehlschlag(ergebnis);
        return ergebnis;
      } finally {
        bindung.danach?.(verlauf.endpunkt);
        if (!spec.nurLesen && (erfolg || verlauf.angenommen)) revalidiere(mandantId);
      }
    },
    onError(fehler: unknown): ActionFailure | undefined {
      const ergebnis = fehlerAus(fehler, verlauf.gesendet);
      if (ergebnis) a.protokolliere({ rahmen: 'aktion', endpunkt: verlauf.endpunkt }, fehler);
      return ergebnis;
    },
  };
}
