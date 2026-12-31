// Vitest-setupFile nach ../prozess-datenbank.setup.ts, nur mit DB_SICHTEN: bringt die
// Kopie dieses Prozesses in den verlangten Zustand und hängt den Beobachter ein.

import { join, relative } from 'node:path';
import { Client } from 'pg';
import { afterAll, expect } from 'vitest';
import { istProzessDatenbank } from '../prozess-datenbank';
import { beobachten } from './beobachter';
import {
  AUSGENOMMEN,
  gewaehlterZustand,
  melden,
  ORDNER_VARIABLE,
  standDesLaufs,
  umschalten,
} from './lauf';

// Unter jsdom ist URL die des Browsers und taugt nicht für Dateipfade.
const WURZEL = join(import.meta.dirname, '../../../../..');
const suite = relative(WURZEL, expect.getState().testPath ?? '').replaceAll('\\', '/');
const ordner = process.env[ORDNER_VARIABLE]!;
const stand = standDesLaufs(ordner);
const gewaehlt = gewaehlterZustand(process.env)!;
const zustand = gewaehlt === 'vergleich' && suite in AUSGENOMMEN ? 'alt' : gewaehlt;

const url = process.env['EVIDENCE_DB_ADMIN_URL'] ?? process.env['DATABASE_URL']!;
if (!istProzessDatenbank(url)) throw new Error('DB_SICHTEN ändert nur die Kopie eines Testlaufs.');
const db = new Client({ connectionString: url });
await db.connect();
try {
  await umschalten(db, stand, zustand);
} finally {
  await db.end();
}

if (zustand === 'vergleich') {
  const { abdeckung, zaehler, beenden } = beobachten(stand.tabellen, {
    unterschied: (u, ende) => {
      const test = expect.getState().currentTestName ?? '(Aufbau)';
      melden(ordner, [{ art: 'unterschied', suite, test, ende, ...u }]);
    },
    anweisung: (fingerabdruck, text) => melden(ordner, [{ art: 'anweisung', fingerabdruck, text }]),
  });
  // Läuft nach allen afterAll der Suite: Vitest baut in umgekehrter Reihenfolge ab.
  afterAll(() => {
    beenden();
    melden(ordner, [
      { art: 'suite', suite, ...zaehler },
      ...[...abdeckung].map(([merkmal, [verglichen, verborgen]]) => {
        const [tabelle, akteursart, fingerabdruck] = merkmal.split('|') as [string, string, string];
        return {
          art: 'abdeckung' as const,
          suite,
          tabelle,
          akteursart,
          fingerabdruck,
          verglichen,
          verborgen,
        };
      }),
    ]);
  });
}
