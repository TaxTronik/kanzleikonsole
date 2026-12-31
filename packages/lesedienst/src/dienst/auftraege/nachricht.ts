// Fachkatalog: MAIL-INBOX-001. Zerlegt eine Mail; Bereinigung und Grenzen des
// Eingangskorbs setzt der Worker (packages/mail).

import type { ParsedMail, SimpleParserOptions } from 'mailparser';
import type { Ergebnis } from '../../antworten';
import { kuerze, MAX_ANHAENGE, MAX_MAILTEXT } from '../../protokoll';
import type { Gelesen } from './ergebnis';

const { simpleParser } = await import('mailparser');

/** Obergrenze für die Umwandlung von HTML in Text. */
const HTML_TO_TEXT_MAX = 1024 * 1024;

/**
 * Der erste Durchlauf wandelt kein HTML um (Grenze 0): Er meldet nur in
 * `textConversionError`, ob ein HTML-Teil ohne Textfassung vorhanden ist.
 */
const MAIL_PARSER_OPTIONS = {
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
 * umgewandelt. `vollstaendig` ist falsch, wenn ein HTML-Teil unlesbar blieb.
 */
async function liesText(
  source: Buffer,
  parsed: ParsedMail,
): Promise<{ text: string; vollstaendig: boolean }> {
  const plain = parsed.text ?? '';
  const htmlOnly = plain.trim() === '' && htmlLength(parsed) > 0;
  if (!htmlOnly && !parsed.textConversionError) return { text: plain, vollstaendig: true };
  if (htmlLength(parsed) > HTML_TO_TEXT_MAX) return { text: plain, vollstaendig: false };
  try {
    const converted = await simpleParser(
      htmlOnly && typeof parsed.html === 'string' ? htmlOnlyMessage(parsed.html) : source,
      { ...MAIL_PARSER_OPTIONS, maxHtmlLengthToParse: HTML_TO_TEXT_MAX },
    );
    return { text: converted.text ?? plain, vollstaendig: !converted.textConversionError };
  } catch {
    // Nicht umwandelbares HTML darf die Nachricht nicht aufhalten; sie erscheint als unvollständig.
    return { text: plain, vollstaendig: false };
  }
}

export async function liesNachricht(source: Buffer): Promise<Gelesen<Ergebnis<'nachricht'>>> {
  const parsed = await simpleParser(source, MAIL_PARSER_OPTIONS);
  const { text, vollstaendig } = await liesText(source, parsed);
  const empfaenger = Array.isArray(parsed.to)
    ? parsed.to.map((recipient) => recipient.text).join(', ')
    : (parsed.to?.text ?? '');
  const zuViele = parsed.attachments.length > MAX_ANHAENGE;
  return {
    kopf: {
      absender: kuerze(parsed.from?.text ?? ''),
      empfaenger: kuerze(empfaenger),
      text: text.slice(0, MAX_MAILTEXT),
      vollstaendig: vollstaendig && text.length <= MAX_MAILTEXT,
      anhaenge: zuViele ? null : parsed.attachments.map(({ filename }) => kuerze(filename ?? '')),
    },
    teile: zuViele ? [] : parsed.attachments.map(({ content }) => content),
  };
}
