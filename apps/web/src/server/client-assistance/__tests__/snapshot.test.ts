// Fachkatalog: CLIENT-ASSISTANCE-001
// Fachkatalog: DOC-UPLOAD-JOURNAL-001
import { describe, it, expect } from 'vitest';
import { PDFDocument } from 'pdf-lib';
import { strFromU8, unzipSync } from 'fflate';
import { extractText } from 'unpdf';
import {
  caseFields,
  assistanceSnapshotHash,
  checkedAssistanceSnapshot,
  buildAssistanceSnapshot,
} from '../snapshot';
import { assistancePdf, assistanceDocx, type AssistanceReport } from '../report';
import { validateCaseAnswers } from '../definitions';

const item = {
  id: '11111111-1111-4111-8111-111111111111',
  title: 'Verfahrensdokumentation',
  kind: 'PROCEDURE',
  revision: 1,
  status: 'SUBMITTED',
  answers: { organization: 'Historische Organisation' },
  schemaSnapshot: {
    title: 'Historische Vorlage',
    version: 1,
    fields: [{ key: 'organization', label: 'Historische Frage', type: 'textarea' }],
  },
  sourceDocumentVersionId: null,
  sourceHash: null,
  externalDocumentVersionId: null,
  externalDocumentHash: null,
  confirmedAt: new Date('2026-08-01Z'),
  reviewNote: null,
  reviewedByStaff: null,
};
const at = new Date('2026-08-01T12:00:00Z');
describe('CLIENT-ASSISTANCE-001 immutable source and human confirmation', () => {
  it('binds the complete schema, answers, source and review metadata independently of JSON key order', () => {
    const snapshot = buildAssistanceSnapshot(item, at);
    const hash = assistanceSnapshotHash(snapshot);
    expect(checkedAssistanceSnapshot(JSON.parse(JSON.stringify(snapshot)), hash)).toEqual(snapshot);
    expect(assistanceSnapshotHash(Object.fromEntries(Object.entries(snapshot).reverse()))).toBe(
      hash,
    );
    expect(() =>
      checkedAssistanceSnapshot({ ...snapshot, reviewNote: 'Invented approval' }, hash),
    ).toThrow();
    expect(() =>
      checkedAssistanceSnapshot({ ...snapshot, schema: { ...snapshot.schema, fields: [] } }, hash),
    ).toThrow();
  });
  it('requires actual facts and confirmation when submitting, while allowing incomplete drafts', () => {
    expect(validateCaseAnswers('EIGENBELEG', {}, false, false)).toEqual([]);
    expect(validateCaseAnswers('EIGENBELEG', {}, true, false).length).toBeGreaterThan(1);
    expect(
      validateCaseAnswers('BEWIRTUNG', { date: '2026-02-30', amount: '-2' }, false, false).length,
    ).toBe(2);
    expect(validateCaseAnswers('PROCEDURE', { unknown: 'value' }, false, false)).toContain(
      'Unbekanntes Eingabefeld.',
    );
  });
  // Vollprüfung 2026-12-21 (H10): dieselbe Schreibweise wie alle Betragsfelder.
  it.each(['1.500', '2.500,00', '2500,00', '12,50', '12.50', '0'])(
    'nimmt den Betrag „%s“ an',
    (amount) => {
      expect(validateCaseAnswers('EIGENBELEG', { amount }, false, false)).toEqual([]);
    },
  );
  it.each(['1,234.56', '-2', '12,345', '10.000.000.000', 'viel'])(
    'weist den Betrag „%s“ mit dem Feldnamen ab',
    (amount) => {
      expect(validateCaseAnswers('EIGENBELEG', { amount }, false, false)).toEqual([
        expect.stringMatching(/^Betrag in EUR: /),
      ]);
    },
  );
  it('retains the frozen field definitions when the live questionnaire changes', () => {
    expect(
      validateCaseAnswers('PROCEDURE', { legacy: 'answer' }, true, true, [
        { key: 'legacy', label: 'Alte Frage', required: true },
      ]),
    ).toEqual([]);
  });
});
describe('CLIENT-ASSISTANCE-001 / DOC-UPLOAD-JOURNAL-001 reproducible output bytes', () => {
  const report: AssistanceReport = {
    title: 'Historische Verfahrensdokumentation',
    kind: 'PROCEDURE',
    revision: 3,
    status: 'REVIEWED',
    createdAt: at.toISOString(),
    answers: { legacy: 'Ältere Beschreibung' },
    fields: [{ key: 'legacy', label: 'Historische Frage' }],
    snapshotHash: 'a'.repeat(64),
  };
  it('renders a fixed PDF identically for upload recovery', async () => {
    const first = await assistancePdf(report),
      second = await assistancePdf(report);
    expect(second.equals(first)).toBe(true);
    expect((await PDFDocument.load(first)).getPageCount()).toBe(1);
  });
  it('normalizes Word timestamps for byte-identical recovery and preserves historical fields', async () => {
    const first = await assistanceDocx(report),
      second = await assistanceDocx(report);
    expect(second.equals(first)).toBe(true);
    const zip = unzipSync(first);
    expect(strFromU8(zip['word/document.xml']!)).toContain('Historische Frage');
    expect(strFromU8(zip['word/document.xml']!)).toContain('Ältere Beschreibung');
    expect(strFromU8(zip['docProps/custom.xml']!)).toContain('TaxTronikSnapshotHash');
    expect(strFromU8(zip['docProps/core.xml']!)).toContain(at.toISOString());
  });
  it('druckt Bearbeitungsstand und Tage in deutscher Schreibweise und Berliner Zeit', async () => {
    const late: AssistanceReport = {
      ...report,
      kind: 'EIGENBELEG',
      status: 'SUBMITTED',
      createdAt: '2026-12-21T23:30:00.000Z',
      answers: { date: '2026-12-21' },
      fields: [{ key: 'date', label: 'Tag des Geschäftsvorfalls', type: 'date' }],
    };
    const pdf = await extractText(new Uint8Array(await assistancePdf(late)), { mergePages: true });
    const word = strFromU8(unzipSync(await assistanceDocx(late))['word/document.xml']!);
    for (const text of [pdf.text, word]) {
      expect(text).toContain('Eingereicht · Fassung 3 · 22.12.2026, 00:30 Uhr');
      expect(text).toContain('21.12.2026');
      expect(text).not.toMatch(/SUBMITTED|2026-12-21/);
    }
  });
  it.each([
    ['1234.5', '1.234,50 €'],
    ['1500', '1.500,00 €'],
    ['2.500,00', '2.500,00 €'],
    ['12,345', '12,345'],
  ])('druckt den gespeicherten Betrag „%s“ als „%s“', async (amount, text) => {
    const beleg: AssistanceReport = {
      ...report,
      kind: 'EIGENBELEG',
      answers: { amount },
      fields: [{ key: 'amount', label: 'Betrag in EUR', type: 'money' }],
    };
    const pdf = await extractText(new Uint8Array(await assistancePdf(beleg)), { mergePages: true });
    const word = strFromU8(unzipSync(await assistanceDocx(beleg))['word/document.xml']!);
    for (const ausgabe of [pdf.text, word]) {
      expect(ausgabe.replace(/\s+/g, ' ')).toContain(text);
      expect(ausgabe).not.toContain('1234.5');
    }
  });
  it('paginates long answers without dropping the final section', async () => {
    const bytes = await assistancePdf({
      ...report,
      answers: { legacy: 'Gelebtes Verfahren mit offenen Punkten. '.repeat(300) },
    });
    expect((await PDFDocument.load(bytes)).getPageCount()).toBeGreaterThan(1);
  });
});

// Fachkatalog: ACCESS-TENANT-RLS-001. Beim Anlegen im Portal schreibt es auch die Felder.
describe('gespeicherte Felder eines Vorgangs', () => {
  const field = { key: 'date', label: 'Tag', type: 'date', required: true };
  it('liest die Felder und lässt fremde Angaben daran weg', () => {
    expect(caseFields({ title: 'Eigenbeleg', fields: [{ ...field, extra: {} }] })).toEqual([field]);
  });
  it.each([null, {}, { fields: {} }, { fields: [null] }, { fields: [{ ...field, label: {} }] }])(
    'liest aus der Form %j keine',
    (stored) => expect(caseFields(stored)).toEqual([]),
  );
  it('nimmt kein Feld doppelt und höchstens 100 an', () => {
    const fields = Array.from({ length: 101 }, (_, i) => ({ ...field, key: `feld-${i}` }));
    expect(caseFields({ fields: fields.slice(1) })).toHaveLength(100);
    expect(caseFields({ fields })).toEqual([]);
    expect(caseFields({ fields: [field, field] })).toEqual([]);
  });
});
