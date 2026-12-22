import { normalizeCountryIso } from '@/lib/countries';
import { changedGwgFields, type GwgRelevantField } from '@/server/clients/master-data';

export interface OnboardingMasterDataInput {
  companyName: string;
  street: string;
  postalCode: string;
  city: string;
  countryIso: string;
  vatId?: string;
}

export interface CurrentOnboardingClientMasterData {
  name: string;
  street: string | null;
  postalCode: string | null;
  city: string | null;
  countryIso: string | null;
  vatId?: string | null;
}

export interface OnboardingClientMasterSnapshot {
  name: string;
  street: string;
  postalCode: string;
  city: string;
  countryIso: string;
}

export interface OnboardingClientMasterChange {
  before: CurrentOnboardingClientMasterData;
  after: OnboardingClientMasterSnapshot;
  changedFields: GwgRelevantField[];
}

/** Builds the normalized client snapshot and the exact field-level audit diff. */
export function buildOnboardingClientMasterChange(
  current: CurrentOnboardingClientMasterData,
  submitted: OnboardingMasterDataInput,
): OnboardingClientMasterChange {
  const before = {
    name: current.name,
    street: current.street,
    postalCode: current.postalCode,
    city: current.city,
    countryIso: current.countryIso,
  };
  const after = {
    name: submitted.companyName.trim(),
    street: submitted.street.trim(),
    postalCode: submitted.postalCode.trim(),
    city: submitted.city.trim(),
    countryIso: normalizeCountryIso(submitted.countryIso) ?? '',
  };
  return { before, after, changedFields: changedGwgFields(before, after) };
}
