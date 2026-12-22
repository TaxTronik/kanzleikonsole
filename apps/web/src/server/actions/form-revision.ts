import { createHash } from 'node:crypto';
import { ActionError } from './action-error';

// Formulare, die mehrere gespeicherte Werte auf einmal ersetzen, senden den Stand
// mit, aus dem ihre Vorbelegung stammt (`<FormRevision>` im Formular). Die Action
// liest den aktuellen Stand unter Sperre und lehnt ab, wenn er inzwischen ein
// anderer ist. Sonst setzt ein länger offenes Formular die Änderungen anderer
// Personen zurück, auch Felder, die niemand angefasst hat.

function canonical(value: unknown): unknown {
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value)) return value.map(canonical);
  if (value !== null && typeof value === 'object') {
    return Object.entries(value)
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([key, entry]) => [key, canonical(entry)]);
  }
  return value ?? null;
}

/** Vergleichswert der gespeicherten Angaben eines Formulars, unabhängig von der Schlüsselfolge. */
export function formRevision(values: object): string {
  return createHash('sha256')
    .update(JSON.stringify(canonical(values)))
    .digest('hex');
}

/**
 * Bricht ab, wenn der gesendete Stand fehlt oder nicht der gespeicherte ist.
 * `was` steht am Satzanfang: „Die Zuständigkeiten“.
 */
export function assertFormRevision(
  expected: string | null | undefined,
  stored: object,
  was: string,
): void {
  if (expected === formRevision(stored)) return;
  throw new ActionError(
    `${was} wurden inzwischen geändert. Bitte die Seite neu laden und die eigene Änderung erneut eintragen.`,
    'CONFLICT',
  );
}
