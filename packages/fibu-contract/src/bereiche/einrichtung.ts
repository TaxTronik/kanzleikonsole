// =============================================================================
// Stammdaten des Mandanten und Einrichtung der Buchhaltung
// Fachkatalog: FIBU-UNIT-001, FIBU-CHART-001, FIBU-PERIOD-LOCK-001,
// FIBU-USTVA-001 (ungeprüfte Entwürfe)
//
// Eingaben aus `apps/web/src/server/fibu/schemas.ts` (feat/fibu-modul, 76ca3380)
// übernommen; der Vertrag ist ab F3a ihre eine Quelle. Neu ist die
// Stammdaten-Übermittlung (ADR 0001 §3.5): Name und Steuerregion; die
// Steuernummer bleibt in der Konsole. Einen USt-Status führt die Konsole am
// Mandanten nicht; er gehört seit F5 nicht mehr zum Vertrag (Prüfcheckliste
// 2026-12-16-fibu-dienst.md, Nachtrag F5 Stammdaten). Seit F6 meldet die
// Konsole über denselben Endpunkt auch die Anonymisierung eines Mandanten
// (`anonymisiert`, Nachtrag F6 Anonymisierung).
// =============================================================================

import { z } from 'zod';
import { FreieUmsaetzeSchema } from './buchen';
import {
  DezimalSchema,
  einzeilig,
  freitext,
  gespeichert,
  IsoDatumSchema,
  JahrSchema,
  UuidSchema,
  ZeitpunktSchema,
} from './gemeinsam';

// ---------------------------------------------------------------- Stammdaten

/** Bundesland bzw. Steuerregion für Feiertage und Fristen (ISO 3166-2:DE). */
export const STEUERREGIONEN = [
  'DE-BW',
  'DE-BY',
  'DE-BE',
  'DE-BB',
  'DE-HB',
  'DE-HH',
  'DE-HE',
  'DE-MV',
  'DE-NI',
  'DE-NW',
  'DE-RP',
  'DE-SL',
  'DE-SN',
  'DE-ST',
  'DE-SH',
  'DE-TH',
] as const;

/** Zustand eines Mandanten in der Konsole (siehe `MandantStammdatenBodySchema`). */
export const MANDANT_ZUSTAENDE = ['aktiv', 'ruht'] as const;

/**
 * `PUT /v1/mandanten/:mandantId`: Stammdaten aus der Konsole (idempotent).
 *
 * `steuerregion` leitet die Konsole wie im Quellstand ab: das Bundesland der
 * ersten aktiven Steuerverbindung des Mandanten mit gültigem Land (primäre
 * zuerst), sonst die Kanzleieinstellung `tax_region` (Sitz der Kanzlei), sonst
 * `null`; nie aus der Steuernummer geraten. Das Feld ist Pflicht, der Wert darf
 * `null` sein: Dann gelten für Fristen nur die bundeseinheitlichen Feiertage.
 * Das ist die vorsichtige Wahl, denn ein Landesfeiertag kann eine Frist nur
 * verschieben, nie vorziehen (§ 108 Abs. 3 AO); ohne ihn liegt die Frist nie
 * später.
 *
 * `anonymisiert` (F6, optional, fehlt = `false`): Die Konsole hat den
 * Mandanten anonymisiert (DSGVO Art. 17 nach Ablauf der Aufbewahrungsfristen
 * der Konsole) und schickt den Namen und die Region, die sie danach führt.
 * fibu vermerkt das einmalig und unumkehrbar, ersetzt Name und Region und
 * lässt danach weder die Mandantin (Portal) noch Prüfer zu. Ein Mandant, den
 * fibu nicht kennt, wird dadurch nicht angelegt (404). Eine Meldung ohne
 * `anonymisiert: true` für einen anonymisierten Mandanten ist 409
 * STATUS_UNPASSEND: Die Anonymisierung lässt sich nicht zurücknehmen. Deshalb
 * nimmt fibu sie nur vom Systemakteur an (Worker der Konsole); von einer
 * Kanzleiperson ist sie 403 RECHT_FEHLT (FP-A5-09).
 *
 * `zustand` (FP-V5-N01, optional, fehlt = `aktiv`): `ruht` meldet einen
 * Mandanten, dessen Dateien die Konsole gerade nicht annimmt (nicht zugelassen).
 * Solange er ruht, plant fibu für ihn keine regelmäßigen Prüfungen und Abrufe,
 * und seine offenen Abholungen stehen nicht in der Liste. `aktiv` hebt das auf;
 * fibu holt Versäumtes nach. Zugang und Bücher ändert der Zustand nicht. Einen
 * unbekannten Mandanten legt `ruht` nicht an (404). Zusammen mit
 * `anonymisiert: true` ist er ohne Wirkung: Ein anonymisierter Mandant wird
 * wie ein ruhender behandelt.
 */
export const MandantStammdatenBodySchema = z
  .object({
    name: einzeilig(1, 200),
    steuerregion: z.enum(STEUERREGIONEN).nullable(),
    anonymisiert: z.boolean().optional(),
    zustand: z.enum(MANDANT_ZUSTAENDE).optional(),
  })
  .strict();

export const MandantStammdatenAntwortSchema = z
  .object({
    mandantId: UuidSchema,
    /**
     * Erstmals angelegt (`true`) oder vorhanden und ggf. aktualisiert; nach
     * einer Anonymisierungsmeldung immer `false` (sie legt nie an).
     */
    neu: z.boolean(),
    geaendertAm: ZeitpunktSchema,
  })
  .strict();

// ----------------------------------------------------------------- Eingaben

const BetriebFelder = {
  name: einzeilig(2, 160),
  kind: einzeilig(0, 80).optional(),
  fiscalYearStartMonth: z.number().int().min(1).max(12),
  datevConsultantNumber: einzeilig(0, 10).optional(),
  datevClientNumber: einzeilig(0, 10).optional(),
  datevAccountLength: z.number().int().min(4).max(8).optional(),
};

export const BetriebBodySchema = z.object(BetriebFelder).strict();

/**
 * DATEV-Angaben eines bestehenden Betriebs (FIBU-EXPORT-DATEV-001). Beraternummer 1001 bis
 * 9999999, Mandantennummer 1 bis 99999; ohne `datevAccountLength` bleibt die Sachkontenlänge.
 */
export const BetriebDatevBodySchema = z
  .object({
    datevConsultantNumber: einzeilig(1, 10),
    datevClientNumber: einzeilig(1, 10),
    datevAccountLength: BetriebFelder.datevAccountLength,
  })
  .strict();

/**
 * Erneute Anmeldung nur, wenn DATEV-Berater- oder Mandantennummer gesetzt
 * werden (Quellstand, `setsDatevNumbers` in actions.ts, 76ca3380).
 */
export function setztDatevNummern(betrieb: {
  readonly datevConsultantNumber?: string | undefined;
  readonly datevClientNumber?: string | undefined;
}): boolean {
  return Boolean(betrieb.datevConsultantNumber?.trim() || betrieb.datevClientNumber?.trim());
}

export const EinrichtungBodySchema = z
  .object({
    legalForm: einzeilig(0, 120).optional(),
    firstYear: JahrSchema,
    businessUnit: BetriebBodySchema,
    firstFiscalYearEndsOn: IsoDatumSchema.optional(),
    bookingPeriodMode: z.enum(['MONTHLY', 'QUARTERLY']).optional(),
    filingByTaxAdvisor: z.boolean().optional(),
    vatFilingMode: z.enum(['ANNUAL', 'MONTHLY', 'QUARTERLY']),
    vatDurationExtension: z.boolean(),
    /** FIBU-CHART-001: Kontenrahmen der Buchhaltung; Vorgabe TT-SKR03. */
    chart: z.enum(['TT-SKR03', 'TT-SKR04']).optional(),
  })
  .strict();

export const EinrichtungAntwortSchema = z
  .object({
    ledgerId: UuidSchema,
    businessUnitId: UuidSchema,
    fiscalYearId: UuidSchema,
    accountsCreated: z.number().int().min(0),
  })
  .strict();

export const BetriebAntwortSchema = z.object({ businessUnitId: UuidSchema }).strict();

export const WirtschaftsjahrBodySchema = z
  .object({
    businessUnitId: UuidSchema,
    year: JahrSchema,
    endsOn: IsoDatumSchema.optional(),
    bookingPeriodMode: z.enum(['MONTHLY', 'QUARTERLY']).optional(),
    filingByTaxAdvisor: z.boolean().optional(),
    assetPoolElection: z.boolean().nullable().optional(),
  })
  .strict();

export const WirtschaftsjahrAntwortSchema = z
  .object({
    fiscalYearId: UuidSchema,
    /**
     * Kalenderjahre des Wirtschaftsjahres ohne Umsatzsteuerjahr (aufsteigend). Ohne sie
     * fehlen Voranmeldungen und Fristen; die Konsole fragt sie direkt danach ab.
     */
    vatYearsMissing: z.array(JahrSchema).max(2).optional(),
  })
  .strict();

export const WirtschaftsjahrSperreBodySchema = z.object({ reason: freitext(5, 500) }).strict();

export const UmsatzsteuerjahrBodySchema = z
  .object({
    filingMode: z.enum(['ANNUAL', 'MONTHLY', 'QUARTERLY']),
    durationExtension: z.boolean(),
    /**
     * FIBU-USTVA-001: Vorjahressumme der Vorauszahlungen für die
     * Sondervorauszahlung, wenn die Vorjahresmeldungen fehlen. Nur mit
     * Begründung; `null` entfernt sie.
     */
    specialPrepaymentBase: z
      .object({
        amount: z.string().regex(/^-?\d{1,15}(?:\.\d{1,2})?$/),
        note: freitext(10, 2000),
      })
      .strict()
      .nullable()
      .optional(),
  })
  .strict();

export const UmsatzsteuerjahrAntwortSchema = z
  .object({
    /**
     * Folgen eines Wechsels, etwa Entwürfe des bisherigen Voranmeldungszeitraums
     * oder eine angemeldete Sondervorauszahlung. Fehlt ohne Hinweis (FIBU-USTVA-001).
     */
    warnings: z.array(gespeichert(500)).max(5).optional(),
  })
  .strict();

export const KontenstammBodySchema = z.object({ validFromYear: JahrSchema }).strict();

const anzahl = z.number().int().min(0);

export const KontenstammAntwortSchema = z
  .object({
    accountsCreated: anzahl,
    accountsTotal: anzahl,
    taxRulesCreated: anzahl,
    taxKeysCreated: anzahl,
    compatibilitiesCreated: anzahl,
    purposesCreated: anzahl,
  })
  .strict();

// ---------------------------------------------------------------- Übersicht

const BetriebSichtSchema = z
  .object({
    id: UuidSchema,
    name: gespeichert(160),
    shortName: gespeichert(40).nullable(),
    kind: gespeichert(80).nullable(),
    fiscalYearStartMonth: z.number().int().min(1).max(12),
    profitMethod: gespeichert(40),
    datevConsultantNumber: gespeichert(10).nullable(),
    datevClientNumber: gespeichert(10).nullable(),
    datevAccountLength: z.number().int().min(4).max(8),
    active: z.boolean(),
  })
  .strict();

const WirtschaftsjahrSichtSchema = z
  .object({
    id: UuidSchema,
    businessUnitId: UuidSchema,
    year: JahrSchema,
    startsOn: IsoDatumSchema,
    endsOn: IsoDatumSchema,
    bookingPeriodMode: gespeichert(20),
    filingByTaxAdvisor: z.boolean(),
    lockedAt: ZeitpunktSchema.nullable(),
    lockReason: gespeichert(500).nullable(),
  })
  .strict();

const FristSichtSchema = z
  .object({
    id: gespeichert(80),
    label: gespeichert(200),
    period: gespeichert(20),
    dueDate: IsoDatumSchema,
    statutoryDueDate: IsoDatumSchema,
    note: gespeichert(500).nullable(),
    timing: z.enum(['OVERDUE', 'DUE_SOON', 'UPCOMING']),
  })
  .strict();

/** `GET …/uebersicht`: Stammdaten der Buchhaltung und Kennzahlen der Arbeit. */
export const UebersichtAntwortSchema = z
  .object({
    /** `null`: Buchhaltung für diesen Mandanten noch nicht eingerichtet. */
    ledger: z
      .object({ legalForm: gespeichert(120).nullable(), createdAt: ZeitpunktSchema })
      .strict()
      .nullable(),
    units: z.array(BetriebSichtSchema).max(200),
    fiscalYears: z.array(WirtschaftsjahrSichtSchema).max(2000),
    vatYears: z
      .array(
        z
          .object({
            year: JahrSchema,
            filingMode: gespeichert(20),
            durationExtension: z.boolean(),
            /**
             * Eingetragene Vorjahressumme für die Sondervorauszahlung
             * (`umsatzsteuerjahrSetzen`); `null`: keine eingetragen.
             */
            specialPrepaymentBase: DezimalSchema.nullable(),
            specialPrepaymentBaseNote: gespeichert(2000).nullable(),
          })
          .strict(),
      )
      .max(200),
    accountCount: z.number().int().min(0),
    chartId: z.enum(['TT-SKR03', 'TT-SKR04']),
    batches: z
      .object({
        DRAFT: z.number().int().min(0),
        REVIEW: z.number().int().min(0),
        POSTED: z.number().int().min(0),
      })
      .strict(),
    openWorkItems: z.number().int().min(0),
    /**
     * Eingelesene Umsätze ohne Stapel, je Monat. `openWorkItems` zählt sie nicht:
     * Arbeitspositionen gibt es erst im Stapel (FIBU-SOURCE-IMPORT-001).
     */
    freeTransactions: FreieUmsaetzeSchema.optional(),
    /**
     * Gestattungen der Ist-Versteuerung ohne Nachweis. Umsätze in ihrem Zeitraum lassen sich
     * erst festschreiben, wenn er ergänzt ist (`gestattungNachweisErgaenzen`, FIBU-CASH-VAT-001).
     */
    cashVatApprovalsWithoutEvidence: z.number().int().min(0).optional(),
    documents: z.number().int().min(0),
    openFindings: z.number().int().min(0),
    failedJobs: z.number().int().min(0),
    /** Nächste Fristen aller Jahre, nach Fälligkeit sortiert. */
    deadlines: z.array(FristSichtSchema).max(200),
    /**
     * Kalenderjahre ohne Umsatzsteuerjahr, deren Voranmeldungen in den Zeitraum der
     * Fristenliste fielen (aufsteigend). Für sie fehlen in `deadlines` Voranmeldungen und
     * Sondervorauszahlung; die Konsole weist deutlich darauf hin.
     */
    vatYearsMissing: z.array(JahrSchema).max(10).optional(),
    holidayNote: gespeichert(500),
    /**
     * Letzte geplante Prüfung der Prüfkette (täglich, FIBU-AUDIT-TRAIL-001),
     * `null` vor der ersten. `note` ist der Satz für die Kanzlei, sobald die Kette
     * ungültig oder nicht prüfbar ist; er gehört sichtbar in die Übersicht.
     */
    auditTrail: z
      .object({
        checkedAt: ZeitpunktSchema,
        valid: z.boolean(),
        checkedThrough: z.number().int().min(0),
        sealedThrough: z.number().int().min(0),
        note: gespeichert(500).nullable(),
      })
      .strict()
      .nullable()
      .default(null),
  })
  .strict();
