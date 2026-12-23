// Fachkatalog: PAYROLL-INTAKE-001, DOC-UPLOAD-JOURNAL-001
import { describe, expect, it } from 'vitest';
import { PDFDocument } from 'pdf-lib';
import { extractText } from 'unpdf';
import { PAYROLL_SCHEMA } from '../definition';
import { payrollPdf, type PayrollSnapshot } from '../pdf';

const snapshot: PayrollSnapshot = {
  schema: {
    employer: [
      {
        key: 'employment',
        label: 'Historische Beschäftigungsfrage',
        type: 'textarea',
        required: true,
      },
    ],
    employee: [
      { key: 'person', label: 'Historische Arbeitnehmerfrage', type: 'text', required: true },
    ],
  },
  employer: { employment: 'Vorliegende Beschäftigungsvereinbarung' },
  employee: { person: 'Synthetische Testperson' },
  status: 'REVIEWED',
  employerConfirmedAt: '2026-08-01T10:00:00Z',
  employeeSubmittedAt: '2026-08-02T10:00:00Z',
  advisorNumber: '123',
  clientNumber: '456',
  personnelNumber: '789',
  externalTasks: [
    {
      kind: 'SOFORTMELDUNG',
      status: 'EVIDENCE_RECORDED',
      evidence: 'Externes Testprotokoll, keine Übermittlung durch die Anwendung.',
      recordedAt: '2026-08-03T10:00:00Z',
    },
  ],
};
describe('PAYROLL-INTAKE-001 reproducible private review PDF', () => {
  it('reproduces exactly the same bytes for resumable storage of the same revision', async () => {
    const input = {
      label: 'Testvorgang',
      revision: 3,
      createdAt: new Date('2026-08-04T10:00:00Z'),
      snapshot,
    };
    const first = await payrollPdf(input),
      second = await payrollPdf(input);
    expect(second.equals(first)).toBe(true);
    const pdf = await PDFDocument.load(first);
    expect(pdf.getPageCount()).toBe(1);
    expect(pdf.getTitle()).toBe('Personalfragebogen');
  });
  it('paginates long historical answers instead of omitting the final sections', async () => {
    const bytes = await payrollPdf({
      label: 'Langer Testvorgang',
      revision: 4,
      createdAt: new Date('2026-08-04T10:00:00Z'),
      snapshot: {
        ...snapshot,
        employer: { employment: 'Ausführlicher historischer Sachverhalt. '.repeat(350) },
      },
    });
    expect((await PDFDocument.load(bytes)).getPageCount()).toBeGreaterThan(1);
  });
  it('preserves international employee names and the final external evidence in the actual PDF', async () => {
    const person = 'İpek Örnekoğlu · Łukasz Przykładowy · Nguyễn Văn A · 张三';
    const bytes = await payrollPdf({
      label: 'Internationaler Prüfstand',
      revision: 5,
      createdAt: new Date('2026-08-04T10:00:00Z'),
      snapshot: { ...snapshot, employee: { person } },
    });
    const extracted = await extractText(new Uint8Array(bytes), { mergePages: true });
    for (const name of person.split(' · ')) expect(extracted.text).toContain(name);
    expect(extracted.text).toContain('Externes Testprotokoll');
  });
  it('druckt deutsche Bezeichnungen und Berliner Zeit statt interner Codes und UTC', async () => {
    const bytes = await payrollPdf({
      label: 'Anna Muster',
      revision: 6,
      createdAt: new Date('2026-12-21T23:30:00Z'),
      snapshot: {
        ...snapshot,
        schema: PAYROLL_SCHEMA,
        employer: {
          employmentStart: '2027-02-01',
          weeklyHours: '38.5',
          grossPay: '4200.5',
          employmentType: 'MINIJOB',
          payBasis: 'MONTHLY',
          immediateRegistrationHint: 'POSSIBLY_REQUIRED',
        },
        employee: { insuranceKind: 'STATUTORY', taxIdState: 'NOT_ASSIGNED', mainEmployment: 'YES' },
        // So legt app.payroll_capture_revision die UTC-Zeitpunkte ab: ohne Zone.
        employerConfirmedAt: '2026-12-21T23:30:00',
        employeeSubmittedAt: '2026-07-01T22:15:07.123',
        externalTasks: [
          {
            kind: 'SOFORTMELDUNG',
            status: 'NOT_REQUIRED',
            evidence: 'Im Einzelfall geprüft.',
            recordedAt: '2026-12-21T23:45:00',
          },
        ],
      },
    });
    const extracted = await extractText(new Uint8Array(bytes), { mergePages: true });
    const text = extracted.text.replace(/\s+/g, ' ');
    for (const expected of [
      'Wochenstunden 38,5',
      'Vereinbarte Bruttovergütung in EUR 4.200,50 €',
      'Beschäftigungsart Minijob',
      'Vergütungsbasis Monatlich',
      'Voraussichtlich erforderlich',
      'Krankenversicherung Gesetzlich',
      'Noch nicht vergeben',
      'Hauptbeschäftigung Ja',
      '01.02.2027',
      'Arbeitgeberbestätigung: 22.12.2026, 00:30 Uhr',
      'Arbeitnehmerabgabe: 02.07.2026, 00:15 Uhr',
      'Externe Aufgabe: Sofortmeldung · Nicht erforderlich',
      'Dokumentiert am: 22.12.2026, 00:45 Uhr',
    ])
      expect(text).toContain(expected);
    expect(text).not.toMatch(
      /[A-Z]{3,}_[A-Z]+|MINIJOB|MONTHLY|STATUTORY|SOFORTMELDUNG|\d{4}-\d{2}/,
    );
  });
});
