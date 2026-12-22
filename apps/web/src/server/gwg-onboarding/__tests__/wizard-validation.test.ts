import { describe, expect, it } from 'vitest';
import { fullIdentityViewport } from '@/lib/gwg/identity-viewport';
import {
  onboardingLegalEntityStepError,
  onboardingPersonIssues,
  onboardingRepresentativesStepError,
  type WizardOwnerInput,
} from '../wizard-validation';

function owner(overrides: Partial<WizardOwnerInput> = {}): WizardOwnerInput {
  return {
    id: 'owner-1',
    fullName: 'Ada Beispiel',
    birthDate: '1980-01-02',
    birthPlace: 'Berlin',
    nationality: 'DE',
    street: 'Testweg 1',
    postalCode: '10115',
    city: 'Berlin',
    countryIso: 'DE',
    sharePercent: '50',
    isPep: false,
    idType: 'PERSONALAUSWEIS',
    idNumber: 'ID-1',
    idIssuedBy: 'Berlin',
    idIssueDate: '2024-01-01',
    idExpiryDate: '2030-01-01',
    idFront: {
      documentId: '00000000-0000-4000-8000-000000000001',
      viewport: fullIdentityViewport('00000000-0000-4000-8000-000000000011', 'front'),
    },
    idBack: {
      documentId: '00000000-0000-4000-8000-000000000002',
      viewport: fullIdentityViewport('00000000-0000-4000-8000-000000000012', 'back'),
    },
    ...overrides,
  };
}

/** Offene Angaben einer einzelnen Person, wie sie der Personenschritt anzeigt. */
const ownerItems = (person: WizardOwnerInput) =>
  onboardingPersonIssues('NATPERS', [person], []).persons.flatMap((issue) => issue.items);

describe('wizard validation', () => {
  it('GWG-SELF-ONBOARDING-001 keeps manual full-original capture valid and explains a missing binding', () => {
    expect(ownerItems(owner())).toEqual([]);
    expect(
      ownerItems(owner({ idFront: { documentId: '00000000-0000-4000-8000-000000000001' } })),
    ).toEqual(['Foto der Vorderseite (bitte neu hochladen)']);
  });
  it('uses the submit owner schema for § 11 data', () => {
    expect(ownerItems(owner({ birthPlace: '' }))).toEqual(['Geburtsort']);
  });

  it('requires an explicit representative role decision', () => {
    expect(
      onboardingRepresentativesStepError(
        'JURPERS',
        [owner()],
        [
          {
            id: 'rep-1',
            fullName: '',
            linkedOwnerId: undefined,
            idType: 'PERSONALAUSWEIS',
            idNumber: '',
            idIssuedBy: '',
            idIssueDate: '',
            idExpiryDate: '',
            idFront: null,
            idBack: null,
          },
        ],
      ),
    ).toContain('ausdrücklich');
  });

  it('shares the legal-entity evidence gate', () => {
    // Registerauszug reicht — der Transparenzregister-Auszug ist bewusst
    // optional (kostenpflichtig, holt die Kanzlei selbst).
    expect(
      onboardingLegalEntityStepError({
        clientKind: 'JURPERS',
        noRegisterEntry: false,
        evidenceTypes: ['HANDELSREGISTERAUSZUG'],
      }),
    ).toBeNull();
    expect(
      onboardingLegalEntityStepError({
        clientKind: 'JURPERS',
        noRegisterEntry: false,
        evidenceTypes: [],
      }),
    ).toContain('Registerauszug');
  });
});
