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

  const UTC_ABEND = new Date('2026-08-31T22:30:00.000Z');
  const ANNA = '11111111-1111-4111-8111-111111111111';
  const FASSUNG = '22222222-2222-4222-8222-222222222222';
  const dokument = {
    title: 'Ausweis',
    versionId: FASSUNG,
    classification: 'GWG_EVIDENCE',
    sha256: 'abc',
    approvedBy: ANNA,
    approvedAt: UTC_ABEND.toISOString(),
    sensitiveApproved: true,
  };
  const termin = {
    kind: 'USTA_MONATLICH',
    period: '2026-08',
    dueDate: '2026-09-10T00:00:00.000Z',
    status: 'PLANNED',
  };
  const klagefrist = {
    kind: 'EST',
    period: '2024',
    status: 'ZURUECKGEWIESEN',
    fristen: [{ art: 'Klagefrist', datum: '2027-01-11' }],
  };
  async function protokoll(stand: object): Promise<string[]> {
    const text = vi.spyOn(PdfKit.prototype, 'text');
    try {
      await handoverPdf({
        clientName: 'Max Beispiel GmbH',
        endDate: '2026-08-31',
        handoverNote: 'Fristen übergeben',
        retentionNote: 'Keine Ausnahmen',
        sourceHash: 'hash',
        ...stand,
      } as Parameters<typeof handoverPdf>[0]);
      return text.mock.calls.map(([line]) => String(line));
    } finally {
      text.mockRestore();
    }
  }

  // Schlussprüfung 2026-12-22: Das Protokoll nannte Kennungen, Codes und UTC-Zeiten.
  it('druckt ab Fassung 3 Namen, Bezeichnungen und Berliner Zeit aus dem Stand', async () => {
    const zeilen = await protokoll({
      version: 3,
      documents: [
        { ...dokument, approvedByName: 'Anna Muster', classificationLabel: 'GwG-Nachweis' },
      ],
      deadlines: [{ ...termin, kindLabel: 'USt-Voranmeldung (monatlich)', statusLabel: 'Geplant' }],
      notices: [
        { ...klagefrist, kindLabel: 'Einkommensteuer', statusLabel: 'Einspruch zurückgewiesen' },
        {
          kind: 'KST',
          period: '2023',
          status: 'NEU',
          kindLabel: 'Körperschaftsteuer',
          statusLabel: 'Neu',
          fristen: [{ art: 'Fristlage ungeklärt', datum: null }],
        },
      ],
    });
    expect(zeilen).toEqual(
      expect.arrayContaining([
        'Max Beispiel GmbH\nMandatsende: 31.08.2026',
        `Ausweis (GwG-Nachweis)\nFassung: ${FASSUNG}\nSHA-256: abc\nFreigabe: Anna Muster · 01.09.2026, 00:30 Uhr · Zusätzliche sensible Freigabe bestätigt`,
        'USt-Voranmeldung (monatlich) 2026-08: 10.09.2026 (Geplant)',
        'Bescheide: offene Fristen und laufende Verfahren',
        'Einkommensteuer 2024: Klagefrist 11.01.2027 (Einspruch zurückgewiesen)',
        'Körperschaftsteuer 2023: Fristlage ungeklärt, bitte prüfen (Neu)',
      ]),
    );
    const gedruckt = zeilen.join('\n');
    for (const roh of [ANNA, 'GWG_EVIDENCE', 'USTA_MONATLICH', 'PLANNED', 'ZURUECKGEWIESEN'])
      expect(gedruckt).not.toContain(roh);
    expect(gedruckt).not.toMatch(/\d{4}-\d{2}-\d{2}/);
  });

  it('nennt ab Fassung 3 die Einspruchsfrist eines früher vorbereiteten Prüfstands lesbar', async () => {
    const zeilen = await protokoll({
      version: 3,
      deadlines: [],
      notices: [
        {
          kind: 'EST',
          period: '2024',
          status: 'NEU',
          kindLabel: 'Einkommensteuer',
          statusLabel: 'Neu',
          appealDeadline: '2026-07-06T00:00:00.000Z',
        },
      ],
    });
    expect(zeilen).toContain('Bescheide / Einspruchskontrolle');
    expect(zeilen).toContain('Einkommensteuer 2024: 06.07.2026 (Neu)');
  });

  // Der Stand einer begonnenen Ablage ist über den SHA-256 der Ausgabe gebunden.
  it.each([1, 2])('druckt den gespeicherten Stand der Fassung %i unverändert', async (version) => {
    expect(
      await protokoll({
        version,
        preparationHash: 'freigabe',
        generator: 'mandate-artifact/1',
        documents: [dokument],
        deadlines: [termin],
        notices: [klagefrist],
      }),
    ).toEqual([
      'Mandatsübergabe – Prüfprotokoll',
      'Max Beispiel GmbH\nMandatsende: 2026-08-31',
      'Übergabe / offene Vorgänge',
      'Fristen übergeben',
      'Aufbewahrungsprüfung / offene Ausnahmen',
      'Keine Ausnahmen',
      'Keine automatische Fristbeendigung, Löschung oder Löschfreigabe. Die tatsächliche Herausgabe erfolgt außerhalb dieses Downloads.',
      'Prüfstand SHA-256: hash',
      'Freigabe SHA-256: freigabe',
      'Generator: mandate-artifact/1',
      'Ausdrücklich freigegebene Fassungen',
      `Ausweis (GWG_EVIDENCE)\nFassung: ${FASSUNG}\nSHA-256: abc\nFreigabe: ${ANNA} · 2026-08-31T22:30:00.000Z · Zusätzliche sensible Freigabe bestätigt`,
      'Offene Steuertermine',
      'USTA_MONATLICH 2026-08: 2026-09-10 (PLANNED)',
      version === 1
        ? 'Bescheide / Einspruchskontrolle'
        : 'Bescheide: offene Fristen und laufende Verfahren',
      'EST 2024: Klagefrist 2027-01-11 (ZURUECKGEWIESEN)',
    ]);
  });

  it.each([
    [1, 'Anna Muster (PERSON)', 'Anna Muster -> Beispiel GmbH: CAPITAL, 33.33 %', '33.33% CAPITAL'],
    [
      2,
      'Anna Muster (Person)',
      'Anna Muster -> Beispiel GmbH: Kapitalanteil, 33,33 %',
      '33,33 % Kapitalanteil',
    ],
  ] as const)(
    'druckt die Struktur einer Ablage der Fassung %i wie erwartet',
    async (fassung, knoten, verbindung, kante) => {
      const text = vi.spyOn(PdfKit.prototype, 'text');
      try {
        const knotenWerte = { linkedClientId: null, x: 20, y: 30 };
        await structurePdf(
          {
            clientId: 'client',
            expectedRevision: 1,
            note: '',
            nodes: [
              { ...knotenWerte, key: 'a', kind: 'PERSON', label: 'Anna Muster' },
              { ...knotenWerte, key: 'b', kind: 'ORGANIZATION', label: 'Beispiel GmbH' },
            ],
            edges: [{ from: 'a', to: 'b', kind: 'CAPITAL', percentage: 33.33, note: '' }],
          },
          1,
          'abc',
          UTC_ABEND,
          fassung,
        );
        const zeilen = text.mock.calls.map(([line]) => String(line));
        expect(zeilen).toEqual(expect.arrayContaining([`#01 ${knoten}`, verbindung, kante]));
      } finally {
        text.mockRestore();
      }
    },
  );
});
