// =============================================================================
// Ablehnungen verraten nicht, ob es einen Vorgang beim gesperrten Mandanten gibt
// Fachkatalog: ACCESS-CLIENT-MODE-001, ACCESS-TENANT-RLS-001
//
// Jeder Verweis wird zweimal versucht: auf einen Vorgang des gesperrten Mandanten und
// auf eine Kennung, die es nicht gibt. Beide Ablehnungen müssen gleich lauten.
// =============================================================================

import { expect, it } from 'vitest';
import { angriff, type Antwort } from '../testing/angriff';
import { einfuegen, text, uuid, zeile, type Person } from '../testing/probewelt';
import { erlaubte } from '../testing/schutzprobe';
import { mandantentabellen } from '../testing/schutzziel';

const grund = ({ fehler: sqlstate, meldung }: Antwort) =>
  sqlstate && `${sqlstate} ${meldung}`.replaceAll(/[0-9a-f-]{36}/g, '…');

const ZIELE = new Set(['client', ...mandantentabellen()]);

it.each<[Person]>([['fremd'], ['pruefer'], ['gesperrt']])(
  '%s bekommt für verborgene und unbekannte Vorgänge dieselbe Ablehnung',
  (person) =>
    angriff([], async ({ versuche, tabellen }) => {
      const verraten: Record<string, { verborgen: string; unbekannt: string }> = {};
      for (const [tabelle, spalten] of tabellen) {
        const kennung = spalten.some((s) => s.spalte === 'id' && s.typ === 'uuid');
        const verweise = spalten.filter(
          (s) => s.typ === 'uuid' && !s.erzeugt && s.spalte !== 'id' && ZIELE.has(s.ziel ?? ''),
        );
        for (const { spalte, ziel, aenderbar } of verweise) {
          const befehle = {
            INSERT: (wert: string) =>
              einfuegen(erlaubte(spalten, 'anlegbar'), 'offen', {
                ...(kennung && { id: uuid('neu', tabelle) }),
                [spalte]: wert,
              }),
            ...(aenderbar && {
              UPDATE: (wert: string) =>
                `UPDATE public."${tabelle}" SET "${spalte}" = ${text(wert)} WHERE ${zeile(spalten, 'offen')}`,
            }),
          };
          for (const [art, befehl] of Object.entries(befehle)) {
            const verborgen = grund(await versuche(person, befehl(uuid('vertraulich', ziel!))));
            const unbekannt = grund(await versuche(person, befehl(uuid('unbekannt', ziel!))));
            if (verborgen && unbekannt && verborgen !== unbekannt) {
              verraten[`${art} ${tabelle}.${spalte}`] = { verborgen, unbekannt };
            }
          }
        }
      }
      expect(verraten).toEqual({});
    }),
);
