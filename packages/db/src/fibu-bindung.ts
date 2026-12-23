// Fachkatalog: FIBU-NACHWEIS-001
//
// Gemeinsame Regeln von Web und Worker zur Bindung eines Dokuments an fibu
// (fibu_document_reference).
//
// 1. Klassifikationen, die nie an fibu gebunden werden und in die ein gebundenes
// Dokument nie wechselt. Dieselbe Liste prüfen in der Datenbank
// app.guard_fibu_document_reference (Binden) und
// document_fibu_reference_scope_guard (Umklassifizieren); den Gleichstand für
// jede Klassifikation belegt __tests__/fibu-document-reference.test.ts
// (FP-A9-15).
//
// 2. Gründe einer gescheiterten Übergabe eines Belegs (uebergabe_grund) und die
// Frage, welche Belege als nicht übergeben gelten (FP-A9-10): Der Worker zählt
// sie als Rückstand, die Web-App zeigt sie der Kanzlei. Ein neuer Grund kommt
// in genau eine der drei Listen; daraus folgen Abstand und Grenze der
// Wiederholung (Worker, jobs/fibu-belege-nachreichen.ts), und die Web-App
// verlangt einen Text dazu.
//
// 3. Kontoauszüge, die fibu angenommen, aber nicht oder nur mit Hinweis
// übernommen hat (FP-A7-17).
//
// Ohne Laufzeitabhängigkeiten, damit Web und Worker dieselbe Liste verwenden
// (Import über @taxtronik/db/fibu-bindung).

import type { DocumentClassification, Prisma } from '@prisma/client';

export const FIBU_BINDUNG_AUSGESCHLOSSEN = [
  'GWG_EVIDENCE',
  'PERSONNEL',
  'STAFF_PRIVATE',
] as const satisfies readonly DocumentClassification[];

/** Klassifikation, mit der ein Dokument nie an fibu gebunden ist. */
export function istFibuAusgeschlossen(klassifikation: string): boolean {
  return (FIBU_BINDUNG_AUSGESCHLOSSEN as readonly string[]).includes(klassifikation);
}

/**
 * fibu nimmt den Kontoauszug an, sobald die Kanzlei das Bankkonto eingerichtet
 * oder berichtigt hat (FP-A7-16). Bis dahin ist nichts gespeichert, und dieselbe
 * Version lässt sich erneut übergeben.
 */
export const FIBU_BELEG_BANKKONTO = ['BANKKONTO_FEHLT', 'BANKKONTO_ABWEICHEND'] as const;

/** fibu hat abgelehnt oder nicht auswertbar geantwortet: begrenzt wiederholen. */
export const FIBU_BELEG_ABLEHNUNGEN = [
  ...FIBU_BELEG_BANKKONTO,
  'IDEMPOTENZ_ABWEICHUNG',
  'TAXONE_ABGELEHNT',
  'KONFLIKT',
  'UNGUELTIG',
  'NICHT_GEFUNDEN',
  'NICHT_BERECHTIGT',
  'PROTOKOLL',
] as const;

/** Die Konsole hat nicht gesendet, weil Beleg oder Mandant es nicht zulassen. */
export const FIBU_BELEG_HINDERNISSE = [
  'AUFTRAG_UNGUELTIG',
  'VERSION_UNBEKANNT',
  'DOKUMENT_GELOESCHT',
  'DOKUMENT_AUSGESCHLOSSEN',
  'NICHT_SAUBER',
  'HASH_ABWEICHUNG',
  'ZU_GROSS',
  'NICHT_NEUESTE_VERSION',
  'URHEBER_UNBEKANNT',
  'MANDANT_UNBEKANNT',
  'MANDANT_INAKTIV',
  'METADATEN_UNGUELTIG',
  'DATEI_ABWEICHUNG',
  'DATEI_FEHLT',
  'BINDUNG_ABGELEHNT',
] as const;

/** Ausfall (fibu, Speicher, Datenbank): wiederholen, bis die Übergabe gelingt. */
export const FIBU_BELEG_AUSFAELLE = ['DIENST', 'SPEICHER', 'INTERN'] as const;

export type FibuBelegAblehnung = (typeof FIBU_BELEG_ABLEHNUNGEN)[number];
export type FibuBelegHindernis = (typeof FIBU_BELEG_HINDERNISSE)[number];
export type FibuBelegAusfall = (typeof FIBU_BELEG_AUSFAELLE)[number];
export type FibuUebergabeGrund = FibuBelegAblehnung | FibuBelegHindernis | FibuBelegAusfall;

/**
 * So lange nach der Bindung darf die Annahme durch fibu ausstehen (kurzer Ausfall), und
 * so lange nach der Annahme zählt ein Ausfall nicht (paralleler, späterer Versuch).
 */
export const FIBU_BELEG_ANNAHMEFRIST_MS = 15 * 60_000;

/**
 * Von fibu abgelehnte, nie angenommene Belege, die niemand erledigt hat. Die
 * Ablehnung gibt die Bindung frei (das Dokument lässt sich löschen oder
 * ersetzen); erledigt ist sie, wenn die Kanzlei das festhält, das Dokument
 * löscht oder eine neue Bindung derselben Version sie ablöst.
 */
export const FIBU_BELEG_ABGELEHNT = {
  fibuSubject: 'BELEG',
  releaseReason: 'NICHT_ANGENOMMEN',
  erledigtAm: null,
  document: { deletedAt: null },
} satisfies Prisma.FibuDocumentReferenceWhereInput;

/**
 * Bindungen von Belegen, die fibu nicht übernommen oder verloren hat: fibu hat sie
 * abgelehnt (FIBU_BELEG_ABGELEHNT), die letzte Übergabe scheiterte an einer Ablehnung
 * oder einem Hindernis, die Annahme steht länger als FIBU_BELEG_ANNAHMEFRIST_MS aus,
 * oder ein angenommener Beleg fehlt in fibu und seine erneute Übergabe scheiterte an
 * einem Ausfall (FP-A9-10). Führt fibu den Beleg (`fibuGeprueftAm`), zählt ein Ausfall
 * nicht: Er sagt nichts über den Beleg. Tenant und Mandanten ergänzt der Aufrufer.
 */
export function nichtUebergebeneBelege(jetzt: Date) {
  const frist = new Date(jetzt.getTime() - FIBU_BELEG_ANNAHMEFRIST_MS);
  return {
    fibuSubject: 'BELEG',
    OR: [
      FIBU_BELEG_ABGELEHNT,
      { releasedAt: null, uebergabeGrund: { notIn: [...FIBU_BELEG_AUSFAELLE] } },
      { releasedAt: null, fibuAngenommenAm: null, createdAt: { lt: frist } },
      {
        releasedAt: null,
        fibuAngenommenAm: { lt: frist },
        fibuGeprueftAm: null,
        uebergabeGrund: { in: [...FIBU_BELEG_AUSFAELLE] },
      },
    ],
  } satisfies Prisma.FibuDocumentReferenceWhereInput;
}

/**
 * Angenommene Kontoauszüge, zu denen fibu etwas zu sagen hatte und die niemand
 * erledigt hat: nicht übernommen (uebergabe_abgewiesen, es liegt an der Datei)
 * oder mit Hinweis übernommen (etwa ein Konto ohne lesbare IBAN). Tenant und
 * Mandanten ergänzt der Aufrufer.
 */
export const FIBU_BELEG_AUSZUGSHINWEIS = {
  fibuSubject: 'BELEG',
  releasedAt: null,
  erledigtAm: null,
  uebergabeZweck: 'KONTOAUSZUG',
  OR: [{ uebergabeAbgewiesen: { not: null } }, { uebergabeHinweis: { not: null } }],
  document: { deletedAt: null },
} satisfies Prisma.FibuDocumentReferenceWhereInput;
