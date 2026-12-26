// =============================================================================
// Prüferzugang: Freigaben verwalten (Kanzlei) und lesen (Prüfer)
// Fachkatalog: FIBU-AUDITOR-ACCESS-001 (ungeprüfter Entwurf)
//
// Grenze (ADR 0001 §3.1): Die Prüferkonten (Anmeldung, erstes Passwort) liegen
// in der Konsole, die Freigaben in fibu. Beim Erteilen legt die Konsole das
// Konto an oder findet es und übergibt seine ID (`pruefer.id`, später `sub` der
// Bestätigung mit `knd PRUEFER`). fibu prüft bei jeder Prüferanfrage allein
// anhand seiner Freigabe: gehört sie `sub`, ist sie gültig, deckt sie Zeitraum,
// Betriebe, Jahre und Steuerbereiche. Eingaben aus
// `apps/web/src/server/fibu/auditor/schemas.ts` (76ca3380); E-Mail und
// Aktivstatus des Kontos stehen nur in der Konsole.
// =============================================================================

import { z } from 'zod';
import {
  BUCHUNG_HOECHSTZAHL_ZEILEN,
  DezimalSchema,
  DokumentReferenzSchema,
  einzeilig,
  freitext,
  gespeichert,
  IsoDatumSchema,
  JahrSchema,
  PersonVerweisSchema,
  Sha256HexSchema,
  UuidSchema,
  ZeitpunktSchema,
} from './gemeinsam';

/** Steuerbereiche einer Freigabe; gleich `AUDITOR_TAX_SCOPES` in `@fibu/domain` (Test). */
export const PRUEFER_STEUERBEREICHE = [
  'VAT_ANNUAL',
  'VAT_ADVANCE',
  'VAT_SPECIAL_PREPAYMENT',
  'OSS',
  'VOEC',
  'ZM',
  'EUER',
] as const;

export const FREIGABE_ZUSTAENDE = ['PENDING', 'ACTIVE', 'EXPIRED', 'REVOKED'] as const;

const begruendung = freitext(10, 2000);

export const FreigabeErteilenBodySchema = z
  .object({
    /** Prüferkonto der Konsole (`staff_user` mit Kontoart Prüfer). */
    pruefer: z.object({ id: UuidSchema, name: einzeilig(2, 160) }).strict(),
    scopeKind: z.enum(['PERIOD', 'FISCAL_YEARS']),
    periodFrom: IsoDatumSchema.optional(),
    periodTo: IsoDatumSchema.optional(),
    businessUnitIds: z.array(UuidSchema).max(50).default([]),
    fiscalYearIds: z.array(UuidSchema).max(100).default([]),
    taxScopes: z.array(z.enum(PRUEFER_STEUERBEREICHE)).min(1).max(PRUEFER_STEUERBEREICHE.length),
    includeInternalAuditCases: z.boolean().default(false),
    validFrom: IsoDatumSchema,
    validUntil: IsoDatumSchema,
    reason: begruendung,
  })
  .strict()
  .refine((input) => input.scopeKind !== 'PERIOD' || (input.periodFrom && input.periodTo), {
    message: 'Prüfungszeitraum von und bis angeben',
    path: ['periodFrom'],
  })
  .refine((input) => input.scopeKind !== 'PERIOD' || input.fiscalYearIds.length === 0, {
    message: 'Wirtschaftsjahre nur bei Umfang nach Wirtschaftsjahren',
    path: ['fiscalYearIds'],
  })
  .refine((input) => input.scopeKind !== 'FISCAL_YEARS' || input.businessUnitIds.length === 0, {
    message: 'Bei Wirtschaftsjahren ergeben sich die Betriebe aus den Jahren',
    path: ['businessUnitIds'],
  });

export const FreigabeErteilenAntwortSchema = z.object({ grantId: UuidSchema }).strict();

export const FreigabeWiderrufenBodySchema = z.object({ reason: begruendung }).strict();

export const FreigabeWiderrufenAntwortSchema = z
  .object({ grantId: UuidSchema, revokedAt: ZeitpunktSchema })
  .strict();

const FreigabeUmfangFelder = {
  scopeKind: z.enum(['PERIOD', 'FISCAL_YEARS']),
  periodFrom: IsoDatumSchema.nullable(),
  periodTo: IsoDatumSchema.nullable(),
  businessUnits: z.array(gespeichert(160)).max(50),
  fiscalYears: z.array(gespeichert(200)).max(100),
  taxScopes: z.array(z.enum(PRUEFER_STEUERBEREICHE)).max(PRUEFER_STEUERBEREICHE.length),
  validFrom: IsoDatumSchema,
  validUntil: IsoDatumSchema,
};

export const FreigabenAntwortSchema = z
  .object({
    grants: z
      .array(
        z
          .object({
            id: UuidSchema,
            pruefer: PersonVerweisSchema,
            ...FreigabeUmfangFelder,
            includeInternalAuditCases: z.boolean(),
            reason: gespeichert(2000),
            grantedBy: PersonVerweisSchema.nullable(),
            createdAt: ZeitpunktSchema,
            /** Berliner Kalendertag des Erteilens. */
            createdOn: IsoDatumSchema,
            revokedAt: ZeitpunktSchema.nullable(),
            /** Berliner Kalendertag des Widerrufs. */
            revokedOn: IsoDatumSchema.nullable(),
            revokedBy: PersonVerweisSchema.nullable(),
            revocationReason: gespeichert(2000).nullable(),
            state: z.enum(FREIGABE_ZUSTAENDE),
          })
          .strict(),
      )
      .max(1000),
  })
  .strict();

export const FreigabeAuswahlAntwortSchema = z
  .object({
    businessUnits: z.array(z.object({ id: UuidSchema, name: gespeichert(160) }).strict()).max(200),
    fiscalYears: z
      .array(
        z.object({ id: UuidSchema, year: JahrSchema, businessUnitName: gespeichert(160) }).strict(),
      )
      .max(2000),
  })
  .strict();

// ------------------------------------------------------- Lesepfade des Prüfers

export const PrueferFreigabePfadSchema = z.object({ freigabeId: UuidSchema }).strict();
export const PrueferKontoPfadSchema = z
  .object({ freigabeId: UuidSchema, kontoId: UuidSchema })
  .strict();
export const PrueferBelegPfadSchema = z
  .object({ freigabeId: UuidSchema, dokumentId: UuidSchema })
  .strict();
export const PrueferExportPfadSchema = z
  .object({ freigabeId: UuidSchema, exportId: UuidSchema })
  .strict();

/** Zeitraumfilter innerhalb der Freigabe (Berliner Kalendertage). */
export const PrueferZeitraumQuerySchema = z
  .object({ von: IsoDatumSchema.optional(), bis: IsoDatumSchema.optional() })
  .strict();

const seite = z
  .string()
  .regex(/^[1-9]\d{0,5}$/)
  .optional();

/** Zeitraumfilter mit Seite; ohne Angabe die erste, hinter der letzten die letzte. */
export const PrueferJournalQuerySchema = z
  .object({ von: IsoDatumSchema.optional(), bis: IsoDatumSchema.optional(), seite })
  .strict();

export const PrueferExporteQuerySchema = z.object({ seite }).strict();

const EigeneFreigabeSchema = z
  .object({
    id: UuidSchema,
    mandantId: UuidSchema,
    validFrom: IsoDatumSchema,
    validUntil: IsoDatumSchema,
    taxScopes: z.array(z.enum(PRUEFER_STEUERBEREICHE)).max(PRUEFER_STEUERBEREICHE.length),
  })
  .strict();

/** Eigene, nutzbare Freigaben des Prüfers; den Mandantennamen ergänzt die Konsole. */
export const EigeneFreigabenAntwortSchema = z
  .object({ grants: z.array(EigeneFreigabeSchema).max(1000) })
  .strict();

/** Die Freigabe der Bestätigung, z. B. für den Rahmen einer Prüferseite (FP-A9-14). */
export const EigeneFreigabeAntwortSchema = z.object({ grant: EigeneFreigabeSchema }).strict();

export const PrueferUebersichtAntwortSchema = z
  .object({
    grant: z.object({ id: UuidSchema, mandantId: UuidSchema, ...FreigabeUmfangFelder }).strict(),
    entries: z.number().int().min(0),
    documents: z.number().int().min(0),
    exports: z.number().int().min(0),
    firstPostingDate: IsoDatumSchema.nullable(),
    lastPostingDate: IsoDatumSchema.nullable(),
  })
  .strict();

const journalNummer = z.number().int().positive().nullable();

/** Zeilen im Umfang und Filter insgesamt, gezeigte Seite, Zahl der Seiten. */
const seitenangaben = {
  total: z.number().int().min(0),
  page: z.number().int().positive(),
  pages: z.number().int().min(0),
};

export const PrueferJournalAntwortSchema = z
  .object({
    ...seitenangaben,
    entries: z
      .array(
        z
          .object({
            id: UuidSchema,
            journalNumber: journalNummer,
            /** „Betrieb Jahr“ wie im Quellstand (Betriebsname bis 160 Zeichen). */
            fiscalYear: gespeichert(200).nullable(),
            postingDate: IsoDatumSchema,
            documentDate: IsoDatumSchema,
            reference: gespeichert(100),
            description: gespeichert(500),
            reversal: z.boolean(),
            correction: z.boolean(),
            lines: z
              .array(
                z
                  .object({
                    position: z.number().int().min(0),
                    accountCode: gespeichert(20),
                    accountName: gespeichert(200),
                    description: gespeichert(500).nullable(),
                    debit: DezimalSchema,
                    credit: DezimalSchema,
                    taxCode: gespeichert(20).nullable(),
                  })
                  .strict(),
              )
              .max(BUCHUNG_HOECHSTZAHL_ZEILEN),
          })
          .strict(),
      )
      .max(100),
  })
  .strict();

export const PrueferKontenAntwortSchema = z
  .object({
    accounts: z
      .array(
        z
          .object({
            id: UuidSchema,
            code: gespeichert(20),
            name: gespeichert(200),
            debit: DezimalSchema,
            credit: DezimalSchema,
            balance: DezimalSchema,
          })
          .strict(),
      )
      .max(20000),
  })
  .strict();

/**
 * Kontoblatt einer Seite. `totalDebit`, `totalCredit` und `balance` umfassen
 * alle Zeilen im Umfang und Filter; der laufende Saldo der Zeilen setzt den der
 * vorigen Seiten fort (FP-A3-08). Ein Konto ohne Buchung im Umfang ist 404 wie ein
 * unbekanntes; trifft nur der Filter keine Zeile, ist das Blatt leer.
 */
export const PrueferKontoblattAntwortSchema = z
  .object({
    code: gespeichert(20),
    name: gespeichert(200),
    ...seitenangaben,
    lines: z
      .array(
        z
          .object({
            entryId: UuidSchema,
            journalNumber: journalNummer,
            postingDate: IsoDatumSchema,
            reference: gespeichert(100),
            description: gespeichert(500),
            debit: DezimalSchema,
            credit: DezimalSchema,
            balance: DezimalSchema,
          })
          .strict(),
      )
      .max(2000),
    totalDebit: DezimalSchema,
    totalCredit: DezimalSchema,
    balance: DezimalSchema,
  })
  .strict();

/**
 * Woher der Betrag eines Belegs an einer Buchungszeile stammt, und warum er fehlt:
 *
 *   RECORDED            mit der Buchung erfasst; `taxAmount` ist die Steuer der Zeile
 *   LINE                einziger Beleg, Zeile ohne Steuerregel: `grossAmount` ist der
 *                       Betrag der Zeile, `taxAmount` bleibt `null` (nicht erfasst)
 *   MULTIPLE_DOCUMENTS  mehrere Belege an der Buchung (Sammelzahlung), Anteile nicht
 *                       erfasst; beide Beträge `null`
 *   UNDETERMINED        einziger Beleg, aber die Buchung enthält Umsatzsteuer ohne
 *                       Steuerregel: brutto oder netto ist offen; beide `null`
 */
export const BELEGBETRAG_STATUS = [
  'RECORDED',
  'LINE',
  'MULTIPLE_DOCUMENTS',
  'UNDETERMINED',
] as const;

const belegbetrag = {
  amountStatus: z.enum(BELEGBETRAG_STATUS),
  grossAmount: DezimalSchema.nullable(),
  taxAmount: DezimalSchema.nullable(),
};
export type Belegbetrag = z.input<z.ZodObject<typeof belegbetrag>>;

const PrueferBelegSchema = z
  .object({
    beleg: DokumentReferenzSchema,
    documentType: gespeichert(40),
    logicalReference: gespeichert(200).nullable(),
    // Ohne Höchstzahl: Ein Sammelbeleg steht an beliebig vielen Buchungen.
    allocations: z.array(
      z
        .object({
          reference: gespeichert(100),
          postingDate: IsoDatumSchema,
          position: z.number().int().min(0),
          ...belegbetrag,
          taxCode: gespeichert(20).nullable(),
        })
        .strict(),
    ),
  })
  .strict();

export const PrueferBelegeAntwortSchema = z
  .object({ ...seitenangaben, documents: z.array(PrueferBelegSchema).max(500) })
  .strict();

/** Ein Beleg im Umfang, z. B. vor dem Herunterladen in der Konsole (FP-A3-08). */
export const PrueferBelegAntwortSchema = z.object({ document: PrueferBelegSchema }).strict();

const PrueferExportSchema = z
  .object({
    id: UuidSchema,
    exportType: gespeichert(40),
    periodFrom: IsoDatumSchema.nullable(),
    periodTo: IsoDatumSchema.nullable(),
    completedAt: ZeitpunktSchema.nullable(),
    archiveSha256: Sha256HexSchema.nullable(),
    manifestHash: Sha256HexSchema.nullable(),
    dokument: DokumentReferenzSchema.nullable(),
  })
  .strict();

export const PrueferExporteAntwortSchema = z
  .object({ ...seitenangaben, exports: z.array(PrueferExportSchema).max(100) })
  .strict();

/** Ein abgeschlossener Export im Umfang, z. B. vor dem Herunterladen (FP-A3-08). */
export const PrueferExportAntwortSchema = z.object({ export: PrueferExportSchema }).strict();
