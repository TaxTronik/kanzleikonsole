// =============================================================================
// Systemendpunkte: Belege zur Auswertung, Abholung von Dateien und Nachrichten
// Fachkatalog: FIBU-SOURCE-IMPORT-001, FIBU-INVOICE-OUT-001, FIBU-PORTAL-001
// (ungeprüfte Entwürfe)
//
// Nur der Systemakteur der Konsole (Worker) ruft sie auf, nie eine Person
// (ADR 0001 §3.4, §3.7). Die Verbindung geht immer von der Konsole zu fibu:
//
//   Belege    Die Konsole speichert und scannt eine Datei (Virenscan, Tier
//             GOBD) und schickt danach Bytes und Referenz. fibu wertet aus
//             (E-Rechnung, Kontoauszug, taxone-Eingang) und speichert nur
//             Referenz und ausgelesene Daten. Dieselbe Dokumentversion mit
//             demselben Hash ist idempotent, mit anderem Hash ein Konflikt.
//   Abholung  Dateien, die in fibu entstehen (Exporte, PDFs und XML von
//             Rechnungen, Fahrtabrechnungen, BillBee- und Shop-Belege), und
//             Nachrichten an das Portal-Postfach liegen in einer Abholtabelle.
//             Die Konsole holt ab, legt Dokument bzw. Nachricht an und
//             bestätigt mit der Referenz. Wiederholte Bestätigung mit derselben
//             Referenz ist idempotent.
// =============================================================================

import { z } from 'zod';
import { gueltigerDateiname } from '../basis/zeichen';
import {
  DateiKopfSchema,
  DokumentReferenzSchema,
  gespeichert,
  Sha256HexSchema,
  UuidSchema,
  ZeitpunktSchema,
} from './gemeinsam';

export const MimeSchema = z
  .string()
  .min(3)
  .max(100)
  .regex(/^[a-z]+\/[a-z0-9.+-]+$/);

export const DateinameSchema = z.string().refine(gueltigerDateiname, 'Ungültiger Dateiname');

// --------------------------------------------------------------------- Belege

/**
 * Zweck eines Belegs: Beleg der Profi-Buchhaltung, Eingang in taxone (Upload
 * der Mandantin) oder Kontoauszug (Bankquelle).
 */
export const BELEG_ZWECKE = ['FIBU_BELEG', 'TAXONE_EINGANG', 'KONTOAUSZUG'] as const;

/**
 * Metadaten des Belegs in der Query; der Body sind die Bytes
 * (`application/octet-stream`). `sha256` gilt für den Body und muss zu
 * `req.b` der Bestätigung passen.
 */
export const BelegQuerySchema = z
  .object({
    mandantId: UuidSchema,
    dokumentId: UuidSchema,
    versionId: UuidSchema,
    sha256: Sha256HexSchema,
    dateiname: DateinameSchema,
    mime: MimeSchema,
    zweck: z.enum(BELEG_ZWECKE),
    /** Wer die Datei in der Konsole hochgeladen hat. */
    vonArt: z.enum(['KANZLEI', 'MANDANT']),
    vonId: UuidSchema,
  })
  .strict();

export const BelegAntwortSchema = z.discriminatedUnion('zweck', [
  z
    .object({
      zweck: z.literal('FIBU_BELEG'),
      beleg: DokumentReferenzSchema,
      /** Erstmals ausgewertet (`false`: dieselbe Version war schon bekannt). */
      neu: z.boolean(),
      /** Strukturierte E-Rechnung (XRechnung, ZUGFeRD/Factur-X) erkannt. */
      eRechnung: z.boolean(),
      documentType: gespeichert(40),
    })
    .strict(),
  z
    .object({
      zweck: z.literal('TAXONE_EINGANG'),
      beleg: DokumentReferenzSchema,
      neu: z.boolean(),
      /** Angelegte Eingangsrechnungen in taxone. */
      eingangIds: z.array(UuidSchema).max(50),
      /** Schon vorhandene Eingangsrechnung mit demselben Inhalt. */
      duplikatVon: UuidSchema.nullable(),
      hinweis: gespeichert(500).nullable(),
    })
    .strict(),
  z
    .object({
      zweck: z.literal('KONTOAUSZUG'),
      beleg: DokumentReferenzSchema,
      neu: z.boolean(),
      importiert: z.number().int().min(0),
      duplikate: z.number().int().min(0),
      hinweis: gespeichert(500).nullable(),
    })
    .strict(),
]);

// ------------------------------------------------------------------- Abholung

/**
 * Größte Datei der Abholtabelle: 25 MiB, eine Quelle für Vertrag, Datenbank,
 * Dienst und Worker. Die Konsole nimmt Dokumente nur bis `MAX_UPLOAD_BYTES`
 * (25 MiB) an, weil clamd INSTREAM auf `StreamMaxLength 25M` begrenzt ist;
 * fibu prüft die Grenze, bevor eine Abholzeile entsteht.
 */
export const MAX_ABHOLUNG_BYTES = 25 * 1024 * 1024;

/**
 * Gründe, aus denen die Konsole eine Datei der Abholtabelle endgültig abweist
 * (feste Codes): größer als ihre Grenze, Befund des Virenscanners, unbekannte
 * Ablageklasse, SHA-256 der empfangenen Bytes weicht ab.
 */
export const ABHOLUNG_ABWEISUNGSGRUENDE = [
  'ZU_GROSS',
  'SCHADSOFTWARE',
  'KLASSE_UNBEKANNT',
  'HASH_ABWEICHUNG',
] as const;

export const AbholungAbweisungsgrundSchema = z.enum(ABHOLUNG_ABWEISUNGSGRUENDE);

export const ABHOLUNG_QUELLEN = [
  'EXPORT',
  'RECHNUNG_PDF',
  'RECHNUNG_XML',
  'FAHRTABRECHNUNG',
  'BILLBEE',
  'SHOP',
  'PRUEFUNG',
] as const;

/**
 * Ablageklasse einer Datei (Dokumentart und GoBD-Stufe, nach dem Quellstand):
 * die Konsole legt danach ab und erkennt eine Datei nie an Name oder Endung.
 *
 *   RECHNUNG_AUSGANG, RECHNUNG_STORNO, FAHRTABRECHNUNG  PDF (GOBD_INVOICE)
 *   ANGEBOT                                             PDF (GOBD_CONTRACT)
 *   E_RECHNUNG_XML, XRECHNUNG   CII-XML (EN 16931) bzw. XRechnung einer
 *                               Rechnung oder eines Stornobelegs (die
 *                               Belegart steht im PDF mit demselben Bezug)
 *   EXPORT_DATEV, EXPORT_GOBD, PRUEFDOSSIER  Exporte
 *   PRUEFMANIFEST               Artefakt eines Prüfungs-Snapshots
 *   SHOP_ROHSEITE, SHOP_SPERRSEITE, SHOP_TAGESDIGEST  Rohdaten des Shop-Feeds
 *   SHOP_BELEG                  Beleg einer Shop-Rechnung
 */
export const ABHOLUNG_KLASSEN = [
  'RECHNUNG_AUSGANG',
  'RECHNUNG_STORNO',
  'ANGEBOT',
  'FAHRTABRECHNUNG',
  'E_RECHNUNG_XML',
  'XRECHNUNG',
  'EXPORT_DATEV',
  'EXPORT_GOBD',
  'PRUEFDOSSIER',
  'PRUEFMANIFEST',
  'SHOP_ROHSEITE',
  'SHOP_SPERRSEITE',
  'SHOP_TAGESDIGEST',
  'SHOP_BELEG',
] as const;

export const AbholungKlasseSchema = z.enum(ABHOLUNG_KLASSEN);

export const AbholungQuerySchema = z
  .object({
    limit: z
      .string()
      .regex(/^(?:[1-9]|[1-9]\d|100)$/)
      .optional(),
  })
  .strict();

const BezugSchema = z
  .object({
    art: z.enum([
      'EXPORT',
      'BELEG',
      'FAHRTABRECHNUNG',
      'EINGANG',
      'FRAGE',
      'SHOP_EREIGNIS',
      'PRUEFUNG',
    ]),
    id: UuidSchema,
  })
  .strict();

export const AbholungEintragSchema = z.discriminatedUnion('art', [
  z
    .object({
      id: UuidSchema,
      art: z.literal('DATEI'),
      mandantId: UuidSchema,
      erzeugtAm: ZeitpunktSchema,
      quelle: z.enum(ABHOLUNG_QUELLEN),
      klasse: AbholungKlasseSchema,
      dateiname: gespeichert(255).min(1),
      mime: MimeSchema,
      bytes: z.number().int().min(0),
      sha256: Sha256HexSchema,
      bezug: BezugSchema,
    })
    .strict(),
  z
    .object({
      id: UuidSchema,
      art: z.literal('NACHRICHT'),
      mandantId: UuidSchema,
      erzeugtAm: ZeitpunktSchema,
      /** Empfänger: Mandantin im Portal oder die betreuende Stelle. */
      an: z.enum(['MANDANT', 'KANZLEI']),
      /** Bestehender Thread des Portal-Postfachs oder `null` (Konsole legt an). */
      threadId: UuidSchema.nullable(),
      betreff: gespeichert(200).min(1),
      text: gespeichert(10_000).min(1),
      bezug: BezugSchema,
    })
    .strict(),
]);

export const AbholungAntwortSchema = z
  .object({ eintraege: z.array(AbholungEintragSchema).max(100) })
  .strict();

export const AbholungPfadSchema = z.object({ abholungId: UuidSchema }).strict();

/** Kopf der Datei-Antwort von `abholungDateiLesen`: der allgemeine Kopf und die Klasse. */
export const AbholungDateiKopfSchema = DateiKopfSchema.extend({
  klasse: AbholungKlasseSchema,
}).strict();

/**
 * Bestätigung: bei Dateien die Referenz der Konsole und die Klasse, unter der
 * sie abgelegt hat (muss gleich der Klasse der Abholung sein, wie der SHA-256).
 */
export const AbholungBestaetigenBodySchema = z.discriminatedUnion('art', [
  z
    .object({
      art: z.literal('DATEI'),
      dokument: DokumentReferenzSchema,
      klasse: AbholungKlasseSchema,
    })
    .strict(),
  z.object({ art: z.literal('NACHRICHT'), threadId: UuidSchema, nachrichtId: UuidSchema }).strict(),
]);

export const AbholungBestaetigenAntwortSchema = z
  .object({ id: UuidSchema, bestaetigtAm: ZeitpunktSchema })
  .strict();

/** Endgültige Abweisung einer Datei durch die Konsole (nur Systemakteur). */
export const AbholungAbweisenBodySchema = z
  .object({ grund: AbholungAbweisungsgrundSchema })
  .strict();

export const AbholungAbweisenAntwortSchema = z
  .object({ id: UuidSchema, abgewiesenAm: ZeitpunktSchema })
  .strict();

/** Abgewiesene Datei eines Mandanten (Kanzlei): was der erzeugende Vorgang sehen muss. */
export const AbholungAbweisungSchema = z
  .object({
    id: UuidSchema,
    quelle: z.enum(ABHOLUNG_QUELLEN),
    klasse: AbholungKlasseSchema,
    dateiname: gespeichert(255).min(1),
    bytes: z.number().int().min(0),
    sha256: Sha256HexSchema,
    bezug: BezugSchema,
    grund: AbholungAbweisungsgrundSchema,
    erzeugtAm: ZeitpunktSchema,
    abgewiesenAm: ZeitpunktSchema,
  })
  .strict();

export const AbholungAbweisungenAntwortSchema = z
  .object({ eintraege: z.array(AbholungAbweisungSchema).max(500) })
  .strict();
