import { z } from 'zod';
import { cleanName } from './identity-subject';

/**
 * Unterscheiden sich gespeicherter und gesendeter Name nur in der Schreibweise, bleibt der
 * gespeicherte: Die Datenbank nähme sonst bei einer Änderung nur am PEP-Status oder Anteil
 * auch die Bestätigung des Ausweises zurück. `submitted` ist bereits vereinheitlicht.
 */
export function storedSpelling(stored: string, submitted: string): string {
  return cleanName(stored) === submitted ? stored : submitted;
}

/**
 * Personenname, wie ihn Ausweise und die Datenbank vergleichen: Aus Word oder PDF kopierte
 * geschützte Leerzeichen und zerlegte Umlaute werden beim Speichern vereinheitlicht.
 */
export function personNameSchema(maxLength: number) {
  return z.string().transform(cleanName).pipe(z.string().min(1).max(maxLength));
}
