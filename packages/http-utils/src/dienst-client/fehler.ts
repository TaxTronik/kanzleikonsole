// =============================================================================
// Fehlerklassen des Dienst-Clients. Jeder Dienst bekommt eigene Klassen:
// `instanceof FibuNichtVerfuegbar` trifft nie einen Fehler des Tax-CMS.
//
// Meldungen (`message`) sind feste Texte mit Status und Fehlercode – nie
// Antwortkörper, Header-Werte, Token oder Schlüsselmaterial (§ 203 StGB).
// Aus der Antwort übernommen werden nur Felder, die der Vertrag als für Nutzer
// bzw. Maschinen bestimmt beschreibt und mit `FehlerSchema` begrenzt
// (`meldung` ≤ 500 Zeichen, `felder`, `grund`, `konflikt`), und zwar als
// Eigenschaften, nicht in `message`: Loggt ein Aufrufer `error.message`,
// landet nichts aus dem Dienst im Log.
// =============================================================================

export type AusfallGrund = 'TRANSPORT' | 'ZEITLIMIT' | 'STATUS' | 'INTERN' | 'BREAKER';

export type ProtokollGrund =
  | 'STATUS'
  | 'REDIRECT'
  | 'CONTENT_TYPE'
  | 'ANTWORT_ZU_GROSS'
  | 'JSON'
  | 'UMSCHLAG'
  | 'SCHEMA'
  | 'DATEI_KOPF'
  | 'DATEI_INHALT'
  | 'ANFRAGE'
  | 'DIENST_AELTER'
  | 'KONSOLE_AELTER';

export interface DienstFehlerDetails<Code extends string = string> {
  status?: number | null;
  code?: Code | null;
  requestId?: string | null;
  meldung?: string | null;
}

type Felder = Readonly<Record<string, readonly string[]>>;

/**
 * Fehlerklassen eines Dienstes. `klasse` steht vor den Klassennamen
 * (`FibuKonflikt`), `dienst` in den Meldungen (`fibu: Konflikt (HTTP 409, …)`).
 */
export function dienstFehler<
  Code extends string,
  Verweigerung extends string,
  Konfliktgrund extends string,
>(klasse: string, dienst: string) {
  type Details = DienstFehlerDetails<Code>;

  abstract class Fehler extends Error {
    /** HTTP-Status der Antwort, `null` ohne Antwort (lokal, Transport). */
    readonly status: number | null;
    /** Fehlercode aus dem Antwortumschlag, falls vorhanden. */
    readonly code: Code | null;
    /** `x-request-id` der Antwort (vom Dienst erzeugt) zur Korrelation mit dessen Log. */
    readonly requestId: string | null;
    /** Für Nutzer bestimmte Meldung des Dienstes (`FehlerSchema`), nie in `message`. */
    readonly meldung: string | null;

    constructor(name: string, text: string, details: Details) {
      const { status = null, code = null } = details;
      super(status === null ? text : `${text} (HTTP ${status}${code ? `, ${code}` : ''})`);
      this.name = `${klasse}${name}`;
      this.status = status;
      this.code = code;
      this.requestId = details.requestId ?? null;
      this.meldung = details.meldung ?? null;
    }
  }

  /** 404: gibt es für diesen Akteur nicht (auch fremder Tenant; kein Existenz-Orakel). */
  class NichtGefunden extends Fehler {
    constructor(details: Details = {}) {
      super('NichtGefunden', `${dienst}: nicht gefunden`, details);
    }
  }

  /**
   * 403: fachlich nicht berechtigt. `grund` ist der maschinenlesbare Grund aus
   * `fehler.grund`, nach dem die Konsole ihre feste Meldung wählt; `null` nur
   * ohne Antwort des Dienstes, denn jede 403-Antwort trägt einen (sonst
   * Protokollfehler).
   */
  class NichtBerechtigt extends Fehler {
    readonly grund: Verweigerung | null;
    constructor(details: Details & { grund?: Verweigerung | null } = {}) {
      super('NichtBerechtigt', `${dienst}: nicht berechtigt`, details);
      this.grund = details.grund ?? null;
    }
  }

  /**
   * 409: Zustand passt nicht. `konflikt` ist der maschinenlesbare Grund aus
   * `fehler.konflikt`; nennt der Endpunkt im Register Gründe, trägt jedes 409
   * genau einen davon (sonst Protokollfehler).
   */
  class Konflikt extends Fehler {
    readonly konflikt: Konfliktgrund | null;
    /** Angaben zum Konflikt, etwa `conflictKeys` bei BERICHTIGUNG_NOETIG; sonst leer. */
    readonly felder: Felder;
    constructor(
      details: Details & { konflikt?: Konfliktgrund | null; felder?: Felder | undefined } = {},
    ) {
      super('Konflikt', `${dienst}: Konflikt`, details);
      this.konflikt = details.konflikt ?? null;
      this.felder = details.felder ?? {};
    }
  }

  /**
   * 400 des Dienstes (`lokal: false`, `felder` aus dem Umschlag) oder eine
   * Anfrage, die der Client gar nicht erst sendet (`lokal: true`).
   */
  class Ungueltig extends Fehler {
    readonly felder: Felder;
    readonly lokal: boolean;
    constructor(felder: Felder, details: Details & { lokal?: boolean } = {}) {
      const lokal = details.lokal === true;
      super('Ungueltig', `${dienst}: Anfrage ungültig${lokal ? ' (nicht gesendet)' : ''}`, details);
      this.felder = felder;
      this.lokal = lokal;
    }
  }

  /**
   * 401: Dienst-Token oder Akteursbestätigung abgewiesen. Der Dienst nennt den
   * Grund absichtlich nicht (nur in seinem Log, über `requestId` auffindbar).
   */
  class NichtAuthentifiziert extends Fehler {
    constructor(details: Details = {}) {
      super('NichtAuthentifiziert', `${dienst}: Authentifizierung abgewiesen`, details);
    }
  }

  /**
   * 403 `ZUGANG_NICHT_ZUGELASSEN`: Token und Signatur sind gültig, aber dieser
   * Prozess der Konsole darf das beim Dienst nicht. Entweder ist sein Schlüssel für
   * die Akteursart nicht zugelassen, oder Token und Schlüssel gehören verschiedenen
   * Aufrufern, oder der Endpunkt steht ihm nicht offen. Das ist ein Fehler der
   * Einrichtung oder Missbrauch, nie ein fehlendes Recht der Person (dafür
   * `NichtBerechtigt`). Der Dienst hat nichts geändert; den genauen Anlass nennt nur
   * sein Log, über `requestId` auffindbar.
   */
  class NichtZugelassen extends Fehler {
    constructor(details: Details = {}) {
      super(
        'NichtZugelassen',
        `${dienst}: Zugang nicht zugelassen, Dienst-Token und Akteursschlüssel dieses Prozesses prüfen`,
        details,
      );
    }
  }

  /**
   * Dienst nicht erreichbar oder gestört: Transport (`systemCode` z. B.
   * ECONNREFUSED), Zeitlimit des Clients, 502/503/504, 500 und Pause des
   * Schutzschalters. Endete die Anfrage am Zeitlimit der Datenbank, ist der Status
   * 503 und `code` `ZEITLIMIT`: Nichts ist geändert, ein neuer Versuch ist
   * unbedenklich. Bei schreibenden Aufrufen ist der Ausgang nach Transport,
   * Zeitlimit und jedem 502, 503 oder 504 ohne diesen Code offen: Ein Proxy kann
   * die Antwort des Dienstes ersetzt haben.
   */
  class NichtVerfuegbar extends Fehler {
    readonly grund: AusfallGrund;
    /** Systemcode des Transportfehlers (z. B. ECONNREFUSED), ohne Ziel und Text. */
    readonly systemCode: string | null;
    constructor(grund: AusfallGrund, details: Details & { systemCode?: string | null } = {}) {
      super('NichtVerfuegbar', `${dienst} nicht verfügbar: ${grund}`, details);
      this.grund = grund;
      this.systemCode = details.systemCode ?? null;
    }
  }

  /** Alles Unerwartete: Antwort verletzt den Vertrag oder die Grenzen des Clients. */
  class ProtokollFehler extends Fehler {
    readonly grund: ProtokollGrund;
    /**
     * Pfade der Abweichungen (höchstens 10): nur Bezeichner und Indizes; andere
     * Schlüssel (z. B. IDs in Records) erscheinen als `*`.
     */
    readonly pfade: readonly string[];
    constructor(grund: ProtokollGrund, details: Details & { pfade?: readonly string[] } = {}) {
      super('ProtokollFehler', `${dienst}-Protokollfehler: ${grund}`, details);
      this.grund = grund;
      this.pfade = details.pfade ?? [];
    }
  }

  return {
    Fehler,
    NichtGefunden,
    NichtBerechtigt,
    Konflikt,
    Ungueltig,
    NichtAuthentifiziert,
    NichtZugelassen,
    NichtVerfuegbar,
    ProtokollFehler,
  };
}

export type Fehlerklassen = ReturnType<typeof dienstFehler<string, string, string>>;

/** Anfrage, die der Client nicht sendet. */
export function lokal(fehler: Fehlerklassen, feld: string, grund: string): Error {
  return new fehler.Ungueltig({ [feld]: [grund] }, { lokal: true });
}
