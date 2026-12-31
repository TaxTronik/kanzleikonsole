// =============================================================================
// Dokument -> Klartext für den Subsumtions-Workspace.
//
// Liefert den Text aus PDF und Word-.docx, damit der
// Berater einen Sachverhalt nicht abtippen muss. Der extrahierte Text ist nur
// ein EDITOR-SEED — analysiert (und gehasht) wird am Ende der vom Berater final
// bearbeitete Text.
//
// DOCX kommt als HTML (Struktur bleibt erhalten: Absätze, Listen,
// Tabellen) → htmlToText. Bilder werden NICHT analysierbar — sie hinterlassen
// einen sichtbaren `[Grafik]`-Platzhalter, damit der Berater weiß, dass dort
// etwas war (statt stiller Lücke). `cleanup()` räumt Whitespace-Artefakte auf:
// Leerzeilen-Ketten (Seitenumbrüche), Seitenzahl-Zeilen, Soft-Hyphens, am
// Zeilenende getrennte Wörter (nur Kleinbuchstaben, konservativ).
//
// Für bereits hochgeladene Mandanten-Dokumente liefert
// `fetchObjectBytes(bucket, storageKey)` (@taxtronik/storage) die Bytes.
//
// PDF und DOCX liest der Lesedienst (packages/lesedienst); hier wird nur seine
// Ausgabe aufbereitet (htmlToText, cleanup).
// =============================================================================

import { leseDocxHtml, LesedienstFehler, lesePdfText } from '@taxtronik/lesedienst';
import { decodeEntities } from '@taxtronik/rss';
import { dekodiereText } from '@/lib/text-dekodieren';

export class UnsupportedDocumentTypeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'UnsupportedDocumentTypeError';
  }
}

/** Datei ließ sich innerhalb der Grenzen nicht lesen (beschädigt, zu komplex, verschlüsselt). */
export class TextExtractionFailedError extends UnsupportedDocumentTypeError {
  constructor() {
    super(
      'Der Text konnte nicht ausgelesen werden (Datei beschädigt, verschlüsselt oder zu komplex).',
    );
    this.name = 'TextExtractionFailedError';
  }
}

/** Ohne Urteil über die Datei bleibt der Fehler des Lesediensts stehen: Ein neuer Versuch kann gelingen. */
async function lies(datei: Buffer, lesen: (datei: Uint8Array) => Promise<string>): Promise<string> {
  try {
    return await lesen(datei);
  } catch (e) {
    throw e instanceof LesedienstFehler && e.urteil ? new TextExtractionFailedError() : e;
  }
}

const PDF_MIME = 'application/pdf';
const DOCX_MIME = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const DOC_MIME = 'application/msword';

const NBSP = '\u00a0';
// Unsichtbare Zeichen (Zero-Width + Soft-Hyphen) und NUL, das PostgreSQL nicht
// speichert, per Code-Point gebaut, damit die Quelle ASCII bleibt (keine
// literalen Steuerzeichen im Code).
const INVISIBLE = new RegExp(
  '[' +
    [0x0000, 0x200b, 0x200c, 0x200d, 0x2060, 0xfeff, 0x00ad]
      .map((c) => String.fromCharCode(c))
      .join('') +
    ']',
  'g',
);

/** mammoth-HTML → strukturierter Klartext (Bild→Platzhalter, Tabelle→Zellen). */
export function htmlToText(html: string): string {
  let s = html;
  s = s.replace(/<img\b[^>]*>/gi, ' [Grafik] ');
  s = s.replace(/<br\s*\/?>/gi, '\n');
  s = s.replace(/<li\b[^>]*>/gi, '\n- ');
  // Tabellen: Zellen mit Strich trennen, Zeilen mit Umbruch.
  s = s.replace(/<\/(?:td|th)>\s*<(?:td|th)\b[^>]*>/gi, '  │  ');
  s = s.replace(/<\/tr>/gi, '\n');
  // Block-Enden → Absatz.
  s = s.replace(/<\/(?:p|h[1-6]|ul|ol|table|div|blockquote|tr|li)>/gi, '\n\n');
  s = s.replace(/<[^>]+>/g, '');
  // Gemeinsame Auflösung mit dem RSS-Import: jede Referenz genau einmal,
  // ungültige und nicht speicherbare Zeichen werden zu U+FFFD.
  return decodeEntities(s.replace(/&nbsp;/g, ' '));
}

/**
 * Räumt extrahierten Text auf — gemeinsam für PDF/DOCX/Text:
 * Zeilenenden, NUL, NBSP/Zero-Width, Soft-Hyphen, Form-Feed (Seitenumbruch),
 * mehrfache Leerzeichen, Seitenzahl-Zeilen, am Zeilenende getrennte Wörter,
 * Leerzeilen-Ketten. Bewusst KEIN aggressives Reflow (s. Modul-Kopf).
 */
export function cleanup(text: string): string {
  return (
    text
      .replace(/\r\n?/g, '\n')
      .split(NBSP)
      .join(' ')
      .replace(INVISIBLE, '')
      // Form-Feed / Vertical-Tab (Seitenumbruch) → Absatz.
      .replace(/[\f\v]+/g, '\n\n')
      // Am Zeilenende getrenntes Wort wieder zusammensetzen (nur klein-klein,
      // konservativ — vermeidet das Verschmelzen echter Bindestrich-Komposita).
      .replace(/(\p{Ll})-\n(\p{Ll})/gu, '$1$2')
      // Trailing Whitespace je Zeile.
      .replace(/[ \t]+$/gm, '')
      // Mehrfach-Leerzeichen (PDF-Layout) → eins.
      .replace(/ {2,}/g, ' ')
      // Reine Seitenzahl-Zeilen entfernen ("12", "- 12 -", "Seite 12 von 34").
      .replace(/^[ \t]*(?:seite\s+)?\d{1,4}(?:\s+von\s+\d{1,4})?[ \t]*$/gim, '')
      .replace(/^[ \t]*[-–—][ \t]*\d{1,4}[ \t]*[-–—][ \t]*$/gm, '')
      // Leerzeilen-Ketten (Seitenumbruch-Lücken) → max. eine Leerzeile.
      .replace(/\n[ \t]*\n(?:[ \t]*\n)+/g, '\n\n')
      .trim()
  );
}

export async function extractText(bytes: Buffer, mime: string): Promise<string> {
  const m = mime.split(';')[0]!.trim().toLowerCase();

  if (m === PDF_MIME) {
    return cleanup(await lies(bytes, lesePdfText));
  }

  if (m === DOCX_MIME) {
    return cleanup(htmlToText(await lies(bytes, leseDocxHtml)));
  }

  if (m === DOC_MIME) {
    throw new UnsupportedDocumentTypeError(
      'Das alte .doc-Format wird nicht unterstützt — bitte als .docx oder PDF speichern.',
    );
  }

  if (m.startsWith('text/')) {
    return cleanup(dekodiereText(bytes));
  }

  throw new UnsupportedDocumentTypeError(`Nicht unterstützter Dokumenttyp: ${mime}`);
}
