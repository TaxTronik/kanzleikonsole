// =============================================================================
// Gemeinsame Rahmen der angebundenen Dienste (Tax-CMS und fibu) in der Web-App:
// ./dienst.ts (Client je Prozess, Aktivierung), ./seite.ts, ./aktion.ts und
// ./route.ts.
//
// Was für beide gleich ist, steht dort genau einmal: Reihenfolge der Prüfungen,
// Bindung an Mandant und Akteur, Wartezeiten, Abbildung von Fehlern auf Seite,
// Ergebnis und HTTP-Antwort. server/tcms und server/fibu behalten, was sie
// unterscheidet: Akteur (akteur.ts), Texte (zustand.ts) und die Einstiege, deren
// Gate (Sitzung, Mandant, Modul) die Guards dort im Quelltext prüfen.
// =============================================================================

import type { TxClient } from '@taxtronik/db';
import type {
  DienstAkteur,
  DienstClient,
  DienstEndpunkt,
  Fehlerklassen,
} from '@taxtronik/http-utils/dienst-client';

/** Eintrag eines Endpunktregisters, soweit die Rahmen ihn auswerten. */
export interface WebEndpunkt extends DienstEndpunkt {
  readonly name: string;
  /** Pfad unter `/v1/mandanten/:mandantId`. */
  readonly mandantenbezogen: boolean;
  /** Pfad mit `:freigabeId` (Prüferkonten, nur fibu). */
  readonly freigabeGebunden?: boolean;
  /** Erneute Anmeldung, die der Endpunkt verlangt (nur fibu). */
  readonly stp?: string | null;
}

/** Zustand einer Seite, die keine Daten zeigen kann. */
export type Seitenzustand =
  /** Modul an, aber kein Dienst bereitgestellt (oder Schalter zwischenzeitlich aus). */
  | { art: 'NICHT_KONFIGURIERT' }
  /** Keine Bestätigung (Konsole) oder 403 des Dienstes. */
  | { art: 'KEIN_ZUGRIFF'; neuAnmelden: boolean }
  /** Dienst nicht erreichbar, gestört oder Vertragsbruch (Transport, 5xx, 401, Schema). */
  | { art: 'NICHT_ERREICHBAR'; requestId: string | null }
  /** 400/409 auf einem Lesepfad: Anfrage der Seite passt nicht. */
  | { art: 'ANFRAGE_UNGUELTIG'; requestId: string | null };

export type Rahmen = 'seite' | 'aktion' | 'route';

/** Was die Rahmen von einem Dienst wissen müssen. */
export interface Anbindung<
  E extends WebEndpunkt,
  A extends DienstAkteur,
  Z extends Seitenzustand = Seitenzustand,
> {
  /** Modulbereich; zugleich Segment der Adressen unter `/staff`. */
  readonly modul: 'tcms' | 'fibu';
  readonly portalPfad: `/portal/${string}`;
  /** POST-Endpunkte, die mit der Mandantenliste einer Kanzleiseite nur lesen. */
  readonly listenEndpunkte: ReadonlySet<string>;
  /** Weitere POST-Endpunkte, die nichts ändern. */
  readonly ohneAenderung?: ReadonlySet<string>;
  readonly fehler: Fehlerklassen;
  readonly InaktivError: new () => Error;
  client(): DienstClient<E, A, unknown> | null;
  konfiguriert(): boolean;
  aktivTx(tx: TxClient, tenantId: string): Promise<boolean>;
  assertAktivTx(tx: TxClient, tenantId: string): Promise<void>;
  /** `'NICHT_GEFUNDEN'`: 404 des Dienstes; `null`: kein Fehler des Dienstes oder Akteurs. */
  seitenZustandAus(fehler: unknown): Z | 'NICHT_GEFUNDEN' | null;
  protokolliere(ort: { rahmen: Rahmen; endpunkt: string | null }, fehler: unknown): void;
}

/** Programmierfehler (falscher Endpunkt für den Rahmen): nie als Nutzerfehler abbilden. */
export class Einbaufehler extends Error {
  constructor(modul: string, rahmen: Rahmen, text: string) {
    super(`${modul}-${rahmen}: ${text}`);
    this.name = 'Einbaufehler';
  }
}

const ART = { KANZLEI: 'Kanzlei', MANDANT: 'Portal', PRUEFER: 'Prüfer' } as const;
export type Personenart = keyof typeof ART;

/**
 * Zulassung nur aus `akteure` des Registers; so erreicht auch keine Kanzleiperson die
 * Endpunkte des Systemakteurs.
 */
export function pruefeAkteursart(
  { modul }: { modul: string },
  rahmen: Rahmen,
  endpunkt: WebEndpunkt,
  art: Personenart,
): void {
  if (endpunkt.akteure.includes(art)) return;
  throw new Einbaufehler(modul, rahmen, `${endpunkt.name} ist kein ${ART[art]}-Endpunkt`);
}
