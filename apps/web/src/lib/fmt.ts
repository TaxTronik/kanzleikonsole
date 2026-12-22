// =============================================================================
// Format-Helper — zentrale Stelle für alle de-DE-formatierten Ausgaben.
//
// Vorher in vielen Dateien lokal als Inline `new Intl.DateTimeFormat(...)`
// oder als Inline `fmtEUR`/`fmtEur` (sic) dupliziert. Die Inline-Formatter
// hatten subtile Inkonsistenzen (locale-Schreibweise, Optionen, Naming).
//
// Konvention: alle Date-Formatter heißen `fmtDate*` / `fmtTime*` / `fmtMonth*`.
// Alle Money-Formatter heißen `fmtEUR` (groß, ISO-4217-Code).
//
// Performance: `Intl.DateTimeFormat`-Instanzen werden modulweit gecacht
// (Module-Load = einmal). Wiederholte `.format(date)`-Aufrufe sind günstig.
// =============================================================================

import { berlinTodayUtcMidnight } from '@taxtronik/tax';

export { berlinTodayUtcMidnight };

const LOCALE = 'de-DE';
const TIME_ZONE = 'Europe/Berlin';

// --- Numerisch -----------------------------------------------------------------

/**
 * Kaufmännische Rundung auf 2 Nachkommastellen (half away from zero), robust
 * gegen die Float-Repräsentation. Konsumenten sind u. a. die USt-Berechnung je
 * Satzgruppe (§ 14 Abs. 4 Nr. 8 UStG) — dort führte das naive
 * `Math.round(n*100)/100` an exakten Halbcent-Grenzen zu 1 Cent zu wenig
 * (round2(1.005)=1.00, round2(8.575)=8.57). Eine relative ULP-Korrektur schiebt
 * echte …5-Beträge über die Rundungsgrenze, ohne knapp darunterliegende Werte
 * zu beeinflussen.
 */
export function round2(n: number): number {
  if (!Number.isFinite(n)) return n;
  const sign = n < 0 ? -1 : 1;
  const cents = Math.abs(n) * 100;
  const rounded = Math.round(cents + Math.max(1, cents) * 8 * Number.EPSILON);
  return (sign * rounded) / 100;
}

const eurFormatter = new Intl.NumberFormat(LOCALE, {
  style: 'currency',
  currency: 'EUR',
});

/**
 * Geldbetrag in Euro, deutsche Schreibweise. Akzeptiert:
 *   - `number`
 *   - `string` (z. B. `"123.45"`)
 *   - Prisma `Decimal` (oder beliebiges Objekt mit `.toString()`)
 *   - `null`/`undefined` → `—`
 * Nicht-finite Werte (NaN, Infinity) ergeben ebenfalls `—`.
 */
export function fmtEUR(n: number | string | { toString(): string } | null | undefined): string {
  if (n === null || n === undefined) return '—';
  const num = typeof n === 'number' ? n : Number(typeof n === 'string' ? n : n.toString());
  if (!Number.isFinite(num)) return '—';
  return eurFormatter.format(num);
}

const eurRoundFormatter = new Intl.NumberFormat(LOCALE, {
  style: 'currency',
  currency: 'EUR',
  maximumFractionDigits: 0,
});

/** Wie `fmtEUR`, aber ohne Cent-Stellen (für große BWA-Beträge in Übersichten). */
export function fmtEURRound(
  n: number | string | { toString(): string } | null | undefined,
): string {
  if (n === null || n === undefined) return '—';
  const num = typeof n === 'number' ? n : Number(typeof n === 'string' ? n : n.toString());
  if (!Number.isFinite(num)) return '—';
  return eurRoundFormatter.format(num);
}

const numberFormatter = new Intl.NumberFormat(LOCALE);

/** Ganzzahl / Dezimalzahl mit deutschen Tausender-/Dezimaltrennzeichen. */
export function fmtNumber(n: number | null | undefined): string {
  if (n === null || n === undefined) return '—';
  return numberFormatter.format(n);
}

// Dezimalzahl mit konfigurierbarer Nachkommastellen-Obergrenze. Formatter
// werden pro Stellenzahl gecacht (selten viele verschiedene Werte).
const decimalFormatters = new Map<number, Intl.NumberFormat>();

/** Dezimalzahl, deutsche Schreibweise, max. `maxFractionDigits` Nachkommastellen. */
export function fmtDecimal(n: number | null | undefined, maxFractionDigits = 2): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return '—';
  let f = decimalFormatters.get(maxFractionDigits);
  if (!f) {
    f = new Intl.NumberFormat(LOCALE, { maximumFractionDigits: maxFractionDigits });
    decimalFormatters.set(maxFractionDigits, f);
  }
  return f.format(n);
}

const percentFormatter = new Intl.NumberFormat(LOCALE, {
  style: 'percent',
  maximumFractionDigits: 1,
});

/** Prozentwert (Eingabe als Dezimalbruch — 0.5 → "50 %"). */
export function fmtPercent(n: number | null | undefined): string {
  if (n === null || n === undefined) return '—';
  return percentFormatter.format(n);
}

// --- Datum / Zeit --------------------------------------------------------------

const dateShortFormatter = new Intl.DateTimeFormat(LOCALE, { timeZone: TIME_ZONE });
const dateNumericFormatter = new Intl.DateTimeFormat(LOCALE, {
  dateStyle: 'short',
  timeZone: TIME_ZONE,
});
const dateMediumFormatter = new Intl.DateTimeFormat(LOCALE, {
  dateStyle: 'medium',
  timeZone: TIME_ZONE,
});
const dateWeekdayLongFormatter = new Intl.DateTimeFormat(LOCALE, {
  weekday: 'long',
  day: '2-digit',
  month: 'long',
  year: 'numeric',
  timeZone: TIME_ZONE,
});
const timeShortFormatter = new Intl.DateTimeFormat(LOCALE, {
  hour: '2-digit',
  minute: '2-digit',
  timeZone: TIME_ZONE,
});
const timeMediumFormatter = new Intl.DateTimeFormat(LOCALE, {
  timeStyle: 'medium',
  timeZone: TIME_ZONE,
});
const dateTimeShortFormatter = new Intl.DateTimeFormat(LOCALE, {
  dateStyle: 'short',
  timeStyle: 'short',
  timeZone: TIME_ZONE,
});
const dateTimeMediumFormatter = new Intl.DateTimeFormat(LOCALE, {
  dateStyle: 'medium',
  timeStyle: 'short',
  timeZone: TIME_ZONE,
});
const dateTimeLongFormatter = new Intl.DateTimeFormat(LOCALE, {
  dateStyle: 'long',
  timeStyle: 'medium',
  timeZone: TIME_ZONE,
});
const dateTimeSecondsFormatter = new Intl.DateTimeFormat(LOCALE, {
  dateStyle: 'short',
  timeStyle: 'medium',
  timeZone: TIME_ZONE,
});
const weekdayShortFormatter = new Intl.DateTimeFormat(LOCALE, {
  weekday: 'short',
  timeZone: TIME_ZONE,
});
const dayFormatter = new Intl.DateTimeFormat(LOCALE, { day: '2-digit', timeZone: TIME_ZONE });
const monthShortFormatter = new Intl.DateTimeFormat(LOCALE, {
  month: 'short',
  timeZone: TIME_ZONE,
});
const monthYearFormatter = new Intl.DateTimeFormat(LOCALE, {
  month: 'long',
  year: 'numeric',
  timeZone: TIME_ZONE,
});

/** `12.5.2026` (numerisch, ohne Null-Padding) */
export function fmtDateShort(d: Date): string {
  return dateShortFormatter.format(d);
}
/** `12.05.26` (numerisch, zweistellig gepaddet, 2-stelliges Jahr) */
export function fmtDateNumeric(d: Date): string {
  return dateNumericFormatter.format(d);
}
/** `12. Mai 2026` */
export function fmtDateMedium(d: Date): string {
  return dateMediumFormatter.format(d);
}
/** `Montag, 12. Mai 2026` */
export function fmtDateWeekdayLong(d: Date): string {
  return dateWeekdayLongFormatter.format(d);
}

/** `14:35` */
export function fmtTimeShort(d: Date): string {
  return timeShortFormatter.format(d);
}
/** `14:35:21` */
export function fmtTimeMedium(d: Date): string {
  return timeMediumFormatter.format(d);
}

/** `12.05.26, 14:35` */
export function fmtDateTimeShort(d: Date): string {
  return dateTimeShortFormatter.format(d);
}
/** `12. Mai 2026, 14:35` */
export function fmtDateTimeMedium(d: Date): string {
  return dateTimeMediumFormatter.format(d);
}
/** `12. Mai 2026 um 14:35:21` */
export function fmtDateTimeLong(d: Date): string {
  return dateTimeLongFormatter.format(d);
}
/** `12.05.26, 14:35:21` */
export function fmtDateTimeSeconds(d: Date): string {
  return dateTimeSecondsFormatter.format(d);
}

/** `Mo`, `Di`, … */
export function fmtWeekdayShort(d: Date): string {
  return weekdayShortFormatter.format(d);
}
/** `12` (Tag, zweistellig) */
export function fmtDay(d: Date): string {
  return dayFormatter.format(d);
}
/** `Mai` (Monat, Kurzform) */
export function fmtMonthShort(d: Date): string {
  return monthShortFormatter.format(d);
}
/** `Mai 2026` */
export function fmtMonthYear(d: Date): string {
  return monthYearFormatter.format(d);
}

// --- Zeitzonen-Tagesgrenzen ----------------------------------------------------
// Wandelt einen `YYYY-MM-DD`-Kalendertag (Europe/Berlin) in die zugehörigen
// UTC-Instants um. Ohne das mischen Filter sonst UTC-Mitternacht mit
// server-lokaler Uhrzeit → Einträge von 00:00–02:00 Berlin landen im Vortag.

const berlinOffsetFormatter = new Intl.DateTimeFormat('en-US', {
  timeZone: TIME_ZONE,
  timeZoneName: 'longOffset',
});

/** IANA-Offset von Berlin in Millisekunden. Historische Offsets enthalten auch Sekunden. */
export function berlinOffsetMs(instant: number): number {
  const offset = berlinOffsetFormatter
    .formatToParts(instant)
    .find((p) => p.type === 'timeZoneName')!;
  const [hours, minutes, seconds = 0] = offset.value.slice(4).split(':').map(Number);
  return (
    (offset.value[3] === '-' ? -1 : 1) *
    ((hours ?? 0) * 3600 + (minutes ?? 0) * 60 + seconds) *
    1000
  );
}

/** UTC-Instant für 00:00:00.000 Berlin-Zeit des Kalendertags (oder null). */
export function berlinDayStartUtc(dateStr: string): Date | null {
  return berlinWallClockToUtc(`${dateStr}T00:00`);
}

/** UTC-Instant für 23:59:59.999 Berlin-Zeit des Kalendertags (oder null). */
export function berlinDayEndUtc(dateStr: string): Date | null {
  const lastSecond = berlinWallClockToUtc(`${dateStr}T23:59:59`);
  return lastSecond && new Date(lastSecond.getTime() + 999);
}

/**
 * Interpretiert einen zeitzonenlosen `YYYY-MM-DDTHH:MM`(:SS)-Stempel (wie ihn
 * `<input type="datetime-local">` liefert) als Europe/Berlin-Wanduhrzeit und
 * gibt den zugehörigen UTC-Instant zurück. Ungültige Tage und die fehlende
 * Stunde beim Vorstellen der Uhr liefern `null`. In der doppelten Herbststunde
 * gilt bei Neueingabe das spätere Vorkommen wie bisher.
 *
 * WICHTIG: NICHT `new Date(s)` verwenden — das interpretiert den String als
 * Server-Local-Time. Läuft der Container in UTC (Default), verschiebt das jeden
 * Termin um den Berlin-Offset (1–2 h), da die Anzeige fest Europe/Berlin nutzt.
 */
export function berlinWallClockToUtc(s: string): Date | null {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2})?$/.test(s)) return null;
  const iso = `${s.length === 16 ? s + ':00' : s}.000Z`;
  const wall = Date.parse(iso);
  if (!Number.isFinite(wall) || new Date(wall).toISOString() !== iso) return null;

  // Zuerst den Offset NACH einem möglichen Uhrenwechsel versuchen. Die
  // Rückprüfung unterscheidet die doppelte Stunde von der Frühjahrslücke.
  const laterOffset = berlinOffsetMs(wall + 86_400_000);
  const candidate = wall - laterOffset;
  const actualOffset = berlinOffsetMs(candidate);
  if (actualOffset === laterOffset) return new Date(candidate);
  const other = wall - actualOffset;
  return berlinOffsetMs(other) === actualOffset ? new Date(other) : null;
}

/** Anzeige gespeicherter Terminvorschläge aus dem datetime-local-Eingabefeld. */
export function fmtAppointmentSlot(value: string, format: (instant: Date) => string): string {
  const instant = berlinWallClockToUtc(value);
  return instant ? format(instant) : 'Ungültige Ortszeit';
}

const wallClockBerlinFormatter = new Intl.DateTimeFormat('en-US', {
  timeZone: TIME_ZONE,
  hourCycle: 'h23',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
});

/**
 * Gegenstück zu {@link berlinWallClockToUtc}: Europe/Berlin-Wanduhrzeit eines
 * Instants als `YYYY-MM-DDTHH:MM`, z. B. als Vorbelegung eines
 * `<input type="datetime-local">` — unabhängig von der Zeitzone des Browsers.
 */
export function berlinWallClock(d: Date): string {
  const p = Object.fromEntries(
    wallClockBerlinFormatter.formatToParts(d).map((x) => [x.type, x.value]),
  );
  // Manche ICU-Stände formatieren Mitternacht trotz h23 als '24'.
  const hour = p.hour === '24' ? '00' : p.hour;
  return `${p.year}-${p.month}-${p.day}T${hour}:${p.minute}`;
}

/** `12.05.2026, 14:35 Uhr` in Europe/Berlin: Zeitangabe in abgelegten Nachweisen. */
export function fmtRecordStamp(d: Date): string {
  const wall = berlinWallClock(d);
  return `${fmtIsoDate(wall)}, ${wall.slice(11)} Uhr`;
}

const ymdBerlinFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: TIME_ZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

/**
 * Kalendertag eines Instants als `YYYY-MM-DD` in Europe/Berlin. Für die
 * Tages-Gruppierung von echten UTC-Zeitstempeln (z. B. Termine): `toISOString()`
 * würde stattdessen den UTC-Tag liefern und Einträge nahe Mitternacht in den
 * falschen Kalendertag einsortieren.
 */
export function berlinYmd(d: Date): string {
  return ymdBerlinFormatter.format(d); // en-CA liefert bereits `YYYY-MM-DD`
}

/**
 * `YYYY-MM-DD` mit einem Tag, den es gibt (nicht 30.02.); Prüfung von Eingaben.
 * Ein Datumsfeld liefert unvollständig getippte Jahre als `0026-…`, deshalb
 * beginnt das Jahr nicht mit 0.
 */
export function isCalendarDay(value: string): boolean {
  if (!/^[1-9]\d{3}-\d{2}-\d{2}$/.test(value)) return false;
  const day = new Date(`${value}T00:00:00Z`);
  // `Date` rechnet unmögliche Tage in den Folgemonat um.
  return Number.isFinite(day.getTime()) && day.toISOString().slice(0, 10) === value;
}

/** Berliner Kalendertag nach einer Anzahl ganzer Tage, unabhängig von Zeitumstellungen. */
export function berlinYmdAfterDays(now: Date, days: number): string {
  const date = new Date(`${berlinYmd(now)}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

/**
 * True, wenn ein Fälligkeitstag (`@db.Date`, Mitternacht UTC) vor dem heutigen
 * Berliner Kalendertag liegt. Am Fälligkeitstag selbst ist nichts überfällig.
 */
export function isOverdueDay(dueDay: Date, now: Date = new Date()): boolean {
  return dueDay.getTime() < berlinTodayUtcMidnight(now).getTime();
}

/**
 * Dieselbe Berliner Uhrzeit `days` Kalendertage später als `YYYY-MM-DDTHH:MM`.
 * In der fehlenden Stunde beim Vorstellen der Uhr rückt sie um die Länge des
 * Zeitsprungs vor.
 */
export function berlinWallClockAfterDays(now: Date, days: number): string {
  const wall = berlinYmdAfterDays(now, days) + berlinWallClock(now).slice(10);
  if (berlinWallClockToUtc(wall)) return wall;
  return new Date(Date.parse(`${wall}Z`) + 3_600_000).toISOString().slice(0, 16);
}

// --- Dauer ---------------------------------------------------------------------

/** Minuten → `2h 15m` oder `15m`. */
export function fmtMinutes(m: number): string {
  const h = Math.floor(m / 60);
  const mm = Math.round(m % 60);
  return h > 0 ? `${h}h ${mm}m` : `${mm}m`;
}

/** Abstand zu `now` (`vor 5 Min.`); ab sieben Tagen der Zeitpunkt mit `formatOlder`. */
export function fmtRelative(date: Date, now: Date, formatOlder: (date: Date) => string): string {
  const mins = Math.floor((now.getTime() - date.getTime()) / 60_000);
  if (mins < 1) return 'gerade eben';
  if (mins < 60) return `vor ${mins} Min.`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `vor ${hrs} Std.`;
  const days = Math.floor(hrs / 24);
  if (days < 7) return `vor ${days} Tag${days === 1 ? '' : 'en'}`;
  return formatOlder(date);
}

/** Dateigröße in deutscher Schreibweise (`1,5 MB`). */
export function fmtBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 ** 2) return `${fmtDecimal(bytes / 1024, 1)} KB`;
  if (bytes < 1024 ** 3) return `${fmtDecimal(bytes / 1024 ** 2, 1)} MB`;
  return `${fmtDecimal(bytes / 1024 ** 3, 2)} GB`;
}

export function fmtIsoDate(value: null): null;
export function fmtIsoDate(value: string): string;
export function fmtIsoDate(value: string | null): string | null;
/** Formats an ISO calendar date without constructing a Date (and shifting TZ). */
export function fmtIsoDate(value: string | null): string | null {
  if (!value) return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(value);
  return match ? `${match[3]}.${match[2]}.${match[1]}` : value;
}
