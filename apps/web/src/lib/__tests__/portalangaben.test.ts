// Fachkatalog: ACCESS-TENANT-RLS-001
import { expect, it } from 'vitest';
import { textangaben } from '../textangaben';
import { wunschtermine } from '../wunschtermine';

const TERMIN = { startsAt: '2026-12-01T10:00', endsAt: '2026-12-01T11:00' };

it('liest Wunschtermine und lässt fremde Angaben daran weg', () => {
  expect(wunschtermine([{ ...TERMIN, dazu: { a: 1 } }])).toEqual([TERMIN]);
});

it.each([null, {}, [], [null], 'morgen', [{ startsAt: TERMIN.startsAt }], [TERMIN, null]])(
  'liest aus der Form %j keinen Wunschtermin',
  (gespeichert) => expect(wunschtermine(gespeichert)).toEqual([]),
);

it('liest Textangaben und leert nur die unlesbaren', () => {
  expect(textangaben({ ort: 'Musterstadt', betrag: 5, liste: ['x'], objekt: {} })).toEqual({
    ort: 'Musterstadt',
    betrag: '',
    liste: '',
    objekt: '',
  });
});

it.each([null, undefined, [], 'Text', 5])('liest aus der Form %j keine Textangabe', (gespeichert) =>
  expect(textangaben(gespeichert)).toEqual({}),
);
