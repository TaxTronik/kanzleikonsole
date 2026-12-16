// =============================================================================
// sanitizeFilenameForHeader: Der Wert muss ein gültiger HTTP-Header-Wert sein.
//
// Regression (Code-Sweep 2026-12-01, „DEL-Zeichen im Dokumenttitel"): U+007F
// blieb stehen. Node lehnt den Content-Disposition-Header dann mit
// ERR_INVALID_CHAR ab, Download und Vorschau des Dokuments scheiterten.
// =============================================================================

import { IncomingMessage, ServerResponse } from 'node:http';
import { Socket } from 'node:net';
import { describe, expect, it, vi } from 'vitest';

vi.mock('../client', () => ({
  s3: { send: vi.fn() },
  classificationToTier: vi.fn(() => 'GOBD'),
  getBucketForTier: vi.fn((tier: string) => `bucket-${tier.toLowerCase()}`),
}));

import { sanitizeFilenameForHeader } from '../service';

/** Zeichen, die Node in Header-Werten ablehnt (lib/_http_common.js, checkInvalidHeaderChar). */
const INVALID_HEADER_CHAR = /[^\t\x20-\x7e\x80-\xff]/;

function setContentDisposition(value: string): void {
  const response = new ServerResponse(new IncomingMessage(new Socket()));
  response.setHeader('content-disposition', value);
}

describe('sanitizeFilenameForHeader', () => {
  it('entfernt DEL (0x7F) aus dem Dateinamen', () => {
    const name = sanitizeFilenameForHeader('a\x7Fb.pdf');
    expect(name).toBe('ab.pdf');
    expect(name).not.toContain('\x7F');
  });

  it('Node nimmt den Content-Disposition-Wert mit DEL im Titel an', () => {
    const value = `attachment; filename="${sanitizeFilenameForHeader('Bescheid\x7F 2025.pdf')}"`;
    expect(value).not.toMatch(INVALID_HEADER_CHAR);
    expect(() => setContentDisposition(value)).not.toThrow();
  });

  it('jedes einzelne Zeichen U+0000 bis U+FFFF ergibt einen gültigen Header-Wert', () => {
    const rejected: string[] = [];
    for (let code = 0; code <= 0xffff; code++) {
      const name = sanitizeFilenameForHeader(`a${String.fromCharCode(code)}b.pdf`);
      if (INVALID_HEADER_CHAR.test(name) || name.includes('"') || name.includes('\\')) {
        rejected.push(code.toString(16));
      }
    }
    expect(rejected).toEqual([]);
  });

  it('nur DEL → Rückfall auf „download"', () => {
    expect(sanitizeFilenameForHeader('\x7F\x7F')).toBe('download');
  });

  it('bisheriges Verhalten bleibt: Umlaute, Zeilenumbruch, Anführungszeichen, Nicht-Latin-1', () => {
    expect(sanitizeFilenameForHeader('Übersicht äöüß.pdf')).toBe('Übersicht äöüß.pdf');
    expect(sanitizeFilenameForHeader('a.pdf\r\nSet-Cookie: x=1')).toBe('a.pdf');
    expect(sanitizeFilenameForHeader('a"b\\c\x00\x1F.pdf')).toBe('abc.pdf');
    expect(sanitizeFilenameForHeader('Vollmacht — Musterbürger.pdf')).toBe(
      'Vollmacht _ Musterbürger.pdf',
    );
  });
});
