// =============================================================================
// Ablageklasse einer Abholung von fibu → Dokumentart der Konsole
// (fibu-Anbindung F5; Fachkatalog: FIBU-NACHWEIS-001, ungeprüfter Entwurf)
//
// ENTWURF BIS ZUM VENDOR-SYNC VON F3b. Die Ablageklasse kommt in fibu mit der
// Migration `20261216240000_abholung_ablageklasse` und im Vertrag als Feld der
// Abholzeile (Pflicht für Dateien, leer für Nachrichten; die fibu-Datenbank
// koppelt sie per CHECK an die Quelle). Im vendorten Vertrag (fibu@4afaaea9)
// fehlt sie noch; `packages/fibu-contract/src` bleibt unverändert (Guard).
// `ablageklasseVon` liest das Feld deshalb ohne Schematyp. Nach dem Sync:
//   1. ABLAGEKLASSEN_ENTWURF durch die Liste des Vertrags ersetzen (Typ aus dem
//      Schema der Abholzeile) und die Tabelle unten per `satisfies` daran
//      binden;
//   2. `ablageklasseVon` liest `eintrag.ablageklasse` direkt (typisiert);
//   3. der Test „Entwurf“ in __tests__/fibu-ablageklasse.test.ts prüft dann
//      die Gleichheit mit dem Vertrag statt mit der Liste der Koordination.
//
// Regel: Die Klasse bestimmt allein Dokumentart (Klassifikation), Stufe GOBD
// und Aufbewahrung in Jahren. Eine Datei ohne Klasse oder mit unbekannter
// Klasse wird nicht abgelegt und nicht bestätigt (ZURUECKGESTELLT mit
// ABLAGEKLASSE_UNBEKANNT; jeder Lauf prüft erneut, so greift ein späterer
// Vertrag ohne Handarbeit). Keine Zuordnung über Dateiendung oder MIME-Typ.
//
// Quelle jeder Zeile ist der Quellstand des Moduls `feat/fibu-modul`
// (76ca3380), in dem die Konsole diese Dateien selbst abgelegt hat:
//   [T]  apps/web/src/server/taxone/store/files.ts, classOf (Z. 85–99):
//        Rechnung, Stornobeleg, Fahrtkostenabrechnung GOBD_INVOICE, Angebot
//        GOBD_CONTRACT; Frist aus der Klassifikation (prepareBytesCommitWithTier
//        mit classification, apps/web/src/server/taxone/files.ts Z. 96–102);
//        XML/XRechnung erben die Klasse des Belegs (Z. 128–137); sichtbar im
//        Portal wie ein eigener Upload (sharedWithClientAt, Z. 63–64).
//   [E]  apps/worker/src/fibu/storage.ts Z. 31 (FIBU_ARTIFACT_RETENTION_YEARS =
//        10) und apps/worker/src/jobs/fibu-exports.ts Z. 19–21 (Stufe GOBD,
//        COMPLIANCE, zehn Jahre): Exporte GOBD_Z3, DATEV_EXTF, AUDIT_DOSSIER.
//   [P]  apps/worker/src/jobs/fibu-audits.ts Z. 16–17 (Prüfungsstand, Stufe
//        GOBD, zehn Jahre).
//   [S]  apps/worker/src/fibu/shop-feed/adapter.ts Z. 65–67
//        (RAW_RETENTION_YEARS = 10 für Rohseiten und Digests,
//        DOCUMENT_RETENTION_YEARS = 8 für Rechnungen), Z. 459–460
//        (blocked-feed-page), Z. 509–510 (raw-import), Z. 726–730
//        (shop-document, 8 J.), Z. 789–790 (shop-digest).
// Die Exporte und Shop-Objekte hatten im Quellstand keine Dokumentzeile; ihre
// Klassifikation hier ist die der Konsole mit derselben Frist (GOBD_TAX: 10
// Jahre, GOBD_INVOICE: 8 Jahre; packages/storage/src/service.ts,
// GOBD_RETENTION_YEARS_BY_CLASSIFICATION). Fachlich nicht geprüft.
// =============================================================================

import type { AbholEintrag } from './dienst';

/** Die 14 Ablageklassen aus F3b (Entwurf bis zum Vendor-Sync). */
export const ABLAGEKLASSEN_ENTWURF = [
  'RECHNUNG_AUSGANG',
  'RECHNUNG_STORNO',
  'ANGEBOT',
  'FAHRTABRECHNUNG',
  'E_RECHNUNG_XML',
  'XRECHNUNG',
  'EXPORT_GOBD',
  'EXPORT_DATEV',
  'PRUEFDOSSIER',
  'PRUEFMANIFEST',
  'SHOP_ROHSEITE',
  'SHOP_SPERRSEITE',
  'SHOP_TAGESDIGEST',
  'SHOP_BELEG',
] as const;
export type Ablageklasse = (typeof ABLAGEKLASSEN_ENTWURF)[number];

export interface Ablage {
  /** Klassifikation des Dokuments (Back-Compat-Spalte, bestimmt die Stufe). */
  classification: 'GOBD_INVOICE' | 'GOBD_CONTRACT' | 'GOBD_TAX';
  /** Aufbewahrung in Jahren nach Ende des Berliner Jahres (Object-Lock COMPLIANCE). */
  retentionYears: 6 | 8 | 10;
  /** Im Mandantenportal sichtbar wie ein eigener Upload (eigene Belege aus taxone). */
  imPortal: boolean;
  /** Quellstelle im Quellstand 76ca3380 (siehe Kopf). */
  quelle: string;
}

/** Feste Zuordnung Ablageklasse → Dokumentart, Frist und Sichtbarkeit (Stufe immer GOBD). */
export const ABLAGE_JE_KLASSE = {
  RECHNUNG_AUSGANG: {
    classification: 'GOBD_INVOICE',
    retentionYears: 8,
    imPortal: true,
    quelle: 'T: classOf INVOICE',
  },
  RECHNUNG_STORNO: {
    classification: 'GOBD_INVOICE',
    retentionYears: 8,
    imPortal: true,
    quelle: 'T: classOf CANCELLATION',
  },
  ANGEBOT: {
    classification: 'GOBD_CONTRACT',
    retentionYears: 6,
    imPortal: true,
    quelle: 'T: classOf OFFER',
  },
  FAHRTABRECHNUNG: {
    classification: 'GOBD_INVOICE',
    retentionYears: 8,
    imPortal: true,
    quelle: 'T: classOf default (Fahrtkostenabrechnung)',
  },
  // XML zur Rechnung oder zum Stornobeleg (gemeinsamer Bezug mit dem PDF
  // desselben Belegs); beide Belegarten sind GOBD_INVOICE.
  E_RECHNUNG_XML: {
    classification: 'GOBD_INVOICE',
    retentionYears: 8,
    imPortal: true,
    quelle: 'T: putFile, XML erbt classOf des Belegs',
  },
  XRECHNUNG: {
    classification: 'GOBD_INVOICE',
    retentionYears: 8,
    imPortal: true,
    quelle: 'T: putFile, XRechnung erbt classOf des Belegs',
  },
  EXPORT_GOBD: {
    classification: 'GOBD_TAX',
    retentionYears: 10,
    imPortal: false,
    quelle: 'E: GOBD_Z3, zehn Jahre',
  },
  EXPORT_DATEV: {
    classification: 'GOBD_TAX',
    retentionYears: 10,
    imPortal: false,
    quelle: 'E: DATEV_EXTF, zehn Jahre',
  },
  PRUEFDOSSIER: {
    classification: 'GOBD_TAX',
    retentionYears: 10,
    imPortal: false,
    quelle: 'E: AUDIT_DOSSIER, zehn Jahre',
  },
  PRUEFMANIFEST: {
    classification: 'GOBD_TAX',
    retentionYears: 10,
    imPortal: false,
    quelle: 'P: Prüfungsstand, zehn Jahre',
  },
  SHOP_ROHSEITE: {
    classification: 'GOBD_TAX',
    retentionYears: 10,
    imPortal: false,
    quelle: 'S: raw-import, RAW_RETENTION_YEARS',
  },
  SHOP_SPERRSEITE: {
    classification: 'GOBD_TAX',
    retentionYears: 10,
    imPortal: false,
    quelle: 'S: blocked-feed-page, RAW_RETENTION_YEARS',
  },
  SHOP_TAGESDIGEST: {
    classification: 'GOBD_TAX',
    retentionYears: 10,
    imPortal: false,
    quelle: 'S: shop-digest, RAW_RETENTION_YEARS',
  },
  SHOP_BELEG: {
    classification: 'GOBD_INVOICE',
    retentionYears: 8,
    imPortal: false,
    quelle: 'S: shop-document, DOCUMENT_RETENTION_YEARS',
  },
} as const satisfies Readonly<Record<Ablageklasse, Ablage>>;

/** Name des Entwurfsfelds in der Abholzeile (wird mit dem Vendor-Sync Teil des Schemas). */
export const ABLAGEKLASSE_FELD = 'ablageklasse';

/**
 * Ablageklasse einer Abholzeile oder `null`, wenn sie fehlt oder unbekannt
 * ist (dann nicht ablegen, nicht bestätigen). ENTWURF: liest das Feld ohne
 * Schematyp, bis der vendorte Vertrag es führt.
 */
export function ablageklasseVon(eintrag: AbholEintrag): Ablageklasse | null {
  const wert: unknown = Object.hasOwn(eintrag, ABLAGEKLASSE_FELD)
    ? (eintrag as Readonly<Record<string, unknown>>)[ABLAGEKLASSE_FELD]
    : undefined;
  return typeof wert === 'string' && Object.hasOwn(ABLAGE_JE_KLASSE, wert)
    ? (wert as Ablageklasse)
    : null;
}
