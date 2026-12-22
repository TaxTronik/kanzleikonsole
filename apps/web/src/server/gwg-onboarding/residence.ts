// GWG-SELF-ONBOARDING-001: Die Wohnanschrift ist im Prüfdatensatz eine Zeile,
// im öffentlichen Formular vier Felder. Beide Richtungen stehen zusammen, damit
// eine erneute Vorbelegung dieselben Felder ergibt.

export interface ResidenceParts {
  street: string;
  postalCode: string;
  city: string;
  countryIso: string;
}

const DEFAULT_COUNTRY = 'DE';
const COUNTRY_CODE = /^[A-Z]{2,3}$/;
/** „10115 Berlin“, „D 10115 Berlin“, „1234 AB Amsterdam“, „SW1A 1AA London“, „D02 AF30 Dublin“. */
const POSTAL_CODE_AND_CITY =
  /^((?:[A-Z]{1,4}\s(?=\d{3}))?\S*\d\S*(?:\s(?:[A-Z]{2}|\S*\d\S*))?)\s+(.+)$/;

export function joinResidence({ street, postalCode, city, countryIso }: ResidenceParts): string {
  return [
    street.trim(),
    [postalCode.trim(), city.trim()].filter(Boolean).join(' '),
    countryIso.trim(),
  ]
    .filter(Boolean)
    .join(', ');
}

function endsWithCountry(parts: string[]): boolean {
  const last = parts.at(-1) ?? '';
  if (parts.length < 2 || /\d/.test(last)) return false;
  return (
    COUNTRY_CODE.test(last) || (parts.length > 2 && POSTAL_CODE_AND_CITY.test(parts.at(-2) ?? ''))
  );
}

/**
 * Liest die Zeile von hinten: Land, dann PLZ und Ort; alles davor ist die
 * Straße, auch mit eigenen Kommas („Musterweg 1, Hinterhaus“).
 */
export function splitResidence(value: string | null): ResidenceParts {
  const parts = (value ?? '')
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean);
  const countryIso = endsWithCountry(parts) ? parts.pop()! : DEFAULT_COUNTRY;
  if (parts.length < 2) return { street: parts[0] ?? '', postalCode: '', city: '', countryIso };

  let cityIndex = parts.length - 1;
  while (cityIndex > 0 && !POSTAL_CODE_AND_CITY.test(parts[cityIndex]!)) cityIndex -= 1;
  const match = cityIndex > 0 ? POSTAL_CODE_AND_CITY.exec(parts[cityIndex]!) : null;
  if (!match) {
    return {
      street: parts.slice(0, -1).join(', '),
      postalCode: '',
      city: parts.at(-1)!,
      countryIso,
    };
  }
  return {
    street: parts.slice(0, cityIndex).join(', '),
    postalCode: match[1]!,
    city: [match[2]!, ...parts.slice(cityIndex + 1)].join(', '),
    countryIso,
  };
}
