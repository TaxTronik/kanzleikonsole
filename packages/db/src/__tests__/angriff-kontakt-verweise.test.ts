// =============================================================================
// Angriff als Kontakt: Verweise auf Zeilen anderer Mandanten und anderer Kanzleien.
//
// Ein Fremdschlüssel prüft nur, dass es die Zeile gibt. Die Probe setzt in jeder Tabelle,
// die ein Kontakt schreibt, jeden Verweis auf eine Zeile, die er nicht sieht.
// Fachkatalog: ACCESS-TENANT-RLS-001, ACCESS-CLIENT-MODE-001
// =============================================================================

import { describe, expect, it } from 'vitest';
import { KONTEXT, text, uuid, wert, zeile, type Spalte } from '../testing/probewelt';
import {
  alsAngreifer,
  ANLEGEN,
  anlegen,
  FREIES_DOKUMENT,
  herrichten,
  type Angriffswelt,
} from './angriff-kontakt-welt';

interface Fall {
  vorher?: string;
  dazu?: string;
}

const AENDERN: Record<string, Fall> = {
  bwa_plan: {},
  document: { vorher: herrichten(FREIES_DOKUMENT) },
  form_submission: {},
  request: {},
  tcms_portal_report: {},
  payroll_intake: {
    vorher: herrichten(`UPDATE payroll_intake SET status = 'DRAFT'`),
    dazu: 'revision = revision + 1',
  },
};
/** Verweise auf eine Tabelle mit Mandanten- oder Kanzleibezug. */
const verweise = (welt: Angriffswelt, spalten: readonly Spalte[]) =>
  spalten.flatMap((c) => {
    const ziel = c.ziel === null ? undefined : welt.tabellen.get(c.ziel);
    if (c.erzeugt || !ziel?.some((s) => s.spalte === 'tenant_id')) return [];
    const jeMandant = ziel.some((s) => s.spalte === 'client_id');
    return [
      ...(jeMandant ? [[c.spalte, 'anderer Mandant', wert(c, 'offen')] as const] : []),
      [c.spalte, 'andere Kanzlei', wert(c, 'andereKanzlei')] as const,
    ];
  });

async function geaendert(welt: Angriffswelt, tabelle: string, fall: Fall): Promise<string[]> {
  const spalten = welt.tabellen.get(tabelle)!;
  const frei: string[] = [];
  for (const [spalte, wohin, v] of verweise(welt, spalten)) {
    if (v === null || !spalten.find((s) => s.spalte === spalte)!.aenderbar) continue;
    const e = await welt.angriff(
      KONTEXT.kontakt,
      `UPDATE public."${tabelle}" SET "${spalte}" = ${text(v)}${fall.dazu ? `, ${fall.dazu}` : ''}
        WHERE ${zeile(spalten, 'vertraulich')}`,
      fall.vorher ?? '',
      tabelle,
    );
    if (e.zeilen > 0) frei.push(`${spalte}: ${wohin}`);
  }
  return frei;
}

async function angelegt(welt: Angriffswelt, tabelle: string, vor: string[]): Promise<string[]> {
  const versuch = anlegen(welt, tabelle, vor);
  // Ohne diese Zeile bewiese ein abgewiesener Verweis nichts.
  expect(await versuch()).toMatchObject({ zeilen: 1 });
  const frei: string[] = [];
  for (const [spalte, wohin, v] of verweise(welt, welt.tabellen.get(tabelle)!)) {
    if (v !== null && (await versuch(`"${spalte}" = ${text(v)}`)).zeilen > 0) {
      frei.push(`${spalte}: ${wohin}`);
    }
  }
  return frei;
}

describe('Angriff als Kontakt: Verweise in fremde Akten', () => {
  it.each(Object.entries(AENDERN))('ändert keinen in %s', async (tabelle, fall) => {
    expect(await alsAngreifer((welt) => geaendert(welt, tabelle, fall))).toEqual([]);
  });

  it.each(Object.entries(ANLEGEN))('legt keinen in %s an', async (tabelle, vor) => {
    expect(await alsAngreifer((welt) => angelegt(welt, tabelle, vor))).toEqual([]);
  });

  it.each(Object.entries(ANLEGEN))(
    'überschreibt mit ON CONFLICT keine fremde Zeile in %s und erhält sie nicht zurück',
    async (tabelle, vor) => {
      await alsAngreifer(async (welt) => {
        const spalten = welt.tabellen.get(tabelle)!;
        const versuch = anlegen(welt, tabelle, vor);
        const frei = `"${(spalten.find((c) => c.aenderbar && c.spalte !== 'id') ?? spalten[0]!).spalte}"`;
        for (const wessen of ['offen', 'andereKanzlei'] as const) {
          const fremde = `id = '${uuid(wessen, tabelle)}'`;
          const e = await versuch(
            fremde,
            `ON CONFLICT (id) DO UPDATE SET ${frei} = EXCLUDED.${frei} RETURNING *`,
          );
          expect(e.zeilen, wessen).toBe(0);
          expect(e.code, `${wessen}: ${e.meldung}`).toBe('42501');
          expect(await versuch(fremde, 'ON CONFLICT DO NOTHING RETURNING *')).toMatchObject({
            zeilen: 0,
          });
        }
      });
    },
  );
});
