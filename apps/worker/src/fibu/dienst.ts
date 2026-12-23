// =============================================================================
// Abholtabelle von fibu für den Worker fibu-abholung (fibu-Anbindung F5,
// ADR 0016 Entscheidung 4; Fachkatalog: FIBU-NACHWEIS-001, ungeprüfter
// Entwurf). Muster: tcms/dienst.ts.
//
// Ein Client je Prozess, gebaut mit `NUR_SYSTEMAKTEUR`: Er bestätigt
// ausschließlich den Systemakteur (signiert mit `signiereAkteur` des
// vendorten Vertrags im Client, Schlüssel aus getFibuConfig()) und erreicht
// über das Endpunktregister nur die Abhol-Endpunkte (`/v1/system/*`), die
// Übergabe von Belegen (`belegEinreichen`, F6) samt Abgleich der angenommenen
// (`belegeAbgleichen`), den Stammdatenabgleich (`mandantStammdatenSetzen`, Systemakteur ohne
// Mandanten-Claim, F3b-Nachzug) und die Zeitstempel der Tagessiegel
// (`siegelOffenLesen`, `zeitstempelAbliefern`, E13; der
// Client prüft `akteure`, der Dienst antwortet allen anderen Akteursarten 404).
// Konfiguration wie in der Web-App aus getFibuConfig() (`null` bei
// FIBU_DEPLOYMENT=disabled).
// =============================================================================

import { getFibuConfig } from '@taxtronik/config/env-schema';
import {
  AbholungAbweisenAntwortSchema,
  AbholungAntwortSchema,
  AbholungDateiKopfSchema,
  AbholungBestaetigenAntwortSchema,
  BelegAntwortSchema,
  BelegeAbgleichenAntwortSchema,
  ENDPUNKTE,
  MandantStammdatenAntwortSchema,
  SiegelOffenAntwortSchema,
  ZeitstempelAbliefernAntwortSchema,
  type ABHOLUNG_ABWEISUNGSGRUENDE,
  type BelegeAbgleichenBodySchema,
  type BelegQuerySchema,
  type MandantStammdatenBodySchema,
  type AbholungBestaetigenBodySchema,
  type ZeitstempelAbliefernBodySchema,
} from '@taxtronik/fibu-contract';
import {
  FibuClient,
  FibuProtokollFehler,
  NUR_SYSTEMAKTEUR,
  type FibuAkteurAngaben,
  type FibuDatei,
} from '@taxtronik/fibu-client';

/** Eine Zeile der Abholtabelle (Datei oder Nachricht), wie der Vertrag sie liefert. */
export type AbholEintrag = ReturnType<typeof AbholungAntwortSchema.parse>['eintraege'][number];
export type AbholDatei = Extract<AbholEintrag, { art: 'DATEI' }>;
export type AbholNachricht = Extract<AbholEintrag, { art: 'NACHRICHT' }>;
export type AbholBestaetigung = ReturnType<typeof AbholungBestaetigenBodySchema.parse>;
/** Datei der Abholtabelle: Bytes und der Kopf des Vertrags (mit Ablageklasse). */
export type AbholDateiInhalt = Omit<FibuDatei, 'kopf'> & {
  kopf: ReturnType<typeof AbholungDateiKopfSchema.parse>;
};
/** Stammdaten eines Mandanten für fibu (Vertrag: Name, Steuerregion, Zustand, Anonymisierung). */
export type FibuStammdaten = ReturnType<typeof MandantStammdatenBodySchema.parse>;
/** Fester Grund einer endgültigen Abweisung (Vertrag). */
export type AbholAbweisungsgrund = (typeof ABHOLUNG_ABWEISUNGSGRUENDE)[number];

/** Die Aufrufe des Abholjobs (für Tests austauschbar). */
export interface FibuAbholdienst {
  /**
   * `GET /v1/system/abholung?limit=…&nach=…`: eine Seite offener Abholungen,
   * älteste zuerst; mit `nach` (ID des letzten Eintrags der vorigen Seite) die
   * folgende. Eine Seite mit weniger als `limit` Einträgen ist die letzte. Kennt
   * fibu `nach` nicht, wirft es FibuUngueltig (400 am Feld `nach`). Mehr
   * Einträge als angefragt sind ein Protokollfehler.
   */
  holen(akteur: FibuAkteurAngaben, limit: number, nach?: string): Promise<AbholEintrag[]>;
  /** `GET …/:abholungId/datei`; Länge und SHA-256 prüft der Client gegen den Kopf. */
  datei(akteur: FibuAkteurAngaben, abholungId: string, maxBytes: number): Promise<AbholDateiInhalt>;
  /**
   * `POST …/:abholungId/bestaetigung`. Wirft FibuKonflikt (409
   * VORGANG_ABGESCHLOSSEN: schon mit anderer Referenz bestätigt) bzw.
   * FibuNichtGefunden (404: Abholung dort unbekannt).
   */
  bestaetigen(
    akteur: FibuAkteurAngaben,
    abholungId: string,
    bestaetigung: AbholBestaetigung,
  ): Promise<void>;
  /**
   * `POST …/:abholungId/abweisung`: endgültige Abweisung einer Datei mit
   * festem Grund (idempotent bei gleichem Grund). Wirft FibuKonflikt (409
   * VORGANG_ABGESCHLOSSEN: schon bestätigt oder mit anderem Grund abgewiesen)
   * bzw. FibuNichtGefunden (404).
   */
  abweisen(
    akteur: FibuAkteurAngaben,
    abholungId: string,
    grund: AbholAbweisungsgrund,
  ): Promise<void>;
}

/** Abholdienst über einen Client, der nur den Systemakteur bestätigt. */
export function abholdienstUeber(client: FibuClient): FibuAbholdienst {
  return {
    holen: async (akteur, limit, nach) => {
      const { daten } = await client.rufe(ENDPUNKTE.abholungLesen, {
        params: {},
        query: { limit: String(limit), ...(nach === undefined ? {} : { nach }) },
        akteur,
      });
      // Geprüft hat der Client; hier nur der Typ des Vertrags.
      const { eintraege } = AbholungAntwortSchema.parse(daten);
      // Mehr Einträge als angefragt verletzt den Abruf: fail closed.
      if (eintraege.length > limit) {
        throw new FibuProtokollFehler('SCHEMA', { pfade: ['eintraege'] });
      }
      return eintraege;
    },
    datei: async (akteur, abholungId, maxBytes) => {
      const { daten } = await client.holeDatei(ENDPUNKTE.abholungDateiLesen, {
        params: { abholungId },
        akteur,
        maxAntwortBytes: maxBytes,
      });
      // Geprüft hat der Client gegen den Kopf des Endpunkts; hier nur der Typ.
      return { ...daten, kopf: AbholungDateiKopfSchema.parse(daten.kopf) };
    },
    bestaetigen: async (akteur, abholungId, bestaetigung) => {
      const { daten } = await client.rufe(ENDPUNKTE.abholungBestaetigen, {
        params: { abholungId },
        body: bestaetigung,
        akteur,
      });
      const antwort = AbholungBestaetigenAntwortSchema.parse(daten);
      if (antwort.id !== abholungId) {
        throw new FibuProtokollFehler('SCHEMA', { pfade: ['id'] });
      }
    },
    abweisen: async (akteur, abholungId, grund) => {
      const { daten } = await client.rufe(ENDPUNKTE.abholungAbweisen, {
        params: { abholungId },
        body: { grund },
        akteur,
      });
      const antwort = AbholungAbweisenAntwortSchema.parse(daten);
      if (antwort.id !== abholungId) {
        throw new FibuProtokollFehler('SCHEMA', { pfade: ['id'] });
      }
    },
  };
}

/** Antwort von fibu auf die Stammdaten eines Mandanten. */
export type StammdatenQuittung = Pick<
  ReturnType<typeof MandantStammdatenAntwortSchema.parse>,
  'neu' | 'geaendertAm'
>;

/** Stammdatenabgleich des Worker-Jobs fibu-stammdaten (für Tests austauschbar). */
export interface FibuStammdatendienst {
  /**
   * `PUT /v1/mandanten/:mandantId` als Systemakteur: legt den Mandanten in fibu
   * an oder gleicht ihn an; ein unveränderter Stand schreibt dort nichts.
   * Liefert, ob fibu ihn neu angelegt hat, und den Zeitpunkt seiner letzten
   * Änderung dort. Eine Meldung mit `zustand: 'ruht'` oder `anonymisiert: true`
   * für einen Mandanten, den fibu nicht kennt, wirft FibuNichtGefunden.
   */
  setzen(
    akteur: FibuAkteurAngaben,
    mandantId: string,
    stammdaten: FibuStammdaten,
  ): Promise<StammdatenQuittung>;
}

/** Stammdatendienst über einen Client, der nur den Systemakteur bestätigt. */
export function stammdatendienstUeber(client: FibuClient): FibuStammdatendienst {
  return {
    setzen: async (akteur, mandantId, stammdaten) => {
      const { daten } = await client.rufe(ENDPUNKTE.mandantStammdatenSetzen, {
        params: { mandantId },
        body: stammdaten,
        akteur,
      });
      const antwort = MandantStammdatenAntwortSchema.parse(daten);
      if (antwort.mandantId !== mandantId) {
        throw new FibuProtokollFehler('SCHEMA', { pfade: ['mandantId'] });
      }
      return { neu: antwort.neu, geaendertAm: antwort.geaendertAm };
    },
  };
}

/** Metadaten eines Belegs in der Query (Vertrag); der Body sind die Bytes. */
export type BelegQuery = ReturnType<typeof BelegQuerySchema.parse>;
/** Antwort von fibu auf einen Beleg (je Zweck; der Zweck kann vom Vorschlag abweichen). */
export type BelegAntwort = ReturnType<typeof BelegAntwortSchema.parse>;

/** Angenommene Belege eines Mandanten mit der Prüfsumme ihrer Fassung (Vertrag). */
export type BelegAbgleich = ReturnType<typeof BelegeAbgleichenBodySchema.parse>;
/** Welche davon fibu nicht oder mit anderer Prüfsumme hat; alle übrigen hat es. */
export type BelegAbgleichErgebnis = ReturnType<typeof BelegeAbgleichenAntwortSchema.parse>;

/** Übergabe von Belegen des Worker-Jobs fibu-belege (für Tests austauschbar). */
export interface FibuBelegdienst {
  /**
   * `POST /v1/system/belege` als Systemakteur mit den Bytes als Body.
   * Dieselbe Version mit demselben Hash ist in fibu idempotent (`neu: false`);
   * anderer Hash, anderes Dokument, anderer Mandant oder Zweck: FibuKonflikt
   * IDEMPOTENZ_ABWEICHUNG. Die Referenz der Antwort muss der gesendeten
   * gleichen, sonst Protokollfehler.
   */
  einreichen(
    akteur: FibuAkteurAngaben,
    query: BelegQuery,
    bytes: Uint8Array,
  ): Promise<BelegAntwort>;
  /**
   * `POST /v1/system/belege/abgleich` als Systemakteur, nur lesend: höchstens
   * BELEG_ABGLEICH_MAX Versionen eines Mandanten, jede einmal. Nennt fibu eine
   * nicht gefragte Version, ist das ein Protokollfehler.
   */
  abgleichen(akteur: FibuAkteurAngaben, abgleich: BelegAbgleich): Promise<BelegAbgleichErgebnis>;
}

/** Belegdienst über einen Client, der nur den Systemakteur bestätigt. */
export function belegdienstUeber(client: FibuClient): FibuBelegdienst {
  return {
    einreichen: async (akteur, query, bytes) => {
      const { daten } = await client.rufe(ENDPUNKTE.belegEinreichen, {
        params: {},
        query,
        datei: bytes,
        akteur,
      });
      const antwort = BelegAntwortSchema.parse(daten);
      const { beleg } = antwort;
      if (
        beleg.dokumentId !== query.dokumentId ||
        beleg.versionId !== query.versionId ||
        beleg.sha256 !== query.sha256
      ) {
        throw new FibuProtokollFehler('SCHEMA', { pfade: ['beleg'] });
      }
      return antwort;
    },
    abgleichen: async (akteur, abgleich) => {
      const { daten } = await client.rufe(ENDPUNKTE.belegeAbgleichen, {
        params: {},
        body: abgleich,
        akteur,
      });
      const antwort = BelegeAbgleichenAntwortSchema.parse(daten);
      const gefragt = new Set(abgleich.versionen.map((v) => v.versionId));
      if (![...antwort.fehlend, ...antwort.abweichend].every((id) => gefragt.has(id))) {
        throw new FibuProtokollFehler('SCHEMA', { pfade: ['fehlend', 'abweichend'] });
      }
      return antwort;
    },
  };
}

/** Tagessiegel von fibu ohne Zeitstempel (Vertrag, E13). */
export type OffenesSiegel = ReturnType<typeof SiegelOffenAntwortSchema.parse>['eintraege'][number];
/** Ablieferung der TSA-Antwort für ein Siegel (Vertrag, E13). */
export type ZeitstempelAblieferung = ReturnType<typeof ZeitstempelAbliefernBodySchema.parse>;
/** Antwort von fibu auf die Ablieferung (`neu: false` = dieselbe Antwort lag schon vor). */
export type ZeitstempelQuittung = ReturnType<typeof ZeitstempelAbliefernAntwortSchema.parse>;

/** Zeitstempel der Tagessiegel für den Worker-Job fibu-zeitstempel (für Tests austauschbar). */
export interface FibuZeitstempeldienst {
  /**
   * `GET /v1/system/pruefkette/siegel?limit=…`: Siegel des Tenants ohne
   * Zeitstempel, älteste zuerst, mit dem Stempelwert, den die TSA stempeln
   * soll. Mehr als angefragt ist ein Protokollfehler.
   */
  offen(akteur: FibuAkteurAngaben, limit: number): Promise<OffenesSiegel[]>;
  /**
   * `POST /v1/system/pruefkette/zeitstempel`: liefert die TimeStampResp ab.
   * Dieselbe Antwort erneut ist in fibu idempotent (`neu: false`). Wirft
   * FibuKonflikt (409 VORGANG_ABGESCHLOSSEN: das Siegel hat schon einen
   * anderen Zeitstempel), FibuNichtGefunden (404: Siegel unbekannt) bzw.
   * FibuUngueltig (400: Antwort ungültig, Prüfcode am Feld `antwort`).
   */
  abliefern(
    akteur: FibuAkteurAngaben,
    ablieferung: ZeitstempelAblieferung,
  ): Promise<ZeitstempelQuittung>;
}

/** Zeitstempeldienst über einen Client, der nur den Systemakteur bestätigt. */
export function zeitstempeldienstUeber(client: FibuClient): FibuZeitstempeldienst {
  return {
    offen: async (akteur, limit) => {
      const { daten } = await client.rufe(ENDPUNKTE.siegelOffenLesen, {
        params: {},
        query: { limit: String(limit) },
        akteur,
      });
      // Geprüft hat der Client (auch Stempelwert = Präfix + Siegel-Hash); hier nur der Typ.
      const { eintraege } = SiegelOffenAntwortSchema.parse(daten);
      if (eintraege.length > limit) {
        throw new FibuProtokollFehler('SCHEMA', { pfade: ['eintraege'] });
      }
      return eintraege;
    },
    abliefern: async (akteur, ablieferung) => {
      const { daten } = await client.rufe(ENDPUNKTE.zeitstempelAbliefern, {
        params: {},
        body: ablieferung,
        akteur,
      });
      const antwort = ZeitstempelAbliefernAntwortSchema.parse(daten);
      if (
        antwort.mandantId !== ablieferung.mandantId ||
        antwort.siegelNummer !== ablieferung.siegelNummer
      ) {
        throw new FibuProtokollFehler('SCHEMA', { pfade: ['mandantId', 'siegelNummer'] });
      }
      return antwort;
    },
  };
}

let client: FibuClient | null | undefined;

/** Ein Client je Prozess, der nur den Systemakteur bestätigt; `null` ohne fibu. */
function systemClient(): FibuClient | null {
  if (client === undefined) {
    const config = getFibuConfig();
    client = config ? new FibuClient({ config, akteurArten: NUR_SYSTEMAKTEUR }) : null;
  }
  return client;
}

/** Abholdienst des Prozesses oder `null`, wenn fibu nicht konfiguriert ist. */
export function fibuAbholdienst(): FibuAbholdienst | null {
  const c = systemClient();
  return c ? abholdienstUeber(c) : null;
}

/** Stammdatendienst des Prozesses oder `null`, wenn fibu nicht konfiguriert ist. */
export function fibuStammdatendienst(): FibuStammdatendienst | null {
  const c = systemClient();
  return c ? stammdatendienstUeber(c) : null;
}

/** Belegdienst des Prozesses oder `null`, wenn fibu nicht konfiguriert ist. */
export function fibuBelegdienst(): FibuBelegdienst | null {
  const c = systemClient();
  return c ? belegdienstUeber(c) : null;
}

/** Zeitstempeldienst des Prozesses oder `null`, wenn fibu nicht konfiguriert ist. */
export function fibuZeitstempeldienst(): FibuZeitstempeldienst | null {
  const c = systemClient();
  return c ? zeitstempeldienstUeber(c) : null;
}

/** Nur für Tests: Konfiguration beim nächsten Zugriff neu lesen. */
export function fibuAbholdienstZuruecksetzen(): void {
  client = undefined;
}
