// =============================================================================
// Anlagegüter: anlegen, ändern, löschen, Abgang, Widerruf und AfA-Plan (FP-A4-03)
// Fachkatalog: FIBU-AFA-001, FIBU-EUER-001, FIBU-PERIOD-LOCK-001
// (ungeprüfte Entwürfe)
//
// Jede Zeile auf einem Anlagekonto nennt das Anlagegut (`assetId` in
// `vorgangBuchen` und `buchungErfassen`); ohne es weist der Dienst die Buchung
// schon beim Erfassen ab (ANLAGEKONTO_OHNE_ANLAGEGUT). Welche Konten das sind,
// nennt der Buchungskatalog am Konto (`KONTOMERKMAL_ANLAGEGUT`).
//
// Den AfA-Plan rechnet der Dienst beim Anlegen und bei jeder Änderung; er ist
// die Grundlage der AfA in der EÜR. Die AfA-Buchung im Journal entsteht über
// `buchungErfassen` mit `depreciationLineIds` (IDs aus `lines` von `anlageLesen`)
// und ist unbar. Das Storno einer AfA-Buchung gibt ihre Zeilen beim Festschreiben
// wieder frei.
//
// Der Plan beginnt mit der Anschaffung. Liegt sie in einem gesperrten
// Wirtschaftsjahr (409 ZEITRAUM_GESPERRT) oder vor dem ersten Wirtschaftsjahr in
// fibu, nennt `openingDepreciation` die bis dahin berücksichtigte AfA; der Plan
// beginnt dann danach.
// =============================================================================

import { z } from 'zod';
import { StapelStatusSchema } from './buchen';
import {
  BetragEingabeSchema,
  CodeSchema,
  DezimalSchema,
  einzeilig,
  freitext,
  gespeichert,
  IsoDatumSchema,
  UuidSchema,
  ZeitpunktSchema,
} from './gemeinsam';

/** Abschreibungsmethoden, die der Dienst rechnet (`MANUAL` gibt es nur im Datenmodell). */
export const ABSCHREIBUNGSMETHODEN = [
  'LINEAR',
  'DEGRESSIVE',
  'GWG_IMMEDIATE',
  'POOL',
  'DIGITAL_ONE_YEAR',
] as const;

export const DIGITALE_KATEGORIEN = ['COMPUTER_HARDWARE', 'PERIPHERAL', 'SOFTWARE'] as const;

/** Art des Abgangs eines Anlageguts. */
export const ABGANGSARTEN = ['SALE', 'SCRAPPING', 'WITHDRAWAL', 'LOSS'] as const;

const prozent = z.string().regex(/^\d{1,3}(?:\.\d{1,4})?$/);

const abschreibung = z.discriminatedUnion('method', [
  z.object({ method: z.literal('LINEAR') }).strict(),
  z.object({ method: z.literal('DEGRESSIVE'), annualRatePercent: prozent }).strict(),
  z.object({ method: z.literal('GWG_IMMEDIATE') }).strict(),
  z.object({ method: z.literal('POOL') }).strict(),
  z
    .object({
      method: z.literal('DIGITAL_ONE_YEAR'),
      digitalAssetCategory: z.enum(DIGITALE_KATEGORIEN),
    })
    .strict(),
]);

/**
 * Begründung einer Berichtigung (FIBU-PERIOD-LOCK-001): nötig, wenn die Änderung
 * die AfA oder den Restbuchwert eines Jahres berührt, dessen EÜR schon geprüft
 * oder abgegeben ist (sonst 409 BERICHTIGUNG_NOETIG). Verlangt eine erneute
 * Anmeldung und die Leitung.
 */
const berichtigung = { correctionReason: freitext(20, 2000).optional() };

const AnlageFelder = {
  inventoryNumber: einzeilig(1, 80),
  name: einzeilig(2, 200),
  /** Tag der Lieferung bzw. Verschaffung der Verfügungsmacht; Beginn der AfA. */
  acquisitionDate: IsoDatumSchema,
  /** Inbetriebnahme, nur informativ; Vorgabe: Tag der Anschaffung. */
  serviceStartDate: IsoDatumSchema.optional(),
  acquisitionCost: BetragEingabeSchema,
  /** Betrieblicher Nutzungsanteil in Prozent; die AfA läuft stets über die vollen Kosten. */
  businessUsePercent: prozent.default('100'),
  usefulLifeMonths: z.number().int().min(1).max(1200),
  /**
   * Beweglich, selbständig nutzbar; `null` oder ohne Angabe: unbekannt. Dann ist
   * das Anlagegut prüfpflichtig, und die EÜR bricht ab, bis beides feststeht.
   */
  movable: z.boolean().nullable().default(null),
  independentlyUsable: z.boolean().nullable().default(null),
  /** Beleg oder Begründung zu Nutzungsdauer und Eigenschaften (z. B. Stelle der AfA-Tabelle). */
  evidence: freitext(3, 1000),
  depreciation: abschreibung,
  /** Ursprungsbeleg (`dokumentId` eines Belegs, den fibu kennt). */
  sourceDocumentId: UuidSchema.optional(),
  /**
   * AfA früherer Jahre, die außerhalb des Plans berücksichtigt ist: Altbestand aus
   * der Zeit vor fibu oder ein Anlagegut, das erst nach der Sperre eines
   * Wirtschaftsjahres auffällt. Der Plan beginnt nach `until`; offene Jahre bekommen
   * dieselbe AfA wie bei rechtzeitiger Erfassung, versäumte wird nicht nachgeholt
   * (`omitted` der Antwort).
   */
  openingDepreciation: z
    .object({
      /** Letzter Tag eines gesperrten oder in fibu nicht geführten Wirtschaftsjahres. */
      until: IsoDatumSchema,
      /** Bis dahin abgezogene AfA; `0`, wenn keine abgezogen wurde. */
      amount: BetragEingabeSchema,
      /** Nachweis, z. B. das Anlagenverzeichnis des Vorjahres. */
      evidence: freitext(3, 1000),
    })
    .strict()
    .optional(),
  ...berichtigung,
};

export const AnlageAnlegenBodySchema = z
  .object({ businessUnitId: UuidSchema, ...AnlageFelder })
  .strict();

/** Alle Angaben ersetzen und den AfA-Plan neu rechnen; der Betrieb bleibt. */
export const AnlageAendernBodySchema = z.object(AnlageFelder).strict();

/**
 * Irrtümlich erfasstes Anlagegut entfernen. Ohne Buchungen wird es gelöscht; nennen
 * es nur noch Buchungen, die storniert sind, wird es stillgelegt (`retiredAt`).
 * Ein tatsächlicher Abgang ist `anlageAbgangErfassen`.
 */
export const AnlageLoeschenBodySchema = z
  .object({ reason: freitext(10, 500), ...berichtigung })
  .strict();

export const AnlageAbgangBodySchema = z
  .object({
    disposedOn: IsoDatumSchema,
    kind: z.enum(ABGANGSARTEN),
    /** Erlös ohne Umsatzsteuer, nur nachrichtlich; die Einnahme wird gesondert gebucht. */
    proceeds: BetragEingabeSchema.optional(),
    evidence: freitext(3, 1000),
    ...berichtigung,
  })
  .strict();

/**
 * Irrtümlich erfassten Abgang widerrufen: AfA-Plan und Restbuchwert gelten wieder
 * wie vorher, der Abgang bleibt mit Widerruf nachweisbar, und ein neuer Abgang ist
 * möglich. Eine schon gebuchte Einnahme aus dem Verkauf ist gesondert zu stornieren.
 */
export const AnlageAbgangWiderrufBodySchema = z
  .object({ reason: freitext(10, 500), ...berichtigung })
  .strict();

/** Erneute Anmeldung nur mit Begründung einer Berichtigung (FIBU-POST-STEPUP-001). */
export function berichtigtZeitraum(body: unknown): boolean {
  return (body as { readonly correctionReason?: string }).correctionReason !== undefined;
}

const AfaZeileSchema = z
  .object({
    /** Kennung für `depreciationLineIds` der AfA-Buchung (`buchungErfassen`). */
    id: UuidSchema,
    /** Kalenderjahr und -monat; das Monatsende bestimmt das Wirtschaftsjahr. */
    year: z.number().int().min(1900).max(2300),
    month: z.number().int().min(1).max(12),
    amount: DezimalSchema,
    /** Verknüpfte AfA-Buchung (Entwurf oder festgeschrieben); `null`: buchbar. */
    bookingEntryId: UuidSchema.nullable(),
    /** Stapel dieser Buchung und sein Status; `null` ohne Buchung. */
    bookingBatchId: UuidSchema.nullable(),
    bookingStatus: StapelStatusSchema.nullable(),
  })
  .strict();

/** Ein Anlagegut der Liste (`anlagenLesen`). */
export const AnlageSichtSchema = z
  .object({
    id: UuidSchema,
    inventoryNumber: gespeichert(80),
    name: gespeichert(200),
    businessUnitId: UuidSchema,
    businessUnitName: gespeichert(160),
    method: gespeichert(40),
    /** Jährlicher Satz in Prozent (nur degressiv). */
    annualRatePercent: DezimalSchema.nullable(),
    digitalAssetCategory: gespeichert(40).nullable(),
    acquisitionDate: IsoDatumSchema,
    serviceStartDate: IsoDatumSchema,
    acquisitionCost: DezimalSchema,
    businessUsePercent: DezimalSchema,
    usefulLifeMonths: z.number().int().min(0),
    movable: z.boolean().nullable(),
    independentlyUsable: z.boolean().nullable(),
    eligibilityReviewRequired: z.boolean(),
    evidence: gespeichert(1000).nullable(),
    sourceDocumentId: UuidSchema.nullable(),
    /** AfA früherer Jahre außerhalb des Plans; `null`: Der Plan beginnt mit der Anschaffung. */
    openingDepreciation: z
      .object({
        until: IsoDatumSchema,
        amount: DezimalSchema,
        evidence: gespeichert(1000),
        /** Planmäßige AfA bis `until`, die nicht abgezogen wurde und die der Plan nicht nachholt. */
        omitted: DezimalSchema,
      })
      .strict()
      .nullable(),
    disposedAt: IsoDatumSchema.nullable(),
    /** Wirksamer Abgang; ein widerrufener steht nur in Prüfkette und GoBD-Export. */
    disposal: z
      .object({
        kind: gespeichert(40),
        proceeds: DezimalSchema.nullable(),
        /** Restbuchwert, Betriebsausgabe des Abgangsjahres in der EÜR. */
        residualBookValue: DezimalSchema,
      })
      .strict()
      .nullable(),
    /**
     * Irrtümlich erfasst und nach Storno aller Buchungen stillgelegt
     * (`anlageLoeschen`): ohne AfA-Plan und nicht mehr buchbar.
     */
    retiredAt: ZeitpunktSchema.nullable(),
    /**
     * Anlagekonto für die nächste Buchung (Zugang oder AfA): Alle Buchungen eines
     * Anlageguts stehen auf demselben, ein anderes weist der Dienst ab
     * (ANLAGEKONTO_ABWEICHEND). Maßgeblich sind die Zugänge, ohne Zugang die AfA; Entwürfe
     * zählen mit. `null`: frei wählbar, weil noch nichts gebucht ist, oder Zugänge stehen
     * auf mehreren Konten (`deviatingAccountCodes`).
     */
    assetAccountCode: CodeSchema.nullable(),
    /** Vorschlag für das AfA-Konto (Soll); `null`: Der Katalog nennt keines eindeutig. */
    depreciationAccountCode: CodeSchema.nullable(),
    /**
     * Anlagekonten älterer Buchungen, die von `assetAccountCode` abweichen; leer im
     * Normalfall. Berichtigt wird durch Storno und Neubuchung.
     */
    deviatingAccountCodes: z.array(CodeSchema).max(50),
    /** Festgeschriebene Zugänge auf Anlagekonten (ohne AfA, Stornos abgezogen). */
    postedAcquisition: DezimalSchema,
    depreciationTotal: DezimalSchema,
    bookedDepreciation: DezimalSchema,
    openDepreciationLines: z.number().int().min(0),
    /** Anschaffungskosten minus AfA früherer Jahre, gebuchte AfA und Restbuchwert eines Abgangs. */
    bookValue: DezimalSchema,
  })
  .strict();

/** Ein Anlagegut mit AfA-Plan; Antwort auf Lesen, Anlegen, Ändern, Abgang und Widerruf. */
export const AnlageDetailSchema = AnlageSichtSchema.extend({
  lines: z.array(AfaZeileSchema).max(1300),
}).strict();

/**
 * Ergebnis von `anlageLoeschen`: `DELETED` entfernt ein Anlagegut ohne Buchungen
 * (danach 404), `RETIRED` legt eines still, dessen Buchungen alle storniert sind; es
 * bleibt mit `retiredAt` lesbar.
 */
export const AnlageLoeschenAntwortSchema = z
  .object({ outcome: z.enum(['DELETED', 'RETIRED']) })
  .strict();

export const AnlagenAntwortSchema = z
  .object({ assets: z.array(AnlageSichtSchema).max(20000) })
  .strict();
