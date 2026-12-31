// =============================================================================
// Texte aus fremden Nachrichten für den Eingangskorb.
//
// Fachkatalog: MAIL-INBOX-001. Betreff, Adressen, Anhangsnamen und Mailtext
// stammen von beliebigen Absendern. PostgreSQL speichert kein NUL-Zeichen;
// alle Felder laufen deshalb vor dem Schreiben über diese Helfer.
// =============================================================================

import type { GeleseneNachricht } from '@taxtronik/lesedienst';
import { cleanText, truncate } from './foreign-text';

/** Angezeigte Textlänge in UTF-16-Einheiten; darüber gilt der Text als gekürzt. */
export const BODY_TEXT_MAX = 20_000;

/** Mailtext für den Eingangskorb; `truncated`, wenn das Original mehr enthält. */
export function inboundText({
  text,
  vollstaendig,
}: Pick<GeleseneNachricht, 'text' | 'vollstaendig'>): { text: string; truncated: boolean } {
  const body = truncate(cleanText(text), BODY_TEXT_MAX);
  return { text: body.text, truncated: body.truncated || !vollstaendig };
}
