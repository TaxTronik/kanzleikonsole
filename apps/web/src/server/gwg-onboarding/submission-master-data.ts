import { normalizeCountryIso } from '@/lib/countries';

export interface OnboardingMasterDataInput {
  companyName: string;
  street: string;
  postalCode: string;
  city: string;
  countryIso: string;
}

/**
 * Eingereichte Stammdaten in der gespeicherten Form. Was sich gegenüber dem Mandanten ändert,
 * stellt die Datenbank fest (GWG-REVERIFICATION-VALIDITY-001).
 */
export function toClientMasterSnapshot(submitted: OnboardingMasterDataInput) {
  return {
    name: submitted.companyName.trim(),
    street: submitted.street.trim(),
    postalCode: submitted.postalCode.trim(),
    city: submitted.city.trim(),
    countryIso: normalizeCountryIso(submitted.countryIso) ?? '',
  };
}
