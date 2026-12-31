import { describe, it, expect } from 'vitest';
import {
  round2,
  fmtEUR,
  fmtNumber,
  fmtPercent,
  fmtDateShort,
  fmtTimeShort,
  fmtDateTimeShort,
  fmtMonthYear,
  fmtMinutes,
  fmtBytes,
  fmtRelative,
  fmtIsoDate,
  berlinWallClock,
  berlinWallClockToUtc,
  berlinDayStartUtc,
  berlinDayEndUtc,
  berlinYmd,
  berlinTodayUtcMidnight,
  berlinWallClockAfterDays,
  isCalendarDay,
  isOverdueDay,
} from '../fmt';

describe('fmtBytes', () => {
  it('formats byte sizes through gigabytes', () => {
    expect(fmtBytes(512)).toBe('512 B');
    expect(fmtBytes(2048)).toBe('2 KB');
    expect(fmtBytes(1536)).toBe('1,5 KB');
    expect(fmtBytes(2 * 1024 ** 2)).toBe('2 MB');
    expect(fmtBytes(2.25 * 1024 ** 3)).toBe('2,25 GB');
  });
});

describe('fmtRelative', () => {
  const now = new Date('2026-12-22T12:00:00Z');
  const older = (date: Date) => `am ${date.toISOString().slice(0, 10)}`;

  it.each([
    [59_000, 'gerade eben'],
    [60_000, 'vor 1 Min.'],
    [59 * 60_000, 'vor 59 Min.'],
    [3_600_000, 'vor 1 Std.'],
    [23 * 3_600_000, 'vor 23 Std.'],
    [24 * 3_600_000, 'vor 1 Tag'],
    [6 * 86_400_000, 'vor 6 Tagen'],
    [7 * 86_400_000, 'am 2026-12-15'],
  ])('%i ms: %s', (age, expected) => {
    expect(fmtRelative(new Date(now.getTime() - age), now, older)).toBe(expected);
  });
});

describe('fmtIsoDate', () => {
  it('formats calendar dates without timezone conversion', () => {
    expect(fmtIsoDate('1976-08-31')).toBe('31.08.1976');
    expect(fmtIsoDate('1976-08-31T23:30:00-10:00')).toBe('31.08.1976');
    expect(fmtIsoDate(null)).toBeNull();
  });
});

const SAMPLE = new Date(Date.UTC(2026, 4, 12, 14, 35, 21)); // 12. Mai 2026, 14:35:21 UTC

describe('fmt', () => {
  it('round2 rundet kaufmännisch (half away from zero), float-robust', () => {
    expect(round2(1.234)).toBe(1.23);
    expect(round2(1.236)).toBe(1.24);
    expect(round2(0)).toBe(0);
    expect(round2(99.999)).toBe(100);
    // Exakte Halbcent-Grenzen kippen jetzt korrekt nach oben (vorher abgerundet).
    expect(round2(1.005)).toBe(1.01);
    expect(round2(8.575)).toBe(8.58);
    expect(round2(10.075)).toBe(10.08);
    // Knapp darunter bleibt unten; Negative runden vom Nullpunkt weg.
    expect(round2(1.004)).toBe(1.0);
    expect(round2(-1.005)).toBe(-1.01);
    expect(round2(-2.5 / 100)).toBe(-0.03);
  });

  it('fmtEUR formats positive, negative and nullish', () => {
    expect(fmtEUR(1234.5)).toMatch(/1\.234,50.*€/);
    expect(fmtEUR(0)).toMatch(/0,00.*€/);
    expect(fmtEUR(-50)).toMatch(/-50,00.*€/);
    expect(fmtEUR(null)).toBe('—');
    expect(fmtEUR(undefined)).toBe('—');
  });

  it('fmtNumber uses German thousand/decimal separators', () => {
    expect(fmtNumber(1234567.89)).toBe('1.234.567,89');
    expect(fmtNumber(null)).toBe('—');
  });

  it('fmtPercent converts decimal fraction', () => {
    expect(fmtPercent(0.5)).toMatch(/50.*%/);
    expect(fmtPercent(0.123)).toMatch(/12,3.*%/);
    expect(fmtPercent(null)).toBe('—');
  });

  it('fmtDateShort uses dd.MM.yyyy', () => {
    expect(fmtDateShort(SAMPLE)).toMatch(/12\.5\.2026|12\.05\.2026/);
  });

  it('fmtTimeShort uses HH:mm', () => {
    // Will reflect runtime timezone — just check shape
    expect(fmtTimeShort(SAMPLE)).toMatch(/^\d{2}:\d{2}$/);
  });

  it('fmtDateTimeShort combines date + time', () => {
    expect(fmtDateTimeShort(SAMPLE)).toMatch(/\d{2}\.\d{2}\.\d{2,4},\s*\d{2}:\d{2}/);
  });

  it('fmtMonthYear gives German long month + year', () => {
    expect(fmtMonthYear(SAMPLE)).toBe('Mai 2026');
  });

  it('fmtMinutes splits into hours and minutes', () => {
    expect(fmtMinutes(0)).toBe('0m');
    expect(fmtMinutes(45)).toBe('45m');
    expect(fmtMinutes(60)).toBe('1h 0m');
    expect(fmtMinutes(135)).toBe('2h 15m');
  });
});

describe('berlinWallClockToUtc', () => {
  it('Winter (CET, UTC+1): 14:30 Berlin → 13:30 UTC', () => {
    expect(berlinWallClockToUtc('2026-01-15T14:30')?.toISOString()).toBe(
      '2026-01-15T13:30:00.000Z',
    );
  });

  it('Sommer (CEST, UTC+2): 14:30 Berlin → 12:30 UTC', () => {
    expect(berlinWallClockToUtc('2026-07-15T14:30')?.toISOString()).toBe(
      '2026-07-15T12:30:00.000Z',
    );
  });

  it('optionale Sekunden werden übernommen', () => {
    expect(berlinWallClockToUtc('2026-07-15T14:30:45')?.toISOString()).toBe(
      '2026-07-15T12:30:45.000Z',
    );
  });

  // Fachkatalog: APPT-BERLIN-WALLCLOCK-001
  it.each([
    ['2026-12-31T23:00:00Z', '2027-01-01T00:00'],
    ['2026-07-01T22:30:59Z', '2026-07-02T00:30'],
    ['2026-03-29T00:59:00Z', '2026-03-29T01:59'],
    ['2026-03-29T01:00:00Z', '2026-03-29T03:00'],
    ['2026-10-25T00:30:00Z', '2026-10-25T02:30'],
    ['2026-10-25T01:30:00Z', '2026-10-25T02:30'],
  ])('Berliner Wanduhrzeit von %s ist %s', (instant, wanduhr) => {
    expect(berlinWallClock(new Date(instant))).toBe(wanduhr);
  });

  it('Roundtrip: Berlin-Wanduhrzeit bleibt bei Berlin-Formatierung erhalten', () => {
    const utc = berlinWallClockToUtc('2026-07-15T14:30')!;
    expect(fmtTimeShort(utc)).toBe('14:30');
    const winter = berlinWallClockToUtc('2026-01-15T09:05')!;
    expect(fmtTimeShort(winter)).toBe('09:05');
  });

  it('ungültiges Format → null', () => {
    expect(berlinWallClockToUtc('kein-datum')).toBeNull();
    expect(berlinWallClockToUtc('2026-07-15')).toBeNull();
    expect(berlinWallClockToUtc('2026-07-15 14:30')).toBeNull();
    expect(berlinWallClockToUtc('')).toBeNull();
  });

  // Fachkatalog: TAX-NOTICE-DECISION-001, REQ-LIFECYCLE-001
  it.each([
    ['2026-03-29T01:30', '2026-03-29T00:30:00.000Z'],
    ['2026-03-29T03:30', '2026-03-29T01:30:00.000Z'],
    ['2026-10-25T01:30', '2026-10-24T23:30:00.000Z'],
    ['2026-10-25T02:30', '2026-10-25T01:30:00.000Z'],
    ['2026-10-25T03:30', '2026-10-25T02:30:00.000Z'],
  ])('löst den existierenden Berliner Zeitpunkt %s in %s auf', (input, expected) => {
    expect(berlinWallClockToUtc(input)?.toISOString()).toBe(expected);
  });

  it.each(['2026-03-29T02:30', '2026-02-29T10:00', '2026-07-01T24:00', '2026-12-01T14:90'])(
    'weist die nicht existierende Berliner Ortszeit %s zurück',
    (input) => expect(berlinWallClockToUtc(input)).toBeNull(),
  );
});

describe('Berliner Tagesgrenzen — PAYROLL-INTAKE-001', () => {
  it.each([
    ['2026-03-29', '2026-03-28T23:00:00.000Z', '2026-03-29T21:59:59.999Z'],
    ['2026-10-25', '2026-10-24T22:00:00.000Z', '2026-10-25T22:59:59.999Z'],
  ])('berechnet die exakten Grenzen von %s', (day, first, last) => {
    expect(berlinDayStartUtc(day)?.toISOString()).toBe(first);
    expect(berlinDayEndUtc(day)?.toISOString()).toBe(last);
  });

  it('meldet einen ungültigen Kalendertag in beiden Richtungen', () => {
    expect(berlinDayStartUtc('2026-02-29')).toBeNull();
    expect(berlinDayEndUtc('2026-02-29')).toBeNull();
  });
});

describe('berlinWallClock', () => {
  it('liefert die Berlin-Wanduhrzeit im datetime-local-Format (Winter und Sommer)', () => {
    expect(berlinWallClock(new Date('2026-01-15T13:30:00.000Z'))).toBe('2026-01-15T14:30');
    expect(berlinWallClock(new Date('2026-07-15T12:30:00.000Z'))).toBe('2026-07-15T14:30');
  });

  it('ordnet Instants nahe Mitternacht dem Berlin-Tag zu und schreibt 00 statt 24', () => {
    expect(berlinWallClock(new Date('2026-07-01T22:05:00.000Z'))).toBe('2026-07-02T00:05');
    expect(berlinWallClock(new Date('2026-03-15T23:00:00.000Z'))).toBe('2026-03-16T00:00');
  });

  it('ist das Gegenstück zu berlinWallClockToUtc (Bearbeiten speichert denselben Instant)', () => {
    for (const value of ['2026-01-15T09:05', '2026-07-15T14:30', '2026-12-31T23:59']) {
      expect(berlinWallClock(berlinWallClockToUtc(value)!)).toBe(value);
    }
  });
});

describe('berlinYmd', () => {
  it('vor Mitternacht Berlin (Winter): UTC-Tag ≠ Berlin-Tag', () => {
    // 23:30Z am 15.3. ist bereits 00:30 (16.3.) in Berlin (CET, +1).
    expect(berlinYmd(new Date('2026-03-15T23:30:00Z'))).toBe('2026-03-16');
  });

  it('vor Mitternacht Berlin (Sommer): 22:30Z → Folgetag', () => {
    // 22:30Z am 1.7. ist 00:30 (2.7.) in Berlin (CEST, +2).
    expect(berlinYmd(new Date('2026-07-01T22:30:00Z'))).toBe('2026-07-02');
  });

  it('Mittag bleibt am selben Kalendertag', () => {
    expect(berlinYmd(new Date('2026-07-01T12:00:00Z'))).toBe('2026-07-01');
  });
});

describe('isCalendarDay', () => {
  it('YEAR-END-CAMPAIGN-001: weist Tage ab, die es nicht gibt', () => {
    expect(isCalendarDay('2028-02-29')).toBe(true);
    for (const value of ['2026-02-29', '2026-04-31', '2026-13-01', '2026-00-10', '2026-01-00'])
      expect(isCalendarDay(value)).toBe(false);
  });

  // Ein zweistellig getipptes Jahr liefert das Datumsfeld als `0026-01-01`.
  it('YEAR-END-CAMPAIGN-001: weist unvollständig getippte Jahre ab', () => {
    for (const value of ['0000-01-01', '0002-01-24', '0026-01-01', '0202-06-30'])
      expect(isCalendarDay(value), value).toBe(false);
    expect(isCalendarDay('1899-12-31')).toBe(true);
  });

  it('nimmt nur die Eingabeform eines Datumsfelds', () => {
    for (const value of [
      '',
      '26-01-01',
      '2026-1-1',
      '01.02.2026',
      '2026-01-01T00:00',
      ' 2026-01-01',
    ])
      expect(isCalendarDay(value)).toBe(false);
  });
});

describe('berlinTodayUtcMidnight', () => {
  it('gibt UTC-Mitternacht des Berlin-Kalendertags zurück', () => {
    // 01.07. 22:30Z = 02.07. 00:30 Berlin → heute = 2. Juli, 00:00 UTC.
    const m = berlinTodayUtcMidnight(new Date('2026-07-01T22:30:00Z'));
    expect(m.toISOString()).toBe('2026-07-02T00:00:00.000Z');
  });
});

describe('isOverdueDay', () => {
  // Um 23:30 Uhr UTC am 20.12. ist in Berlin bereits der 21.12.
  it.each([
    ['2026-12-20', '2026-12-20T22:30:00Z', false],
    ['2026-12-20', '2026-12-20T23:30:00Z', true],
    ['2026-12-21', '2026-12-20T23:30:00Z', false],
    ['2026-12-21', '2026-12-21T22:59:59Z', false],
    ['2026-12-21', '2026-12-21T23:00:00Z', true],
  ])('fällig %s, jetzt %s: %s', (tag, jetzt, erwartet) => {
    expect(isOverdueDay(new Date(`${tag}T00:00:00Z`), new Date(jetzt))).toBe(erwartet);
  });
});

describe('berlinWallClockAfterDays', () => {
  it.each([
    // Über die Zeitumstellungen bleibt die Berliner Uhrzeit stehen.
    ['2026-10-20T22:30:00Z', 7, '2026-10-28T00:30'],
    ['2026-03-25T09:00:00Z', 7, '2026-04-01T10:00'],
    // 02:30 Uhr gibt es am 28.03.2027 nicht.
    ['2027-03-27T01:30:00Z', 1, '2027-03-28T03:30'],
    ['2026-12-20T23:30:00Z', 0, '2026-12-21T00:30'],
  ])('%s plus %i Tage: %s', (jetzt, tage, erwartet) => {
    expect(berlinWallClockAfterDays(new Date(jetzt), tage)).toBe(erwartet);
  });
});
