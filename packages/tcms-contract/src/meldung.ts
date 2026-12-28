// =============================================================================
// Deutsche Meldungen ungültiger Eingaben: Die Prüfung einer Eingabe gibt
// `eingabeMeldung` als Fehlerkarte mit (`schema.safeParse(x, { error: eingabeMeldung })`),
// sonst stünde der englische Standardtext von zod in `felder` der Antwort. Eigene
// Meldungen am Schema haben Vorrang.
//
// Bewusst je Prüfung und nicht als globale Sprache von zod (`z.config`): Der Vertrag
// läuft auch in der kanzleikonsole und soll dort keine anderen Prüfungen verändern.
// =============================================================================

import type { z } from 'zod';
import { hoechstensZeichen, mindestensZeichen, zahl } from './zeichen';

type Roh<I extends z.core.$ZodIssueBase> = z.core.$ZodRawIssue<I>;

const PFLICHTFELD = 'Pflichtfeld.';
const UNGUELTIG = 'Ungültige Eingabe.';

function zuKlein(i: Roh<z.core.$ZodIssueTooSmall>): string {
  if (i.origin === 'string') {
    return i.exact ? `Genau ${zahl(i.minimum)} Zeichen.` : mindestensZeichen(i.minimum);
  }
  if (i.origin === 'array' || i.origin === 'set') {
    return Number(i.minimum) <= 1
      ? 'Mindestens ein Eintrag.'
      : `Mindestens ${zahl(i.minimum)} Einträge.`;
  }
  return i.inclusive === false
    ? `Muss größer als ${zahl(i.minimum)} sein.`
    : `Mindestens ${zahl(i.minimum)}.`;
}

function zuGross(i: Roh<z.core.$ZodIssueTooBig>): string {
  if (i.origin === 'string') {
    return i.exact ? `Genau ${zahl(i.maximum)} Zeichen.` : hoechstensZeichen(i.maximum);
  }
  if (i.origin === 'array' || i.origin === 'set') return `Höchstens ${zahl(i.maximum)} Einträge.`;
  return i.inclusive === false
    ? `Muss kleiner als ${zahl(i.maximum)} sein.`
    : `Höchstens ${zahl(i.maximum)}.`;
}

function falscherTyp(i: Roh<z.core.$ZodIssueInvalidType>): string {
  if (i.input === undefined || i.input === null) return PFLICHTFELD;
  if (i.expected === 'int') return 'Bitte eine ganze Zahl angeben.';
  return i.expected === 'number' ? 'Bitte eine Zahl angeben.' : UNGUELTIG;
}

const FORMAT: Readonly<Record<string, string>> = {
  date: 'Bitte ein gültiges Datum angeben.',
  datetime: 'Bitte einen gültigen Zeitpunkt angeben.',
  uuid: 'Ungültige ID.',
};

/** Fehlerkarte für zod: feste deutsche Texte, ohne den eingegebenen Wert. */
export const eingabeMeldung: z.core.$ZodErrorMap = (i) => {
  switch (i.code) {
    case 'invalid_type':
      return falscherTyp(i);
    case 'too_small':
      return zuKlein(i);
    case 'too_big':
      return zuGross(i);
    case 'invalid_format':
      return FORMAT[i.format] ?? 'Ungültiges Format.';
    case 'invalid_value':
      return 'Ungültige Auswahl.';
    case 'not_multiple_of':
      return `Muss ein Vielfaches von ${zahl(i.divisor)} sein.`;
    // Der Pfad nennt nur das Objekt; ohne die Namen fände niemand das Zusatzfeld.
    case 'unrecognized_keys':
      return `Unbekannte Felder: ${i.keys.join(', ')}.`;
    default:
      return UNGUELTIG;
  }
};
