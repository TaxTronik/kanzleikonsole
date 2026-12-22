// Ländercode aus einer Eingabe: eine Regel für Anlage, Bearbeitung, Portal-Antrag,
// GwG-Selbstauskunft und Verkäuferdaten. Leerraum und Kleinschreibung werden
// vereinheitlicht („ at“ → „AT“), unbekannte Codes sind ein Feldfehler.

import { z } from 'zod';
import { countryName, normalizeCountryIso } from '@/lib/countries';

export const COUNTRY_ISO_MESSAGE = 'Bitte einen gültigen Ländercode angeben, z. B. DE oder AT.';

export const isCountryIso = (code: string): boolean => countryName(code) !== undefined;

const normalized = z.string().transform((value) => normalizeCountryIso(value) ?? '');

/** Pflichtangabe. */
export const requiredCountryIso = normalized.refine(isCountryIso, COUNTRY_ISO_MESSAGE);

/** Leer bleibt '' (im Änderungsantrag: Angabe entfernen). */
export const countryIsoText = normalized.refine(
  (code) => code === '' || isCountryIso(code),
  COUNTRY_ISO_MESSAGE,
);

/** Formularfeld für die Speicherung: leer oder fehlend → null. */
export const nullableCountryIso = z.preprocess(
  (value) => value ?? '',
  countryIsoText.transform((code) => code || null),
);
