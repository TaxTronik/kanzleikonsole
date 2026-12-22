import { describe, expect, it } from 'vitest';
import type { FormFieldType } from '@prisma/client';
import { validateFormAnswers, type FormFieldForAnswerValidation } from '../validate-answers';

function field(
  key: string,
  type: FormFieldType,
  overrides: Partial<FormFieldForAnswerValidation> = {},
): FormFieldForAnswerValidation {
  return {
    key,
    label: key,
    type,
    required: false,
    minValue: null,
    maxValue: null,
    options: null,
    ...overrides,
  };
}

describe('validateFormAnswers', () => {
  const fields = [
    field('text', 'TEXT'),
    field('textarea', 'TEXTAREA'),
    field('email', 'EMAIL'),
    field('phone', 'PHONE'),
    field('number', 'NUMBER', { minValue: '1', maxValue: '10' }),
    field('money', 'MONEY'),
    field('date', 'DATE', { minValue: '2026-01-01', maxValue: '2026-12-31' }),
    field('select', 'SELECT', { options: [{ value: 'a', label: 'A' }] }),
    field('multi', 'MULTISELECT', {
      options: [
        { value: 'a', label: 'A' },
        { value: 'b', label: 'B' },
      ],
    }),
    field('check', 'CHECKBOX', { required: true }),
    field('file', 'FILE'),
  ];

  it('akzeptiert typkorrekte Werte und sammelt geprüfte Dateireferenzen', () => {
    expect(
      validateFormAnswers(
        fields,
        {
          text: 'Text',
          textarea: 'Langtext',
          email: 'mara@example.de',
          phone: '+49 30 123456',
          number: 5,
          money: 12.34,
          date: '2026-08-23',
          select: 'a',
          multi: ['a', 'b'],
          check: true,
          file: {
            documentId: '11111111-1111-4111-8111-111111111111',
            fileName: 'beleg.pdf',
          },
        },
        { requireRequired: true },
      ),
    ).toEqual({
      fileDocumentIds: ['11111111-1111-4111-8111-111111111111'],
      fileReferences: [
        {
          fieldKey: 'file',
          documentId: '11111111-1111-4111-8111-111111111111',
          fileName: 'beleg.pdf',
        },
      ],
    });
  });

  it.each([
    ['email', 'keine-mail'],
    ['phone', 'abc'],
    ['number', 11],
    ['money', 12.345],
    ['date', '2026-02-30'],
    ['select', 'nicht-erlaubt'],
    ['multi', ['a', 'a']],
    ['check', 'true'],
    ['file', { documentId: 'keine-uuid', fileName: 'x.pdf' }],
  ])('weist fachlich ungültigen Wert für %s ab', (key, value) => {
    expect(() =>
      validateFormAnswers(
        fields,
        { check: true, [key as string]: value },
        { requireRequired: false },
      ),
    ).toThrow();
  });

  // Ein zweistellig getipptes Jahr liefert das Datumsfeld als `0026-01-01`.
  it.each(['0026-01-01', '0000-01-01', '2026-02-30'])(
    'weist %s auch ohne Datumsgrenze ab',
    (value) => {
      expect(() =>
        validateFormAnswers([field('date', 'DATE')], { date: value }, { requireRequired: false }),
      ).toThrow('Kalenderdatum ist nicht gültig');
    },
  );

  it('weist unbekannte Feldschlüssel ab', () => {
    expect(() =>
      validateFormAnswers(fields, { check: true, fremd: 'Wert' }, { requireRequired: false }),
    ).toThrow('Unbekanntes Formularfeld');
  });

  it('erlaubt im Draft leere optionale Werte, erzwingt beim Submit aber Bestätigungen', () => {
    expect(() =>
      validateFormAnswers(fields, { check: false }, { requireRequired: false }),
    ).not.toThrow();
    expect(() => validateFormAnswers(fields, { check: false }, { requireRequired: true })).toThrow(
      'Pflichtfeld nicht bestätigt',
    );
  });

  // Vollprüfung 2026-12-21 (M38): 1e-8 absolute Toleranz lehnte gültige Beträge ab.
  it.each([1051531.61, 1185229.86, 1234567.89, 99999999.99, -1051531.61, 0.07])(
    'akzeptiert den Betrag %s mit höchstens zwei Nachkommastellen',
    (money) => {
      expect(() =>
        validateFormAnswers(fields, { check: true, money }, { requireRequired: true }),
      ).not.toThrow();
    },
  );
  it.each([1051531.611, 1185229.865, 0.001, 0.005])(
    'weist drei Nachkommastellen ab: %s',
    (money) => {
      expect(() =>
        validateFormAnswers(fields, { check: true, money }, { requireRequired: true }),
      ).toThrow('höchstens zwei Nachkommastellen');
    },
  );

  // Vollprüfung 2026-12-21 (M87): Zugewiesene Formulare tragen Grenzen, die der
  // Editor früher als Freitext speicherte. Das eingefrorene Schema bleibt, wie
  // es ist; gelesen wird es so, wie die Kanzlei es eingegeben hat.
  it.each<[FormFieldType, Partial<FormFieldForAnswerValidation>, unknown, unknown]>([
    ['NUMBER', { maxValue: '1.000' }, 500, 1001],
    ['MONEY', { maxValue: '1,5' }, 1.5, 1.51],
    ['MONEY', { minValue: '100 €' }, 100, 99.99],
    ['NUMBER', { minValue: '0.125' }, 0.125, 0.12],
    ['NUMBER', { minValue: '1.5', maxValue: '2.75' }, 2, 3],
    ['DATE', { minValue: '01.01.2024' }, '2024-01-01', '2023-12-31'],
  ])('liest eingefrorene Grenzen %s %o', (type, grenzen, zulaessig, unzulaessig) => {
    const feld = [field('wert', type, grenzen)];
    const pruefe = (wert: unknown) => () =>
      validateFormAnswers(feld, { wert }, { requireRequired: true });
    expect(pruefe(zulaessig)).not.toThrow();
    expect(pruefe(unzulaessig)).toThrow('Ungültiger Wert');
  });

  it('meldet eine nicht lesbare Grenze weiter als Fehler der Vorlage', () => {
    expect(() =>
      validateFormAnswers(
        [field('wert', 'NUMBER', { maxValue: 'viel' })],
        { wert: 1 },
        { requireRequired: true },
      ),
    ).toThrow('ungültiges Maximum');
  });
});
