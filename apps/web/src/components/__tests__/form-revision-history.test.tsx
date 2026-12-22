// Fachkatalog: FORM-SCHEMA-SNAPSHOT-001
// Vollprüfung 2026-12-21 (H10): Zahlen erscheinen so, wie sie eingegeben werden.
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { FormRevisionHistory } from '../form-revision-history';

it('zeigt Zahlen und Geldbeträge eines früheren Stands in deutscher Schreibweise', () => {
  const feld = (type: 'NUMBER' | 'MONEY' | 'TEXT') => ({
    id: type,
    key: type,
    label: type,
    type,
    required: false,
    options: null,
    helpText: null,
    defaultValue: null,
    minValue: null,
    maxValue: null,
  });
  const html = renderToStaticMarkup(
    <FormRevisionHistory
      surface="staff"
      rows={[
        {
          id: 'stand',
          sequence: 1,
          submittedAt: new Date('2026-11-03T09:00:00Z'),
          schemaSnapshot: {
            version: 1,
            name: 'Angaben',
            description: null,
            introMd: null,
            fields: [feld('NUMBER'), feld('MONEY'), feld('TEXT')],
          },
          answers: { NUMBER: 1.234, MONEY: 1234.5, TEXT: '1.234' },
          files: [],
        },
      ]}
    />,
  );
  const werte = [...html.matchAll(/<dd[^>]*>([^<]*)<\/dd>/g)].map((treffer) => treffer[1]);
  expect(werte).toEqual(['1,234', '1.234,50\u00a0€', '1.234']);
});
