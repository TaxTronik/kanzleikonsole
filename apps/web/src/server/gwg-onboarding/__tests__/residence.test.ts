// Fachkatalog: GWG-SELF-ONBOARDING-001
import { describe, expect, it } from 'vitest';
import { joinResidence, splitResidence } from '../residence';

describe('Wohnanschrift: speichern und wieder vorbelegen', () => {
  it.each([
    { street: 'Musterweg 1', postalCode: '10115', city: 'Berlin', countryIso: 'DE' },
    { street: 'Musterweg 1, Hinterhaus', postalCode: '10115', city: 'Berlin', countryIso: 'DE' },
    { street: 'Musterweg 1, 2. Stock', postalCode: '10115', city: 'Berlin', countryIso: 'DE' },
    { street: 'Platz 3, Haus A, App. 7', postalCode: '1010', city: 'Wien', countryIso: 'AT' },
    { street: 'Musterweg 1', postalCode: '60311', city: 'Frankfurt, Main', countryIso: 'DE' },
    { street: 'Musterweg 1', postalCode: '10115', city: 'Berlin', countryIso: 'Österreich' },
    { street: 'Gracht 5', postalCode: '1234 AB', city: 'Amsterdam', countryIso: 'NL' },
    { street: 'Vej 9', postalCode: '114 55', city: 'Stockholm', countryIso: 'SE' },
    { street: 'Musterweg 1', postalCode: 'D-10115', city: 'Bad Muster', countryIso: 'DE' },
    { street: 'Musterweg 1', postalCode: 'D 10115', city: 'Berlin', countryIso: 'DE' },
    { street: '5 Quay', postalCode: 'D02 AF30', city: 'Dublin', countryIso: 'IE' },
    { street: 'Triq 4', postalCode: 'VLT 1117', city: 'Valletta', countryIso: 'MT' },
    { street: '1 Road, Flat 2', postalCode: 'SW1A 1AA', city: 'London', countryIso: 'GB' },
    { street: 'Ulice 3', postalCode: '110 00', city: 'Praha 1', countryIso: 'CZ' },
  ])('ergibt für „$street, $postalCode $city, $countryIso“ dieselben Felder', (parts) => {
    expect(splitResidence(joinResidence(parts))).toEqual(parts);
  });

  it('liest auch eine frei erfasste Anschrift ohne Land', () => {
    expect(splitResidence('Musterweg 1, Hinterhaus, 10115 Berlin')).toEqual({
      street: 'Musterweg 1, Hinterhaus',
      postalCode: '10115',
      city: 'Berlin',
      countryIso: 'DE',
    });
    expect(splitResidence('B 7 Nord, Ulm')).toEqual({
      street: 'B 7 Nord',
      postalCode: '',
      city: 'Ulm',
      countryIso: 'DE',
    });
    expect(splitResidence('Musterweg 1, Ulm')).toEqual({
      street: 'Musterweg 1',
      postalCode: '',
      city: 'Ulm',
      countryIso: 'DE',
    });
    expect(splitResidence(null)).toEqual({
      street: '',
      postalCode: '',
      city: '',
      countryIso: 'DE',
    });
  });
});
