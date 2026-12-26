// =============================================================================
// Perioden und Planung von Kontrolldurchführungen aus dem Turnus.
// Alle Daten als UTC-Mitternacht, damit Stichtagsvergleiche tagesgenau sind.
// =============================================================================

import type { Turnus } from './frequenz';
import { kalendertagVon } from './kalender';

export const MONATE = [
  'Januar',
  'Februar',
  'März',
  'April',
  'Mai',
  'Juni',
  'Juli',
  'August',
  'September',
  'Oktober',
  'November',
  'Dezember',
];

export function utc(jahr: number, monat1: number, tagNr: number): Date {
  const d = new Date(0);
  d.setUTCFullYear(jahr, monat1 - 1, tagNr);
  return d;
}

export function addTage(d: Date, tage: number): Date {
  return new Date(d.getTime() + tage * 86_400_000);
}

export interface Periode {
  von: Date;
  bis: Date;
  label: string;
}

function letzterTag(jahr: number, monat1: number): Date {
  return utc(jahr, monat1 + 1, 0);
}

export function monatsPeriode(jahr: number, monat1: number): Periode {
  return {
    von: utc(jahr, monat1, 1),
    bis: letzterTag(jahr, monat1),
    label: `${MONATE[monat1 - 1]} ${jahr}`,
  };
}

export function quartalsPeriode(jahr: number, quartal: number): Periode {
  const start = (quartal - 1) * 3 + 1;
  return {
    von: utc(jahr, start, 1),
    bis: letzterTag(jahr, start + 2),
    label: `Q${quartal} ${jahr}`,
  };
}

export function jahresPeriode(jahr: number): Periode {
  return { von: utc(jahr, 1, 1), bis: utc(jahr, 12, 31), label: `Geschäftsjahr ${jahr}` };
}

/** Periode zu ihrer Bezeichnung (Umkehrung der Bezeichnungen oben), sonst `null`. */
export function periodeAusLabel(label: string): Periode | null {
  const jahr = Number(/ (\d{4})$/.exec(label)?.[1]);
  if (!Number.isInteger(jahr)) return null;
  const kandidaten = [
    ...MONATE.map((_, i) => monatsPeriode(jahr, i + 1)),
    ...[1, 2, 3, 4].map((q) => quartalsPeriode(jahr, q)),
    jahresPeriode(jahr),
  ];
  return kandidaten.find((p) => p.label === label) ?? null;
}

/** Alle Perioden des Turnus, deren Ende in [von, bis] liegt. */
export function perioden(turnus: Turnus, von: Date, bis: Date): Periode[] {
  const out: Periode[] = [];
  if (turnus === 'KEIN') return out;
  for (let jahr = von.getUTCFullYear() - 1; jahr <= bis.getUTCFullYear(); jahr++) {
    const kandidaten =
      turnus === 'MONATLICH'
        ? Array.from({ length: 12 }, (_, i) => monatsPeriode(jahr, i + 1))
        : turnus === 'QUARTALSWEISE'
          ? [1, 2, 3, 4].map((q) => quartalsPeriode(jahr, q))
          : [jahresPeriode(jahr)];
    for (const p of kandidaten) {
      if (p.bis.getTime() >= von.getTime() && p.bis.getTime() <= bis.getTime()) out.push(p);
    }
  }
  return out;
}

/** Monat des Kalendertags (Europe/Berlin) als `YYYY-MM`. */
export function monatSchluessel(d: Date): string {
  const t = kalendertagVon(d);
  return `${String(t.getUTCFullYear()).padStart(4, '0')}-${String(t.getUTCMonth() + 1).padStart(2, '0')}`;
}

export function monatLabel(d: Date): string {
  const t = kalendertagVon(d);
  return `${MONATE[t.getUTCMonth()]} ${t.getUTCFullYear()}`;
}
