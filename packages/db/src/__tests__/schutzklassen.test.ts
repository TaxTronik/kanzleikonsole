// =============================================================================
// Ist und Ziel der Rechte je Tabelle (Umbauplan 2.3, Befund B8)
// Fachkatalog: ACCESS-TENANT-RLS-001, ACCESS-CLIENT-MODE-001
//
// Rot wird der Test, wenn eine Tabelle keine Klasse hat, jemand in der Datenbank
// mehr oder weniger darf als angegeben, oder eine behobene Abweichung noch in der
// Liste steht.
// =============================================================================

import { beforeAll, describe, expect, it } from 'vitest';
import { ABWEICHUNGEN, NUR_MIT_EINZELRECHT, SCHUTZKLASSEN } from '../testing/schutzklassen';
import { schutzprobe, type Messung, type Schutzbild } from '../testing/schutzprobe';

const vereint = (...rechte: Array<string | undefined>) =>
  [...'rawd'].filter((recht) => rechte.some((menge) => menge?.includes(recht))).join('');

/** Ziel der Klasse samt bekannter Abweichung. */
function erwartet(tabelle: string): Schutzbild {
  const [klasse, kanzlei, portal = ''] = SCHUTZKLASSEN[tabelle]!;
  const [leitung, zustaendig = leitung, system = leitung] = kanzlei.split('/') as [string];
  const alle = klasse === 'KANZLEI' || klasse === 'GLOBAL';
  const global = klasse === 'GLOBAL' ? 'r' : '';
  const mehr = ABWEICHUNGEN[tabelle] ?? {};
  return {
    leitung,
    zustaendig,
    system,
    fremd: vereint(alle ? zustaendig : '', mehr.fremd),
    kontakt: vereint(portal, mehr.kontakt),
    kontaktFremd: vereint(alle ? portal : '', mehr.kontaktFremd),
    andereKanzlei: vereint(global, mehr.andereKanzlei),
    ohneKontext: vereint(global, mehr.ohneKontext),
  };
}

describe('Schutzklassen', () => {
  let messung: Messung;
  beforeAll(async () => {
    messung = await schutzprobe();
  }, 60_000);

  it('jede Tabelle hat genau eine Klasse', () => {
    expect(Object.keys(SCHUTZKLASSEN).sort()).toEqual(Object.keys(messung.bild).sort());
  });

  it.each(Object.keys(SCHUTZKLASSEN))('%s', (tabelle) => {
    expect(messung.bild[tabelle]).toEqual(erwartet(tabelle));
  });

  it('ohne ihre Einzelrechte verliert die zuständige Person genau diese Rechte', () => {
    expect(messung.nurMitEinzelrecht).toEqual(NUR_MIT_EINZELRECHT);
  });

  it('eine Abweichung nennt nur Rechte, die das Ziel nicht vorsieht', () => {
    const doppelt = Object.entries(ABWEICHUNGEN).flatMap(([tabelle, mehr]) => {
      const [klasse, , portal = ''] = SCHUTZKLASSEN[tabelle]!;
      const ziel: Record<string, string> = {
        kontakt: portal,
        kontaktFremd: klasse === 'KANZLEI' ? portal : '',
        andereKanzlei: klasse === 'GLOBAL' ? 'r' : '',
        ohneKontext: klasse === 'GLOBAL' ? 'r' : '',
      };
      return Object.entries(mehr)
        .filter(([person, rechte]) => [...rechte].some((recht) => ziel[person]?.includes(recht)))
        .map(([person]) => `${tabelle}.${person}`);
    });
    expect(doppelt).toEqual([]);
  });
});
