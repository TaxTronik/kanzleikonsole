// Fachkatalog: ACCESS-TENANT-RLS-001, ACCESS-CLIENT-MODE-001
// =============================================================================
// Was die Portalrolle je Tabelle an der Zeile eines vertraulichen Mandanten erreicht: der
// angemeldete Kontakt das, was seine Schutzklasse vorsieht, soweit PORTALRECHTE es öffnet;
// jeder andere Kontakt, ein Gast und ein Portalprozess, der ihn, die Leitung oder das System
// nur nennt, nichts.
// =============================================================================
import { beforeAll, describe, expect, it } from 'vitest';
import { portalprobe, type Portalbild } from '../testing/portalprobe';
import { PORTALRECHTE } from '../testing/portalrechte';
import { SCHUTZKLASSEN } from '../testing/schutzklassen';
import { heute } from '../testing/schutzziel';

/**
 * Anlegen, das nur hier gelingt: Die Probezeile der App-Rolle füllt alle Spalten, auch die
 * Entscheidung der Kanzlei, und scheitert daran. Die Portalrolle kann diese nicht setzen.
 */
const NUR_MIT_PORTALSPALTEN: Record<string, string> = { appointment_request: 'ra' };

const erwartet = (tabelle: string): Portalbild => {
  const recht = PORTALRECHTE[tabelle] ?? {};
  const sieht = (person: 'kontakt' | 'kontaktFremd' | 'kontaktZweitprofil' | 'kontaktGesperrt') =>
    [...heute(tabelle)[person]].filter((r) => r in recht || (r === 'r' && 't' in recht)).join('');
  return {
    kontakt: NUR_MIT_PORTALSPALTEN[tabelle] ?? sieht('kontakt'),
    kontaktFremd: sieht('kontaktFremd'),
    kontaktZweitprofil: sieht('kontaktZweitprofil'),
    kontaktGesperrt: sieht('kontaktGesperrt'),
    kontaktGenannt: '',
    alsLeitung: '',
    alsSystem: '',
    gast: '',
    ohneArt: '',
  };
};

describe('Schutzprobe der Portalrolle', () => {
  let bild: Record<string, Portalbild>;
  beforeAll(async () => {
    bild = await portalprobe();
  }, 60_000);

  it('misst jede Tabelle', () => {
    expect(Object.keys(bild).sort()).toEqual(Object.keys(SCHUTZKLASSEN).sort());
  });

  it.each(Object.keys(SCHUTZKLASSEN))('%s', (tabelle) => {
    expect(bild[tabelle]).toEqual(erwartet(tabelle));
  });
});
