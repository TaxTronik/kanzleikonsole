// Fachkatalog: TAX-CONTROL-STATUS-001
import { describe, expect, it } from 'vitest';
import { tageUeberfaellig, ueberfaelligVor } from '../ueberfaellig';

const ist = (dueAt: string, now: string) =>
  new Date(dueAt).getTime() < ueberfaelligVor(new Date(now)).getTime();

describe('Überfälligkeit einer Anforderung nach Berliner Kalendertag', () => {
  // Automatische Anforderung: 00:00 Uhr UTC des Fälligkeitstags.
  const AUTOMATISCH = '2027-01-11T00:00:00.000Z';
  it.each([
    ['Vortag', '2027-01-10T12:00:00.000Z', false, 0],
    ['Fälligkeitstag, 09:00 Uhr', '2027-01-11T08:00:00.000Z', false, 0],
    ['Fälligkeitstag, 23:59 Uhr', '2027-01-11T22:59:59.000Z', false, 0],
    ['Folgetag, 00:30 Uhr (UTC noch Fälligkeitstag)', '2027-01-11T23:30:00.000Z', true, 1],
    ['Folgetag, 09:00 Uhr', '2027-01-12T08:00:00.000Z', true, 1],
    ['drei Tage später', '2027-01-14T08:00:00.000Z', true, 3],
  ])('%s', (_fall, now, ueberfaellig, tage) => {
    expect(ist(AUTOMATISCH, now)).toBe(ueberfaellig);
    expect(tageUeberfaellig(new Date(AUTOMATISCH), new Date(now))).toBe(tage);
  });

  it('gilt auch für von Hand gewählte Uhrzeiten', () => {
    // 11.01.2027, 14:00 Uhr Berliner Zeit.
    const manuell = '2027-01-11T13:00:00.000Z';
    expect(ist(manuell, '2027-01-11T16:00:00.000Z')).toBe(false);
    expect(ist(manuell, '2027-01-12T08:00:00.000Z')).toBe(true);
    expect(tageUeberfaellig(new Date(manuell), new Date('2027-01-12T08:00:00.000Z'))).toBe(1);
  });

  it.each([
    // Der 28.03.2027 hat 23, der 31.10.2027 hat 25 Stunden.
    ['Beginn der Sommerzeit', '2027-03-28T00:00:00.000Z', '2027-03-28T21:59:59.000Z', false, 0],
    ['Beginn der Sommerzeit', '2027-03-28T00:00:00.000Z', '2027-03-28T22:00:00.000Z', true, 1],
    ['Beginn der Sommerzeit', '2027-03-27T00:00:00.000Z', '2027-03-29T06:00:00.000Z', true, 2],
    ['Ende der Sommerzeit', '2027-10-31T00:00:00.000Z', '2027-10-31T22:59:59.000Z', false, 0],
    ['Ende der Sommerzeit', '2027-10-31T00:00:00.000Z', '2027-10-31T23:30:00.000Z', true, 1],
    ['Ende der Sommerzeit', '2027-10-30T00:00:00.000Z', '2027-11-01T07:00:00.000Z', true, 2],
  ])('%s: fällig %s, Uhr %s', (_fall, dueAt, now, ueberfaellig, tage) => {
    expect(ist(dueAt, now)).toBe(ueberfaellig);
    expect(tageUeberfaellig(new Date(dueAt), new Date(now))).toBe(tage);
  });
});
