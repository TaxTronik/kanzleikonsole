// =============================================================================
// Kalender als eigenständige Datei (kalender.ts)
// Fachkatalog: TAX-DEADLINE-WORKDAY-001
//
// kalender.ts wird vom Dienst fibu als vendorte Kopie übernommen. Sie darf
// deshalb nichts importieren (kein Prisma, kein Workspace-Paket), und
// engine.ts/index.ts müssen weiter dieselben Funktionen exportieren.
// =============================================================================

import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import * as engine from '../engine';
import * as paket from '../index';
import * as kalender from '../kalender';

describe('kalender.ts', () => {
  it('importiert nichts, damit die Datei allein kopierbar bleibt', () => {
    const quelle = readFileSync(new URL('../kalender.ts', import.meta.url), 'utf8');
    expect(quelle).not.toMatch(/^\s*import\s/m);
    expect(quelle).not.toMatch(/\brequire\(/);
    expect(quelle).not.toMatch(/^\s*export\s+(?:\*|\{[^}]*\})\s+from\s/m);
  });

  it('engine.ts und index.ts exportieren dieselben Funktionen wie vorher', () => {
    for (const name of [
      'berlinCalendarDate',
      'berlinTodayUtcMidnight',
      'endOfDueDay',
      'germanHolidays',
      'shiftToNextWorkday',
      'startOfUtcDay',
    ] as const) {
      expect(engine[name]).toBe(kalender[name]);
      expect(paket[name]).toBe(kalender[name]);
    }
    expect(engine.isGermanHoliday).toBe(kalender.isGermanHoliday);
    expect(engine.REGION_LABELS).toBe(kalender.REGION_LABELS);
    expect(paket.REGION_LABELS).toBe(kalender.REGION_LABELS);
  });

  it('verschiebt wie bisher über Wochenende und Feiertag', () => {
    // Karfreitag 2026 ist der 3. April; Ostermontag der 6. April.
    expect(kalender.shiftToNextWorkday(new Date(Date.UTC(2026, 3, 3))).toISOString()).toBe(
      '2026-04-07T00:00:00.000Z',
    );
    // 23:30 UTC am 31.12.2026 ist in Berlin (MEZ) bereits 00:30 Uhr am 1.1.2027.
    expect(kalender.berlinCalendarDate(new Date('2026-12-31T23:30:00Z')).toISOString()).toBe(
      '2027-01-01T00:00:00.000Z',
    );
  });
});
