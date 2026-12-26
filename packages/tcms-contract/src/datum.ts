// =============================================================================
// Kalendertage und Monate in Eingaben (Befund 50): eine Regel für den ganzen
// Vertrag mit fachlicher Untergrenze. PostgreSQL kennt kein Jahr 0000 (22008),
// und sehr frühe Jahre sind Tippfehler („0202“ statt „2026“). Gespeicherte
// Angaben in Antworten prüfen nur das Format, damit Altbestand lesbar bleibt.
// =============================================================================

import { z } from 'zod';

/** Frühester Tag: Stichtage, Fristen, Ereignis- und Datenstände. */
export const FRUEHESTER_TAG = '1990-01-01';
/** Frühester Monat: Ein Lager oder eine Registrierung kann lange bestehen. */
export const FRUEHESTER_MONAT = '1900-01';

/** Kalendertag `YYYY-MM-DD` einer Eingabe: gültiger Tag ab `FRUEHESTER_TAG`. */
export const KalendertagSchema = z.iso
  .date()
  .refine((t) => t >= FRUEHESTER_TAG, 'Bitte ein Datum ab dem 01.01.1990 angeben.');

/** Gespeicherter Monat `YYYY-MM` (Antworten): nur das Format. */
export const MonatGespeichertSchema = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/);

/** Monat `YYYY-MM` einer Eingabe ab `FRUEHESTER_MONAT`. */
export const MonatSchema = MonatGespeichertSchema.refine(
  (m) => m >= FRUEHESTER_MONAT,
  'Bitte einen Monat ab Januar 1900 angeben.',
);
