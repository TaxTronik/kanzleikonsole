// Gemeinsame Regeln für Name, Rechtsform und Anschrift des Mandanten: Anlage,
// Bearbeitung, Änderungsantrag und GwG-Selbstauskunft.

import { normalizeCountryIso } from '@/lib/countries';

const GWG_RELEVANT_FIELDS = ['name', 'kind', 'street', 'postalCode', 'city', 'countryIso'] as const;

export type GwgRelevantField = (typeof GWG_RELEVANT_FIELDS)[number];
type MasterData = Partial<Record<GwgRelevantField, string | null>>;

function comparable(field: GwgRelevantField, value: string | null | undefined): string | null {
  return field === 'countryIso' ? normalizeCountryIso(value) : value?.trim() || null;
}

/**
 * GWG-REVERIFICATION-VALIDITY-001: geänderte GwG-relevante Angaben. Leerraum am
 * Rand und die Schreibweise des Ländercodes („de“/„DE“) sind keine Änderung.
 * `after` darf nur einen Teil der Felder enthalten.
 */
export function changedGwgFields(before: MasterData, after: MasterData): GwgRelevantField[] {
  return GWG_RELEVANT_FIELDS.filter(
    (field) =>
      field in after && comparable(field, after[field]) !== comparable(field, before[field]),
  );
}

/**
 * P2-22: Format der Postleitzahl. Ohne Land gilt die deutsche Regel, weil es dann
 * überall als „DE“ behandelt wird; für andere Länder prüfen wir kein Format.
 */
export function postalCodeError(
  postalCode: string | null | undefined,
  countryIso: string | null | undefined,
): string | null {
  if (!postalCode || (countryIso || 'DE') !== 'DE') return null;
  return /^\d{5}$/.test(postalCode) ? null : 'Deutsche Postleitzahlen haben 5 Ziffern.';
}
