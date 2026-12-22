// =============================================================================
// Unit-Tests: MIME-Whitelist für Inline-Previews (preview-mime.ts).
//
// Sicherheitskern: text/html, SVG & Co. dürfen NIE inline ausgeliefert werden
// (Stored-XSS über hochgeladene Dateien), und text/plain bekommt seit
// Audit 2026-06 Befund 4 zusätzlich `Content-Security-Policy: sandbox` —
// die Inline-Anzeige hängt damit nicht mehr allein an nosniff.
//
// sanitizeFilenameForHeader (@taxtronik/storage) läuft echt mit: Kürzung und
// Endung des Dateinamens greifen ineinander.
// =============================================================================

import { describe, it, expect } from 'vitest';

import {
  attachmentDisposition,
  downloadNameMime,
  effectiveDocumentMime,
  filenameWithExtension,
  hasInlinePreview,
  isInlineSafeMime,
  isLikelyPoaPdf,
  previewContentType,
  previewDisposition,
  previewSecurityHeaders,
} from '../preview-mime';

describe('isInlineSafeMime', () => {
  it('Whitelist: PDF, Bilder, text/plain → true', () => {
    for (const m of [
      'application/pdf',
      'image/png',
      'image/jpeg',
      'image/gif',
      'image/webp',
      'text/plain',
    ]) {
      expect(isInlineSafeMime(m)).toBe(true);
    }
  });

  it('aktive Inhalte: text/html, SVG, JS, XML → false', () => {
    for (const m of [
      'text/html',
      'application/xhtml+xml',
      'image/svg+xml',
      'application/javascript',
      'application/xml',
    ]) {
      expect(isInlineSafeMime(m)).toBe(false);
    }
  });

  it('normalisiert Parameter und Groß-/Kleinschreibung', () => {
    expect(isInlineSafeMime('text/plain; charset=utf-8')).toBe(true);
    expect(isInlineSafeMime('TEXT/PLAIN')).toBe(true);
    expect(isInlineSafeMime('text/HTML; charset=utf-8')).toBe(false);
  });

  it('leer/null/undefined → false (fail-closed)', () => {
    expect(isInlineSafeMime(null)).toBe(false);
    expect(isInlineSafeMime(undefined)).toBe(false);
    expect(isInlineSafeMime('')).toBe(false);
  });
});

describe('previewDisposition / previewContentType', () => {
  it('sichere MIME → inline mit Original-Content-Type', () => {
    expect(previewDisposition('application/pdf', 'Bescheid')).toBe(
      'inline; filename="Bescheid.pdf"',
    );
    expect(previewContentType('application/pdf')).toBe('application/pdf');
  });

  it('unsichere MIME → attachment + application/octet-stream', () => {
    expect(previewDisposition('text/html', 'boese')).toMatch(/^attachment; /);
    expect(previewContentType('text/html')).toBe('application/octet-stream');
  });

  it('alte/falsch gespeicherte PDFs werden anhand MIME-Variante oder Dateiname inline dargestellt', () => {
    expect(previewContentType('application/x-pdf', 'Vollmacht')).toBe('application/pdf');
    expect(previewDisposition('application/octet-stream', 'Vollmacht.pdf')).toBe(
      'inline; filename="Vollmacht.pdf"',
    );
    expect(previewContentType('application/octet-stream', 'Vollmacht.pdf')).toBe('application/pdf');
  });
});

describe('effectiveDocumentMime', () => {
  it('erzwingt PDF fuer Vollmachten, auch wenn alte Metadaten octet-stream sagen', () => {
    expect(
      effectiveDocumentMime({
        mimeType: 'application/octet-stream',
        title: 'Vollmacht Test GmbH',
        classification: 'GOBD_CONTRACT',
      }),
    ).toBe('application/pdf');
    expect(effectiveDocumentMime({ mimeType: null, title: 'sonstiges', isPoaDocument: true })).toBe(
      'application/pdf',
    );
  });

  it('liefert eine Vollmacht mit bekanntem anderem Typ nicht als PDF aus', () => {
    const vollmacht = { title: 'Vollmacht Muster', classification: 'GOBD_CONTRACT' };
    const docx = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
    for (const source of [vollmacht, { title: 'Vertretung', isPoaDocument: true }]) {
      expect(effectiveDocumentMime({ ...source, mimeType: docx })).toBe('application/octet-stream');
      expect(downloadNameMime({ ...source, mimeType: docx })).toBe(docx);
      expect(effectiveDocumentMime({ ...source, mimeType: 'image/jpeg' })).toBe('image/jpeg');
      expect(effectiveDocumentMime({ ...source, mimeType: 'text/html' })).toBe(
        'application/octet-stream',
      );
      expect(effectiveDocumentMime({ ...source, mimeType: 'application/x-pdf' })).toBe(
        'application/pdf',
      );
    }
    expect(hasInlinePreview({ ...vollmacht, mimeType: docx })).toBe(false);
  });

  it('wendet die Vollmacht-Heuristik nicht auf beliebige GoBD-Vertraege an', () => {
    expect(isLikelyPoaPdf({ title: 'Beratungsvertrag', classification: 'GOBD_CONTRACT' })).toBe(
      false,
    );
    expect(
      effectiveDocumentMime({
        mimeType: 'text/html',
        title: 'Beratungsvertrag',
        classification: 'GOBD_CONTRACT',
      }),
    ).toBe('application/octet-stream');
  });
});

describe('filenameWithExtension', () => {
  it('ergänzt die kanonische Endung aus der MIME', () => {
    expect(filenameWithExtension('Bescheid 2025', 'application/pdf')).toBe('Bescheid 2025.pdf');
    expect(filenameWithExtension('notizen', 'text/plain; charset=utf-8')).toBe('notizen.txt');
  });

  it('lässt vorhandene korrekte Endung (case-insensitive) stehen', () => {
    expect(filenameWithExtension('scan.PDF', 'application/pdf')).toBe('scan.PDF');
  });

  it('unbekannte MIME / leerer Name → kein Raten', () => {
    expect(filenameWithExtension('blob', 'application/x-unbekannt')).toBe('blob');
    expect(filenameWithExtension('   ', 'application/pdf')).toBe('download.pdf');
  });
});

describe('previewSecurityHeaders (Audit 2026-06 Befund 4)', () => {
  it('text/plain → CSP sandbox (auch mit charset-Parameter / Großschreibung)', () => {
    expect(previewSecurityHeaders('text/plain')).toEqual({
      'content-security-policy': 'sandbox',
    });
    expect(previewSecurityHeaders('text/plain; charset=utf-8')).toEqual({
      'content-security-policy': 'sandbox',
    });
    expect(previewSecurityHeaders('TEXT/PLAIN')).toEqual({
      'content-security-policy': 'sandbox',
    });
  });

  it('PDF bleibt ohne sandbox (Chromium-PDF-Viewer würde sonst blockieren)', () => {
    expect(previewSecurityHeaders('application/pdf')).toEqual({});
  });

  it('Bilder und unsichere MIME (laufen ohnehin als attachment) → keine Extra-Header', () => {
    expect(previewSecurityHeaders('image/png')).toEqual({});
    expect(previewSecurityHeaders('text/html')).toEqual({});
  });
});

describe('Dateiname im Download', () => {
  const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

  it('richtet die Endung nach dem gespeicherten Typ, nicht nach dem neutralen Transporttyp', () => {
    expect(downloadNameMime({ mimeType: DOCX, title: 'Brief' })).toBe(DOCX);
    expect(downloadNameMime({ mimeType: 'text/csv', title: 'Liste' })).toBe('text/csv');
    expect(downloadNameMime({ mimeType: null, title: 'Unbekannt' })).toBeNull();
    // Vollmachten werden als PDF ausgeliefert, auch wenn ihr Typ fehlt.
    expect(downloadNameMime({ mimeType: null, title: 'x', isPoaDocument: true })).toBe(
      'application/pdf',
    );
  });

  it('kürzt lange Titel vor der Endung', () => {
    const lang = 'Ä'.repeat(300);
    for (const [mimeType, extension] of [
      [DOCX, '.docx'],
      ['image/tiff', '.tiff'],
      ['application/pdf', '.pdf'],
    ] as const) {
      const name = /filename="([^"]*)"$/.exec(attachmentDisposition(lang, mimeType))![1]!;
      expect(name).toHaveLength(200);
      expect(name.endsWith(`Ä${extension}`)).toBe(true);
      expect(previewDisposition(mimeType, `${lang}${extension}`)).toContain(`${extension}"`);
    }
  });

  it('behält Endung und Schutz vor Steuerzeichen auch bei fremden Zeichen im Titel', () => {
    expect(attachmentDisposition('Vollmacht — 2026\r\nX-Fremd: 1', 'application/zip')).toBe(
      'attachment; filename="Vollmacht _ 2026.zip"',
    );
  });
});

describe('hasInlinePreview', () => {
  it('bietet eine Ansicht nur für Dateien, die der Dialog darstellt', () => {
    expect(hasInlinePreview({ mimeType: 'application/pdf', title: 'Bescheid' })).toBe(true);
    expect(hasInlinePreview({ mimeType: 'text/plain', title: 'Notiz' })).toBe(true);
    expect(hasInlinePreview({ mimeType: 'image/tiff', title: 'Fax' })).toBe(false);
    // Ausgeliefert wird eine Vollmacht als PDF; danach richtet sich der Dialog.
    expect(
      hasInlinePreview({
        mimeType: 'application/octet-stream',
        title: 'Vollmacht',
        classification: 'GOBD_CONTRACT',
      }),
    ).toBe(true);
  });
});
