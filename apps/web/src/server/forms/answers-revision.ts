import type { FormFieldType } from '@prisma/client';
import { assertFormRevision, formRevision } from '@/server/actions/form-revision';

// Entwurf und Abgabe ersetzen alle Antworten eines Formulars. Haben mehrere
// Kontakte des Mandanten es offen, setzte das zweite Speichern sonst die Angaben
// des ersten zurück.

type Fields = ReadonlyArray<{ key: string; type: FormFieldType }>;
type Answers = Readonly<Record<string, unknown>>;

/** Dateien speichert der Upload selbst; ihren Stand prüft `validateAnswersTx`. */
function ohneDateien(fields: Fields, answers: Answers): Answers {
  const dateien = new Set(fields.filter((f) => f.type === 'FILE').map((f) => f.key));
  return Object.fromEntries(
    Object.entries(answers).filter(([key, value]) => !dateien.has(key) && value !== undefined),
  );
}

export function answersRevision(fields: Fields, answers: Answers): string {
  return formRevision(ohneDateien(fields, answers));
}

/**
 * Bricht ab, wenn die gespeicherten Antworten weder der geladene Stand noch die
 * gesendeten sind. Letzteres ist die Wiederholung nach einer verlorenen Antwort.
 */
export function assertAnswersUnchanged(
  fields: Fields,
  stored: Answers,
  input: { answers: Answers; expectedRevision?: string | undefined },
): void {
  if (!input.expectedRevision) return;
  if (answersRevision(fields, input.answers) === answersRevision(fields, stored)) return;
  assertFormRevision(input.expectedRevision, ohneDateien(fields, stored), 'Die Angaben');
}
