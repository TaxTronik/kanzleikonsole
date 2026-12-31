/** Antworten einer Anforderung, die Kanzlei und Portal auf einmal zeigen. */
export const RESPONSES_CAP = 200;

/**
 * Gesamtzahl zu einer Liste, die höchstens `cap` Zeilen lädt. Gezählt wird erst, wenn sie voll ist.
 * Was ein Kontakt im Portal anlegt, hat keine Mengengrenze (docs/adr/0027); den Hinweis an der Liste
 * zeigt components/list-cap-note.tsx.
 */
export async function cappedTotal(
  rows: readonly unknown[],
  cap: number,
  count: () => Promise<number>,
): Promise<number> {
  return rows.length < cap ? rows.length : count();
}
