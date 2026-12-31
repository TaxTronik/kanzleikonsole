import { describe, it, expect } from 'vitest';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { Document, Packer, Paragraph } from 'docx';
import { mitLesedienst } from '@taxtronik/lesedienst/testing';
import {
  extractText,
  cleanup,
  htmlToText,
  TextExtractionFailedError,
  UnsupportedDocumentTypeError,
} from '../extract-text';

mitLesedienst();

/** Erzeugt ein minimales, echtes PDF — kein Fixture-Binary im Repo noetig. */
async function makePdf(lines: string[]): Promise<Buffer> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const page = doc.addPage([595, 842]);
  lines.forEach((line, i) => {
    page.drawText(line, { x: 50, y: 780 - i * 20, size: 12, font });
  });
  return Buffer.from(await doc.save());
}

describe('extractText', () => {
  it('gibt text/* normalisiert zurück (CRLF + Rand-Whitespace)', async () => {
    const out = await extractText(Buffer.from('Hallo\r\nWelt   \n'), 'text/plain');
    expect(out).toBe('Hallo\nWelt');
  });

  it('strippt geschützte Leerzeichen (U+00A0)', async () => {
    const nbsp = String.fromCharCode(0xa0);
    const out = await extractText(Buffer.from('A' + nbsp + 'B'), 'text/plain');
    expect(out).toBe('A B');
  });

  it('respektiert mime mit charset-Parameter', async () => {
    const out = await extractText(Buffer.from('x'), 'text/plain; charset=utf-8');
    expect(out).toBe('x');
  });

  // Gleiche Ursache wie beim BWA-Import (Vollprüfung 2026-12-21, M18): Jeder Text
  // galt als UTF-8, aus Umlauten in Windows-1252 wurden Ersatzzeichen.
  it('liest Textdateien in Windows-1252 mit Umlauten', async () => {
    const ansi = Buffer.from('Vergütung für Geschäftsführer, § 8 KStG', 'latin1');
    expect(await extractText(ansi, 'text/plain')).toBe('Vergütung für Geschäftsführer, § 8 KStG');
  });

  it('liest Text aus einem PDF', async () => {
    const pdf = await makePdf(['Mandat Beispiel GmbH', 'Betreff: Jahresabschluss 2025']);
    const out = await extractText(pdf, 'application/pdf');
    expect(out).toContain('Mandat Beispiel GmbH');
    expect(out).toContain('Jahresabschluss 2025');
  });

  it('liest Text aus einer DOCX-Datei', async () => {
    const docx = await Packer.toBuffer(
      new Document({
        sections: [
          { children: [new Paragraph('Sachverhalt Beispiel'), new Paragraph('Zweite Zeile')] },
        ],
      }),
    );
    const out = await extractText(
      docx,
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    );
    expect(out).toContain('Sachverhalt Beispiel');
    expect(out).toContain('Zweite Zeile');
  });

  it('übernimmt Zeichenreferenzen, die im Word-Dokument als Text stehen, unverändert', async () => {
    const docx = await Packer.toBuffer(
      new Document({
        sections: [{ children: [new Paragraph('Platzhalter &lt;Betrag&gt; und &#9999999999;')] }],
      }),
    );
    const out = await extractText(
      docx,
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    );
    expect(out).toBe('Platzhalter &lt;Betrag&gt; und &#9999999999;');
  });

  it('entfernt NUL-Zeichen, die PostgreSQL nicht speichern kann', async () => {
    expect(await extractText(Buffer.from('Sach\0verhalt'), 'text/plain')).toBe('Sachverhalt');
  });

  it('meldet beschädigte PDFs als nicht lesbar statt mit Parser-Details', async () => {
    const error = await extractText(Buffer.from('%PDF-1.7 kaputt'), 'application/pdf').catch(
      (e: unknown) => e,
    );
    expect(error).toBeInstanceOf(TextExtractionFailedError);
    expect(error).toBeInstanceOf(UnsupportedDocumentTypeError);
  });

  it('wirft UnsupportedDocumentTypeError bei Alt-.doc', async () => {
    await expect(extractText(Buffer.from('x'), 'application/msword')).rejects.toBeInstanceOf(
      UnsupportedDocumentTypeError,
    );
  });

  it('wirft UnsupportedDocumentTypeError bei unbekanntem Typ', async () => {
    await expect(extractText(Buffer.from('x'), 'image/png')).rejects.toBeInstanceOf(
      UnsupportedDocumentTypeError,
    );
  });
});

describe('cleanup', () => {
  it('kollabiert Leerzeilen-Ketten (Seitenumbruch-Lücken) auf eine Leerzeile', () => {
    expect(cleanup('A\n\n\n\n\nB')).toBe('A\n\nB');
  });

  it('entfernt Form-Feed (Seitenumbruch) als Absatz', () => {
    expect(cleanup('A\fB')).toBe('A\n\nB');
  });

  it('entfernt reine Seitenzahl-Zeilen', () => {
    expect(cleanup('Text\n\n12\n\nWeiter\n\n- 3 -\n\nSeite 4 von 9\n\nEnde')).toBe(
      'Text\n\nWeiter\n\nEnde',
    );
  });

  it('setzt am Zeilenende getrennte Wörter wieder zusammen (klein-klein)', () => {
    expect(cleanup('Gewinn-\nausschüttung')).toBe('Gewinnausschüttung');
  });

  it('verschmilzt KEINE echten Bindestrich-Komposita am Zeilenende vor Großbuchstabe', () => {
    // "GmbH-\nGeschäftsführer" → Großbuchstabe nach Umbruch: nicht zusammenfassen.
    expect(cleanup('GmbH-\nGeschäftsführer')).toBe('GmbH-\nGeschäftsführer');
  });

  it('strippt Soft-Hyphen + Zero-Width + Mehrfach-Leerzeichen', () => {
    expect(cleanup('Be­trag​   X')).toBe('Betrag X');
  });
});

describe('htmlToText', () => {
  it('ersetzt Bilder durch [Grafik]-Platzhalter', () => {
    expect(htmlToText('<p>Vor<img src="" />Nach</p>').includes('[Grafik]')).toBe(true);
  });

  it('macht aus Absätzen/Listen/Tabellen lesbaren Text', () => {
    const html =
      '<p>Absatz eins.</p><ul><li>Punkt A</li><li>Punkt B</li></ul><table><tr><td>Zelle1</td><td>Zelle2</td></tr></table>';
    const out = cleanup(htmlToText(html));
    expect(out).toContain('Absatz eins.');
    expect(out).toContain('- Punkt A');
    expect(out).toContain('- Punkt B');
    expect(out).toContain('Zelle1');
    expect(out).toContain('Zelle2');
  });

  it('dekodiert HTML-Entities', () => {
    expect(htmlToText('<p>A &amp; B &#167; 8 &quot;X&quot;</p>')).toContain('A & B § 8 "X"');
  });

  it('löst Zeichenreferenzen genau einmal auf', () => {
    expect(htmlToText('&amp;lt;Betrag&amp;gt; &amp;amp; Co &amp;#60; &amp;nbsp;')).toBe(
      '&lt;Betrag&gt; &amp; Co &#60; &nbsp;',
    );
  });

  it.each(['&#9999999999;', '&#x110000;', '&#0;', '&#xD83D;'])(
    'ersetzt die ungültige Zeichenreferenz %s statt abzubrechen',
    (referenz) => {
      expect(htmlToText(`Sach${referenz}verhalt`)).toBe('Sach\ufffdverhalt');
    },
  );
});
