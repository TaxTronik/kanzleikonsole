// =============================================================================
// Buchen: Stapel, Buchungen, Festschreiben, Storno und Lesepfade des Journals
// Fachkatalog: FIBU-POST-FOUREYES-001, FIBU-POST-BALANCE-001,
// FIBU-POST-IMMUTABLE-001, FIBU-PERIOD-LOCK-001, FIBU-JOURNAL-NUMBER-001
// (ungeprüfte Entwürfe)
//
// Eingaben aus `apps/web/src/server/fibu/schemas.ts`, Antworten aus den
// Actions und `server/fibu/queries/*` (feat/fibu-modul, 76ca3380). Geändert an
// der Grenze (ADR 0001 §3.1, §3.4): Personen erscheinen als `PersonVerweis`
// statt als Name aus der Personaltabelle, Dokumente als Referenz ohne Titel.
// `batchId`, `entryId` und `snapshotId` stehen im Pfad statt im Body.
// =============================================================================

import { z } from 'zod';
import {
  BetragEingabeSchema,
  BUCHUNG_HOECHSTZAHL_KOMPONENTEN,
  BUCHUNG_HOECHSTZAHL_ZEILEN,
  CodeSchema,
  DezimalSchema,
  DokumentReferenzSchema,
  einzeilig,
  freitext,
  gespeichert,
  IsoDatumSchema,
  JahrSchema,
  JahrTextSchema,
  PersonVerweisSchema,
  SEITENUMFANG,
  SeiteSchema,
  UuidSchema,
  ZeitpunktSchema,
} from './gemeinsam';

const version = z.number().int().positive();
const STAPEL_STATUS = ['DRAFT', 'REVIEW', 'POSTED'] as const;
/** Status eines Stapels und damit seiner Buchungen. */
export const StapelStatusSchema = z.enum(STAPEL_STATUS);

// ------------------------------------------------------------------ Eingaben

export const StapelAnlegenBodySchema = z
  .object({
    businessUnitId: UuidSchema,
    fiscalYear: JahrSchema,
    label: einzeilig(3, 160),
    periodFrom: IsoDatumSchema,
    periodTo: IsoDatumSchema,
    autoPopulate: z.boolean().default(true),
    /**
     * Umsätze ohne Betrieb übernehmen, obwohl der Mandant mehrere aktive
     * Betriebe hat (FIBU-UNIT-001). Ohne Angabe bleiben sie frei und werden
     * in der Antwort gezählt.
     */
    includeUnassigned: z.boolean().optional(),
  })
  .strict();

/** Umfang einer Befüllung; was nicht übernommen wurde, steht dabei. */
const BefuellungFelder = {
  assignedWorkItems: z.number().int().min(0),
  /** Umsätze des Zeitraums ohne Betrieb, nicht übernommen (mehrere Betriebe). */
  skippedUnassigned: z.number().int().min(0).optional(),
  /** Umsätze über der Höchstzahl je Stapel, nicht übernommen. */
  remaining: z.number().int().min(0).optional(),
  /**
   * Geldtransits, deren anderes Bein schon festgeschrieben ist: Das offene Bein
   * bucht die Kanzlei von Hand gegen das Transitkonto.
   */
  transfersWithPostedLeg: z.number().int().min(0).optional(),
};

export const StapelAnlegenAntwortSchema = z
  .object({ batchId: UuidSchema, ...BefuellungFelder })
  .strict();

/** Bedingte Änderung eines Stapels (optimistische Sperre). */
export const StapelVersionBodySchema = z.object({ expectedVersion: version.optional() }).strict();

/** Erneutes Befüllen; `includeUnassigned` wie beim Anlegen. */
export const StapelBefuellenBodySchema = z
  .object({ expectedVersion: version.optional(), includeUnassigned: z.boolean().optional() })
  .strict();

export const StapelBefuellenAntwortSchema = z.object({ version, ...BefuellungFelder }).strict();

const rechnungsfelder = z
  .record(z.string().max(80), z.string().trim().max(500))
  .refine((r) => Object.keys(r).length <= 50, 'Höchstens 50 Rechnungsangaben')
  .default({});

export const VorgangsbuchungBodySchema = z
  .object({
    entryId: UuidSchema.optional(),
    expectedVersion: version.optional(),
    workItemId: UuidSchema,
    postingDate: IsoDatumSchema,
    documentDate: IsoDatumSchema.optional(),
    serviceDate: IsoDatumSchema.optional(),
    reference: einzeilig(1, 100),
    description: freitext(3, 500),
    mode: z.enum(['GUIDED', 'CLASSIC']),
    components: z
      .array(
        z
          .object({
            accountCode: CodeSchema,
            side: z.enum(['DEBIT', 'CREDIT']).optional(),
            grossAmount: BetragEingabeSchema,
            netAmount: BetragEingabeSchema.optional(),
            taxAmount: BetragEingabeSchema.optional(),
            taxRate: BetragEingabeSchema.optional(),
            taxKeyCode: CodeSchema.optional(),
            taxRuleCode: CodeSchema.optional(),
            purposeCode: CodeSchema.optional(),
            description: freitext(0, 500).optional(),
            shareholderId: UuidSchema.optional(),
            assetId: UuidSchema.optional(),
          })
          .strict(),
      )
      .min(1)
      .max(BUCHUNG_HOECHSTZAHL_KOMPONENTEN),
    /** Dokumente der Konsole, die fibu schon als Beleg kennt (`POST /v1/system/belege`). */
    documentIds: z.array(UuidSchema).max(25).default([]),
    invoiceFields: rechnungsfelder,
  })
  .strict();

/**
 * Hinweis zu einer Entwurfsbuchung. `POSTING_BLOCKED`: Mit diesen Angaben weist
 * das Festschreiben die Buchung ab (dieselbe Prüfung, schon beim Buchen).
 */
const SteuerHinweisSchema = z.object({ code: CodeSchema, message: gespeichert(500) }).strict();

export const VorgangsbuchungAntwortSchema = z
  .object({
    batchId: UuidSchema,
    entryId: UuidSchema,
    status: z.enum(STAPEL_STATUS),
    version,
    missingRequiredFields: z.array(gespeichert(80)).max(100),
    taxWarnings: z.array(SteuerHinweisSchema).max(100),
    taxPreview: z
      .array(
        z
          .object({
            ruleCode: CodeSchema,
            taxKeyCode: CodeSchema.nullable(),
            netAmount: DezimalSchema,
            taxAmount: DezimalSchema,
            grossAmount: DezimalSchema,
          })
          .strict(),
      )
      .max(100),
  })
  .strict();

const euerErfassung = z.discriminatedUnion('rule', [
  z.object({ rule: z.literal('REGULAR_CASH_DATE') }).strict(),
  z
    .object({
      rule: z.literal('TEN_DAY_EXCEPTION'),
      recognizedOn: IsoDatumSchema.optional(),
      dueDate: IsoDatumSchema.optional(),
      vatAdvancePeriod: z
        .string()
        .regex(/^\d{4}-(?:0[1-9]|1[0-2]|Q[1-4])$/)
        .optional(),
      /**
       * Jahr, zu dem die Zahlung wirtschaftlich gehört. Pflicht, wenn Zahlung und
       * Fälligkeit im selben Kalenderjahr liegen, sonst 400 ZEITRAUM_UNGUELTIG;
       * mit `vatAdvancePeriod` gilt ohne Angabe das Jahr des Zeitraums.
       */
      economicYear: JahrSchema.optional(),
      recurringEvidence: freitext(3, 1000),
    })
    .strict(),
  z.object({ rule: z.literal('NON_CASH') }).strict(),
  z
    .object({
      rule: z.literal('NON_CASH_RECOGNIZED'),
      recognizedOn: IsoDatumSchema,
      nonCashKind: z.enum([
        'EXPENSE_CONTRIBUTION',
        'WITHDRAWAL_GOODS',
        'WITHDRAWAL_USE',
        'WITHDRAWAL_SERVICE',
      ]),
      valuationEvidence: freitext(5, 1000),
    })
    .strict(),
]);

export const ManuelleBuchungBodySchema = z
  .object({
    businessUnitId: UuidSchema,
    target: z.discriminatedUnion('kind', [
      z.object({ kind: z.literal('BATCH'), batchId: UuidSchema }).strict(),
      z.object({ kind: z.literal('PERIOD') }).strict(),
      z.object({ kind: z.literal('CUSTOM'), label: einzeilig(3, 160) }).strict(),
    ]),
    reference: einzeilig(1, 100),
    postingDate: IsoDatumSchema,
    documentDate: IsoDatumSchema.optional(),
    serviceDate: IsoDatumSchema.optional(),
    paymentDate: IsoDatumSchema.optional(),
    euerRecognition: euerErfassung.optional(),
    shareholderId: UuidSchema.optional(),
    correctionOfEntryId: UuidSchema.optional(),
    /**
     * Bestätigt eine weitere Neubuchung zum selben Original (sonst 400
     * `WEITERE_NEUBUCHUNG_BESTAETIGEN`), etwa beim Aufteilen auf zwei Buchungen.
     */
    confirmAdditionalCorrection: z.boolean().default(false),
    description: freitext(3, 500),
    lines: z
      .array(
        z
          .object({
            accountCode: CodeSchema,
            description: freitext(0, 500).optional(),
            debit: BetragEingabeSchema.optional(),
            credit: BetragEingabeSchema.optional(),
            /** Steuerschlüssel; die Regel folgt daraus. */
            taxCode: CodeSchema.optional(),
            /**
             * Steuerregel der Bemessungsgrundlage, wenn sie keinen Steuerschlüssel
             * hat (§ 13b UStG, innergemeinschaftlich, Ausfuhr, Ausland). Neben
             * `taxCode` muss sie zu dessen Regel passen.
             */
            taxRuleCode: CodeSchema.optional(),
            /** Satz des Bestimmungslands als Dezimalbruch (`0.20`); Pflicht bei OSS. */
            taxRate: BetragEingabeSchema.optional(),
            shareholderId: UuidSchema.optional(),
            assetId: UuidSchema.optional(),
          })
          .strict(),
      )
      .min(2)
      .max(100),
    invoiceFields: rechnungsfelder,
    /**
     * Belege wie bei der Vorgangsbuchung. An einer Neubuchung belegen sie die
     * Zahlung des Originals; ohne Angabe gilt dessen Beleg (FIBU-CASH-VAT-001).
     */
    documentIds: z.array(UuidSchema).max(25).default([]),
    sourceRecordIds: z.array(UuidSchema).max(50).default([]),
    /** Offene AfA-Zeilen (`anlageLesen`), je Monat eine: Platz für ein Jahr von 100 Anlagen. */
    depreciationLineIds: z.array(UuidSchema).max(1200).default([]),
  })
  .strict();

export const ManuelleBuchungAntwortSchema = z
  .object({
    batchId: UuidSchema,
    entryId: UuidSchema,
    status: z.enum(STAPEL_STATUS),
    version,
    /** Buchung an einen bestehenden Stapel angehängt (statt neuem Stapel). */
    appended: z.boolean(),
    /**
     * Hinweise wie bei der Vorgangsbuchung: `POSTING_BLOCKED`, Kursangaben und
     * Zeilen, aus denen kein Steuerfakt entsteht (Steuerkonto ohne Schlüssel,
     * Umsatz ohne Steuerregel). Letztere fehlen in Voranmeldung und
     * Jahreserklärung (FIBU-TAX-FACT-001).
     */
    taxWarnings: z.array(SteuerHinweisSchema).max(100).default([]),
    /** Fehlende oder ungültige Rechnungsangaben, wie bei der Vorgangsbuchung. */
    missingRequiredFields: z.array(gespeichert(80)).max(100).default([]),
  })
  .strict();

export const StapelZustandAntwortSchema = z
  .object({ batchId: UuidSchema, status: z.enum(STAPEL_STATUS), version })
  .strict();

/**
 * Herausnehmen einer offenen Arbeitsposition: Stand des bisherigen Stapels und
 * der neue, eigene Stapel der Position (`targetBatchId`).
 */
export const ArbeitspositionAuslagernAntwortSchema = z
  .object({
    batchId: UuidSchema,
    status: z.enum(STAPEL_STATUS),
    version,
    targetBatchId: UuidSchema,
  })
  .strict();

/** Festschreiben (FIBU-POST-FOUREYES-001, FIBU-POST-STEPUP-001). */
export const FestschreibenAntwortSchema = z
  .object({
    status: z.literal('POSTED'),
    version,
    /** Leitung hat ohne zweite Person festgeschrieben (im Prüfpfad vermerkt). */
    selfApproved: z.boolean(),
    taxFactCount: z.number().int().min(0),
    journalNumbers: z.number().int().min(0),
    /**
     * Geprüfte oder abgegebene Voranmeldungen, deren Zeitraum diese Buchungen
     * ändern; sie sind neu zu berechnen (FIBU-USTVA-001). Fehlt ohne Treffer.
     */
    outdatedReturns: z
      .array(
        z
          .object({
            snapshotId: UuidSchema,
            returnType: z.literal('VAT_ADVANCE'),
            period: z.string().regex(/^\d{4}-(?:Q[1-4]|0[1-9]|1[0-2])$/),
            revision: z.number().int().positive(),
            status: z.enum(['REVIEWED', 'SUBMITTED']),
          })
          .strict(),
      )
      .max(50)
      .optional(),
  })
  .strict();

/** Bewusstes Korrekturereignis vor dem Festschreiben (FIBU-PERIOD-LOCK-001). */
export const BerichtigungBodySchema = z
  .object({
    batchVersion: version,
    conflictKeys: z.array(z.string().max(40)).min(1).max(50),
    reason: freitext(20, 2000),
  })
  .strict();

export const BerichtigungAntwortSchema = z
  .object({
    batchId: UuidSchema,
    batchVersion: version,
    /** Position des Ereignisses im Prüfpfad von fibu. */
    acknowledgementEventId: z.string().regex(/^\d{1,19}$/),
  })
  .strict();

/** Storno einer festgeschriebenen Buchung (FIBU-POST-IMMUTABLE-001). */
export const StornoBodySchema = z
  .object({ reason: freitext(10, 500), postingDate: IsoDatumSchema.optional() })
  .strict();

export const StornoAntwortSchema = z
  .object({
    batchId: UuidSchema,
    reversalEntryId: UuidSchema,
    postingDate: IsoDatumSchema,
    status: z.enum(STAPEL_STATUS),
  })
  .strict();

// ---------------------------------------------------------------- Lesepfade

export const StapelListeQuerySchema = z
  .object({
    status: z.enum(STAPEL_STATUS).optional(),
    businessUnitId: UuidSchema.optional(),
    seite: SeiteSchema.optional(),
  })
  .strict();

const StapelZeileFelder = {
  id: UuidSchema,
  label: gespeichert(160),
  status: z.enum(STAPEL_STATUS),
  version,
  businessUnitId: UuidSchema,
  businessUnitName: gespeichert(160),
  /**
   * Automatischer Stapel seines Zeitraums. Je Betrieb und Zeitraum ist höchstens einer
   * offen; steht daneben ein festgeschriebener, ist der offene ein Nachtragsstapel.
   */
  autoPopulate: z.boolean(),
  fiscalYear: JahrSchema.nullable(),
  periodFrom: IsoDatumSchema.nullable(),
  periodTo: IsoDatumSchema.nullable(),
  requiresReview: z.boolean(),
  entryCount: z.number().int().min(0),
  openWorkItems: z.number().int().min(0),
  workItems: z.number().int().min(0),
  createdBy: PersonVerweisSchema.nullable(),
  submittedBy: PersonVerweisSchema.nullable(),
  postedBy: PersonVerweisSchema.nullable(),
  createdAt: ZeitpunktSchema,
  postedAt: ZeitpunktSchema.nullable(),
};

/**
 * Eingelesene Umsätze, die in keinem Stapel und in keiner Buchung stehen
 * (FIBU-SOURCE-IMPORT-001). Sie fehlen in Büchern und Meldungen, bis ein Stapel
 * sie übernimmt; nach dem Festschreiben eines Zeitraums ist das ein
 * Nachtragsstapel desselben Zeitraums.
 */
export const FreieUmsaetzeSchema = z
  .object({
    count: z.number().int().min(0),
    /** Davon ohne Geldkonto ihres Bankkontos: erst nach der Zuordnung buchbar. */
    withoutMoneyAccount: z.number().int().min(0),
    /** Davon ohne Betrieb, obwohl der Mandant mehrere aktive Betriebe hat. */
    withoutBusinessUnit: z.number().int().min(0),
    /** Je Kalendermonat des Buchungstags (`JJJJ-MM`), aufsteigend. */
    months: z
      .array(
        z
          .object({ month: z.string().regex(/^\d{4}-\d{2}$/), count: z.number().int().min(1) })
          .strict(),
      )
      .max(5000),
    /**
     * Nicht in `count`: Umsätze, die vielleicht schon in einem anderen Auszug
     * standen (FIBU-BANK-001, FP-A7-02). Gebucht werden sie erst, wenn die
     * Mandantin im Portal „zwei Zahlungen“ geantwortet hat. Fehlt ohne solche.
     */
    possibleDuplicates: z.number().int().min(1).optional(),
  })
  .strict();

export const StapelListeAntwortSchema = z
  .object({
    batches: z.array(z.object(StapelZeileFelder).strict()).max(5000),
    ...SEITENUMFANG,
    freeTransactions: FreieUmsaetzeSchema.optional(),
  })
  .strict();

const BuchungZeileSchema = z
  .object({
    id: UuidSchema,
    position: z.number().int().min(0),
    accountCode: CodeSchema,
    accountName: gespeichert(200),
    description: gespeichert(500).nullable(),
    debit: DezimalSchema,
    credit: DezimalSchema,
    taxCode: CodeSchema.nullable(),
    /** Gesellschafter einer Privatkonto-Zeile, Anlagegut einer Anlagekonto-Zeile. */
    shareholderId: UuidSchema.nullable(),
    assetId: UuidSchema.nullable(),
  })
  .strict();

const BuchungKomponenteSchema = z
  .object({
    position: z.number().int().min(0),
    accountCode: CodeSchema,
    side: z.enum(['DEBIT', 'CREDIT']),
    mode: gespeichert(20),
    grossAmount: DezimalSchema,
    netAmount: DezimalSchema,
    taxAmount: DezimalSchema,
    taxRuleCode: CodeSchema.nullable(),
    taxKeyCode: CodeSchema.nullable(),
    purposeCode: CodeSchema.nullable(),
    description: gespeichert(500).nullable(),
    /** Zuordnung der Primärzeile; beim erneuten Speichern wieder mitzugeben. */
    shareholderId: UuidSchema.nullable(),
    assetId: UuidSchema.nullable(),
    invoiceFields: z.record(z.string().max(80), gespeichert(500)),
    /**
     * Satz des Bestimmungslands als Dezimalbruch (`0.22`), nur bei OSS; er steht
     * nicht im Katalog und muss beim erneuten Speichern wieder mitgehen.
     */
    taxRate: DezimalSchema.nullable().optional(),
  })
  .strict();

const BuchungSichtSchema = z
  .object({
    id: UuidSchema,
    sequence: z.number().int().min(0),
    postingDate: IsoDatumSchema,
    documentDate: IsoDatumSchema,
    serviceDate: IsoDatumSchema.nullable(),
    paymentDate: IsoDatumSchema.nullable(),
    reference: gespeichert(100),
    description: gespeichert(500),
    euerRecognitionRule: gespeichert(40).nullable(),
    journalNumber: z.number().int().positive().nullable(),
    reversalOfId: UuidSchema.nullable(),
    /** Text des Originals bei einem Storno, ohne Kennzeichen und Grund (NP-30); sonst `null`. */
    reversalOfDescription: gespeichert(500).nullable(),
    reversedById: UuidSchema.nullable(),
    correctionOfId: UuidSchema.nullable(),
    systemTransit: z.boolean(),
    workItemId: UuidSchema.nullable(),
    lines: z.array(BuchungZeileSchema).max(BUCHUNG_HOECHSTZAHL_ZEILEN),
    components: z.array(BuchungKomponenteSchema).max(BUCHUNG_HOECHSTZAHL_KOMPONENTEN),
    documents: z.array(DokumentReferenzSchema).max(25),
  })
  .strict();

const QuellsatzSchema = z
  .object({
    id: UuidSchema,
    sourceSystem: gespeichert(40),
    sourceAccount: gespeichert(200),
    externalId: gespeichert(200),
    bookingDate: IsoDatumSchema,
    amount: DezimalSchema.nullable(),
    currency: gespeichert(3).nullable(),
    /** Gebuchter EUR-Betrag mit Vorzeichen (Zahlungseingang positiv) oder `null`. */
    bookingAmount: DezimalSchema.nullable(),
    bookingAmountIssue: gespeichert(500).nullable(),
    recordRole: gespeichert(40),
    text: gespeichert(2000),
    counterparty: gespeichert(200).nullable(),
  })
  .strict();

const ArbeitspostenSchema = z
  .object({
    id: UuidSchema,
    status: z.enum(['OPEN', 'BOOKED']),
    assignmentMode: gespeichert(40),
    entryId: UuidSchema.nullable(),
    source: QuellsatzSchema,
    documentMatches: z
      .array(
        z
          .object({
            dokumentId: UuidSchema,
            disposition: gespeichert(40),
            confidence: gespeichert(20),
            /**
             * Herkunft: `BOOKING` aus einer Buchung, `SETTLEMENT` aus dem Ausgleich
             * einer Rechnung im Kontoabgleich (FIBU-OPOS-001).
             */
            origin: z.enum(['BOOKING', 'SETTLEMENT']).optional(),
            /** Nummer und Leistungsdatum der ausgeglichenen Rechnung, soweit bekannt. */
            invoiceNumber: gespeichert(100).nullable().optional(),
            serviceDate: IsoDatumSchema.nullable().optional(),
            /** Rechnungsdatum; bei einer Eingangsrechnung auch der Lieferant, wie erfasst. */
            invoiceDate: IsoDatumSchema.nullable().optional(),
            supplierName: gespeichert(200).nullable().optional(),
          })
          .strict(),
      )
      .max(50),
  })
  .strict();

/** Beleg, den fibu kennt und der einer Buchung zugeordnet werden kann (Titel: Konsole). */
const ZuordenbarerBelegSchema = z
  .object({
    beleg: DokumentReferenzSchema,
    documentType: gespeichert(40),
    logicalReference: gespeichert(200).nullable(),
    allocations: z.number().int().min(0),
  })
  .strict();

export const StapelDetailAntwortSchema = z
  .object({
    batch: z
      .object({
        ...StapelZeileFelder,
        fiscalYearId: UuidSchema.nullable(),
        fiscalYearLocked: z.boolean(),
        reviewedAt: ZeitpunktSchema.nullable(),
      })
      .strict(),
    // Ohne Höchstzahl: Die Ansicht liefert den ganzen Stapel; eine Grenze machte
    // einen großen automatischen Stapel dauerhaft unlesbar (wie FP-A8-02).
    entries: z.array(BuchungSichtSchema),
    workItems: z.array(ArbeitspostenSchema),
    documents: z.array(ZuordenbarerBelegSchema).max(10000),
    /** Zuordenbare Belege insgesamt; ältere findet `belegeLesen` mit `suche`. */
    documentsTotal: z.number().int().min(0).optional(),
    documentsTruncated: z.boolean().optional(),
    /** Umsätze im Zeitraum des Stapels, die in keinem Stapel stehen. */
    freeTransactions: FreieUmsaetzeSchema.optional(),
    /** Vier-Augen-Regel für die anfragende Person (FIBU-POST-FOUREYES-001). */
    fourEyes: z
      .object({
        viewerCreated: z.boolean(),
        viewerSubmitted: z.boolean(),
        allowed: z.boolean(),
        selfApproval: z.boolean(),
        reason: gespeichert(500).nullable(),
      })
      .strict(),
    /** Konfliktschlüssel geprüfter oder abgegebener Erklärungen (FIBU-PERIOD-LOCK-001). */
    periodCorrectionCandidates: z.array(z.string().max(40)).max(50),
  })
  .strict();

export const BuchungskatalogQuerySchema = z.object({ jahr: JahrTextSchema }).strict();

export const BuchungskatalogAntwortSchema = z
  .object({
    year: JahrSchema,
    accounts: z
      .array(
        z
          .object({
            code: CodeSchema,
            name: gespeichert(200),
            kind: gespeichert(40),
            tags: z.array(gespeichert(80)).max(50),
          })
          .strict(),
      )
      .max(20000),
    taxRules: z
      .array(
        z
          .object({
            code: CodeSchema,
            label: gespeichert(200),
            effect: gespeichert(40),
            rate: DezimalSchema,
            requiredFields: z.array(gespeichert(80)).max(50),
          })
          .strict(),
      )
      .max(2000),
    taxKeys: z
      .array(
        z.object({ code: CodeSchema, label: gespeichert(200), taxRuleCode: CodeSchema }).strict(),
      )
      .max(2000),
    purposes: z
      .array(
        z
          .object({
            code: CodeSchema,
            label: gespeichert(200),
            defaultAccountCode: CodeSchema,
            defaultTaxRuleCode: CodeSchema.nullable(),
          })
          .strict(),
      )
      .max(2000),
  })
  .strict();

/** Ohne Angabe das Wirtschaftsjahr, in dem heute (Berlin) liegt. */
export const KontenQuerySchema = z.object({ wirtschaftsjahrId: UuidSchema.optional() }).strict();

/** Konten einer Kontenliste; darüber hinaus gibt es nur noch das Kontoblatt je Konto. */
export const KONTENLISTE_HOECHSTZAHL = 20_000;

export const KontenAntwortSchema = z
  .object({
    /**
     * Wirtschaftsjahr und Betrieb, für die `postedDebit` und `postedCredit`
     * gelten (wie das Kontoblatt); `null` ohne eingerichtetes Wirtschaftsjahr.
     */
    fiscalYear: z
      .object({
        id: UuidSchema,
        businessUnitId: UuidSchema,
        businessUnitName: gespeichert(160),
        year: JahrSchema,
        startsOn: IsoDatumSchema,
        endsOn: IsoDatumSchema,
      })
      .strict()
      .nullable()
      .optional(),
    accounts: z
      .array(
        z
          .object({
            code: CodeSchema,
            name: gespeichert(200),
            kind: gespeichert(40),
            tags: z.array(gespeichert(80)).max(50),
            validFromYear: JahrSchema,
            postedDebit: DezimalSchema,
            postedCredit: DezimalSchema,
          })
          .strict(),
      )
      .max(KONTENLISTE_HOECHSTZAHL),
    /** Konten des Jahres insgesamt und ob `accounts` nicht alle davon enthält. */
    total: SEITENUMFANG.total,
    truncated: SEITENUMFANG.truncated,
  })
  .strict();

/** Kontonummer als Pfadsegment: nur Buchstaben, Ziffern, `_` und `-` (kein `/`, `:` oder `.`). */
export const KontoblattPfadSchema = z
  .object({
    mandantId: UuidSchema,
    kontoCode: z
      .string()
      .min(1)
      .max(20)
      .regex(/^[A-Za-z0-9_-]+$/),
  })
  .strict();

/**
 * Ohne `seite` das ganze Kontoblatt; ist es für eine Antwort zu groß, die erste
 * Seite mit `truncated: true`. Mit `seite` je `pageSize` Zeilen.
 */
export const KontoblattQuerySchema = z
  .object({ wirtschaftsjahrId: UuidSchema, seite: SeiteSchema.optional() })
  .strict();

export const KontoblattAntwortSchema = z
  .object({
    accountCode: CodeSchema,
    accountName: gespeichert(200),
    fiscalYear: z
      .object({ year: JahrSchema, startsOn: IsoDatumSchema, endsOn: IsoDatumSchema })
      .strict(),
    lines: z
      .array(
        z
          .object({
            entryId: UuidSchema,
            batchId: UuidSchema,
            journalNumber: z.number().int().positive().nullable(),
            postingDate: IsoDatumSchema,
            reference: gespeichert(100),
            description: gespeichert(500),
            debit: DezimalSchema,
            credit: DezimalSchema,
            balance: DezimalSchema,
            taxCode: CodeSchema.nullable(),
            reversal: z.boolean(),
          })
          .strict(),
      )
      .max(100000),
    ...SEITENUMFANG,
    /** Saldo vor der ersten Zeile dieser Seite. */
    openingBalance: DezimalSchema.optional(),
    /** Summen und Saldo des ganzen Wirtschaftsjahres, nicht nur dieser Seite. */
    totalDebit: DezimalSchema,
    totalCredit: DezimalSchema,
    balance: DezimalSchema,
  })
  .strict();

/**
 * Belegsuche nach Eingangstag in Berlin und Teiltext, seitenweise. Der Text gilt der
 * Bezeichnung, dem Dateinamen der Einreichung und bei Dateien, die fibu ausgestellt hat, der
 * Nummer der Rechnung oder Abrechnung.
 */
export const BelegeQuerySchema = z
  .object({
    suche: z.string().trim().min(1).max(200).optional(),
    von: IsoDatumSchema.optional(),
    bis: IsoDatumSchema.optional(),
    seite: SeiteSchema.optional(),
  })
  .strict();

/**
 * Belege, die fibu kennt; die Dateien hat die Konsole. `beleg` nennt Dokument und jüngste
 * Fassung. Bei Dateien, die fibu ausgestellt hat, vergibt fibu beide: Die Fassung ist die ID
 * der Abholung, zugeordnet wird mit der Dokument-ID.
 */
export const BelegeAntwortSchema = z
  .object({
    ...SEITENUMFANG,
    documents: z
      .array(
        z
          .object({
            beleg: DokumentReferenzSchema,
            documentType: gespeichert(40),
            /** Bezeichnung aus der Einreichung bzw. „Rechnung RE-…“ bei ausgestellten Dateien. */
            logicalReference: gespeichert(200).nullable(),
            receivedAt: ZeitpunktSchema,
            allocations: z.number().int().min(0),
            postedAllocations: z.number().int().min(0),
            matches: z
              .array(
                z.object({ disposition: gespeichert(40), count: z.number().int().min(0) }).strict(),
              )
              .max(20),
          })
          .strict(),
      )
      .max(100000),
  })
  .strict();
