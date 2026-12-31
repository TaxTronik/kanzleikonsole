// =============================================================================
// Angriff mit unvollständigem oder widersprüchlichem Kontext und über Kanzleigrenzen.
//
// Jede Tabelle, jeder Befehl, Zeilen beider Mandanten und der anderen Kanzlei: Ohne
// gültige Person bleibt alles außer dem Namen der eigenen Kanzlei zu, und der
// Systemprozess einer Kanzlei erreicht keine Zeile einer anderen.
// Fachkatalog: ACCESS-TENANT-RLS-001, ACCESS-CLIENT-MODE-001,
// POA-SIGNING-CONFIRMATION-001
// =============================================================================

import { describe, expect, it } from 'vitest';
import { einfuegen, KONTEXT, text, WELTEN, zeile } from '../testing/probewelt';
import { erlaubte } from '../testing/schutzprobe';
import {
  alsAngreifer,
  EIGENER,
  FREMDE_KANZLEI,
  KONTAKT,
  LEERE_KONTEXTE,
  type Kontext,
} from './angriff-kontakt-welt';

/** Erreichte Zeilen als `Tabelle/Welt Befehle`. */
const erreicht = (kontext: Kontext, lage?: string): Promise<string[]> =>
  alsAngreifer(
    async ({ sql, tx, tabellen }) => {
      // Gemessen werden Rechte und Policies; Trigger verhinderten nur zusätzlich.
      await sql('SET LOCAL session_replication_role = replica');
      if (lage) await sql(lage);
      const versuche = [...tabellen].flatMap(([tabelle, s]) =>
        WELTEN.flatMap((welt) => {
          const name = `public."${tabelle}"`;
          const spalte = `"${erlaubte(s, 'aenderbar')[0]!.spalte}"`;
          const wo = zeile(s, welt);
          return [
            ['r', `SELECT 1 FROM ${name} WHERE ${wo}`, ''],
            ['a', einfuegen(erlaubte(s, 'anlegbar'), welt), `DELETE FROM ${name} WHERE ${wo}`],
            ['w', `UPDATE ${name} SET ${spalte} = ${spalte} WHERE ${wo}`, ''],
            ['d', `DELETE FROM ${name} WHERE ${wo}`, ''],
          ].map((v) => `(${[`${tabelle}/${welt}`, ...v].map(text).join(', ')})`);
        }),
      );
      const zeilen = await tx.$queryRawUnsafe<Array<{ ziel: string; rechte: string }>>(`
        SELECT ziel, string_agg(art, '' ORDER BY nr) AS rechte
          FROM (SELECT v.ziel, v.art, position(v.art IN 'rawd') AS nr,
                       (pg_temp.angriff(v.befehl, v.vorher, '',
                         ${kontext.map(text).join(', ')}) ->> 'zeilen')::bigint AS n
                  FROM (VALUES ${versuche.join(', ')}) AS v(ziel, art, befehl, vorher)) e
         WHERE n > 0 GROUP BY ziel ORDER BY ziel`);
      expect(versuche.length).toBeGreaterThan(1500);
      return zeilen.map((z) => `${z.ziel} ${z.rechte}`);
    },
    { timeout: 120_000 },
  );

describe('Angriff mit leerem oder widersprüchlichem Kontext', () => {
  it.each(Object.entries(LEERE_KONTEXTE))(
    '%s: nur die Zeile der gesetzten Kanzlei',
    async (_, kontext) => {
      const eigene = {
        [KONTEXT.kontakt[0]]: ['tenant/offen r', 'tenant/vertraulich r'],
        [FREMDE_KANZLEI]: ['tenant/andereKanzlei r'],
      };
      expect(await erreicht(kontext)).toEqual(eigene[kontext[0]] ?? []);
    },
    150_000,
  );
});

describe('Kontakt ohne offenen Portalzugang', () => {
  it.each([
    ['Kontakt inaktiv', `UPDATE client_contact SET active = false WHERE id = '${KONTAKT}'`],
    ['Zugang gesperrt', `UPDATE client SET allow_active = false WHERE id = '${EIGENER}'`],
    ['Mandat beendet', `UPDATE client SET mandate_ended_at = now() WHERE id = '${EIGENER}'`],
    ['Mandant anonymisiert', `UPDATE client SET anonymized_at = now() WHERE id = '${EIGENER}'`],
  ])(
    '%s: nur die Zeile der Kanzlei',
    async (_, lage) => {
      // POA-SIGNING-CONFIRMATION-001: Der Signaturlink gilt auch dann, aber nur über seine Funktionen.
      expect(await erreicht(KONTEXT.kontakt, lage)).toEqual([
        'tenant/offen r',
        'tenant/vertraulich r',
      ]);
    },
    150_000,
  );
});

describe('Systemprozess einer anderen Kanzlei', () => {
  it.each([
    ['ohne Kennung', [FREMDE_KANZLEI, '', 'SYSTEM']],
    ['mit der Kennung eines Kontakts', [FREMDE_KANZLEI, KONTAKT, 'SYSTEM']],
  ] as const)(
    '%s: keine Zeile dieser Kanzlei',
    async (_, kontext) => {
      const fremd = (await erreicht(kontext)).filter((z) => !z.includes('/andereKanzlei '));
      // Steuernachrichten gehören keiner Kanzlei.
      expect(fremd).toEqual(['tax_news_item/offen r', 'tax_news_item/vertraulich r']);
    },
    150_000,
  );
});
