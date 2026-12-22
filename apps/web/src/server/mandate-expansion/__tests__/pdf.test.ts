// Fachkatalog: MANDATE-STRUCTURE-001
// Fachkatalog: WORKFLOW-DEPENDENCY-001
// Fachkatalog: CLIENT-OFFBOARDING-001
// Fachkatalog: VDB-PREPARATION-001
import { describe, it, expect, vi } from 'vitest';
import { PDFDocument } from 'pdf-lib';
import PdfKit from 'pdfkit';
import { structurePdf, handoverPdf, diagramLabel } from '../pdf';
describe('MANDATE-STRUCTURE-001 / CLIENT-OFFBOARDING-001 PDF artifacts', () => {
  it('marks diagram label truncation without splitting combining-name graphemes', () => {
    expect(diagramLabel('Short name')).toBe('Short name');
    expect(diagramLabel('Nguyễn An sehr langer Name')).toBe('Nguyễn An …');
    expect(diagramLabel('A\u0301'.repeat(12))).toBe('A\u0301'.repeat(10) + '…');
  });
  it('exports a graph and a separate complete table', async () => {
    const bytes = await structurePdf(
      {
        clientId: 'client',
        expectedRevision: 1,
        note: 'Manual snapshot',
        nodes: [
          {
            key: 'a',
            kind: 'CLIENT',
            label: 'Beispiel GmbH',
            linkedClientId: 'client',
            x: 20,
            y: 30,
          },
        ],
        edges: [],
      },
      1,
      'abc',
    );
    const pdf = await PDFDocument.load(bytes);
    expect(pdf.getPageCount()).toBeGreaterThanOrEqual(2);
    expect(bytes.subarray(0, 5).toString()).toBe('%PDF-');
  });
  it('handles long handover notes across pages', async () => {
    const bytes = await handoverPdf({
      version: 2,
      clientName: 'A GmbH',
      endDate: '2026-08-31',
      handoverNote: 'Offene Fristen sorgfältig übergeben. '.repeat(150),
      retentionNote: 'Einzelfall bleibt offen. '.repeat(100),
      sourceHash: 'hash',
      deadlines: [],
      notices: [],
    });
    expect((await PDFDocument.load(bytes)).getPageCount()).toBeGreaterThan(1);
  });
  // Eine begonnene Ablage wird aus ihrem gespeicherten Stand fortgesetzt; ihr
  // Inhalt muss derselbe bleiben wie beim ersten Versuch.
  it.each([
    {
      version: 1 as const,
      notice: { kind: 'EST', period: '2024', status: 'NEU', appealDeadline: '2026-07-06T00:00Z' },
      expected: ['Bescheide / Einspruchskontrolle', 'EST 2024: 2026-07-06 (NEU)'],
    },
    {
      version: 1 as const,
      notice: { kind: 'EST', period: '2024', status: 'NEU', appealDeadline: null },
      expected: ['Bescheide / Einspruchskontrolle', 'EST 2024: Frist noch zu prüfen (NEU)'],
    },
    {
      version: 2 as const,
      notice: {
        kind: 'EST',
        period: '2024',
        status: 'ZURUECKGEWIESEN',
        fristen: [{ art: 'Klagefrist', datum: '2027-01-11' }],
      },
      expected: [
        'Bescheide: offene Fristen und laufende Verfahren',
        'EST 2024: Klagefrist 2027-01-11 (ZURUECKGEWIESEN)',
      ],
    },
  ])('prints notices of snapshot version $version as stored', async (row) => {
    const text = vi.spyOn(PdfKit.prototype, 'text');
    try {
      await handoverPdf({
        version: row.version,
        clientName: 'Max Beispiel GmbH',
        endDate: '2026-08-31',
        handoverNote: 'Fristen übergeben',
        retentionNote: 'Keine Ausnahmen',
        sourceHash: 'hash',
        deadlines: [],
        notices: [row.notice],
      });
      const lines = text.mock.calls.map(([line]) => String(line));
      expect(
        lines.filter((line) => line.startsWith('Bescheide') || line.startsWith('EST')),
      ).toEqual(row.expected);
    } finally {
      text.mockRestore();
    }
  });
});
