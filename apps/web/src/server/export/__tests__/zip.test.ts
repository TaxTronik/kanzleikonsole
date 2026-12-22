import { describe, it, expect } from 'vitest';
import { filenameWithExtension } from '@/server/storage/preview-mime';
import { createZipEntryPathAllocator, sanitizeZipFileName } from '../zip';

describe('sanitizeZipFileName — Zip-Slip-Härtung', () => {
  it('ersetzt Pfad-Trenner und Steuerzeichen', () => {
    expect(sanitizeZipFileName('a/b\\c')).toBe('a_b_c');
    expect(sanitizeZipFileName('a\x00b')).toBe('a_b');
  });

  it('neutralisiert reine Punkt-Segmente (., ..) — kein Pfad-Navigations-Segment', () => {
    expect(sanitizeZipFileName('.')).toBe('datei');
    expect(sanitizeZipFileName('..')).toBe('datei');
    expect(sanitizeZipFileName('...')).toBe('datei');
    expect(sanitizeZipFileName(' .. ')).toBe('datei');
  });

  it('ersetzt führende Punkte (keine versteckten Dotfiles)', () => {
    expect(sanitizeZipFileName('.htaccess')).toBe('_htaccess');
    expect(sanitizeZipFileName('..geheim')).toBe('_geheim');
  });

  it('"../" wird durch den Slash-Replace zum harmlosen Segment', () => {
    // '/' → '_' ⇒ '.._etc_passwd', führende Punkte → '_'
    expect(sanitizeZipFileName('../etc/passwd')).toBe('__etc_passwd');
  });

  it('leerer/whitespace-Name → Fallback', () => {
    expect(sanitizeZipFileName('')).toBe('datei');
    expect(sanitizeZipFileName('   ')).toBe('datei');
  });

  it('kürzt auf maxLen', () => {
    expect(sanitizeZipFileName('x'.repeat(200), 10)).toBe('x'.repeat(10));
  });
});

// Vollprüfung 2026-12-21 (N51): Titel bis 200 Zeichen, Dateiname im ZIP bis 100.
// Ohne Endung öffnet das Betriebssystem den Beleg nicht mehr.
describe('lange Titel behalten ihre Dateiendung', () => {
  it.each([
    ['application/pdf', 'pdf'],
    ['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'xlsx'],
  ])('%s', (mime, endung) => {
    for (const titel of ['x'.repeat(200), `${'x'.repeat(150)}.${endung}`]) {
      const name = sanitizeZipFileName(filenameWithExtension(titel, mime));
      expect(name).toBe(`${'x'.repeat(99 - endung.length)}.${endung}`);
      expect(name).toHaveLength(100);
    }
  });

  it('kürzt Namen genau an der Grenze nicht', () => {
    const name = `${'x'.repeat(96)}.pdf`;
    expect(sanitizeZipFileName(name)).toBe(name);
  });

  it('behandelt Text nach einem Punkt im Satz nicht als Endung', () => {
    const name = sanitizeZipFileName(`Nr. ${'x'.repeat(200)}`);
    expect(name).toBe(`Nr. ${'x'.repeat(96)}`);
    expect(sanitizeZipFileName(`Beleg.${'e'.repeat(200)}`)).toHaveLength(100);
  });

  it('zählt gleiche Namen vor der Endung hoch', () => {
    const pfad = createZipEntryPathAllocator([]);
    const lang = `${'x'.repeat(200)}.pdf`;
    expect(pfad('', lang)).toBe(`${'x'.repeat(96)}.pdf`);
    expect(pfad('', lang)).toBe(`${'x'.repeat(96)}_1.pdf`);
    expect(pfad('', 'Nr. 5 Rechnung')).toBe('Nr. 5 Rechnung');
    expect(pfad('', 'Nr. 5 Rechnung')).toBe('Nr. 5 Rechnung_1');
  });
});
