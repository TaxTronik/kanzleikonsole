// Fachkatalog: FORM-SCHEMA-SNAPSHOT-001
// Vollprüfung 2026-12-21 (M87): Was der Editor speichert, muss die Antwortprüfung
// lesen; was sie nicht lesen kann, darf keine Zuweisung mehr einfrieren.
import { describe, expect, it } from 'vitest';
import {
  leseGespeicherteZahl,
  pruefeGrenzen,
  vorlagenfehler,
  zuweisungsfehler,
} from '../zahlen-und-grenzen';

type Feld = Parameters<typeof pruefeGrenzen>[0];
const feld = (type: Feld['type'], minValue: string | null, maxValue: string | null): Feld => ({
  label: 'Betrag',
  type,
  minValue,
  maxValue,
});

describe('gespeicherte Grenzen', () => {
  it.each([
    ['NUMBER', '10.000.000.000.000,5', 10_000_000_000_000.5],
    ['NUMBER', '2893081508152', 2_893_081_508_152],
    ['NUMBER', '-0,000001', -0.000001],
    ['MONEY', '999.999.999.999,99', 999_999_999_999.99],
  ] as const)('%s „%s“ liest die Antwortprüfung als %s', (type, eingabe, wert) => {
    const gespeichert = pruefeGrenzen(feld(type, eingabe, null));
    if (!gespeichert.ok) throw new Error(gespeichert.fehler);
    expect(leseGespeicherteZahl(gespeichert.minValue)).toBe(wert);
  });

  it.each([
    ['1.000', 1000],
    ['1,5', 1.5],
    ['100 €', 100],
    ['0.125', 0.125],
    ['1234.567', 1234.567],
    [' ', null],
    [null, null],
    ['viel', 'fehler'],
    ['1,234.56', 'fehler'],
  ])('Altbestand „%s“ → %s', (raw, wert) => {
    expect(leseGespeicherteZahl(raw)).toBe(wert);
  });
});

describe('zuweisungsfehler', () => {
  it('lehnt eine Vorlage ohne Felder ab', () => {
    expect(vorlagenfehler([])).toBe(
      'Die Formularvorlage hat keine Felder. Bitte zuerst die Vorlage korrigieren.',
    );
  });

  it.each([
    feld('NUMBER', '1.000', '2.000,5'),
    feld('MONEY', '100 €', null),
    feld('DATE', '01.01.2024', '2024-12-31'),
    feld('NUMBER', '7', '7'),
    // Grenzen an anderen Feldtypen wertet niemand aus.
    feld('TEXT', 'viel', '1'),
  ])('lässt $type $minValue bis $maxValue zu', (vorlagenfeld) => {
    expect(zuweisungsfehler([vorlagenfeld])).toBeNull();
  });

  it.each([
    [feld('MONEY', null, 'viel'), 'das Maximum ist nicht lesbar'],
    [feld('NUMBER', '1,234.56', null), 'das Minimum ist nicht lesbar'],
    [feld('DATE', '30.02.2024', null), 'das Minimum ist nicht lesbar'],
    [feld('NUMBER', '1.000', '999'), 'das Minimum liegt über dem Maximum'],
    [feld('DATE', '02.01.2024', '2024-01-01'), 'das Minimum liegt über dem Maximum'],
  ])('nennt Feld und Mangel: %o', (vorlagenfeld, mangel) => {
    expect(zuweisungsfehler([feld('NUMBER', null, null), vorlagenfeld])).toBe(
      `Das Formular lässt sich so nicht ausfüllen: Bei „Betrag“ ${mangel}. Bitte zuerst die Vorlage korrigieren.`,
    );
  });
});
