// @vitest-environment jsdom
// Fachkatalog: BWA-IMPORT-MAPPING-001
//
// Vollprüfung 2026-12-21 (M18): Das Formular las jede CSV als UTF-8. Aus
// Windows-1252 wurden Ersatzzeichen, die Spalte „Vorläufiges Ergebnis“ fehlte
// danach ohne Hinweis im Import.
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { parseAddisonBwaCompactCsv } from '@/server/bwa/addison-parser';

const m = vi.hoisted(() => ({ addison: vi.fn(), datev: vi.fn(), refresh: vi.fn() }));
vi.mock('next/navigation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/navigation')>()),
  useRouter: () => ({ refresh: m.refresh }),
}));
vi.mock('../actions', () => ({
  importAddisonCsvAction: m.addison,
  importDatevXlsxAction: m.datev,
}));

import { BwaImportForm } from '../import-form';

const KOMPAKT = [
  '10218 - Kurzfristige Erfolgsrechnung',
  ';Summe Erlöse;Betriebseinnahmen;Summe Personalkosten;Summe der Kosten;Vorläufiges Ergebnis',
  'Geschäftsjahr 01.25-12.25;175369,59;188115,80;28230,27;105755,96;69004,42',
].join('\r\n');

const utf8 = (text: string) => new TextEncoder().encode(text);
/** Alle Zeichen der Vorlage liegen in Windows-1252 auf ihrem Unicode-Codepunkt. */
const windows1252 = (text: string) => Uint8Array.from(text, (c) => c.charCodeAt(0));
const utf16 = (text: string) =>
  Uint8Array.from(
    [0xfeff, ...[...text].map((c) => c.charCodeAt(0))].flatMap((n) => [n & 255, n >> 8]),
  );

function importiere(bytes: Uint8Array) {
  const { container } = render(<BwaImportForm clientId="mandant" />);
  fireEvent.change(screen.getByLabelText('Addison-CSV'), {
    target: { files: [new File([bytes as Uint8Array<ArrayBuffer>], 's10218.csv')] },
  });
  // Das Pflichtfeld kennt in jsdom nur selbst gewählte Dateien; ein Klick bliebe hängen.
  fireEvent.submit(container.querySelector('form')!);
}

beforeEach(() => {
  vi.clearAllMocks();
  m.addison.mockResolvedValue({ ok: true, imported: 1, skipped: 0, warnings: [] });
});

describe('BwaImportForm: Zeichensatz der Addison-CSV', () => {
  it.each([
    ['Windows-1252', windows1252(KOMPAKT)],
    ['UTF-8', utf8(KOMPAKT)],
    ['UTF-8 mit BOM', utf8(`\uFEFF${KOMPAKT}`)],
  ])('%s: übergibt den Text mit Umlauten, alle fünf Werte kommen an', async (_name, bytes) => {
    importiere(bytes);
    await waitFor(() =>
      expect(m.addison).toHaveBeenCalledWith({
        clientId: 'mandant',
        fileName: 's10218.csv',
        csv: KOMPAKT,
      }),
    );
    const { periods, warnings } = parseAddisonBwaCompactCsv(m.addison.mock.calls[0]![0].csv);
    expect(warnings).toEqual([]);
    expect(periods[0]!.positions.map(({ number, amount }) => [number, amount])).toEqual([
      [1990, 175369.59],
      [2995, 188115.8],
      [3030, 28230.27],
      [3150, 105755.96],
      [3250, 69004.42],
    ]);
    await waitFor(() =>
      expect(screen.getByRole('status').textContent).toBe('1 Periode importiert.'),
    );
  });

  it('meldet Erfolg und Warnungen gemeinsam', async () => {
    m.addison.mockResolvedValue({ ok: true, imported: 1, skipped: 2, warnings: ['Erste.'] });
    importiere(utf8(KOMPAKT));
    await waitFor(() =>
      expect(screen.getByRole('status').textContent).toBe(
        '1 Periode importiert, 2 übersprungen (bereits vorhanden).· Erste.',
      ),
    );
  });

  it('meldet eine UTF-16-Datei verständlich und sendet sie nicht', async () => {
    importiere(utf16(KOMPAKT));
    expect((await screen.findByRole('alert')).textContent).toBe(
      'Die Datei enthält NUL-Zeichen und ist vermutlich in UTF-16 gespeichert. Bitte als CSV in UTF-8 oder Windows-1252 (ANSI) speichern und erneut hochladen.',
    );
    expect(m.addison).not.toHaveBeenCalled();
    expect(m.refresh).not.toHaveBeenCalled();
  });

  it.each([
    ['leere', '', 'Die Datei ist leer.'],
    ['zu große', 'x'.repeat(1_000_001), 'Die Datei ist zu groß (höchstens 1 Mio. Zeichen).'],
  ])('nennt für eine %s Datei den Grund und sendet sie nicht', async (_art, inhalt, meldung) => {
    importiere(utf8(inhalt));
    expect((await screen.findByRole('alert')).textContent).toBe(meldung);
    expect(m.addison).not.toHaveBeenCalled();
  });
});
