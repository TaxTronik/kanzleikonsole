// =============================================================================
// Ist und Ziel der Rechte je Tabelle (Umbauplan 2.3, Befund B8)
// Fachkatalog: ACCESS-TENANT-RLS-001, ACCESS-CLIENT-MODE-001, WORKFLOW-DEPENDENCY-001
//
// Rot wird der Test, wenn eine Tabelle keine Klasse hat, jemand in der Datenbank
// mehr oder weniger darf als angegeben, oder eine behobene Abweichung noch in der
// Liste steht.
// =============================================================================

import { beforeAll, describe, expect, it } from 'vitest';
import { SCHUTZKLASSEN, SONDERZEILEN } from '../testing/schutzklassen';
import { schutzprobe, type Messung, type Schutzbild } from '../testing/schutzprobe';
import {
  gemessen,
  heute,
  heuteAmOffenen,
  heuteAnSonderzeile,
  mandantentabellen,
  ueberfluessigeAbweichungen,
} from '../testing/schutzziel';

function erwarte(tabelle: string, bild: Schutzbild, erwartet: Schutzbild) {
  const [festgelegt, zuweit] = gemessen(tabelle, bild);
  expect(festgelegt).toEqual(erwartet);
  expect(zuweit).toEqual([]);
}

describe('Schutzklassen', () => {
  let messung: Messung;
  beforeAll(async () => {
    messung = await schutzprobe(mandantentabellen(), SONDERZEILEN);
  }, 60_000);

  it('jede Tabelle hat genau eine Klasse', () => {
    expect(Object.keys(SCHUTZKLASSEN).sort()).toEqual(Object.keys(messung.bild).sort());
  });

  it.each(Object.keys(SCHUTZKLASSEN))('%s', (tabelle) => {
    erwarte(tabelle, messung.bild[tabelle]!, heute(tabelle));
  });

  it.each(SONDERZEILEN.map((zeile, nr) => [zeile.fall, zeile, nr] as const))(
    '%s',
    (_fall, zeile, nr) => {
      erwarte(zeile.tabelle, messung.sonder[nr]!, heuteAnSonderzeile(zeile));
    },
  );

  // Ein vertraulicher Mandant verhält sich in beiden Modi gleich. Erst der andere zeigt,
  // ob eine Policy den Modus kennt und mit OPEN niemanden zu viel aussperrt.
  describe.each(['OPEN', 'RESTRICTED'] as const)(
    'ACCESS-CLIENT-MODE-001: nicht vertraulicher Mandant im Modus %s',
    (modus) => {
      it.each(mandantentabellen())('%s', (tabelle) => {
        expect(messung.offen[modus][tabelle]).toEqual(heuteAmOffenen(tabelle, modus));
      });
    },
  );

  it('eine Abweichung nennt nur Rechte, die das Ziel nicht vorsieht', () => {
    expect(ueberfluessigeAbweichungen(SONDERZEILEN)).toEqual([]);
  });
});
