// Fachkatalog: GWG-SELF-ONBOARDING-001
import { describe, expect, it } from 'vitest';
import { toClientMasterSnapshot } from '../submission-master-data';

describe('toClientMasterSnapshot', () => {
  it('gibt die Stammdaten in der gespeicherten Form weiter und sonst nichts', () => {
    const submitted = {
      companyName: '  Neue Beispiel GmbH ',
      street: ' Altweg 1 ',
      postalCode: ' 10115 ',
      city: ' Hamburg ',
      countryIso: ' de ',
      // Steuerangaben gehören nicht in die Selbstauskunft.
      vatId: 'DE999999999',
    };
    expect(toClientMasterSnapshot(submitted)).toEqual({
      name: 'Neue Beispiel GmbH',
      street: 'Altweg 1',
      postalCode: '10115',
      city: 'Hamburg',
      countryIso: 'DE',
    });
  });
});
