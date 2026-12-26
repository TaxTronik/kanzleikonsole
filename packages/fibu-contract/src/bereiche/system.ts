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
//             Welche ihrer angenommenen Belege fibu wirklich hat, erfährt die
//             Konsole mit `belegeAbgleichen` (etwa nach einer Wiederherstellung).
//   Abholung  Dateien, die in fibu entstehen (Exporte, PDFs und XML von
//             Rechnungen, Fahrtabrechnungen, BillBee- und Shop-Belege), und
//             Nachrichten an das Portal-Postfach liegen in einer Abholtabelle.
//             Die Konsole holt ab, legt Dokument bzw. Nachricht an und
//             bestätigt mit der Referenz. Wiederholte Bestätigung mit derselben
//             Referenz ist idempotent.
//   Zeitstempel  (E13, FIBU-AUDIT-TRAIL-001) Die Konsole holt die Tagessiegel
//             ohne Zeitstempel, stempelt den Stempelwert jedes Siegels mit der
//             TSA aus ihren Einstellungen und liefert die TimeStampResp ab.
//             fibu prüft sie gegen den Stempelwert und speichert sie
//             unveränderlich; dieselbe Antwort erneut ist idempotent, eine
//             andere für ein schon gestempeltes Siegel ein Konflikt. fibu ruft
//             selbst keine TSA.
// =============================================================================

import { z } from 'zod';
import { einzeilig, gueltigerDateiname } from '../basis/zeichen';
import {
  DateiKopfSchema,
  DokumentReferenzSchema,
  gespeichert,
  IsoDatumSchema,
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
    /**
     * Titel oder Referenz, unter der die Kanzlei den Beleg führt; `belegeLesen` nennt und
     * durchsucht sie (`logicalReference`). Die erste Angabe bleibt. Ein Beleg ohne
     * Bezeichnung bekommt sie, wenn die Konsole dieselbe Version noch einmal einreicht.
     */
    bezeichnung: einzeilig(1, 200).optional(),
    /** Wer die Datei in der Konsole hochgeladen hat. */
    vonArt: z.enum(['KANZLEI', 'MANDANT']),
    vonId: UuidSchema,
  })
  .strict();

/** Warum ein erkannter Kontoauszug nicht übernommen wird (FIBU-BANK-001). */
export const AUSZUG_ABWEISUNGEN = [
  /** Größer, als der taxone-Kern liest. */
  'ZU_GROSS',
  /** Mehr Buchungen, als der taxone-Kern auf einmal liest. */
  'ZU_VIELE_BUCHUNGEN',
  /** CAMT-Datei, die kaputt, abgeschnitten oder unzulässig aufgebaut ist. */
  'UNLESBAR',
  /** Umsatzliste mit unbekanntem Aufbau. */
  'FORMAT_UNBEKANNT',
  /** Buchungen mehrerer Konten in einer Datei. */
  'MEHRERE_KONTEN',
] as const;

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
      /**
       * Übernommene Buchungen, die vielleicht schon ein anderer Auszug gebracht hat; dazu
       * fragt der Kontoabgleich. In `importiert` enthalten. Fehlt in Ergebnissen, die fibu
       * vor dem 23. Dezember 2026 gespeichert hat.
       */
      vermutlichDoppelt: z.number().int().min(0).optional(),
      /**
       * Als Kontoauszug erkannt, aber nicht übernommen (FP-A7-17): Es liegt an der Datei,
       * `hinweis` ist der Text für die Mandantin. Fehlt bei einem gelesenen Auszug.
       */
      abgewiesen: z.enum(AUSZUG_ABWEISUNGEN).optional(),
      hinweis: gespeichert(500).nullable(),
    })
    .strict(),
]);

/**
 * Versionen je Aufruf von `belegeAbgleichen`. Tausend Einträge brauchen rund 130 KB und
 * bleiben unter `MAX_BODY_BYTES`.
 */
export const BELEG_ABGLEICH_MAX = 1000;

/** Belege, die die Konsole als angenommen führt, mit der Prüfsumme ihrer Fassung. */
export const BelegeAbgleichenBodySchema = z
  .object({
    mandantId: UuidSchema,
    versionen: z
      .array(z.object({ versionId: UuidSchema, sha256: Sha256HexSchema }).strict())
      .min(1)
      .max(BELEG_ABGLEICH_MAX)
      .refine(
        (v) => new Set(v.map((e) => e.versionId.toLowerCase())).size === v.length,
        'Jede Version nur einmal',
      ),
  })
  .strict();

export const BelegeAbgleichenAntwortSchema = z
  .object({
    /**
     * Hat fibu für diesen Mandanten nicht. Das gilt auch für Versionen und Mandanten, die
     * jemand anderem gehören: Die Antwort verrät nicht, dass es sie gibt.
     */
    fehlend: z.array(UuidSchema).max(BELEG_ABGLEICH_MAX),
    /** Hat fibu, aber mit einer anderen Prüfsumme. */
    abweichend: z.array(UuidSchema).max(BELEG_ABGLEICH_MAX),
  })
  .strict();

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

/**
 * Offene Abholungen, älteste zuerst. `nach` (FP-A5-02) setzt hinter einem
 * Eintrag fort: die ID des letzten Eintrags der vorigen Seite. So hält ein
 * Eintrag, den die Konsole zurückstellt, die übrigen nicht auf. Eine Seite mit
 * weniger als `limit` Einträgen ist die letzte; der nächste Lauf beginnt wieder
 * vorn. Einträge ruhender und anonymisierter Mandanten fehlen in der Liste.
 */
export const AbholungQuerySchema = z
  .object({
    limit: z
      .string()
      .regex(/^(?:[1-9]|[1-9]\d|100)$/)
      .optional(),
    nach: UuidSchema.optional(),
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

// ---------------------------------------------------------- Zeitstempel (E13)

/**
 * Präfix des Stempelwerts eines Tagessiegels, Version 1 (gleich
 * `AUDIT_SEAL_TIMESTAMP_PREFIX` in `@fibu/domain`; ein Test des Dienstes prüft
 * das). Die Konsole stempelt die UTF-8-Bytes von Präfix und Siegel-Hash; der
 * Zeitstempel bindet SHA-256 davon.
 */
export const SIEGEL_STEMPELWERT_PRAEFIX = 'fibu:audit-seal-timestamp:v1:';

/** Stempelwert eines Siegels (Präfix und Siegel-Hash). */
export function siegelStempelwert(siegelHash: string): string {
  return `${SIEGEL_STEMPELWERT_PRAEFIX}${Sha256HexSchema.parse(siegelHash)}`;
}

/**
 * Größte TimeStampResp (DER), die fibu annimmt: 64 KiB. Eine Antwort mit
 * Zertifikatskette liegt im einstelligen KiB-Bereich; die Grenze lässt Raum für
 * längere Ketten und hält den Body unter `MAX_BODY_BYTES`.
 */
export const MAX_ZEITSTEMPEL_BYTES = 64 * 1024;

/** Base64 (Standardalphabet, mit Auffüllung) von höchstens `MAX_ZEITSTEMPEL_BYTES` Bytes. */
export const ZeitstempelAntwortSchema = z
  .string()
  .min(4)
  .max(Math.ceil(MAX_ZEITSTEMPEL_BYTES / 3) * 4)
  .regex(/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=|[A-Za-z0-9+/]{4})$/);

/**
 * Adresse des Zeitstempeldienstes, den die Konsole genutzt hat (nur Angabe,
 * fibu ruft sie nie auf): http oder https wie die Anbieterliste der Konsole,
 * ohne Zugangsdaten.
 */
export const ZeitstempelAnbieterSchema = z
  .string()
  .min(8)
  .max(500)
  .refine((wert) => {
    try {
      const url = new URL(wert);
      return (
        (url.protocol === 'https:' || url.protocol === 'http:') &&
        url.username === '' &&
        url.password === ''
      );
    } catch {
      return false;
    }
  }, 'http(s)-Adresse ohne Zugangsdaten erwartet');

/** Nummer eines Siegels in der Siegelkette des Mandanten (ab 1, lückenlos). */
export const SiegelNummerSchema = z.number().int().min(1).max(2_147_483_647);

export const SiegelOffenQuerySchema = z
  .object({
    limit: z
      .string()
      .regex(/^(?:[1-9]|[1-9]\d|100)$/)
      .optional(),
  })
  .strict();

export const OffenesSiegelSchema = z
  .object({
    mandantId: UuidSchema,
    siegelNummer: SiegelNummerSchema,
    /** Versiegelter Berliner Kalendertag. */
    tag: IsoDatumSchema,
    siegelHash: Sha256HexSchema,
    /** Zu stempelnde Zeichenfolge (`siegelStempelwert(siegelHash)`), UTF-8. */
    stempelwert: z.string().length(SIEGEL_STEMPELWERT_PRAEFIX.length + 64),
    versiegeltAm: ZeitpunktSchema,
  })
  .strict()
  .refine((e) => e.stempelwert === `${SIEGEL_STEMPELWERT_PRAEFIX}${e.siegelHash}`, {
    message: 'Stempelwert passt nicht zum Siegel-Hash',
    path: ['stempelwert'],
  });

/** Siegel ohne Zeitstempel des Tenants, älteste zuerst (höchstens 100 je Abruf). */
export const SiegelOffenAntwortSchema = z
  .object({ eintraege: z.array(OffenesSiegelSchema).max(100) })
  .strict();

/** Ablieferung der TSA-Antwort für ein Siegel (nur Systemakteur). */
export const ZeitstempelAbliefernBodySchema = z
  .object({
    mandantId: UuidSchema,
    siegelNummer: SiegelNummerSchema,
    anbieter: ZeitstempelAnbieterSchema,
    /** TimeStampResp (RFC 3161 §2.4.2) als DER in Base64, unverändert von der TSA. */
    antwort: ZeitstempelAntwortSchema,
  })
  .strict();

export const ZeitstempelAbliefernAntwortSchema = z
  .object({
    mandantId: UuidSchema,
    siegelNummer: SiegelNummerSchema,
    /** genTime des Zeitstempels (UTC). */
    zeitpunkt: ZeitpunktSchema,
    /** Seriennummer des Zeitstempels (hex). */
    seriennummer: z.string().regex(/^[0-9a-f]{1,64}$/),
    gespeichertAm: ZeitpunktSchema,
    /** `false`: dieselbe Antwort lag schon vor (Wiederholung). */
    neu: z.boolean(),
  })
  .strict();
