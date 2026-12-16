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
  CodeSchema,
  DezimalSchema,
  DokumentReferenzSchema,
  einzeilig,
  freitext,
  gespeichert,
  IsoDatumSchema,
  JahrSchema,
  PersonVerweisSchema,
  UuidSchema,
  ZeitpunktSchema,
} from './gemeinsam';

const version = z.number().int().positive();
const STAPEL_STATUS = ['DRAFT', 'REVIEW', 'POSTED'] as const;

// ------------------------------------------------------------------ Eingaben

export const StapelAnlegenBodySchema = z
  .object({
    businessUnitId: UuidSchema,
    fiscalYear: JahrSchema,
    label: einzeilig(3, 160),
    periodFrom: IsoDatumSchema,
    periodTo: IsoDatumSchema,
    autoPopulate: z.boolean().default(true),
  })
  .strict();

export const StapelAnlegenAntwortSchema = z
  .object({ batchId: UuidSchema, assignedWorkItems: z.number().int().min(0) })
  .strict();

/** Bedingte Änderung eines Stapels (optimistische Sperre). */
export const StapelVersionBodySchema = z.object({ expectedVersion: version.optional() }).strict();

export const StapelBefuellenAntwortSchema = z
  .object({ version, assignedWorkItems: z.number().int().min(0) })
  .strict();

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
      .max(100),
    /** Dokumente der Konsole, die fibu schon als Beleg kennt (`POST /v1/system/belege`). */
    documentIds: z.array(UuidSchema).max(25).default([]),
    invoiceFields: rechnungsfelder,
  })
  .strict();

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
    description: freitext(3, 500),
    lines: z
      .array(
        z
          .object({
            accountCode: CodeSchema,
            description: freitext(0, 500).optional(),
            debit: BetragEingabeSchema.optional(),
            credit: BetragEingabeSchema.optional(),
            taxCode: CodeSchema.optional(),
            shareholderId: UuidSchema.optional(),
            assetId: UuidSchema.optional(),
          })
          .strict(),
      )
      .min(2)
      .max(100),
    invoiceFields: rechnungsfelder,
    sourceRecordIds: z.array(UuidSchema).max(50).default([]),
    depreciationLineIds: z.array(UuidSchema).max(100).default([]),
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
  })
  .strict();

export const StapelZustandAntwortSchema = z
  .object({ batchId: UuidSchema, status: z.enum(STAPEL_STATUS), version })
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
  .object({ status: z.enum(STAPEL_STATUS).optional(), businessUnitId: UuidSchema.optional() })
  .strict();

const StapelZeileFelder = {
  id: UuidSchema,
  label: gespeichert(160),
  status: z.enum(STAPEL_STATUS),
  version,
  businessUnitName: gespeichert(160),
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

export const StapelListeAntwortSchema = z
  .object({ batches: z.array(z.object(StapelZeileFelder).strict()).max(5000) })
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
    invoiceFields: z.record(z.string().max(80), gespeichert(500)),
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
    reversedById: UuidSchema.nullable(),
    correctionOfId: UuidSchema.nullable(),
    systemTransit: z.boolean(),
    workItemId: UuidSchema.nullable(),
    lines: z.array(BuchungZeileSchema).max(200),
    components: z.array(BuchungKomponenteSchema).max(100),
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
        businessUnitId: UuidSchema,
        fiscalYearId: UuidSchema.nullable(),
        fiscalYearLocked: z.boolean(),
        reviewedAt: ZeitpunktSchema.nullable(),
      })
      .strict(),
    entries: z.array(BuchungSichtSchema).max(5000),
    workItems: z.array(ArbeitspostenSchema).max(5000),
    documents: z.array(ZuordenbarerBelegSchema).max(5000),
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

export const BuchungskatalogQuerySchema = z.object({ jahr: z.string().regex(/^\d{4}$/) }).strict();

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

export const KontenAntwortSchema = z
  .object({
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
      .max(20000),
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

export const KontoblattQuerySchema = z.object({ wirtschaftsjahrId: UuidSchema }).strict();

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
    totalDebit: DezimalSchema,
    totalCredit: DezimalSchema,
    balance: DezimalSchema,
  })
  .strict();

/** Belege, die fibu kennt (Referenzen); Titel und Ablage zeigt die Konsole. */
export const BelegeAntwortSchema = z
  .object({
    documents: z
      .array(
        z
          .object({
            beleg: DokumentReferenzSchema,
            documentType: gespeichert(40),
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

export const AnlagenAntwortSchema = z
  .object({
    assets: z
      .array(
        z
          .object({
            id: UuidSchema,
            inventoryNumber: gespeichert(80),
            name: gespeichert(200),
            businessUnitName: gespeichert(160),
            method: gespeichert(40),
            acquisitionDate: IsoDatumSchema,
            serviceStartDate: IsoDatumSchema,
            acquisitionCost: DezimalSchema,
            usefulLifeMonths: z.number().int().min(0),
            eligibilityReviewRequired: z.boolean(),
            disposedAt: IsoDatumSchema.nullable(),
            depreciationTotal: DezimalSchema,
            bookedDepreciation: DezimalSchema,
            openDepreciationLines: z.number().int().min(0),
            bookValue: DezimalSchema,
          })
          .strict(),
      )
      .max(20000),
  })
  .strict();
