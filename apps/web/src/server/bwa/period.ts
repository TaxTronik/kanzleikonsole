export interface PeriodInput {
  periodKey: string;
  periodType: 'YEAR' | 'QUARTER' | 'MONTH';
  fromDate: Date;
  toDate: Date;
  positions: Array<{ number: number; amount: number | { toString(): string } }>;
}

export type Zeitraum = Pick<PeriodInput, 'fromDate' | 'toDate'>;

/**
 * Abfragereihenfolge der Listen: Jahre und Teiljahre, Quartale, Monate; darin wie
 * `juengsteZuerst`. Kumulierte Stände eines Jahres haben denselben Beginn, erst
 * das Ende unterscheidet sie.
 */
export const BWA_PERIOD_ORDER = [
  { periodType: 'asc' as const },
  { toDate: 'desc' as const },
  { fromDate: 'asc' as const },
];

/** Jüngstes Ende zuerst; bei gleichem Ende der längere Zeitraum. */
export function juengsteZuerst(a: Zeitraum, b: Zeitraum): number {
  return b.toDate.getTime() - a.toDate.getTime() || a.fromDate.getTime() - b.fromDate.getTime();
}

/** Inklusive Kalendermonate zwischen zwei DATE-Spalten. */
export function monthsCovered(p: Zeitraum): number {
  const from = p.fromDate.getUTCMonth() + 1;
  const to = p.toDate.getUTCMonth() + 1;
  const fromY = p.fromDate.getUTCFullYear();
  const toY = p.toDate.getUTCFullYear();
  return (toY - fromY) * 12 + (to - from) + 1;
}

/** Zwölf Monate, auch als abweichendes Wirtschaftsjahr. */
export function istVollesJahr(p: Zeitraum): boolean {
  return monthsCovered(p) === 12;
}

const monatsindex = (date: Date) => date.getUTCFullYear() * 12 + date.getUTCMonth();

/** Gleich langer Zeitraum, der genau ein Jahr früher endet. */
export function vorjahresPeriode<T extends Zeitraum>(
  periods: readonly T[],
  aktuell: Zeitraum,
): T | null {
  return (
    periods.find(
      (p) =>
        monatsindex(p.toDate) === monatsindex(aktuell.toDate) - 12 &&
        monthsCovered(p) === monthsCovered(aktuell),
    ) ?? null
  );
}

/** Grundlage der Run-rate: jüngster Zeitraum unter zwölf Monaten ganz im Zieljahr. */
export function unterjaehrigeBasis<T extends Zeitraum>(
  periods: readonly T[],
  jahr: number,
): T | null {
  return (
    periods
      .filter(
        (p) =>
          p.fromDate.getUTCFullYear() === jahr &&
          p.toDate.getUTCFullYear() === jahr &&
          monthsCovered(p) < 12,
      )
      .sort(juengsteZuerst)[0] ?? null
  );
}
