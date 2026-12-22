// =============================================================================
// Kalender: Feiertage je Bundesland, Werktagsverschiebung und Berliner
// Kalendertag.
//
// Aus engine.ts abgespalten, ohne Verhaltensänderung. Die Datei importiert
// bewusst nichts außer der Laufzeit (kein Prisma, kein Workspace-Paket): Der
// Dienst fibu (Repo TaxTronik/fibu) übernimmt sie als vendorte Kopie mit
// VENDOR.json, statt eine zweite Feiertagslogik zu pflegen.
// packages/tax/src/__tests__/kalender.test.ts sichert die Importfreiheit.
//
// Rechtsstände und Grenzen des historischen Kalenders: TAX-DEADLINE-WORKDAY-001.
// =============================================================================

// ---------------------------------------------------------------------------
// Feiertage pro Bundesland — ISO-3166-2:DE-Codes
// ---------------------------------------------------------------------------

export type GermanRegion =
  | 'DE-BW'
  | 'DE-BY'
  | 'DE-BE'
  | 'DE-BB'
  | 'DE-HB'
  | 'DE-HH'
  | 'DE-HE'
  | 'DE-MV'
  | 'DE-NI'
  | 'DE-NW'
  | 'DE-RP'
  | 'DE-SL'
  | 'DE-SN'
  | 'DE-ST'
  | 'DE-SH'
  | 'DE-TH';

export const REGION_LABELS: Record<GermanRegion, string> = {
  'DE-BW': 'Baden-Württemberg',
  'DE-BY': 'Bayern',
  'DE-BE': 'Berlin',
  'DE-BB': 'Brandenburg',
  'DE-HB': 'Bremen',
  'DE-HH': 'Hamburg',
  'DE-HE': 'Hessen',
  'DE-MV': 'Mecklenburg-Vorpommern',
  'DE-NI': 'Niedersachsen',
  'DE-NW': 'Nordrhein-Westfalen',
  'DE-RP': 'Rheinland-Pfalz',
  'DE-SL': 'Saarland',
  'DE-SN': 'Sachsen',
  'DE-ST': 'Sachsen-Anhalt',
  'DE-SH': 'Schleswig-Holstein',
  'DE-TH': 'Thüringen',
};

/**
 * Verschiebt Datum auf den nächsten Werktag (Mo–Fr) und überspringt
 * gesetzliche Feiertage. Wenn `region` gesetzt ist, werden auch die
 * bundeslandspezifischen Feiertage berücksichtigt.
 */
export function shiftToNextWorkday(
  date: Date,
  region?: GermanRegion | null,
  bavariaAssumption = true,
): Date {
  let d = new Date(date.getTime());
  while (isWeekendOrHoliday(d, region ?? null, bavariaAssumption)) {
    d = new Date(d.getTime() + 24 * 60 * 60 * 1000);
  }
  return d;
}

// ---------------------------------------------------------------------------
// § 108 (1) AO — Tagesgrenzen
//
// `dueDate` wird als UTC-Mitternacht gespeichert (@db.Date). Die Frist läuft
// aber bis zum ENDE des Fälligkeitstags: ein heute fälliger Termin ist weder
// retrospektiv noch überfällig.
// ---------------------------------------------------------------------------

const berlinDateFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Europe/Berlin',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

const berlinWallClockFormatter = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Europe/Berlin',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
});

/**
 * UTC-Mitternacht des Berlin-Kalendertags, in dem `instant` liegt. Das ist die
 * Kodierung unserer `@db.Date`-Spalten und deshalb die sichere Vergleichsgröße
 * für „heute fällig“/„ab morgen überfällig“ — auch zwischen 22:00 und 24:00 UTC
 * während der Sommerzeit.
 */
export function berlinCalendarDate(instant: Date): Date {
  const parts = Object.fromEntries(
    berlinDateFormatter.formatToParts(instant).map((part) => [part.type, part.value]),
  );
  return new Date(Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day)));
}

/**
 * UTC-Mitternacht des aktuellen Berlin-Kalendertags in der Kodierung unserer
 * `@db.Date`-Spalten. Der optionale Instant macht die Tagesgrenze testbar und
 * verhindert, dass Web und Worker eigene DST-sensitive Varianten pflegen.
 */
export function berlinTodayUtcMidnight(now: Date = new Date()): Date {
  return berlinCalendarDate(now);
}

const berlinDisplayFormatter = new Intl.DateTimeFormat('de-DE', { timeZone: 'Europe/Berlin' });

/**
 * Berliner Kalendertag in deutscher Schreibweise (`20.6.2026`), gleich wie
 * `fmtDateShort` der Web-App. Gilt auch für `@db.Date`-Werte (UTC-Mitternacht):
 * Ohne feste Zone zeigte ein Host mit negativem Offset den Vortag.
 */
export function formatBerlinDate(date: Date): string {
  return berlinDisplayFormatter.format(date);
}

function berlinUtcOffsetMs(instant: Date): number {
  const parts = Object.fromEntries(
    berlinWallClockFormatter.formatToParts(instant).map((part) => [part.type, part.value]),
  );
  const wallClockAsUtc = Date.UTC(
    Number(parts.year),
    Number(parts.month) - 1,
    Number(parts.day),
    Number(parts.hour),
    Number(parts.minute),
    Number(parts.second),
  );
  const instantAtWholeSecond = Math.floor(instant.getTime() / 1000) * 1000;
  return wallClockAsUtc - instantAtWholeSecond;
}

/** Wandelt einen als UTC-Mitternacht kodierten Berlin-Kalendertag in den echten Instant um. */
function berlinMidnightInstant(calendarDate: Date): Date {
  const wallClockMidnight = Date.UTC(
    calendarDate.getUTCFullYear(),
    calendarDate.getUTCMonth(),
    calendarDate.getUTCDate(),
  );
  // Zweimalige Offset-Auflösung deckt auch den Wechsel CET↔CEST ab. In Berlin
  // findet der Wechsel nicht um Mitternacht statt; der Zielzeitpunkt ist daher
  // eindeutig.
  let instant = new Date(wallClockMidnight - 60 * 60 * 1000);
  for (let i = 0; i < 2; i += 1) {
    instant = new Date(wallClockMidnight - berlinUtcOffsetMs(instant));
  }
  return instant;
}

/** Ende des Fälligkeitstags in Europe/Berlin — bis dahin ist die Frist gewahrt. */
export function endOfDueDay(dueDate: Date): Date {
  const nextCalendarDay = new Date(
    Date.UTC(dueDate.getUTCFullYear(), dueDate.getUTCMonth(), dueDate.getUTCDate() + 1),
  );
  return new Date(berlinMidnightInstant(nextCalendarDay).getTime() - 1);
}

/** UTC-Mitternacht des Tages von `d` — nur Termine mit dueDate DAVOR sind überfällig. */
export function startOfUtcDay(d: Date): Date {
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
}

function isWeekendOrHoliday(
  d: Date,
  region: GermanRegion | null,
  bavariaAssumption = true,
): boolean {
  const day = d.getUTCDay();
  if (day === 0 || day === 6) return true;
  return isGermanHoliday(d, region, bavariaAssumption);
}

function utcDayKey(d: Date): string {
  return `${d.getUTCFullYear()}-${d.getUTCMonth()}-${d.getUTCDate()}`;
}

const HOLIDAY_CACHE_MAX_ENTRIES = 512;
const holidayKeysByYear = new Map<string, ReadonlySet<string>>();

/**
 * Prüft, ob der UTC-Kalendertag von `d` ein gesetzlicher Feiertag ist.
 * germanHolidays ist eine reine Funktion von Jahr, Region und Bayern-Annahme;
 * ihr Ergebnis wird deshalb je Kombination einmal als Menge unveränderlicher
 * Tagesschlüssel zwischengespeichert, statt es für jeden geprüften Tag neu zu
 * berechnen. germanHolidays selbst liefert weiterhin frische Date-Objekte.
 */
export function isGermanHoliday(
  d: Date,
  region: GermanRegion | null,
  bavariaAssumption = true,
): boolean {
  const year = d.getUTCFullYear();
  const cacheKey = `${year}|${region ?? 'DE'}|${bavariaAssumption}`;
  let keys = holidayKeysByYear.get(cacheKey);
  if (!keys) {
    if (holidayKeysByYear.size >= HOLIDAY_CACHE_MAX_ENTRIES) holidayKeysByYear.clear();
    keys = new Set(germanHolidays(year, region, bavariaAssumption).map(utcDayKey));
    holidayKeysByYear.set(cacheKey, keys);
  }
  return keys.has(utcDayKey(d));
}

/** Regionale Einführungstermine und gesetzlich einmalige Feiertage. */
function datedHolidays(year: number, region: GermanRegion | null): Date[] {
  const dates: Date[] = [];
  const easternReformation =
    region !== null && ['DE-BB', 'DE-MV', 'DE-SN', 'DE-ST', 'DE-TH'].includes(region);
  const northernReformation =
    region !== null && ['DE-HB', 'DE-HH', 'DE-NI', 'DE-SH'].includes(region);
  if (year === 2017 || easternReformation || (year >= 2018 && northernReformation)) {
    dates.push(new Date(Date.UTC(year, 9, 31)));
  }
  if ((region === 'DE-BE' && year >= 2019) || (region === 'DE-MV' && year >= 2023)) {
    dates.push(new Date(Date.UTC(year, 2, 8)));
  }
  if (region === 'DE-TH' && year >= 2019) dates.push(new Date(Date.UTC(year, 8, 20)));
  if (region === 'DE-BE') {
    if (year === 2020 || year === 2025) dates.push(new Date(Date.UTC(year, 4, 8)));
    if (year === 2028) dates.push(new Date(Date.UTC(year, 5, 17)));
  }
  return dates;
}

/**
 * Liefert alle Feiertage eines Jahres. Bundeseinheitliche immer; bei
 * gesetztem `region` zusätzlich die landesspezifischen.
 *
 * Rechtsstände und Grenzen des historischen Kalenders: TAX-DEADLINE-WORKDAY-001.
 */
export function germanHolidays(
  year: number,
  region: GermanRegion | null,
  bavariaAssumption = true,
): Date[] {
  const easter = easterSunday(year);
  const ms = 24 * 60 * 60 * 1000;

  // Bundeseinheitliche Feiertage
  const out: Date[] = [
    new Date(Date.UTC(year, 0, 1)), // Neujahr
    new Date(easter.getTime() - 2 * ms), // Karfreitag
    new Date(easter.getTime() + ms), // Ostermontag
    new Date(Date.UTC(year, 4, 1)), // Tag der Arbeit
    new Date(easter.getTime() + 39 * ms), // Christi Himmelfahrt
    new Date(easter.getTime() + 50 * ms), // Pfingstmontag
    new Date(Date.UTC(year, 9, 3)), // Tag der Deutschen Einheit
    new Date(Date.UTC(year, 11, 25)), // 1. Weihnachtstag
    new Date(Date.UTC(year, 11, 26)), // 2. Weihnachtstag
    ...datedHolidays(year, region),
  ];
  if (!region) return out;

  // Landesspezifisch
  const epiphany = new Date(Date.UTC(year, 0, 6)); // Heilige Drei Könige
  const corpusChristi = new Date(easter.getTime() + 60 * ms); // Fronleichnam
  const assumption = new Date(Date.UTC(year, 7, 15)); // Mariä Himmelfahrt
  const allSaints = new Date(Date.UTC(year, 10, 1)); // Allerheiligen
  const repentance = wednesdayBefore(new Date(Date.UTC(year, 10, 23))); // Buß- und Bettag

  switch (region) {
    case 'DE-BW':
      out.push(epiphany, corpusChristi, allSaints);
      break;
    case 'DE-BY':
      out.push(epiphany, corpusChristi, allSaints);
      // Mariä Himmelfahrt ist in Bayern NUR in Gemeinden mit überwiegend
      // katholischer Bevölkerung gesetzlicher Feiertag (Art. 1 Abs. 1 BayFTG) —
      // der Tenant steuert das per tax_assumption_holiday (Default an).
      if (bavariaAssumption) out.push(assumption);
      break;
    case 'DE-HE':
      out.push(corpusChristi);
      break;
    case 'DE-NW':
      out.push(corpusChristi, allSaints);
      break;
    case 'DE-RP':
      out.push(corpusChristi, allSaints);
      break;
    case 'DE-SL':
      out.push(corpusChristi, assumption, allSaints);
      break;
    case 'DE-SN':
      out.push(repentance);
      break;
    case 'DE-ST':
      out.push(epiphany);
      break;
  }
  return out;
}

/**
 * Letzter Mittwoch STRIKT vor `date`. Buß- und Bettag ist der Mittwoch VOR
 * dem 23.11. — fällt der 23.11. selbst auf einen Mittwoch (z. B. 2022, 2033),
 * ist es der 16.11., nicht der 23.11.
 */
function wednesdayBefore(date: Date): Date {
  const d = new Date(date.getTime());
  d.setUTCDate(d.getUTCDate() - 1); // strikt davor: `date` selbst zählt nicht
  while (d.getUTCDay() !== 3) {
    d.setUTCDate(d.getUTCDate() - 1);
  }
  return d;
}

/**
 * Gauß-Algorithmus für Ostersonntag (gregorianischer Kalender).
 */
function easterSunday(year: number): Date {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return new Date(Date.UTC(year, month - 1, day));
}
