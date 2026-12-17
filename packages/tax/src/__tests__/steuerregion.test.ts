// Bundesland für Feiertage und Fristen (steuerregion.ts): Einstellung der GbR
// und Regel je Mandant nach dem Quellstand (76ca3380, calendar.ts, Befund M1).
// Fachkatalog: TAX-DEADLINE-WORKDAY-001, FIBU-DIENST-001
//
// Belegt: die drei Fälle Steuerverbindung, Einstellung der GbR, keins von
// beiden; die erste Verbindung mit gültigem Land gewinnt (Reihenfolge des
// Aufrufers: primäre zuerst); ungültige Kürzel und Steuernummern-Präfixe werden
// nie geraten; die Einstellung wird wie bisher gelesen (Mariä Himmelfahrt
// standardmäßig an, ohne Eintrag Region null).
import { describe, expect, it } from 'vitest';
import {
  alsRegion,
  leseKanzleiRegion,
  regionAusSteuerverbindung,
  steuerregionDesMandanten,
  TAX_REGION_SETTING_KEY,
  type KanzleiRegionLeser,
} from '../steuerregion';

function leser(value: unknown | undefined): KanzleiRegionLeser & { aufrufe: unknown[] } {
  const aufrufe: unknown[] = [];
  return {
    aufrufe,
    tenantSetting: {
      findUnique: async (args) => {
        aufrufe.push(args);
        return value === undefined ? null : { value };
      },
    },
  };
}

describe('steuerregionDesMandanten', () => {
  it('1. Steuerverbindung: das Land der ersten Verbindung mit gültigem Land', () => {
    expect(
      steuerregionDesMandanten({
        steuerverbindungen: [{ stateCode: null }, { stateCode: 'BY' }, { stateCode: 'HE' }],
        kanzleiRegion: 'DE-NW',
      }),
    ).toEqual({ region: 'DE-BY', quelle: 'STEUERVERBINDUNG' });
  });

  it('2. ohne gültige Steuerverbindung: die Einstellung der GbR', () => {
    expect(
      steuerregionDesMandanten({
        steuerverbindungen: [{ stateCode: 'XX' }, { stateCode: '' }, { stateCode: null }],
        kanzleiRegion: 'DE-HE',
      }),
    ).toEqual({ region: 'DE-HE', quelle: 'KANZLEI' });
  });

  it('3. keins von beiden: null (nur bundeseinheitliche Feiertage)', () => {
    expect(steuerregionDesMandanten({ steuerverbindungen: [], kanzleiRegion: null })).toEqual({
      region: null,
      quelle: 'KEINE',
    });
  });

  it('rät nie: Steuernummern-Präfixe, Kleinschreibung und fremde Werte ergeben kein Land', () => {
    for (const code of ['3', '4', '28', 'by', 'DE-BY', 'BYX', 'toString', '__proto__']) {
      expect(regionAusSteuerverbindung(code), code).toBeNull();
    }
    expect(regionAusSteuerverbindung('SH')).toBe('DE-SH');
    expect(alsRegion('DE-ZZ')).toBeNull();
    // Eine ungültige Einstellung der GbR führt ebenfalls zu null.
    expect(
      steuerregionDesMandanten({
        steuerverbindungen: [],
        kanzleiRegion: 'DE-ZZ' as never,
      }).region,
    ).toBeNull();
  });
});

describe('leseKanzleiRegion', () => {
  it('liest tax_region wie bisher (Region, Mariä Himmelfahrt standardmäßig an)', async () => {
    const l = leser({ region: 'DE-BY' });
    expect(await leseKanzleiRegion(l, 't1')).toEqual({
      region: 'DE-BY',
      assumptionHoliday: true,
    });
    expect(l.aufrufe).toEqual([
      {
        where: { tenantId_key: { tenantId: 't1', key: TAX_REGION_SETTING_KEY } },
        select: { value: true },
      },
    ]);
    expect(
      await leseKanzleiRegion(leser({ region: 'DE-BY', assumptionHoliday: false }), 't1'),
    ).toEqual({ region: 'DE-BY', assumptionHoliday: false });
  });

  it('ohne Eintrag oder ohne Region: null', async () => {
    expect(await leseKanzleiRegion(leser(undefined), 't1')).toEqual({
      region: null,
      assumptionHoliday: true,
    });
    expect(await leseKanzleiRegion(leser({ region: null }), 't1')).toEqual({
      region: null,
      assumptionHoliday: true,
    });
  });
});
