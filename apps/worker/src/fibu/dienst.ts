// =============================================================================
// Abholtabelle von fibu für den Worker fibu-abholung (fibu-Anbindung F5,
// ADR 0016 Entscheidung 4; Fachkatalog: FIBU-NACHWEIS-001, ungeprüfter
// Entwurf). Muster: tcms/dienst.ts.
//
// Ein Client je Prozess, gebaut mit `NUR_SYSTEMAKTEUR`: Er bestätigt
// ausschließlich den Systemakteur (signiert mit `signiereAkteur` des
// vendorten Vertrags im Client, Schlüssel aus getFibuConfig()) und erreicht
// über das Endpunktregister nur die Abhol-Endpunkte (`/v1/system/*`) und den
// Stammdatenabgleich (`mandantStammdatenSetzen`, Systemakteur ohne
// Mandanten-Claim, F3b-Nachzug; der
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
  ENDPUNKTE,
  MandantStammdatenAntwortSchema,
  type ABHOLUNG_ABWEISUNGSGRUENDE,
  type MandantStammdatenBodySchema,
  type AbholungBestaetigenBodySchema,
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
export type AbholBestaetigung = ReturnType<typeof AbholungBestaetigenBodySchema.parse>;
/** Datei der Abholtabelle: Bytes und der Kopf des Vertrags (mit Ablageklasse). */
export type AbholDateiInhalt = Omit<FibuDatei, 'kopf'> & {
  kopf: ReturnType<typeof AbholungDateiKopfSchema.parse>;
};
/** Stammdaten eines Mandanten für fibu (Vertrag: Name und Steuerregion). */
export type FibuStammdaten = ReturnType<typeof MandantStammdatenBodySchema.parse>;
/** Fester Grund einer endgültigen Abweisung (Vertrag). */
export type AbholAbweisungsgrund = (typeof ABHOLUNG_ABWEISUNGSGRUENDE)[number];

/** Die Aufrufe des Abholjobs (für Tests austauschbar). */
export interface FibuAbholdienst {
  /** `GET /v1/system/abholung?limit=…`; mehr als angefragt ist ein Protokollfehler. */
  holen(akteur: FibuAkteurAngaben, limit: number): Promise<AbholEintrag[]>;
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
    holen: async (akteur, limit) => {
      const { daten } = await client.rufe(ENDPUNKTE.abholungLesen, {
        params: {},
        query: { limit: String(limit) },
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

/** Stammdatenabgleich des Worker-Jobs fibu-stammdaten (für Tests austauschbar). */
export interface FibuStammdatendienst {
  /**
   * `PUT /v1/mandanten/:mandantId` als Systemakteur: legt den Mandanten in fibu
   * an oder gleicht ihn an; ein unveränderter Stand schreibt dort nichts.
   * Liefert, ob fibu ihn neu angelegt hat.
   */
  setzen(
    akteur: FibuAkteurAngaben,
    mandantId: string,
    stammdaten: FibuStammdaten,
  ): Promise<boolean>;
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
      return antwort.neu;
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

/** Nur für Tests: Konfiguration beim nächsten Zugriff neu lesen. */
export function fibuAbholdienstZuruecksetzen(): void {
  client = undefined;
}
