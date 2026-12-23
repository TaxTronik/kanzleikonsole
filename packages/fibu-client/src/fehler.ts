// =============================================================================
// Typisierte Fehler des fibu-Clients (F5, Muster @taxtronik/tcms-client).
//
// Meldungen (`message`) sind feste Texte mit Status und Fehlercode – nie
// Antwortkörper, Header-Werte, Token oder Schlüsselmaterial (§ 203 StGB).
// Aus der Antwort übernommen werden nur Felder, die der Vertrag als für Nutzer
// bzw. Maschinen bestimmt beschreibt und mit `FehlerSchema` begrenzt
// (`meldung` ≤ 500 Zeichen, `felder`, `grund`, `konflikt`), und zwar als
// Eigenschaften, nicht in `message`: Loggt ein Aufrufer `error.message`,
// landet nichts aus dem Dienst im Log.
//
// Abweichend vom TCMS-Client heißen die maschinenlesbaren Gründe wie im
// Vertrag: `grund` (403) und `konflikt` (409). Den Text des Dienstes trägt bei
// jedem Fehler `meldung`.
// =============================================================================

import type { FehlerCode, KonfliktGrund, VerweigerungGrund } from '@taxtronik/fibu-contract';

export interface FibuFehlerDetails {
  status?: number | null;
  code?: FehlerCode | null;
  requestId?: string | null;
  meldung?: string | null;
}

export abstract class FibuFehler extends Error {
  /** HTTP-Status der Antwort, `null` ohne Antwort (lokal, Transport). */
  readonly status: number | null;
  /** Fehlercode aus dem Antwortumschlag, falls vorhanden. */
  readonly code: FehlerCode | null;
  /** `x-request-id` der Antwort (vom Dienst erzeugt) zur Korrelation mit dessen Log. */
  readonly requestId: string | null;
  /** Für Nutzer bestimmte Meldung des Dienstes (`FehlerSchema`), nie in `message`. */
  readonly meldung: string | null;

  protected constructor(name: string, text: string, details: FibuFehlerDetails = {}) {
    super(text);
    this.name = name;
    this.status = details.status ?? null;
    this.code = details.code ?? null;
    this.requestId = details.requestId ?? null;
    this.meldung = details.meldung ?? null;
  }
}

function mitStatus(text: string, details: FibuFehlerDetails): string {
  if (details.status == null) return text;
  return `${text} (HTTP ${details.status}${details.code ? `, ${details.code}` : ''})`;
}

/**
 * 404: Objekt, Mandant oder Prüferfreigabe gibt es für diesen Akteur nicht
 * (auch fremder Tenant oder fremde Freigabe; kein Existenz-Orakel).
 */
export class FibuNichtGefunden extends FibuFehler {
  constructor(details: FibuFehlerDetails = {}) {
    super('FibuNichtGefunden', mitStatus('fibu: nicht gefunden', details), details);
  }
}

/**
 * 403: fachlich nicht berechtigt. `grund` ist der maschinenlesbare Grund aus
 * `fehler.grund` (feste Liste `VERWEIGERUNG_GRUENDE` des Vertrags), nach dem
 * die kanzleikonsole ihre feste Meldung wählt oder – bei
 * `ERNEUTE_ANMELDUNG` – die erneute Anmeldung einholt. Jede 403-Antwort des
 * Dienstes trägt einen Grund, den der Endpunkt im Register nennt (sonst
 * Protokollfehler); `null` nur ohne Antwort des Dienstes.
 */
export class FibuNichtBerechtigt extends FibuFehler {
  readonly grund: VerweigerungGrund | null;
  constructor(details: FibuFehlerDetails & { grund?: VerweigerungGrund | null } = {}) {
    super('FibuNichtBerechtigt', mitStatus('fibu: nicht berechtigt', details), details);
    this.grund = details.grund ?? null;
  }
}

/**
 * 409: Zustand passt nicht (z. B. zwischenzeitlich geändert, Zeitraum
 * gesperrt). `konflikt` ist der maschinenlesbare Grund aus `fehler.konflikt`
 * (feste Liste `KONFLIKT_GRUENDE`); im fibu-Vertrag trägt jedes 409 genau
 * einen, den der Endpunkt im Register nennt (sonst Protokollfehler).
 */
export class FibuKonflikt extends FibuFehler {
  readonly konflikt: KonfliktGrund | null;
  /** Angaben zum Konflikt, etwa `conflictKeys` bei BERICHTIGUNG_NOETIG; sonst leer. */
  readonly felder: Readonly<Record<string, readonly string[]>>;
  constructor(
    details: FibuFehlerDetails & {
      konflikt?: KonfliktGrund | null;
      felder?: Readonly<Record<string, readonly string[]>> | undefined;
    } = {},
  ) {
    super('FibuKonflikt', mitStatus('fibu: Konflikt', details), details);
    this.konflikt = details.konflikt ?? null;
    this.felder = details.felder ?? {};
  }
}

/**
 * 400 des Dienstes (`lokal: false`, `felder` aus dem Umschlag) oder eine
 * Anfrage, die der Client gar nicht erst sendet (`lokal: true`), etwa ein
 * Pfadparameter, der nicht zum Schema des Endpunkts passt.
 */
export class FibuUngueltig extends FibuFehler {
  readonly felder: Readonly<Record<string, readonly string[]>>;
  readonly lokal: boolean;
  constructor(
    felder: Readonly<Record<string, readonly string[]>>,
    details: FibuFehlerDetails & { lokal?: boolean } = {},
  ) {
    super(
      'FibuUngueltig',
      details.lokal
        ? 'fibu: Anfrage ungültig (nicht gesendet)'
        : mitStatus('fibu: Anfrage ungültig', details),
      details,
    );
    this.felder = felder;
    this.lokal = details.lokal === true;
  }
}

/**
 * 401: Dienst-Token oder Akteursbestätigung abgewiesen. Der Dienst nennt den
 * Grund absichtlich nicht (nur in seinem Log, über `requestId` auffindbar).
 */
export class FibuNichtAuthentifiziert extends FibuFehler {
  constructor(details: FibuFehlerDetails = {}) {
    super(
      'FibuNichtAuthentifiziert',
      mitStatus('fibu: Authentifizierung abgewiesen', details),
      details,
    );
  }
}

export type FibuAusfallGrund = 'TRANSPORT' | 'ZEITLIMIT' | 'STATUS' | 'INTERN' | 'BREAKER';

/**
 * Dienst nicht erreichbar oder gestört: Transport (`systemCode` z. B.
 * ECONNREFUSED), Zeitlimit des Clients, 502/503/504, 500 und Pause des
 * Schutzschalters. Endete die Anfrage am Zeitlimit der Datenbank, ist der Status 503
 * und `code` `ZEITLIMIT`: Nichts ist geändert, ein neuer Versuch ist unbedenklich. Bei
 * schreibenden Aufrufen ist der Ausgang nach Transport, Zeitlimit und jedem 502, 503 oder 504
 * ohne diesen Code offen: Ein Proxy kann die Antwort von fibu ersetzt haben.
 */
export class FibuNichtVerfuegbar extends FibuFehler {
  readonly grund: FibuAusfallGrund;
  /** Systemcode des Transportfehlers (z. B. ECONNREFUSED), ohne Ziel und Text. */
  readonly systemCode: string | null;
  constructor(
    grund: FibuAusfallGrund,
    details: FibuFehlerDetails & { systemCode?: string | null } = {},
  ) {
    super('FibuNichtVerfuegbar', mitStatus(`fibu nicht verfügbar: ${grund}`, details), details);
    this.grund = grund;
    this.systemCode = details.systemCode ?? null;
  }
}

export type FibuProtokollGrund =
  | 'STATUS'
  | 'REDIRECT'
  | 'CONTENT_TYPE'
  | 'ANTWORT_ZU_GROSS'
  | 'JSON'
  | 'UMSCHLAG'
  | 'SCHEMA'
  | 'DATEI_KOPF'
  | 'DATEI_INHALT'
  | 'ANFRAGE';

/** Alles Unerwartete: Antwort verletzt den Vertrag oder die Grenzen des Clients. */
export class FibuProtokollFehler extends FibuFehler {
  readonly grund: FibuProtokollGrund;
  /**
   * Bei `SCHEMA` und `DATEI_KOPF`: Pfade der Abweichungen (höchstens 10). Nur
   * Bezeichner und Indizes; andere Schlüssel (z. B. IDs in Records) erscheinen
   * als `*`.
   */
  readonly pfade: readonly string[];
  constructor(
    grund: FibuProtokollGrund,
    details: FibuFehlerDetails & { pfade?: readonly string[] } = {},
  ) {
    super('FibuProtokollFehler', mitStatus(`fibu-Protokollfehler: ${grund}`, details), details);
    this.grund = grund;
    this.pfade = details.pfade ?? [];
  }
}
