// =============================================================================
// Abgaben: Snapshots der Erklärungen, Voranmeldung, Prüfvermerk und ELSTER
// Fachkatalog: FIBU-USTVA-001, FIBU-RETURN-VAT-ANNUAL-001, FIBU-RETURN-OSS-001,
// FIBU-RETURN-ZM-001, FIBU-EUER-001, FIBU-POST-STEPUP-001 (ungeprüfte Entwürfe)
//
// ELSTER (ADR 0001 §3.6): fibu berechnet und friert die Voranmeldung ein. Die
// Konsole eröffnet einen Vorgang (`elsterVorgangEroeffnen`, erneute Anmeldung
// FIBU_ELSTER_SUBMIT), erhält Kennzahlen und Zeitraum, ergänzt aus ihren
// eigenen Daten Steuernummer, Unternehmer und Datenlieferant, übermittelt über
// `packages/elster` und meldet das Ergebnis zurück (`elsterErgebnisMelden`).
// Steuerverbindung, Steuernummer und Testmerker erreichen fibu nie (ADR 0001
// §3.5); die Konsole protokolliert die Übermittlung selbst. Der Vorgang in fibu
// hält Modus, Zustand, die eingefrorenen Kennzahlen und das gemeldete Ergebnis
// (Status, Rückgabewert, Meldungen, Transferticket). PIN und Zertifikat
// erreichen fibu ebenfalls nie. Wie im Quellstand gibt es nur VALIDATE
// (lokale Prüfung) und TEST (Testmerker); eine Echtübermittlung sieht der
// Vertrag nicht vor.
// =============================================================================

import { z } from 'zod';
import {
  DezimalSchema,
  einzeilig,
  gespeichert,
  IsoDatumSchema,
  JahrSchema,
  JahrTextSchema,
  PersonVerweisSchema,
  Sha256HexSchema,
  UuidSchema,
  ZeitpunktSchema,
} from './gemeinsam';

export const ABGABE_ARTEN = [
  'VAT_ANNUAL',
  'OSS',
  'VOEC',
  'ZM',
  'EUER',
  'VAT_ADVANCE',
  'VAT_SPECIAL_PREPAYMENT',
] as const;

const VORANMELDUNG_ARTEN = ['VAT_ADVANCE', 'VAT_SPECIAL_PREPAYMENT'] as const;

/** Auftrag an den Worker: Snapshot einer Erklärung berechnen und einfrieren. */
export const AbgabeAnfordernBodySchema = z
  .object({
    returnType: z.enum(ABGABE_ARTEN),
    period: z.string().regex(/^\d{4}(?:-Q[1-4]|-(?:0[1-9]|1[0-2]))?$/),
    businessUnitId: UuidSchema.optional(),
    forceRevision: z.boolean().optional(),
  })
  .strict();

/** Prüfvermerk zu einem Voranmeldungs- oder Sondervorauszahlungs-Entwurf. */
export const PruefvermerkAntwortSchema = z
  .object({ status: z.literal('REVIEWED'), reviewedAt: ZeitpunktSchema })
  .strict();

// -------------------------------------------------------------------- ELSTER

export const ELSTER_MODI = ['VALIDATE', 'TEST'] as const;
export const ELSTER_ERGEBNISSE = [
  'VALIDATED',
  'INVALID',
  'TRANSMITTED',
  'REJECTED',
  'FAILED',
] as const;

/**
 * Eröffnen eines ELSTER-Vorgangs: nur der Modus. Steuernummer, Steuerverbindung
 * und Testmerker bleiben in der Konsole (ADR 0001 §3.5); sie ergänzt sie beim
 * Übermitteln und protokolliert sie selbst.
 */
export const ElsterVorgangBodySchema = z.object({ mode: z.enum(ELSTER_MODI) }).strict();

/** Kennzahl der Anmeldung (`Kz81` usw.) mit Wert als Text, wie eingefroren. */
const KennzahlenSchema = z
  .record(z.string().regex(/^Kz\d{2,3}$/), z.string().max(40))
  .refine((k) => Object.keys(k).length <= 200, 'Höchstens 200 Kennzahlen');

export const ElsterVorgangAntwortSchema = z
  .object({
    vorgangId: UuidSchema,
    snapshotId: UuidSchema,
    returnType: z.enum(VORANMELDUNG_ARTEN),
    period: z.string().regex(/^\d{4}(?:-Q[1-4]|-(?:0[1-9]|1[0-2]))?$/),
    kennzahlen: KennzahlenSchema,
    /** SHA-256 über die kanonische Form der Kennzahlen; die Konsole protokolliert ihn. */
    payloadSha256: Sha256HexSchema,
    hinweise: z.array(gespeichert(500)).max(20),
  })
  .strict();

const ElsterMeldungSchema = z
  .object({
    art: z.string().min(1).max(40),
    text: z.string().max(4000).nullable(),
    feld: z.string().max(200).nullable(),
    /** Regel und Fehlerkennung der Meldung, wie der Quellstand sie speicherte. */
    regel: z.string().max(200).nullable().optional(),
    fehlerId: z.string().max(40).nullable().optional(),
  })
  .strict();

export const ElsterErgebnisBodySchema = z
  .object({
    status: z.enum(ELSTER_ERGEBNISSE),
    returnCode: z.number().int().nullable(),
    message: z.string().max(4000).nullable(),
    meldungen: z.array(ElsterMeldungSchema).max(50),
    /** Transferticket der Clearingstelle (nur TEST mit TRANSMITTED). */
    transferTicket: z.string().max(100).nullable(),
  })
  .strict();

/**
 * Antwort auf die Rückmeldung. `snapshotStatus` ist der Stand des Entwurfs
 * danach: Eine lokale Prüfung oder ein Testversand ist wie im Quellstand auch
 * für einen Arbeitsstand (DRAFT) möglich; den Prüfvermerk setzt das Ergebnis
 * nie (Nachtrag F6).
 */
export const ElsterErgebnisAntwortSchema = z
  .object({
    vorgangId: UuidSchema,
    status: z.enum(ELSTER_ERGEBNISSE),
    snapshotStatus: z.enum(['DRAFT', 'REVIEWED', 'SUBMITTED']),
  })
  .strict();

// ---------------------------------------------------------------- Lesepfade

export const JahrQuerySchema = z.object({ jahr: JahrTextSchema }).strict();

const VoranmeldungSnapshotSchema = z
  .object({
    id: UuidSchema,
    returnType: z.enum(VORANMELDUNG_ARTEN),
    period: gespeichert(10),
    revision: z.number().int().positive(),
    status: gespeichert(20),
    createdAt: ZeitpunktSchema,
    createdBy: PersonVerweisSchema.nullable(),
    reviewedAt: ZeitpunktSchema.nullable(),
    reviewedBy: PersonVerweisSchema.nullable(),
    submittedAt: ZeitpunktSchema.nullable(),
    /** Kz 83 (Voranmeldung) bzw. Kz 39 der Sondervorauszahlung. */
    amount: DezimalSchema.nullable(),
    /**
     * Ohne sperrende Abweichungen und nicht überholt (`entriesSinceCutoff`,
     * `cashVatEndedSinceCutoff`).
     */
    transmittable: z.boolean(),
    correction: z.boolean(),
    warningCount: z.number().int().min(0),
    /**
     * Buchungen mit Steuer oder Umsatz, auch ohne Steuerschlüssel, die nach dem
     * Stichtag in diesem Zeitraum festgeschrieben oder durch eine geänderte
     * Gestattung hinein oder heraus verschoben wurden (`entriesMovedSinceCutoff`).
     * Größer 0: Die Fassung ist überholt, nicht übermittelbar und neu zu berechnen
     * (FIBU-USTVA-001). Bei der Sondervorauszahlung zählen die Voranmeldungen des Vorjahres, aus
     * denen sie gerechnet ist; sie bleibt übermittelbar. Fehlt, wenn die
     * Vorjahressumme von Hand erfasst ist.
     */
    entriesSinceCutoff: z.number().int().min(0).optional(),
    /**
     * Davon Buchungen, die keine neuen sind: Eine nach dem Stichtag erfasste,
     * beendete oder mit Nachweis ergänzte Gestattung der Ist-Versteuerung zählt sie
     * in einem anderen Zeitraum (FIBU-CASH-VAT-001). Fehlt bei 0.
     */
    entriesMovedSinceCutoff: z.number().int().positive().optional(),
    /**
     * Unter Ist-Versteuerung gerechnet, die Gestattung endete danach und deckt den
     * Zeitraum nicht mehr ganz ab: überholt und nicht übermittelbar, auch wenn
     * `entriesSinceCutoff` 0 ist. Die Beträge stimmen noch, es fehlt der Hinweis auf
     * nicht gebuchte Ausgangsrechnungen (FIBU-CASH-VAT-001). Fehlt sonst, bei der
     * Sondervorauszahlung immer.
     */
    cashVatEndedSinceCutoff: z.literal(true).optional(),
  })
  .strict();

const ElsterVorgangSichtSchema = z
  .object({
    id: UuidSchema,
    snapshotId: UuidSchema,
    mode: gespeichert(20),
    status: gespeichert(20),
    returnCode: z.number().int().nullable(),
    message: gespeichert(4000).nullable(),
    createdAt: ZeitpunktSchema,
    completedAt: ZeitpunktSchema.nullable(),
    requestedBy: PersonVerweisSchema.nullable(),
    meldungen: z
      .array(
        z
          .object({
            art: gespeichert(40),
            text: gespeichert(4000).nullable(),
            feld: gespeichert(200).nullable(),
          })
          .strict(),
      )
      .max(50),
  })
  .strict();

const timing = z.enum(['OVERDUE', 'DUE_SOON', 'UPCOMING']);

/**
 * Eingelesene Umsätze mit Buchungstag im Zeitraum, die noch in keinem
 * festgeschriebenen Stapel stehen (Stand der Anfrage). Meldungen enthalten sie
 * nicht; die Zahl ist ein Hinweis und sperrt nichts (FIBU-USTVA-001).
 */
const OffeneUmsaetzeSchema = z
  .object({
    count: z.number().int().min(0),
    /** Davon in keinem Stapel, z. B. nach dem Festschreiben des Zeitraums eingelesen. */
    withoutBatch: z.number().int().min(0),
  })
  .strict();

export const VoranmeldungenAntwortSchema = z
  .object({
    year: JahrSchema,
    vatYear: z
      .object({
        filingMode: gespeichert(20),
        durationExtension: z.boolean(),
        specialPrepaymentBase: DezimalSchema.nullable(),
        specialPrepaymentBaseNote: gespeichert(2000).nullable(),
      })
      .strict()
      .nullable(),
    holidayNote: gespeichert(500),
    rows: z
      .array(
        z
          .object({
            id: gespeichert(40),
            returnType: z.enum(VORANMELDUNG_ARTEN),
            period: gespeichert(10),
            label: gespeichert(100),
            dueDate: IsoDatumSchema,
            statutoryDueDate: IsoDatumSchema,
            timing,
            /** Zeitraum am Berliner Kalendertag abgelaufen (Sondervorauszahlung: immer). */
            ended: z.boolean(),
            latest: VoranmeldungSnapshotSchema.nullable(),
            revisions: z.number().int().min(0),
            latestElster: ElsterVorgangSichtSchema.nullable(),
            /** Nur bei Voranmeldungen, auch bevor es einen Entwurf gibt. */
            unpostedTransactions: OffeneUmsaetzeSchema.optional(),
          })
          .strict(),
      )
      .max(20),
    /**
     * Zeiträume mit Entwürfen, die zur Einstellung des Umsatzsteuerjahres nicht
     * mehr passen und deshalb in `rows` fehlen (Wechsel zwischen Monat, Quartal
     * und Jahr oder abgeschaltete Dauerfristverlängerung).
     */
    otherDrafts: z
      .array(
        z
          .object({
            returnType: z.enum(VORANMELDUNG_ARTEN),
            period: gespeichert(10),
            revisions: z.number().int().positive(),
            latestStatus: gespeichert(20),
          })
          .strict(),
      )
      .max(20)
      .optional(),
  })
  .strict();

const wertPaar = z.object({ key: gespeichert(80), value: gespeichert(80) }).strict();

export const VoranmeldungDetailAntwortSchema = z
  .object({
    snapshot: VoranmeldungSnapshotSchema,
    latestRevision: z.boolean(),
    periodEnded: z.boolean(),
    mappingStatus: gespeichert(40).nullable(),
    fields: z.array(z.object({ field: gespeichert(10), value: gespeichert(40) }).strict()).max(200),
    lines: z
      .array(
        z
          .object({
            field: gespeichert(10),
            role: gespeichert(40),
            formValue: DezimalSchema,
            bookAmount: DezimalSchema.nullable(),
            formTax: DezimalSchema.nullable(),
            bookTax: DezimalSchema.nullable(),
            facts: z.number().int().min(0),
          })
          .strict(),
      )
      .max(500),
    totals: z.array(wertPaar).max(100),
    warnings: z.array(gespeichert(1000)).max(200),
    blockingIssues: z.array(gespeichert(1000)).max(200),
    /** Nur an der jüngsten Revision einer Voranmeldung. */
    unpostedTransactions: OffeneUmsaetzeSchema.optional(),
    dueDate: IsoDatumSchema.nullable(),
    statutoryDueDate: IsoDatumSchema.nullable(),
    holidayNote: gespeichert(500).nullable(),
    correctionOfRevision: z.number().int().positive().nullable(),
    correctionChanges: z
      .array(
        z
          .object({
            field: gespeichert(10),
            previous: gespeichert(40).nullable(),
            next: gespeichert(40).nullable(),
          })
          .strict(),
      )
      .max(200),
    basisNote: gespeichert(2000).nullable(),
    revisions: z.array(VoranmeldungSnapshotSchema).max(200),
    elster: z.array(ElsterVorgangSichtSchema).max(200),
  })
  .strict();

/** Summe eines Arbeitsstands; ein Geldbetrag steht zusätzlich getrennt von seiner Währung. */
const SummeSchema = z
  .object({
    key: gespeichert(80),
    value: gespeichert(80),
    amount: DezimalSchema.optional(),
    currency: gespeichert(3).optional(),
  })
  .strict();

const SnapshotZeileSchema = z
  .object({
    id: UuidSchema,
    returnType: z.enum(ABGABE_ARTEN),
    period: gespeichert(10),
    revision: z.number().int().positive(),
    status: gespeichert(20),
    businessUnitName: gespeichert(160).nullable(),
    createdAt: ZeitpunktSchema,
    createdBy: PersonVerweisSchema.nullable(),
    totals: z.array(SummeSchema).max(100),
    /** Hinweise der Berechnung, etwa Umsätze oder Steuern ohne Steuerfakt (FIBU-USTVA-001). */
    warnings: z.array(gespeichert(1000)).max(20).optional(),
    /**
     * Buchungen, die diese Fassung seit dem Stichtag ändern: danach festgeschrieben
     * oder verschoben (`entriesMovedSinceCutoff`; FIBU-USTVA-001). Größer 0: überholt; der erste Eintrag in `warnings` sagt
     * es für die Anzeige. Nur bei der jüngsten Revision je Zeitraum und Betrieb.
     */
    entriesSinceCutoff: z.number().int().min(0).optional(),
    /** Davon durch eine geänderte Gestattung verschoben, wie bei der Voranmeldung. Fehlt bei 0. */
    entriesMovedSinceCutoff: z.number().int().positive().optional(),
    /** Gestattung seither beendet, wie bei der Voranmeldung; auch bei der Jahreserklärung. */
    cashVatEndedSinceCutoff: z.literal(true).optional(),
  })
  .strict();

/** Gestattung der Ist-Versteuerung (FIBU-CASH-VAT-001). */
export const GestattungSichtSchema = z
  .object({
    id: UuidSchema.optional(),
    validFrom: IsoDatumSchema,
    validTo: IsoDatumSchema.nullable(),
    /** Bescheid oder Aktenzeichen; leer nur im Altbestand (`gestattungNachweisErgaenzen`). */
    authorityReference: gespeichert(200),
    grantedOn: IsoDatumSchema,
  })
  .strict();

/**
 * Erfasst eine Gestattung mit Nachweis. Erster und letzter Tag gehören zum Zeitraum, ohne
 * `validTo` ist sie unbefristet. Zeiträume überschneiden sich nicht, und bereits
 * festgeschriebene Umsätze behalten ihren Steuerzeitpunkt: Müsste sich einer ändern, ist die
 * Antwort 409 (`GESTATTUNG_UMSATZ_FESTGESCHRIEBEN`). Ändern und Löschen gibt es nicht.
 */
export const GestattungBodySchema = z
  .object({
    validFrom: IsoDatumSchema,
    validTo: IsoDatumSchema.nullable().optional(),
    /** Bescheid oder Aktenzeichen. */
    authorityReference: einzeilig(1, 200),
    /** Tag, an dem die Gestattung erteilt wurde; nicht in der Zukunft. */
    grantedOn: IsoDatumSchema,
  })
  .strict();

/** Letzter Tag einer unbefristeten Gestattung; lässt sich einmal eintragen. */
export const GestattungEndeBodySchema = z.object({ validTo: IsoDatumSchema }).strict();

/**
 * Trägt den fehlenden Nachweis einer Gestattung nach, einmalig: Nennt sie schon einen, ist die
 * Antwort 409 BEREITS_VORHANDEN.
 */
export const GestattungNachweisBodySchema = z
  .object({ authorityReference: einzeilig(1, 200) })
  .strict();

export const SteuerUebersichtAntwortSchema = z
  .object({
    year: JahrSchema,
    facts: z
      .array(
        z
          .object({
            reportingPeriod: gespeichert(10),
            taxKind: gespeichert(40),
            formField: gespeichert(10).nullable(),
            jurisdiction: gespeichert(10),
            netAmount: DezimalSchema,
            taxAmount: DezimalSchema,
            count: z.number().int().min(0),
          })
          .strict(),
      )
      .max(10000),
    snapshots: z.array(SnapshotZeileSchema).max(2000),
    /** Ältere Revisionen, die in `snapshots` fehlen; die jüngste je Zeitraum ist immer enthalten. */
    olderSnapshotsOmitted: z.number().int().positive().optional(),
    /** Umsätze des Kalenderjahres. */
    unpostedTransactions: OffeneUmsaetzeSchema.optional(),
    cashVatApprovals: z.array(GestattungSichtSchema).max(100),
  })
  .strict();

export { SnapshotZeileSchema };
