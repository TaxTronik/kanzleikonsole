// fibu-Anbindung F5: Größengrenze und Gründe der Abweisung im Abholjob
// (jobs/fibu-abholung.ts) gegen den vendorten Vertrag.
// Fachkatalog: FIBU-NACHWEIS-001
//
// Belegt: Die Konsole liest die Grenze der Abholung aus dem Vertrag
// (MAX_ABHOLUNG_BYTES, eine Quelle mit fibu), und sie ist gleich der Grenze des
// Uploads der Konsole (MAX_UPLOAD_BYTES, clamd StreamMaxLength 25M). Jeder
// eigene Grund einer endgültigen Abweisung hat genau einen festen Grund des
// Vertrags, und jeder Grund des Vertrags wird von der Konsole verwendet.
import { ABHOLUNG_ABWEISUNGSGRUENDE, MAX_ABHOLUNG_BYTES } from '@taxtronik/fibu-contract';
import { MAX_UPLOAD_BYTES } from '@taxtronik/storage';
import { describe, expect, it } from 'vitest';
import { ABWEISUNG_AN_FIBU, FIBU_ABHOL_MAX_BYTES } from '../jobs/fibu-abholung';

describe('fibu-abholung: Grenze und Abweisungsgründe aus dem Vertrag', () => {
  it('die Grenze kommt aus dem Vertrag und ist gleich MAX_UPLOAD_BYTES (25 MiB)', () => {
    expect(FIBU_ABHOL_MAX_BYTES).toBe(MAX_ABHOLUNG_BYTES);
    expect(MAX_ABHOLUNG_BYTES).toBe(MAX_UPLOAD_BYTES);
    expect(MAX_UPLOAD_BYTES).toBe(25 * 1024 * 1024);
  });

  it('jeder eigene Grund hat einen Grund des Vertrags, jeder Vertragsgrund wird verwendet', () => {
    expect(ABWEISUNG_AN_FIBU).toEqual({
      ZU_GROSS: 'ZU_GROSS',
      VIRUS: 'SCHADSOFTWARE',
      ABLAGEKLASSE_UNBEKANNT: 'KLASSE_UNBEKANNT',
      DATEI_ABWEICHUNG: 'HASH_ABWEICHUNG',
    });
    expect([...new Set(Object.values(ABWEISUNG_AN_FIBU))].sort()).toEqual(
      [...ABHOLUNG_ABWEISUNGSGRUENDE].sort(),
    );
  });
});
