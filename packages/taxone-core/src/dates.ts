// =============================================================================
// Kalendertage als ISO-Text „JJJJ-MM-TT". Rechnungs-, Leistungs- und
// Fälligkeitsdatum sind Tage ohne Uhrzeit; ein Date-Objekt würde je nach
// Zeitzone des Servers um einen Tag verrutschen.
// =============================================================================

export type IsoDate = string;

/** Ein Zeitraum, beide Tage eingeschlossen. */
export interface Period {
  start: IsoDate;
  end: IsoDate;
}

/** Ob der Tag in einem der Zeiträume liegt; ohne Tag in keinem. */
export const inPeriods = (day: IsoDate | null | undefined, periods: readonly Period[]): boolean =>
  !!day && periods.some(({ start, end }) => day >= start && day <= end);

const ISO = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Ein Kalendertag „JJJJ-MM-TT", den es gibt. Ein Jahr 0 gibt es nicht, und
 * PostgreSQL kennt es auch nicht: Ein solcher Tag scheiterte erst beim Speichern
 * (FP-A8-11). Ob das Jahr auch stimmen kann, sagt `isPlausibleDate`.
 */
export function isIsoDate(value: unknown): value is IsoDate {
  if (typeof value !== 'string' || !ISO.test(value) || value.startsWith('0000')) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

/**
 * Jahre, die an Belegen, Fahrten und Zahlungen vorkommen können. Außerhalb
 * stehen nur Tippfehler („27" statt „2027") und Platzhalter fremder Dateien
 * („9999-12-31").
 */
export const FIRST_YEAR = 2000;
export const LAST_YEAR = 2100;

/**
 * Wie `isIsoDate`, aber nur mit einem Jahr von `FIRST_YEAR` bis `LAST_YEAR`.
 * Ein Entwurf nimmt auch andere Jahre an, denn dort nennt die Prüfung sie beim
 * Namen und verhindert das Ausstellen (TX1-PFL-003-JAHR, ./checks.ts).
 */
export function isPlausibleDate(value: unknown): value is IsoDate {
  if (!isIsoDate(value)) return false;
  const year = yearOf(value);
  return year >= FIRST_YEAR && year <= LAST_YEAR;
}

/**
 * Ein Intl.DateTimeFormat mit Zeitzone anzulegen kostet rund 70 µs; Sortierungen
 * rufen dayInGermany tausendfach. Darum entsteht jedes Format einmal, beim ersten
 * Gebrauch, und wird danach wiederverwendet.
 */
function lazyFormat(
  locale: string,
  options: Intl.DateTimeFormatOptions,
): () => Intl.DateTimeFormat {
  let format: Intl.DateTimeFormat | undefined;
  return () => (format ??= new Intl.DateTimeFormat(locale, options));
}

const dayFormat = lazyFormat('en-CA', {
  timeZone: 'Europe/Berlin',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

const timeFormat = lazyFormat('de-DE', {
  timeZone: 'Europe/Berlin',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

const clockFormat = lazyFormat('en-CA', {
  timeZone: 'Europe/Berlin',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
});

const hourFormat = lazyFormat('en-GB', {
  timeZone: 'Europe/Berlin',
  hour: '2-digit',
  hourCycle: 'h23',
});

const longDateFormat = lazyFormat('de-DE', {
  timeZone: 'UTC',
  day: 'numeric',
  month: 'long',
  year: 'numeric',
});

/** Heutiger Kalendertag in Deutschland. */
export function todayInGermany(now: Date = new Date()): IsoDate {
  return dayFormat().format(now);
}

/**
 * Kalendertag eines Zeitstempels („2026-11-16T23:30:00.000Z") in Deutschland:
 * hier der 17.11. Gespeicherte Zeitstempel sind UTC; die ersten zehn Zeichen
 * zeigten nachts den Vortag. Ein bloßer Tag („2026-11-17") bleibt derselbe.
 */
export function dayInGermany(stamp: string | Date): IsoDate {
  const date = stamp instanceof Date ? stamp : new Date(stamp);
  if (Number.isNaN(date.getTime())) return typeof stamp === 'string' ? stamp.slice(0, 10) : '';
  return todayInGermany(date);
}

/** Uhrzeit eines Zeitstempels in Deutschland: „09:05". */
export function timeInGermany(stamp: string | Date): string {
  const date = stamp instanceof Date ? stamp : new Date(stamp);
  if (Number.isNaN(date.getTime())) return '';
  return timeFormat().format(date);
}

export interface GermanClock {
  year: number;
  /** 1 bis 12 */
  month: number;
  day: number;
  /** 0 bis 23 */
  hour: number;
  minute: number;
  second: number;
}

/**
 * Datum und Uhrzeit eines Zeitpunkts in Deutschland, unabhängig von der
 * Zeitzone des Servers: 2026-11-30T23:30Z ist der 1. Dezember, 00:30 Uhr.
 * Für Zeitangaben in Dateien, etwa die Änderungszeit im ZIP-Archiv.
 */
export function clockInGermany(now: Date = new Date()): GermanClock {
  const parts = clockFormat().formatToParts(now);
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    Number(parts.find((entry) => entry.type === type)?.value);
  return {
    year: part('year'),
    month: part('month'),
    day: part('day'),
    hour: part('hour') % 24,
    minute: part('minute'),
    second: part('second'),
  };
}

/** Stunde des Tages in Deutschland, 0 bis 23. */
export function hourInGermany(now: Date = new Date()): number {
  return Number(hourFormat().format(now));
}

export function addDays(date: IsoDate, days: number): IsoDate {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function yearOf(date: IsoDate): number {
  return Number(date.slice(0, 4));
}

/** „05.01.2027" */
export function fmtDate(date: IsoDate): string {
  const [y, m, d] = date.split('-');
  return `${d}.${m}.${y}`;
}

/** „5. Januar 2027" */
export function fmtDateLong(date: IsoDate): string {
  return longDateFormat().format(new Date(`${date}T00:00:00Z`));
}

/** „20270105" (CII-Datumsformat 102) */
export function ciiDate(date: IsoDate): string {
  return date.replaceAll('-', '');
}

/**
 * Wirtschaftsjahr, in das ein Tag fällt. `startMonth` = 1 heißt Kalenderjahr;
 * Land- und Forstwirte haben häufig ein abweichendes Wirtschaftsjahr, das der
 * Betrieb in seinen Stammdaten trägt. Rückgabe z. B. „2026/27" oder „2027".
 */
export function fiscalYearLabel(date: IsoDate, startMonth: number): string {
  const year = yearOf(date);
  if (startMonth === 1) return String(year);
  const month = Number(date.slice(5, 7));
  const startYear = month >= startMonth ? year : year - 1;
  return `${startYear}/${String((startYear + 1) % 100).padStart(2, '0')}`;
}
