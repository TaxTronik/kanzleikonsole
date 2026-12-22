// =============================================================================
// Texte aus fremden Nachrichten für den Eingangskorb.
//
// Fachkatalog: MAIL-INBOX-001. Betreff, Adressen, Anhangsnamen und Mailtext
// stammen von beliebigen Absendern. PostgreSQL speichert kein NUL-Zeichen;
// alle Felder laufen deshalb vor dem Schreiben über diese Helfer.
// =============================================================================

import { simpleParser, type ParsedMail, type SimpleParserOptions } from 'mailparser';
import { cleanText, truncate } from './foreign-text';

/** Angezeigte Textlänge in UTF-16-Einheiten; darüber gilt der Text als gekürzt. */
export const BODY_TEXT_MAX = 20_000;
/** Obergrenze für die Umwandlung von HTML in Text (läuft im Prozess des Workers). */
const HTML_TO_TEXT_MAX = 1024 * 1024;

/**
 * Der erste Durchlauf wandelt kein HTML um (Grenze 0): Er meldet nur in
 * `textConversionError`, ob ein HTML-Teil ohne Textfassung vorhanden ist.
 */
export const MAIL_PARSER_OPTIONS = {
  maxHtmlLengthToParse: 0,
  skipTextToHtml: true,
  skipImageLinks: true,
} satisfies SimpleParserOptions;

function htmlLength(parsed: ParsedMail): number {
  return typeof parsed.html === 'string' ? parsed.html.length : 0;
}

/** Eine Nachricht, deren einziger Inhalt dieses HTML ist, für den Umwandler von mailparser. */
function htmlOnlyMessage(html: string): Buffer {
  return Buffer.concat([
    Buffer.from('Content-Type: text/html; charset=utf-8\r\nContent-Transfer-Encoding: base64\r\n'),
    Buffer.from('\r\n'),
    Buffer.from(Buffer.from(html, 'utf8').toString('base64')),
  ]);
}

/**
 * Textfassung aller Teile. mailparser wandelt HTML neben Anhängen nicht selbst
 * um, wenn die Nachricht gar keinen Textteil hat; dann wird das HTML einzeln
 * umgewandelt. `complete` ist falsch, wenn ein HTML-Teil unlesbar blieb.
 */
async function readableText(
  source: Buffer,
  parsed: ParsedMail,
): Promise<{ text: string; complete: boolean }> {
  const plain = parsed.text ?? '';
  const htmlOnly = plain.trim() === '' && htmlLength(parsed) > 0;
  if (!htmlOnly && !parsed.textConversionError) return { text: plain, complete: true };
  if (htmlLength(parsed) > HTML_TO_TEXT_MAX) return { text: plain, complete: false };
  try {
    const converted = await simpleParser(
      htmlOnly && typeof parsed.html === 'string' ? htmlOnlyMessage(parsed.html) : source,
      { ...MAIL_PARSER_OPTIONS, maxHtmlLengthToParse: HTML_TO_TEXT_MAX },
    );
    return { text: converted.text ?? plain, complete: !converted.textConversionError };
  } catch {
    // Nicht umwandelbares HTML darf die Nachricht nicht aufhalten; sie erscheint als unvollständig.
    return { text: plain, complete: false };
  }
}

/** Mailtext für den Eingangskorb; `truncated`, wenn das Original mehr enthält. */
export async function extractMailText(
  source: Buffer,
  parsed: ParsedMail,
): Promise<{ text: string; truncated: boolean }> {
  const { text, complete } = await readableText(source, parsed);
  const body = truncate(cleanText(text), BODY_TEXT_MAX);
  return { text: body.text, truncated: body.truncated || !complete };
}
