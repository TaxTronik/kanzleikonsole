// =============================================================================
// Übernahmepaket der Bestände (F7, FIBU-MIGRATION-001): die eine Beschreibung
// von `liste.json` und `quittung.json` für beide Werkzeuge.
//
// fibu schreibt die Liste (`@fibu/migration`, `gemeinsam/paket.ts`), die
// Operator-Funktion der Konsole liest sie, legt die Dateien ab und schreibt die
// Quittung (`apps/worker/src/fibu/uebernahme`), fibu liest die Quittung. Beide
// prüfen mit diesen Schemas; die Konsole bekommt sie mit dem Vertrag per
// Vendoring (`@taxtronik/fibu-contract/uebernahme`). Kein HTTP-Endpunkt: Das
// Paket trägt der Operator (fibu verbindet sich nie zur Konsole).
//
// Formen und Grenzen, keine Fachregel. Bedingungen der Koordination vom
// 17.12.2026 (Reys Bestätigung steht aus):
//   - IDs nur als gültige UUID im Format der Konsole (Kleinbuchstaben, nicht
//     die Null-UUID); eine andere Kennung wird abgewiesen, nie umgeformt.
//   - Die Quittung nennt den SHA-256 von `liste.json` und je Eintrag Version,
//     Dokument, Versionsnummer und SHA-256, auch bei Abweisungen.
//   - `idHerkunft` je Eintrag und `idNamespace` der Liste (Entscheidung A).
// Den SHA-256 der Liste (kanonisches JSON) rechnet nur fibu nach.
// =============================================================================

import { z } from 'zod';

export const LISTE_FORMAT = 'fibu-uebernahme-liste/1';
export const QUITTUNG_FORMAT = 'konsole-uebernahme-quittung/1';

/** Art einer Datei der Übernahme (wie `fibu_uebernahme_art`). */
export const UEBERNAHME_ARTEN = [
  'BELEG',
  'IMPORT_ROHDATEN',
  'EXPORT',
  'PRUEFMANIFEST',
  'ALTKETTE',
  'TAXONE_EINGANG',
] as const;
/** Quellsystem eines Bestands (wie `fibu_uebernahme_quelle`). */
export const UEBERNAHME_QUELLEN = ['FIBU_637A6FD', 'TAXONE_STANDALONE'] as const;
/** Dokumentklasse der Konsole (GoBD-Stufe) für die Ablage. */
export const UEBERNAHME_KLASSEN = ['GOBD_INVOICE', 'GOBD_CONTRACT', 'GOBD_TAX'] as const;
/** Zweck der Bindung `fibu_document_reference` (Bezug BELEG). */
export const UEBERNAHME_ZWECKE = ['FIBU_BELEG', 'TAXONE_EINGANG'] as const;
/**
 * Herkunft der IDs: `QUELLSYSTEM` – aus dem Quellsystem übernommen (Belege der
 * GbR mit den UUIDs des alten fibu); `UUIDV5` – von fibu im Namensraum
 * `idNamespace` der Liste abgeleitet.
 */
export const ID_HERKUENFTE = ['QUELLSYSTEM', 'UUIDV5'] as const;
/**
 * Gründe, aus denen die Konsole eine Datei nicht ablegt. Eine anders belegte
 * ID ist kein Grund: Dann bricht die Konsole vor dem ersten Schreiben ab.
 */
export const ABWEISUNGSGRUENDE = [
  'SCHADSOFTWARE',
  'SCAN_FEHLER',
  'ZU_GROSS',
  'HASH_ABWEICHUNG',
  'DATEI_FEHLT',
] as const;

const UUID_FORM = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const NIL_UUID = '00000000-0000-0000-0000-000000000000';

/** UUID im Format der Konsole: Kleinbuchstaben, 8-4-4-4-12, nicht die Null-UUID. */
export const UebernahmeUuidSchema = z
  .string()
  .regex(UUID_FORM, 'keine UUID im Format der Konsole')
  .refine((wert) => wert !== NIL_UUID, 'Null-UUID');

const Sha256Schema = z.string().regex(/^[0-9a-f]{64}$/);
/** Zeitpunkt in UTC wie `Date.prototype.toISOString()`. */
const ZeitpunktSchema = z.iso.datetime();
const text = (min: number, max: number) => z.string().min(min).max(max);

/** Eine Datei der Übernahme (Zeile der Dateiliste in fibu). */
export const ListenEintragSchema = z
  .object({
    /** Version, unter der fibu die Datei führt; die Konsole legt sie mit dieser ID an. */
    id: UebernahmeUuidSchema,
    dokumentId: UebernahmeUuidSchema,
    versionNr: z.number().int().min(1).max(1000),
    art: z.enum(UEBERNAHME_ARTEN),
    quelle: z.enum(UEBERNAHME_QUELLEN),
    bezugId: UebernahmeUuidSchema.nullable(),
    titel: text(1, 500),
    dateiname: text(1, 255),
    mime: z.string().regex(/^[a-z0-9][a-z0-9!#$&^_.+-]*\/[a-z0-9][a-z0-9!#$&^_.+-]*$/),
    klasse: z.enum(UEBERNAHME_KLASSEN),
    zweck: z.enum(UEBERNAHME_ZWECKE),
    /** Mindestfrist; die Konsole legt nie kürzer ab. */
    fristBis: ZeitpunktSchema,
    sha256: Sha256Schema,
    groesse: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
    /** Im Quellsystem entfernt: die Konsole blendet das Dokument nach der Ablage aus. */
    entferntAm: ZeitpunktSchema.nullable(),
    /** Fundstelle im Quellsystem, nur zur Nachvollziehbarkeit. */
    herkunft: text(1, 1000),
  })
  .strict()
  .refine((e) => (e.zweck === 'TAXONE_EINGANG') === (e.art === 'TAXONE_EINGANG'), {
    message: 'Zweck TAXONE_EINGANG genau für die Art TAXONE_EINGANG',
  });

/** Eintrag des Pakets: Eintrag der Liste mit der Herkunft seiner IDs. */
export const PaketEintragSchema = z.intersection(
  ListenEintragSchema,
  z.object({ idHerkunft: z.enum(ID_HERKUENFTE) }),
);

/** Nachricht für das Postfach der Konsole (taxone-Fragen; fibu hält nur die Referenz). */
export const PaketNachrichtSchema = z
  .object({
    threadId: UebernahmeUuidSchema,
    art: z.enum(['FRAGE', 'ANTWORT', 'RUECKNAHME']),
    /** Nachricht der Antwort (`answer_message_id` in fibu); sonst `null`. */
    messageId: UebernahmeUuidSchema.nullable(),
    betreff: text(0, 500).nullable(),
    thema: z.enum(['DOCUMENTS', 'GENERAL']).nullable(),
    text: text(0, 100_000),
    am: ZeitpunktSchema,
    /** Kontaktperson (Frage, Rücknahme) bzw. Kanzleiperson (Antwort). */
    vonId: UebernahmeUuidSchema,
  })
  .strict();

const eindeutig = <T>(werte: readonly T[]) => new Set(werte).size === werte.length;

/** `liste.json` (Format `fibu-uebernahme-liste/1`). */
export const UebernahmeListeSchema = z
  .object({
    format: z.literal(LISTE_FORMAT),
    erstellt: ZeitpunktSchema,
    modus: z.enum(['probelauf', 'echt']),
    quelle: z.enum(UEBERNAHME_QUELLEN),
    tenantId: UebernahmeUuidSchema,
    clientId: UebernahmeUuidSchema,
    ausfuehrend: z.object({ staffId: UebernahmeUuidSchema, name: text(1, 200) }).strict(),
    /** Protokoll des Laufs, der die Liste geschrieben hat. */
    protokollSha256: Sha256Schema,
    /** Eintrag der Prüfkette des Laufs (nur echter Lauf mit Änderung). */
    anker: z
      .object({ pos: z.number().int().min(1), hash: Sha256Schema })
      .strict()
      .nullable(),
    /** Namensraum der abgeleiteten IDs dieses Bestands (UUIDv5 je Quelle und Bestand). */
    idNamespace: UebernahmeUuidSchema,
    dateien: z.array(PaketEintragSchema),
    nachrichten: z.array(PaketNachrichtSchema).optional(),
    /** SHA-256 über das kanonische JSON aller übrigen Felder (rechnet fibu nach). */
    sha256: Sha256Schema,
  })
  .strict()
  .refine((l) => eindeutig(l.dateien.map((d) => d.id)), { message: 'doppelte IDs' })
  .refine((l) => eindeutig(l.dateien.map((d) => `${d.dokumentId}:${d.versionNr}`)), {
    message: 'doppelte Versionsnummern',
  });

/** Abgelegter Eintrag der Quittung. */
export const QuittungAbgelegtSchema = z
  .object({
    id: UebernahmeUuidSchema,
    dokumentId: UebernahmeUuidSchema,
    versionNr: z.number().int().min(1).max(1000),
    sha256: Sha256Schema,
    /** Bindung `fibu_document_reference`; `null`, wenn das Dokument ausgeblendet ist. */
    referenzId: UebernahmeUuidSchema.nullable(),
    ausgeblendet: z.boolean(),
  })
  .strict()
  .refine((e) => (e.referenzId === null) === e.ausgeblendet, {
    message: 'ausgeblendet genau dann ohne Bindung',
  });

/** Abgewiesener Eintrag: Version, Dokument und SHA-256 wie in der Liste, dazu der Grund. */
export const QuittungAbgewiesenSchema = z
  .object({
    id: UebernahmeUuidSchema,
    dokumentId: UebernahmeUuidSchema,
    versionNr: z.number().int().min(1).max(1000),
    sha256: Sha256Schema,
    grund: z.enum(ABWEISUNGSGRUENDE),
  })
  .strict();

/** `quittung.json` (Format `konsole-uebernahme-quittung/1`). */
export const UebernahmeQuittungSchema = z
  .object({
    format: z.literal(QUITTUNG_FORMAT),
    /** SHA-256 von `liste.json` (Feld `sha256` der Liste). */
    listeSha256: Sha256Schema,
    tenantId: UebernahmeUuidSchema,
    clientId: UebernahmeUuidSchema,
    erstellt: ZeitpunktSchema,
    /** Person der Konsole, die abgelegt hat. */
    ausfuehrend: UebernahmeUuidSchema,
    abgelegt: z.array(QuittungAbgelegtSchema),
    abgewiesen: z.array(QuittungAbgewiesenSchema),
  })
  .strict();

export type UebernahmeArt = (typeof UEBERNAHME_ARTEN)[number];
export type UebernahmeQuelle = (typeof UEBERNAHME_QUELLEN)[number];
export type UebernahmeKlasse = (typeof UEBERNAHME_KLASSEN)[number];
export type UebernahmeZweck = (typeof UEBERNAHME_ZWECKE)[number];
export type IdHerkunft = (typeof ID_HERKUENFTE)[number];
export type Abweisungsgrund = (typeof ABWEISUNGSGRUENDE)[number];
export type ListenEintrag = Readonly<z.infer<typeof ListenEintragSchema>>;
export type PaketEintrag = Readonly<z.infer<typeof PaketEintragSchema>>;
export type PaketNachricht = Readonly<z.infer<typeof PaketNachrichtSchema>>;
export type UebernahmeListe = z.infer<typeof UebernahmeListeSchema>;
export type QuittungAbgelegt = Readonly<z.infer<typeof QuittungAbgelegtSchema>>;
export type QuittungAbgewiesen = Readonly<z.infer<typeof QuittungAbgewiesenSchema>>;
export type UebernahmeQuittung = z.infer<typeof UebernahmeQuittungSchema>;
