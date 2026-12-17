// =============================================================================
// Antwortumschlag und Fehlercodes des fibu-Vertrags (ADR 0001 §3)
// Fachkatalog: FIBU-POST-STEPUP-001, FIBU-POST-FOUREYES-001 (Verweigerungsgründe)
//
// Statuscodes, Fehlerobjekt, Umschlag und `DienstFehlerBasis` kommen
// unverändert aus dem Tax-CMS (vendort, `basis/fehler-basis.ts`); hier stehen
// nur die Grundlisten von fibu und die daran gebundenen Schemas. Strenger als
// im Tax-CMS: Ein 409 trägt immer einen Konfliktgrund, und beide Gründe stehen
// je Endpunkt im Register (`verweigerungen`, `konflikte`); ein 403 oder 409,
// dessen Grund der Eintrag nicht nennt, ist ein Protokollfehler
// (`fehlerSchemaFuer` in endpunkte.ts). Was der Akteur nicht sehen darf
// (fremder Tenant, fremder Mandant, fremde Prüferfreigabe, unbekannte ID), ist
// immer 404 ohne Grund – kein Existenz-Orakel.
// =============================================================================

import type { z } from 'zod';
import {
  DienstFehlerBasis,
  fehlerSchemaMit,
  umschlagSchema,
  type FehlerCode,
  type FehlerGruende,
} from './basis/fehler-basis';

export * from './basis/fehler-basis';

/**
 * Grund eines `403 NICHT_BERECHTIGT` (feste Liste, nie Freitext). Nur für
 * Objekte, die der Akteur sehen darf:
 *
 *   RECHT_FEHLT              `rechte` der Bestätigung enthält das Recht des
 *                            Endpunkts nicht (buchen, festschreiben, verwalten)
 *   ERNEUTE_ANMELDUNG        `stp` fehlt, nennt eine andere Aktion, ist zu alt
 *                            oder seine Freigabe-ID wurde schon eingelöst
 *                            (FIBU-POST-STEPUP-001); die Konsole holt die
 *                            erneute Anmeldung ein und wiederholt einmal
 *   VIER_AUGEN               dieselbe Person hat erfasst oder eingereicht und
 *                            will festschreiben, ohne Ausnahme der Leitung
 *                            (FIBU-POST-FOUREYES-001)
 *   PORTAL_GESPERRT          taxone ist für diesen Mandanten im Portal nicht
 *                            freigeschaltet (FIBU-PORTAL-001)
 *   FREIGABE_NICHT_GUELTIG   eigene Prüferfreigabe, aber widerrufen, abgelaufen
 *                            oder noch nicht gültig (FIBU-AUDITOR-ACCESS-001)
 */
export const VERWEIGERUNG_GRUENDE = [
  'RECHT_FEHLT',
  'ERNEUTE_ANMELDUNG',
  'VIER_AUGEN',
  'PORTAL_GESPERRT',
  'FREIGABE_NICHT_GUELTIG',
] as const;

export type VerweigerungGrund = (typeof VERWEIGERUNG_GRUENDE)[number];

/**
 * Grund eines `409 KONFLIKT` (feste Liste, nie Freitext). Die Konsole wählt
 * danach ihre feste Meldung; `meldung` ergänzt sie für Nutzer.
 *
 *   ZWISCHENZEITLICH_GEAENDERT  erwartete Version passt nicht oder
 *                               Schreibkonflikt der Datenbank
 *   STATUS_UNPASSEND            Objekt steht nicht im Status, den die Aktion
 *                               verlangt (z. B. Stapel nicht in Prüfung)
 *   NICHT_AUSGEGLICHEN          Soll ≠ Haben oder leerer Stapel
 *                               (FIBU-POST-BALANCE-001)
 *   ZEITRAUM_GESPERRT           Wirtschaftsjahr oder Zeitraum gesperrt
 *                               (FIBU-PERIOD-LOCK-001)
 *   BERICHTIGUNG_NOETIG         geprüfte oder abgegebene Erklärung betroffen;
 *                               erst die Berichtigung bestätigen
 *   BEREITS_VORHANDEN           eindeutiger Wert schon vergeben (Betrieb,
 *                               Wirtschaftsjahr, Konto)
 *   BEREITS_STORNIERT           Buchung ist schon storniert
 *   ZEITRAUM_NICHT_BEENDET      Voranmeldungszeitraum am Berliner Kalendertag
 *                               noch nicht abgelaufen (FIBU-USTVA-001)
 *   VORGANG_ABGESCHLOSSEN       Vorgang hat schon ein anderes Ergebnis bzw. eine
 *                               andere Bestätigung (ELSTER, Abholung)
 *   IDEMPOTENZ_ABWEICHUNG       derselbe Schlüssel mit anderem Inhalt (Beleg:
 *                               Dokumentversion mit anderem SHA-256)
 *   SHOP_GESPERRT               Shop-Feed blockiert; erst entsperren
 *                               (FIBU-SHOP-FEED-001)
 *   TAXONE_ABGELEHNT            fachliche Ablehnung im taxone-Kern; `meldung`
 *                               ist der Text für die Mandantin
 */
export const KONFLIKT_GRUENDE = [
  'ZWISCHENZEITLICH_GEAENDERT',
  'STATUS_UNPASSEND',
  'NICHT_AUSGEGLICHEN',
  'ZEITRAUM_GESPERRT',
  'BERICHTIGUNG_NOETIG',
  'BEREITS_VORHANDEN',
  'BEREITS_STORNIERT',
  'ZEITRAUM_NICHT_BEENDET',
  'VORGANG_ABGESCHLOSSEN',
  'IDEMPOTENZ_ABWEICHUNG',
  'SHOP_GESPERRT',
  'TAXONE_ABGELEHNT',
] as const;

export type KonfliktGrund = (typeof KONFLIKT_GRUENDE)[number];

/** Die beiden Grundlisten von fibu. */
const GRUENDE: FehlerGruende<VerweigerungGrund, KonfliktGrund> = {
  verweigerungen: VERWEIGERUNG_GRUENDE,
  konflikte: KONFLIKT_GRUENDE,
};

/**
 * Fehler im Umschlag: `grund` genau bei 403 (aus `fehlerSchemaMit`),
 * `konflikt` genau bei 409 (dort zusätzlich Pflicht), Feldnamen in `felder`
 * höchstens 200 Zeichen.
 */
export const FehlerSchema = fehlerSchemaMit(GRUENDE)
  .refine((f) => f.code !== 'KONFLIKT' || f.konflikt !== undefined, {
    message: 'konflikt genau bei KONFLIKT',
    path: ['konflikt'],
  })
  .refine((f) => Object.keys(f.felder ?? {}).every((feld) => feld.length <= 200), {
    message: 'Feldname zu lang',
    path: ['felder'],
  });

export type Fehler = z.infer<typeof FehlerSchema>;

export type Antwort<T> = { ok: true; daten: T } | { ok: false; fehler: Fehler };

export function antwortSchema<T extends z.ZodType>(daten: T) {
  return umschlagSchema(FehlerSchema, daten);
}

/** Höchste Größe eines JSON-Bodys in Bytes (wie Tax-CMS). */
export const MAX_BODY_BYTES = 256 * 1024;
/** Höchste Größe eines Belegs, den die Konsole zur Auswertung schickt. */
export const MAX_BELEG_BYTES = 25 * 1024 * 1024;
/** Höchste Größe eines Logos (wie `MAX_LOGO_BYTES` im taxone-Kern: 400 KB). */
export const MAX_LOGO_BYTES = 400 * 1024;
/** Höchste Zahl Mandanten-IDs in mandantenübergreifenden Lesepfaden (wie Tax-CMS). */
export const MAX_MANDANTEN_JE_ANFRAGE = 5000;

/**
 * Fachlicher bzw. technischer Fehler des Dienstes, den die API in den
 * Antwortumschlag übersetzt (Aufbau wie im Tax-CMS, Basis vendort). Meldungen
 * sind für Nutzer bestimmt und enthalten keine internen Details.
 *
 * `NICHT_BERECHTIGT` entsteht nur über `nichtBerechtigt(grund, meldung)`,
 * `KONFLIKT` nur über `konfliktMitGrund(grund, meldung)`: Strenger als im
 * Tax-CMS trägt jedes 409 einen Grund. Der Konstruktor weist zur Laufzeit
 * jeden Code ohne passenden Grund ab (`TypeError`, in der API `500 INTERN`).
 */
export class DienstFehler extends DienstFehlerBasis<VerweigerungGrund, KonfliktGrund> {
  constructor(
    code: Exclude<FehlerCode, 'NICHT_BERECHTIGT' | 'KONFLIKT'>,
    meldung?: string,
    felder?: Record<string, string[]>,
  );
  constructor(
    code: 'NICHT_BERECHTIGT',
    meldung: string,
    felder: undefined,
    grund: VerweigerungGrund,
  );
  constructor(
    code: 'KONFLIKT',
    meldung: string,
    felder: Record<string, string[]> | undefined,
    grund: undefined,
    konflikt: KonfliktGrund,
  );
  constructor(
    code: FehlerCode,
    meldung?: string,
    felder?: Record<string, string[]>,
    grund?: VerweigerungGrund,
    konflikt?: KonfliktGrund,
  ) {
    super(GRUENDE, code, meldung, felder, grund, konflikt);
    if (code === 'KONFLIKT' && konflikt === undefined) {
      throw new TypeError('DienstFehler: KONFLIKT nur mit Konfliktgrund');
    }
  }
}

/**
 * Fehlendes Recht auf einem für den Akteur sichtbaren Objekt (`403`). Erst
 * aufrufen, nachdem die Sichtbarkeit geprüft ist (sonst `NICHT_GEFUNDEN`).
 */
export function nichtBerechtigt(grund: VerweigerungGrund, meldung: string): DienstFehler {
  return new DienstFehler('NICHT_BERECHTIGT', meldung, undefined, grund);
}

/**
 * Konflikt (`409`) mit maschinenlesbarem Grund; nur Gründe aus `konflikte` des
 * Endpunkts. `felder` nennt betroffene Angaben (z. B. Befunde eines Belegs,
 * die der taxone-Kern beim Ausstellen meldet).
 */
export function konfliktMitGrund(
  grund: KonfliktGrund,
  meldung: string,
  felder?: Record<string, string[]>,
): DienstFehler {
  return new DienstFehler('KONFLIKT', meldung, felder, undefined, grund);
}
