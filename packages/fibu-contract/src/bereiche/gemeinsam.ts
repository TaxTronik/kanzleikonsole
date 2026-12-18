// =============================================================================
// Gemeinsame Bausteine der Schemas (Formen und Grenzen, keine Fachregel)
//
// Eingaben prüfen Zeichen mit der Regel des Tax-CMS-Vertrags (vendort in
// `basis/zeichen.ts`); Antworten mit gespeicherten Texten prüfen nur die Länge,
// damit Altbestand (Migration F7) lesbar bleibt – wie im Tax-CMS.
// =============================================================================

import { z } from 'zod';
import { einzeilig, freitext } from '../basis/zeichen';

export { einzeilig, freitext };

export const UuidSchema = z.uuid();
export const IsoDatumSchema = z.iso.date();
/** Zeitpunkt in UTC wie `Date.prototype.toISOString()`. */
export const ZeitpunktSchema = z.iso.datetime();
export const JahrSchema = z.number().int().min(2000).max(2100);
export const Sha256HexSchema = z.string().regex(/^[0-9a-f]{64}$/);

/**
 * Betrag oder Satz als Dezimaltext mit Punkt (wie die Spalten `DECIMAL` der
 * Datenbank, nie als Gleitkommazahl): bis 15 Vor- und 6 Nachkommastellen.
 */
export const DezimalSchema = z.string().regex(/^-?\d{1,15}(?:\.\d{1,6})?$/);

/** Betrag einer Eingabe als Text; Format und Vorzeichen prüft der Dienst fachlich. */
export const BetragEingabeSchema = z.string().trim().min(1).max(40);

/** Gespeicherter Text in einer Antwort: nur Länge (Altbestand bleibt lesbar). */
export const gespeichert = (max: number) => z.string().max(max);

/**
 * Fehlercode eines gescheiterten Auftrags des Workers (Export, Erklärung, Prüfung; feste
 * Liste, nie Freitext; E3, 18.12.2026, Prüfbericht D-83). Die Konsole zeigt je Code einen
 * festen Text; die Meldung des Auftrags bleibt im Dienst.
 */
export const AUFTRAG_FEHLERCODES = [
  'INVALID_JOB',
  'NO_ACCESS',
  'NOT_FOUND',
  'INVALID_SCOPE',
  'FISCAL_YEAR_MISSING',
  'VAT_YEAR_MISSING',
  'PROFIT_METHOD',
  'SNAPSHOT_LOCKED',
  'DATEV_SETTINGS_MISSING',
  'DATEV_FORMAT',
  'EXPORT_TOO_LARGE',
  'CALCULATION_FAILED',
  'STORAGE_FAILED',
  'STATE_CONFLICT',
  'INTERNAL',
] as const;

export type AuftragFehlercode = (typeof AUFTRAG_FEHLERCODES)[number];

/** Code aus festen Listen (Konten, Steuerschlüssel, Zwecke): ASCII ohne Leerraum. */
export const CodeSchema = z
  .string()
  .min(1)
  .max(80)
  .regex(/^[A-Za-z0-9._:/-]+$/);

/** Ganzzahl in Pfad oder Query (dort immer Text), z. B. `jahr=2026`, `seite=2`. */
export const ganzzahlText = (min: number, max: number) =>
  z
    .string()
    .regex(/^(?:0|[1-9]\d{0,8})$/)
    .transform(Number)
    .pipe(z.number().int().min(min).max(max));

/** Kalendertag in der Query. */
export const DatumTextSchema = z.iso.date();

/**
 * Person der Konsole in einer Antwort: ID (`sub` der Bestätigung) und der Name,
 * den fibu beim Vorgang aus `nam` übernommen hat. Den aktuellen Namen ergänzt
 * die Konsole selbst; fibu liest keine Personen der Konsole (ADR 0001 §3.1).
 */
export const PersonVerweisSchema = z.object({ id: UuidSchema, name: gespeichert(200) }).strict();

/**
 * Referenz auf ein Dokument der Konsole (ADR 0001 §3.4): Die Bytes liegen in
 * der Dokumentenpipeline der Konsole; fibu kennt Dokument, Version und Hash.
 * Titel und Ablage zeigt die Konsole aus ihren eigenen Daten.
 */
export const DokumentReferenzSchema = z
  .object({ dokumentId: UuidSchema, versionId: UuidSchema, sha256: Sha256HexSchema })
  .strict();

export const KeineParamsSchema = z.object({}).strict();
export const MandantPfadSchema = z.object({ mandantId: UuidSchema }).strict();

/** Pfadparameter `mandantId` plus weitere UUID-Parameter. */
export function mandantPfadMit<const N extends string>(...namen: N[]) {
  const form = Object.fromEntries(namen.map((n) => [n, UuidSchema])) as Record<
    N,
    typeof UuidSchema
  >;
  return z.object({ mandantId: UuidSchema, ...form }).strict();
}

/** Leere Erfolgsantwort (`daten: {}`). */
export const LeerSchema = z.object({}).strict();

/** Antwort mit der ID eines angelegten oder geänderten Objekts. */
export const IdAntwortSchema = z.object({ id: UuidSchema }).strict();

/** Antwort mit neuer Version (optimistische Sperre der Stapel und Buchungen). */
export const VersionAntwortSchema = z.object({ version: z.number().int().positive() }).strict();

/**
 * Auftrag an den Worker von fibu (Abgaben, Shop-Feed): `auftragId` ist immer
 * die ID der Auftragszeile im Worker (`fibu_worker_job`), nie eine Kennung der
 * Anfrage.
 */
export const AuftragAntwortSchema = z.object({ auftragId: UuidSchema }).strict();

/**
 * Metadaten einer Datei-Antwort (`antwortArt: 'datei'`). Der Dienst sendet die
 * Bytes als Body und diese Angaben als JSON im Header `x-fibu-datei`
 * (base64url); `sha256` gilt für den Body.
 */
export const DATEI_KOPF_HEADER = 'x-fibu-datei';
export const DateiKopfSchema = z
  .object({
    dateiname: gespeichert(255).min(1),
    mime: z
      .string()
      .min(3)
      .max(100)
      .regex(/^[a-z]+\/[a-z0-9.+-]+$/),
    bytes: z.number().int().min(0),
    sha256: Sha256HexSchema,
  })
  .strict();
