// =============================================================================
// Steuertermin-Engine
//
// Berechnet konkrete Fälligkeiten aus den Steuerschedule-Arten und
// Mandanten-Konfig. Quelle: §§ 18 UStG, 41a EStG, 31 EStG, BMF-Richtlinien.
//
// Regeln (Stand 2026):
//   - USt-Voranmeldung MONATLICH: bis 10. des Folgemonats (Dauerfrist +1 Monat)
//   - USt-Voranmeldung QUARTALSWEISE: bis 10. nach Quartal (Dauerfrist +1 Monat)
//   - USt-Jahreserklärung: 31.07. des Folgejahres (StBerater 28.02. d. übern. J.)
//   - LSt-Anmeldung (monatlich/quartalsweise): gleiches Schema wie USt-VA
//   - LSt-Anmeldung JÄHRLICH (§ 41a (1) EStG): 10.01. des Folgejahres — eine
//     Steuer-ANMELDUNG, daher gilt die 10-Tage-Frist, NICHT die 31.07.-
//     Erklärungsfrist und NICHT § 149 (3) AO (advised wirkt hier nicht).
//   - ESt/KSt-Vorauszahlung (§ 37 EStG): 10.03., 10.06., 10.09., 10.12.
//   - GewSt-Vorauszahlung (§ 19 (1) GewStG): 15.02., 15.05., 15.08., 15.11.
//   - ESt/KSt/GewSt-Erklärung: gesetzlich 31.07. d. Folgejahres
//   - Beratene Fälle (advised, § 149 (3) AO): Erklärung bis zum letzten Tag
//     des Monats Februar des ZWEITEN Folgejahres
//   - Übergangsrecht Art. 97 § 36 Abs. 1 und 3 EGAO: abweichende
//     Erklärungsfristen für die VZ 2019–2024 (s. EGAO_ERKLAERUNG_*)
//
// Wenn Fälligkeit auf Sa/So/Feiertag fällt, verschiebt sich gem. § 108 (3) AO
// auf den nächsten Werktag. Feiertagslogik: bundeseinheitliche Feiertage
// immer; mit gesetztem `region` zusätzlich die landesspezifischen.
// =============================================================================

import type { TaxScheduleKind } from '@prisma/client';

import { shiftToNextWorkday, type GermanRegion } from './kalender';

// Kalenderteil (Feiertage, Werktage, Berliner Kalendertag) liegt in kalender.ts;
// die bisherigen Exporte dieses Moduls bleiben erhalten.
export {
  REGION_LABELS,
  berlinCalendarDate,
  berlinTodayUtcMidnight,
  endOfDueDay,
  formatBerlinDate,
  germanHolidays,
  isGermanHoliday,
  shiftToNextWorkday,
  startOfUtcDay,
  type GermanRegion,
} from './kalender';

export interface DeadlineCandidate {
  kind: TaxScheduleKind;
  period: string; // YYYY-MM | YYYY-Qn | YYYY
  dueDate: Date; // konkretes Datum nach Werktagsverschiebung
}

/**
 * Liefert alle Fälligkeiten einer Schedule-Art im Bereich [from, to].
 * Der Bereich gilt für das KONKRETE (werktagsverschobene) Fälligkeitsdatum —
 * alle Zweige prüfen das verschobene Datum gegen [from, to].
 *
 * `region` wird für die Werktagsverschiebung verwendet (überspringt
 * landesspezifische Feiertage gemäß Sitz der Kanzlei). Wenn null:
 * nur bundeseinheitliche Feiertage.
 *
 * `advised`: beratene Erklärungsfrist nach § 149 (3) AO — letzter Tag des
 * Monats Februar des ZWEITEN Folgejahres statt 31.07. des Folgejahres.
 * Wirkt nur auf die Erklärungs-/Jahres-Arten. Default false = bisheriges
 * Verhalten (nicht-beratene Frist).
 */
export function generateDeadlines(
  kind: TaxScheduleKind,
  from: Date,
  to: Date,
  hasDauerfrist: boolean,
  region: GermanRegion | null = null,
  advised = false,
  // Begeht der Kanzleisitz Mariä Himmelfahrt? Nur in DE-BY relevant (Default an);
  // false verhindert die Werktagsverschiebung eines auf den 15.08. fallenden
  // Termins in protestantisch geprägten bayerischen Gemeinden. Siehe germanHolidays.
  bavariaAssumption = true,
): DeadlineCandidate[] {
  const out: DeadlineCandidate[] = [];
  const shift = (d: Date) => shiftToNextWorkday(d, region, bavariaAssumption);
  switch (kind) {
    case 'USTA_MONATLICH':
      iterateMonths(from, to, (year, month) => {
        const period = `${year}-${pad(month)}`;
        const due = shift(monthlyVaDueDate(year, month, hasDauerfrist));
        if (due >= from && due <= to) {
          out.push({ kind, period, dueDate: due });
        }
      });
      break;

    case 'LSTA_MONATLICH':
      // § 41a Abs. 1 EStG: 10. des Folgemonats. KEINE Dauerfristverlaengerung —
      // die gibt es ausschliesslich fuer USt-Voranmeldungen (§ 18 Abs. 6 UStG,
      // §§ 46-48 UStDV). hasDauerfrist wird hier bewusst ignoriert.
      iterateMonths(from, to, (year, month) => {
        const period = `${year}-${pad(month)}`;
        const due = shift(monthlyVaDueDate(year, month, false));
        if (due >= from && due <= to) {
          out.push({ kind, period, dueDate: due });
        }
      });
      break;

    case 'USTA_QUARTAL':
      iterateQuarters(from, to, (year, q) => {
        const period = `${year}-Q${q}`;
        const due = shift(quarterlyVaDueDate(year, q, hasDauerfrist));
        if (due >= from && due <= to) {
          out.push({ kind, period, dueDate: due });
        }
      });
      break;

    case 'LSTA_QUARTAL':
      // § 41a Abs. 1 EStG: 10. nach Quartalsende. KEINE Dauerfrist (s. o.).
      iterateQuarters(from, to, (year, q) => {
        const period = `${year}-Q${q}`;
        const due = shift(quarterlyVaDueDate(year, q, false));
        if (due >= from && due <= to) {
          out.push({ kind, period, dueDate: due });
        }
      });
      break;

    case 'EST_VZ':
    case 'KST_VZ':
      // § 37 EStG: 10.03., 10.06., 10.09., 10.12.
      iterateYears(from, to, (year) => {
        for (const month of [3, 6, 9, 12]) {
          const due = shift(new Date(Date.UTC(year, month - 1, 10)));
          if (due >= from && due <= to) {
            const q = Math.ceil(month / 3);
            out.push({ kind, period: `${year}-Q${q}`, dueDate: due });
          }
        }
      });
      break;

    case 'GEWST_VZ':
      // § 19 (1) GewStG: 15.02., 15.05., 15.08., 15.11. — eigene, von § 37 EStG
      // abweichende Termine (NICHT 10.03./06./09./12.).
      iterateYears(from, to, (year) => {
        for (const month of [2, 5, 8, 11]) {
          const due = shift(new Date(Date.UTC(year, month - 1, 15)));
          if (due >= from && due <= to) {
            const q = Math.ceil(month / 3);
            out.push({ kind, period: `${year}-Q${q}`, dueDate: due });
          }
        }
      });
      break;

    case 'LSTA_JAEHRLICH':
      // § 41a (1) EStG: jährliche Lohnsteuer-ANMELDUNG bis 10.01. des
      // Folgejahres. Anmeldungszeitraum ist das Kalenderjahr (year - 1), die
      // Frist fällt in `year`. advised (§ 149 (3) AO) gilt für Anmeldungen NICHT.
      iterateYears(from, to, (year) => {
        const period = `${year - 1}`;
        const due = shift(new Date(Date.UTC(year, 0, 10)));
        if (due >= from && due <= to) {
          out.push({ kind, period, dueDate: due });
        }
      });
      break;

    case 'USTA_JAEHRLICH':
    case 'EST_ERKLAERUNG':
    case 'KST_ERKLAERUNG':
    case 'GEWST_ERKLAERUNG':
      // Gesetzliche Frist: 31.07. des Folgejahres (gilt ab VZ 2024 wieder).
      // Beratene Fälle (§ 149 (3) AO): letzter Tag des Monats Februar des
      // ZWEITEN Folgejahres — Date.UTC(year, 2, 0) ist Schaltjahr-sicher
      // (Tag 0 im März = 28. oder 29. Februar).
      // VZ 2019–2024: verlängerte Fristen nach Art. 97 § 36 Abs. 1 und 3 EGAO
      // (Override-Tabellen unten; § 108 (3) AO wird danach normal angewandt).
      iterateYears(from, to, (year) => {
        // Der Termin gehört zum *Veranlagungsjahr* (Vorjahr, bei beratener
        // Frist Vor-Vorjahr), fällt aber im "year" an. Die EGAO-Fristen
        // verlängern nur Monat/Tag, nie über die Jahresgrenze hinaus — die
        // Jahr→Periode-Zuordnung bleibt deshalb auch für sie korrekt.
        const periodYear = advised ? year - 2 : year - 1;
        const egao = (advised ? EGAO_ERKLAERUNG_BERATEN : EGAO_ERKLAERUNG_NICHT_BERATEN)[
          periodYear
        ];
        const basis = egao
          ? new Date(Date.UTC(year, egao[0], egao[1]))
          : advised
            ? new Date(Date.UTC(year, 2, 0)) // letzter Februartag
            : new Date(Date.UTC(year, 6, 31)); // 31.07.
        const due = shift(basis);
        if (due >= from && due <= to) {
          out.push({ kind, period: `${periodYear}`, dueDate: due });
        }
      });
      break;
  }
  return out;
}

/**
 * Fälligkeit einer bestimmten Periode (`2027-02`, `2027-Q1`, `2025`) nach
 * derselben Berechnung wie `generateDeadlines`; `null`, wenn die Art diese
 * Periode nicht kennt. Grundlage für das Umdatieren bestehender Termine.
 */
export function dueDateForPeriod(
  kind: TaxScheduleKind,
  period: string,
  hasDauerfrist: boolean,
  region: GermanRegion | null = null,
  advised = false,
  bavariaAssumption = true,
): Date | null {
  const year = Number(period.slice(0, 4));
  if (!Number.isInteger(year)) return null;
  // Späteste Frist: beratene Erklärung bis Ende Februar des zweiten Folgejahres.
  const candidates = generateDeadlines(
    kind,
    new Date(Date.UTC(year, 0, 1)),
    new Date(Date.UTC(year + 3, 0, 1)),
    hasDauerfrist,
    region,
    advised,
    bavariaAssumption,
  );
  return candidates.find((candidate) => candidate.period === period)?.dueDate ?? null;
}

// ---------------------------------------------------------------------------
// Art. 97 § 36 Abs. 1 und 3 EGAO — Corona-bedingt verlängerte Erklärungsfristen.
//
// Gesetzliche BASIS-Termine (vor § 108 (3)-Verschiebung) je Veranlagungs-
// zeitraum, als [Monat 0-basiert, Tag] im Fälligkeitsjahr. Ab VZ 2024 (nicht
// beraten) bzw. VZ 2025 (beraten) gelten wieder die Regelfristen des § 149 AO.
// ---------------------------------------------------------------------------

/** Nicht beratene Fälle: VZ → Basis-Termin. VZ 2020: 31.10.2021 (So, § 108 (3)
 * → 01./02.11. je nach Land); VZ 2021: 31.10.2022; VZ 2022: 30.09.2023 (Sa →
 * 02.10.2023); VZ 2023: 31.08.2024 (Sa → 02.09.2024). */
const EGAO_ERKLAERUNG_NICHT_BERATEN: Record<number, [number, number]> = {
  2020: [9, 31],
  2021: [9, 31],
  2022: [8, 30],
  2023: [7, 31],
};

/** Beratene Regelfälle (§ 149 Abs. 3 AO): VZ 2019: 31.08.2021;
 * VZ 2020: 31.08.2022; VZ 2021: 31.08.2023;
 * VZ 2022: 31.07.2024; VZ 2023: 31.05.2025 (Sa → 02.06.2025);
 * VZ 2024: 30.04.2026. */
const EGAO_ERKLAERUNG_BERATEN: Record<number, [number, number]> = {
  2019: [7, 31],
  2020: [7, 31],
  2021: [7, 31],
  2022: [6, 31],
  2023: [4, 31],
  2024: [3, 30],
};

// ---------------------------------------------------------------------------
// Hilfsfunktionen
// ---------------------------------------------------------------------------

function pad(n: number): string {
  return n < 10 ? `0${n}` : String(n);
}

/**
 * 10. des Folgemonats; mit Dauerfrist +1 Monat (so endet Januar-VA am 10.03.
 * statt 10.02.).
 */
function monthlyVaDueDate(year: number, month: number, dauerfrist: boolean): Date {
  // month 1-12 = berichtszeitraum. Fälligkeit im Folgemonat (oder +2 mit Dauer).
  const offset = dauerfrist ? 2 : 1;
  const dueMonth0 = month - 1 + offset; // month-1 weil JS-month 0-basiert
  return new Date(Date.UTC(year, dueMonth0, 10));
}

function quarterlyVaDueDate(year: number, quarter: number, dauerfrist: boolean): Date {
  // Q1 endet 31.03., Fälligkeit 10.04. (mit Dauer 10.05.)
  const monthAfterQuarter = quarter * 3; // Q1=3, Q2=6, Q3=9, Q4=12 → +1 für Folgemonat
  const offset = dauerfrist ? 2 : 1;
  const dueMonth0 = monthAfterQuarter - 1 + offset;
  return new Date(Date.UTC(year, dueMonth0, 10));
}

function iterateMonths(from: Date, to: Date, cb: (year: number, month: number) => void): void {
  // Wir iterieren über *Berichtszeiträume* — alle Monate, deren Fälligkeit
  // im [from..to]-Bereich liegen könnte. Wir gehen 3 Monate weiter zurück
  // als from, damit auch der Berichtsmonat erfasst wird, dessen Termin
  // im Bereich liegt.
  const start = new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth() - 3, 1));
  let y = start.getUTCFullYear();
  let m = start.getUTCMonth() + 1;
  while (true) {
    const tryDate = new Date(Date.UTC(y, m - 1, 1));
    if (tryDate > to) break;
    cb(y, m);
    m++;
    if (m > 12) {
      m = 1;
      y++;
    }
  }
}

function iterateQuarters(from: Date, to: Date, cb: (year: number, quarter: number) => void): void {
  const startYear = from.getUTCFullYear() - 1;
  const endYear = to.getUTCFullYear() + 1;
  for (let y = startYear; y <= endYear; y++) {
    for (let q = 1; q <= 4; q++) {
      cb(y, q);
    }
  }
}

function iterateYears(from: Date, to: Date, cb: (year: number) => void): void {
  for (let y = from.getUTCFullYear() - 1; y <= to.getUTCFullYear() + 1; y++) {
    cb(y);
  }
}

// ---------------------------------------------------------------------------
// Bekanntgabefiktion § 122 Abs. 2 Nr. 1 AO (Fassung ab 01.01.2025,
// Postrechtsmodernisierungsgesetz): ein schriftlicher Verwaltungsakt gilt am
// VIERTEN Tag nach Aufgabe zur Post als bekannt gegeben (bis 31.12.2024: dritter
// Tag). Fällt dieser Tag auf Sa/So/Feiertag, verschiebt er sich auf den nächsten
// Werktag (§ 108 Abs. 3 AO, st. BFH-Rspr.).
//
// Einspruchs- und Klagefristen berechnet ausschließlich die beweisorientierte
// API in legal-assessments.ts (assessAppealDeadline, assessDataRetrievalDeadline).
// ---------------------------------------------------------------------------

/** Kalendarische Bekanntgabefiktion ab 01.01.2025: +4 Tage. Davor: +3. */
export const BEKANNTGABE_FIKTION_TAGE = 4;

/**
 * Fiktionstage abhängig vom tatsächlichen Aufgabe-, Übermittlungs- oder
 * Bereitstellungstag. Das Postrechtsmodernisierungsgesetz gilt für Vorgänge
 * nach dem 31.12.2024 (Art. 97 § 1 Abs. 15 EGAO). Das Dokument-/Bescheiddatum
 * ist dafür kein Ersatzwert.
 */
export function bekanntgabeFiktionTage(referenceDate: Date): number {
  return referenceDate.getTime() < Date.UTC(2025, 0, 1) ? 3 : BEKANNTGABE_FIKTION_TAGE;
}

export const SCHEDULE_LABELS: Record<TaxScheduleKind, string> = {
  USTA_MONATLICH: 'USt-Voranmeldung (monatlich)',
  USTA_QUARTAL: 'USt-Voranmeldung (quartalsweise)',
  USTA_JAEHRLICH: 'USt-Jahreserklärung',
  LSTA_MONATLICH: 'Lohnsteuer-Anmeldung (monatlich)',
  LSTA_QUARTAL: 'Lohnsteuer-Anmeldung (quartalsweise)',
  LSTA_JAEHRLICH: 'Lohnsteuer-Anmeldung (jährlich)',
  EST_VZ: 'ESt-Vorauszahlung',
  KST_VZ: 'KSt-Vorauszahlung',
  GEWST_VZ: 'GewSt-Vorauszahlung',
  EST_ERKLAERUNG: 'ESt-Erklärung',
  KST_ERKLAERUNG: 'KSt-Erklärung',
  GEWST_ERKLAERUNG: 'GewSt-Erklärung',
};

/** Alle Terminarten in Anzeigereihenfolge. */
export const SCHEDULE_KINDS = Object.keys(SCHEDULE_LABELS) as readonly TaxScheduleKind[];

/**
 * Dauerfristverlängerung gibt es nur für Umsatzsteuer-Voranmeldungen
 * (§ 18 Abs. 6 UStG, §§ 46-48 UStDV), nicht für die Lohnsteuer-Anmeldung
 * (§ 41a EStG) und nicht für die Jahreserklärung.
 */
export const DAUERFRIST_KINDS: ReadonlySet<TaxScheduleKind> = new Set<TaxScheduleKind>([
  'USTA_MONATLICH',
  'USTA_QUARTAL',
]);

/**
 * Die beratene Erklärungsfrist (§ 149 Abs. 3 AO) gilt nur für Erklärungen, nicht
 * für Anmeldungen (auch nicht die jährliche Lohnsteuer-Anmeldung) und nicht für
 * Vorauszahlungen.
 */
export const ADVISED_KINDS: ReadonlySet<TaxScheduleKind> = new Set<TaxScheduleKind>([
  'USTA_JAEHRLICH',
  'EST_ERKLAERUNG',
  'KST_ERKLAERUNG',
  'GEWST_ERKLAERUNG',
]);
