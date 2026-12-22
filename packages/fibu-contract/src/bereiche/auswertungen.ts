// =============================================================================
// Exporte, simulierte Betriebsprüfung, Jahresabschluss und Arbeitsliste
// Fachkatalog: FIBU-EXPORT-GOBD-001, FIBU-EXPORT-DATEV-001, FIBU-BP-SIM-001,
// FIBU-EUER-001 (ungeprüfte Entwürfe)
//
// Exporte entstehen im Worker von fibu und liegen danach in der Abholtabelle
// (ADR 0001 §3.4); die Konsole legt sie als Dokument an und bestätigt die
// Referenz. Eine Exportzeile nennt dann `dokument`.
// =============================================================================

import { z } from 'zod';
import { SnapshotZeileSchema } from './abgaben';
import { AbholungAbweisungsgrundSchema } from './system';
import {
  AUFTRAG_FEHLERCODES,
  DezimalSchema,
  DokumentReferenzSchema,
  gespeichert,
  IsoDatumSchema,
  PersonVerweisSchema,
  SEITENUMFANG,
  Sha256HexSchema,
  UuidSchema,
  ZeitpunktSchema,
} from './gemeinsam';

export const EXPORT_ARTEN = ['GOBD_Z3', 'DATEV_EXTF', 'AUDIT_DOSSIER'] as const;

export const ExportAnfordernBodySchema = z
  .object({
    exportType: z.enum(EXPORT_ARTEN),
    periodFrom: IsoDatumSchema,
    periodTo: IsoDatumSchema,
    businessUnitId: UuidSchema.optional(),
    snapshotId: UuidSchema.optional(),
  })
  .strict();

export const ExportAnfordernAntwortSchema = z.object({ exportJobId: UuidSchema }).strict();

const ExportZeileSchema = z
  .object({
    id: UuidSchema,
    exportType: z.enum(EXPORT_ARTEN),
    status: gespeichert(20),
    periodFrom: IsoDatumSchema.nullable(),
    periodTo: IsoDatumSchema.nullable(),
    businessUnitId: UuidSchema.nullable(),
    createdAt: ZeitpunktSchema,
    completedAt: ZeitpunktSchema.nullable(),
    createdBy: PersonVerweisSchema.nullable(),
    archiveSha256: Sha256HexSchema.nullable(),
    /** Dokument der Konsole nach bestätigter Abholung, sonst `null`. */
    dokument: DokumentReferenzSchema.nullable(),
    /** Endgültige Abweisung des Archivs durch die Konsole, sonst `null`. */
    abweisung: z
      .object({ grund: AbholungAbweisungsgrundSchema, abgewiesenAm: ZeitpunktSchema })
      .strict()
      .nullable(),
    /** Fehlercode eines gescheiterten Auftrags (E3; vorher Freitext `error`), sonst `null`. */
    fehlercode: z.enum(AUFTRAG_FEHLERCODES).nullable(),
  })
  .strict();

export const ExporteAntwortSchema = z
  .object({ exports: z.array(ExportZeileSchema).max(5000), ...SEITENUMFANG })
  .strict();

/** Simulierte Betriebsprüfung (FIBU-BP-SIM-001), Auftrag an den Worker. */
export const PruefungAnfordernBodySchema = z
  .object({
    auditMode: z.enum(['QUICK', 'FULL']),
    periodFrom: IsoDatumSchema,
    periodTo: IsoDatumSchema,
  })
  .strict();

export const PruefungAnfordernAntwortSchema = z
  .object({ triggerReference: z.string().min(1).max(100) })
  .strict();

export const PruefungenAntwortSchema = z
  .object({
    ...SEITENUMFANG,
    cases: z
      .array(
        z
          .object({
            id: UuidSchema,
            label: gespeichert(200),
            status: gespeichert(20),
            periodFrom: IsoDatumSchema,
            periodTo: IsoDatumSchema,
            mode: gespeichert(20).nullable(),
            createdAt: ZeitpunktSchema,
            snapshots: z.number().int().min(0),
            findings: z
              .array(
                z
                  .object({
                    id: UuidSchema,
                    testId: gespeichert(80),
                    title: gespeichert(300),
                    explanation: gespeichert(4000),
                    status: gespeichert(20),
                    ruleRisk: z.number().int().min(0),
                    reach: z.number().int().min(0),
                    potentialTaxAmount: DezimalSchema.nullable(),
                  })
                  .strict(),
              )
              .max(1000),
            potentialTaxTotal: DezimalSchema,
          })
          .strict(),
      )
      .max(1000),
  })
  .strict();

export const JahresabschlussAntwortSchema = z
  .object({
    /** Die neuesten Exporte; alle nennt `exporteLesen` seitenweise (FP-A9-09). */
    exports: z.array(ExportZeileSchema).max(5000),
    exportsTotal: z.number().int().min(0).optional(),
    /** `exports` enthält nicht alle Exporte. */
    exportsTruncated: z.boolean().optional(),
    euerSnapshots: z.array(SnapshotZeileSchema).max(2000),
    /** Ältere Revisionen, die in `euerSnapshots` fehlen; die jüngste je Betrieb und Jahr ist immer enthalten. */
    olderSnapshotsOmitted: z.number().int().positive().optional(),
    fiscalYearStatus: z
      .array(
        z
          .object({
            fiscalYearId: UuidSchema,
            openBatches: z.number().int().min(0),
            postedEntries: z.number().int().min(0),
          })
          .strict(),
      )
      .max(2000),
  })
  .strict();

/**
 * `POST /v1/arbeitsliste`: Mandanten der Person mit Zugriff, wie die Konsole
 * sie bestätigt (`accessibleClientsWhereFor`); über `req.b` gebunden.
 */
export const ArbeitslisteBodySchema = z
  .object({ mandantIds: z.array(UuidSchema).max(5000) })
  .strict()
  .refine((b) => new Set(b.mandantIds).size === b.mandantIds.length, {
    message: 'Mandanten-IDs ohne Doppelte',
    path: ['mandantIds'],
  });

export const ArbeitslisteAntwortSchema = z
  .object({
    rows: z
      .array(
        z
          .object({
            /** Name des Mandanten ergänzt die Konsole. */
            mandantId: UuidSchema,
            businessUnits: z.number().int().min(0),
            draftBatches: z.number().int().min(0),
            reviewBatches: z.number().int().min(0),
            reviewableByViewer: z.number().int().min(0),
            openWorkItems: z.number().int().min(0),
            /** Eingelesene Umsätze, die in keinem Stapel stehen (FIBU-SOURCE-IMPORT-001). */
            freeTransactions: z.number().int().min(0).optional(),
            failedExports: z.number().int().min(0),
            /** Von der Konsole abgewiesene Dateien der Abholtabelle (nichts verschwindet still). */
            rejectedPickups: z.number().int().min(0),
            openFindings: z.number().int().min(0),
            lastPostedAt: ZeitpunktSchema.nullable(),
          })
          .strict(),
      )
      .max(5000),
  })
  .strict();
