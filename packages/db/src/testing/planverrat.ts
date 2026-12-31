import type { TxClient } from '../tenant-context';
import { text } from './probewelt';

/**
 * Errät einen Mandantennamen (Hexziffern) Zeichen für Zeichen aus `EXPLAIN ANALYZE`: Gibt es
 * eine Zeile, deren Name so beginnt und die erst die Policy entfernt hat?
 *
 * Das trägt nur über den Namensindex. Über einen anderen Index stünde der Namensvergleich mit im
 * Filter, und auch unpassende Zeilen zählten als entfernt. Welchen Index PostgreSQL nimmt, hing
 * von der Größe der Tabelle ab; die Sortierung nach Namen ohne Sortierschritt lässt nur einen zu.
 */
export async function errateMandantennamen(tx: TxClient, laenge: number): Promise<string> {
  for (const verfahren of ['seqscan', 'bitmapscan', 'sort', 'incremental_sort']) {
    await tx.$executeRawUnsafe(`SET LOCAL enable_${verfahren} = off`);
  }
  const gibtEs = async (anfang: string) => {
    const zeilen = await tx.$queryRawUnsafe<Array<Record<string, string>>>(
      `EXPLAIN (ANALYZE, COSTS OFF, TIMING OFF, SUMMARY OFF)
       SELECT 1 FROM client WHERE name >= ${text(anfang)} AND name < ${text(`${anfang}g`)}
        ORDER BY name`,
    );
    const plan = zeilen.map((zeile) => zeile['QUERY PLAN']!).join('\n');
    if (!/Index Cond: .*name >= /.test(plan)) throw new Error(`Plan ohne Namensindex:\n${plan}`);
    return /Rows Removed by Filter: [1-9]/.test(plan);
  };
  let erraten = '';
  for (let weiter = true; weiter && erraten.length < laenge;) {
    weiter = false;
    for (const zeichen of '0123456789abcdef') {
      if (await gibtEs(erraten + zeichen)) {
        erraten += zeichen;
        weiter = true;
        break;
      }
    }
  }
  return erraten;
}
