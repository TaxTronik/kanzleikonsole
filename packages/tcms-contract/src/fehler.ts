// =============================================================================
// Antwortumschlag und Fehlercodes des HTTP-Vertrags (ADR 0001, Abschnitt 7).
//
// Die Grundlisten des Tax-CMS und die daran gebundenen Schemas. Statuscodes,
// Fehlerobjekt, Umschlag und die Basisklasse des Dienstfehlers sind
// unabhängig vom Dienst und liegen in `fehler-basis.ts`; dieses Modul gibt
// sie unverändert weiter.
// =============================================================================

import type { z } from 'zod';
import {
  DienstFehlerBasis,
  fehlerSchemaMit,
  umschlagSchema,
  type FehlerCode,
  type FehlerGruende,
} from './fehler-basis';

export * from './fehler-basis';

/**
 * Maschinenlesbarer Grund eines `403 NICHT_BERECHTIGT` (feste Liste, nie
 * Freitext): Die kanzleikonsole wählt danach ihre feste Meldung, statt sie je
 * Aktion zu raten. Je Wert die Rechtefunktion in `@tcms/service` (rechte.ts),
 * deren Ablehnung ihn ergibt:
 *
 *   BEARBEITEN         `kannBearbeiten` (Admin, zuständige:r BT oder
 *                      Hauptbearbeitung; auch wo zusätzlich die zuständige bzw.
 *                      verantwortliche Person handeln darf)
 *   WUERDIGEN          `kannWuerdigen` (§ 153: zuständige:r Berufsträger:in)
 *   VIER_AUGEN         `zweitePerson` bzw. Beteiligte: dieselbe Person darf nicht
 *                      beantragen bzw. mitwirken und entscheiden
 *   VERWALTUNG         `kannVerwalten` (Admin/Partner, kanzleiweit)
 *   VERTRAULICH        `kannVertraulichLesen` (vertrauliche Feststellung, nur
 *                      Beteiligte)
 *   DURCHFUEHREN       `kannDurchfuehren` (zugewiesene Person oder Vertretung)
 *   GEGENZEICHNEN      `kannGegenzeichnen` (zugewiesene Gegenzeichnung oder
 *                      zuständige:r Berufsträger:in)
 *   PARTEI             Schritt der anderen Seite (Kanzlei bzw. Mandant), z. B.
 *                      eine Kontrolle, die der Mandant im Portal durchführt
 *   PORTAL_ROLLE       Rolle beim Mandanten fehlt (`kannPortalLesen`,
 *                      `istGesetzlicherVertreter`: GV bzw. GV/TCB)
 *   PORTAL_ZUGEORDNET  Portal: Aufgabe, Freigabe oder Kenntnisnahme ist einer
 *                      anderen Person zugeordnet
 *
 * Nur für sichtbare Objekte: Was der Akteur nicht sehen darf (fremder Tenant,
 * fremder Mandant, unbekannte ID), ist `NICHT_GEFUNDEN` und trägt nie einen
 * Grund (kein Existenz-Orakel, ADR 0001 §3.3).
 */
export const VERWEIGERUNG_GRUENDE = [
  'BEARBEITEN',
  'WUERDIGEN',
  'VIER_AUGEN',
  'VERWALTUNG',
  'VERTRAULICH',
  'DURCHFUEHREN',
  'GEGENZEICHNEN',
  'PARTEI',
  'PORTAL_ROLLE',
  'PORTAL_ZUGEORDNET',
] as const;

export type VerweigerungGrund = (typeof VERWEIGERUNG_GRUENDE)[number];

/**
 * Maschinenlesbarer Grund eines `409 KONFLIKT` (feste Liste, nie Freitext,
 * tcms-s10) für Abläufe, in denen die kanzleikonsole je Lage eine eigene feste
 * Meldung zeigt. Er steht nur an Endpunkten, deren Registereintrag ihn in
 * `konflikte` nennt, und dort an jedem `409`; an jedem anderen Endpunkt und
 * Code nie (`fehlerSchemaFuer`, Dienst: sonst `500 INTERN`). Je Wert die
 * Lage im Dienst (`packages/service`):
 *
 *   BEREITS_ERLEDIGT           Freigabe nicht mehr offen (erteilt, abgelehnt,
 *                              gegenstandslos)
 *   CODE_GESPERRT              5 Fehlversuche; nur eine Neuadressierung durch
 *                              die Kanzlei entsperrt
 *   ZU_VIELE_CODES             5 Codes je Freigabe und Kontakt in der letzten
 *                              Stunde (H1); der zuletzt erhaltene gilt weiter
 *   CODE_FEHLT                 Freigeben ohne angeforderten Code (nie
 *                              angefordert oder durch Neuadressierung geleert)
 *   CODE_ABGELAUFEN            Frist abgelaufen oder Schlüssel nicht mehr
 *                              konfiguriert (H5): neuen Code anfordern
 *   VERSION_NICHT_VORGELEGT    Beschreibung: Version liegt nicht (mehr) beim
 *                              Mandanten
 *   INHALT_VERAENDERT          Beschreibung: eingefrorener Inhalt fehlt oder
 *                              passt nicht zum Hash; die Kanzlei fordert neu an
 *   ZWISCHENZEITLICH_GEAENDERT gleichzeitige Änderung: die Zeile hatte beim
 *                              bedingten Schreiben einen anderen Stand (bzw.
 *                              Schreibkonflikt der Datenbank)
 *   IDEMPOTENZ_ABWEICHUNG      Portal-Meldung: derselbe Idempotenzschlüssel
 *                              derselben Person mit anderem Inhalt (24 h)
 *   ZU_VIELE_MELDUNGEN         Portal-Meldung: Höchstzahl der Meldungen je
 *                              Person und Mandant in einer Stunde erreicht
 *
 * Wie `grund` nur für sichtbare Objekte: Fremdes und Unbekanntes bleibt
 * `NICHT_GEFUNDEN` ohne Grund (kein Existenz-Orakel).
 */
export const KONFLIKT_GRUENDE = [
  'BEREITS_ERLEDIGT',
  'CODE_GESPERRT',
  'ZU_VIELE_CODES',
  'CODE_FEHLT',
  'CODE_ABGELAUFEN',
  'VERSION_NICHT_VORGELEGT',
  'INHALT_VERAENDERT',
  'ZWISCHENZEITLICH_GEAENDERT',
  'IDEMPOTENZ_ABWEICHUNG',
  'ZU_VIELE_MELDUNGEN',
] as const;

export type KonfliktGrund = (typeof KONFLIKT_GRUENDE)[number];

/** Die beiden Grundlisten des Tax-CMS. */
const GRUENDE: FehlerGruende<VerweigerungGrund, KonfliktGrund> = {
  verweigerungen: VERWEIGERUNG_GRUENDE,
  konflikte: KONFLIKT_GRUENDE,
};

/**
 * Fehler im Antwortumschlag. `grund` steht genau bei `NICHT_BERECHTIGT`
 * (dort Pflicht) und fehlt bei jedem anderen Code; `konflikt` steht höchstens
 * bei `KONFLIKT` (Pflicht genau an den Endpunkten mit `konflikte`, siehe
 * `fehlerSchemaFuer` im Endpunktregister).
 */
export const FehlerSchema = fehlerSchemaMit(GRUENDE);

export type Fehler = z.infer<typeof FehlerSchema>;

export type Antwort<T> = { ok: true; daten: T } | { ok: false; fehler: Fehler };

export function antwortSchema<T extends z.ZodType>(daten: T) {
  return umschlagSchema(FehlerSchema, daten);
}

/** Höchste Größe eines Anfrage-Bodys in Bytes. */
export const MAX_BODY_BYTES = 256 * 1024;
/**
 * Höchste Zahl Mandanten-IDs in mandantenübergreifenden Lesepfaden. Alle
 * Mandanten einer Anfrage liest der Dienst in einer Transaktion (Limit 30 s);
 * 5 000 mit Programm bleiben darunter, unter Last aber knapp (Messwerte: ADR
 * 0001 §3.3). Eine kleinere Grenze nähme Personen mit vielen Mandanten ohne
 * Programm die ganze Liste, obwohl deren Anfrage nur Sekunden dauert.
 */
export const MAX_MANDANTEN_JE_ANFRAGE = 5000;
/**
 * Höchste Zahl aller Einträge einer Mandantenliste (`mandantIds` + `bt` + `hb`):
 * Jede UUID belegt in kompaktem JSON 39 Bytes, 6 700 Einträge passen also
 * sicher in `MAX_BODY_BYTES`. Größere Zuständigkeitslisten teilt die
 * kanzleikonsole auf mehrere Anfragen auf (je Teilliste ihre `bt`/`hb`).
 */
export const MAX_LISTENEINTRAEGE_JE_ANFRAGE = 6700;

/**
 * Fachlicher bzw. technischer Fehler, den der Dienst in den Antwortumschlag
 * übersetzt. Meldungen sind für Nutzer bestimmt und enthalten keine internen
 * Details (keine IDs fremder Mandanten, keine SQL-Fehler).
 *
 * `NICHT_BERECHTIGT` entsteht nur über `nichtBerechtigt(grund, meldung)`: Der
 * Typ lässt den Code ohne Grund nicht zu, und der Konstruktor weist zur
 * Laufzeit jeden Code ohne passenden Grund ab (`TypeError`, im Dienst
 * `500 INTERN` – fail closed, nie ein 403 ohne Grund und nie ein Grund an
 * einem anderen Code). Die Prüfung steht in `DienstFehlerBasis`.
 */
export class DienstFehler extends DienstFehlerBasis<VerweigerungGrund, KonfliktGrund> {
  constructor(
    code: Exclude<FehlerCode, 'NICHT_BERECHTIGT'>,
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
    felder: undefined,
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
  }
}

/**
 * Fehlendes Recht auf einem für den Akteur sichtbaren Objekt (`403`), mit
 * maschinenlesbarem Grund und Meldung für Nutzer. Erst aufrufen, nachdem die
 * Sichtbarkeit geprüft ist (sonst `NICHT_GEFUNDEN`).
 */
export function nichtBerechtigt(grund: VerweigerungGrund, meldung: string): DienstFehler {
  return new DienstFehler('NICHT_BERECHTIGT', meldung, undefined, grund);
}

/**
 * Konflikt (`409`) mit maschinenlesbarem Grund und Meldung für Nutzer. Nur in
 * Abläufen, deren Endpunkte den Grund in `konflikte` nennen; erst nach der
 * Sichtbarkeitsprüfung (sonst `NICHT_GEFUNDEN`).
 */
export function konfliktMitGrund(grund: KonfliktGrund, meldung: string): DienstFehler {
  return new DienstFehler('KONFLIKT', meldung, undefined, undefined, grund);
}
