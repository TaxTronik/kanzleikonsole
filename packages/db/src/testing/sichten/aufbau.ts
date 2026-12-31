// Vitest-globalSetup nach ./../prozess-datenbanken.ts, nur mit DB_SICHTEN: liest die
// beiden Policy-Stände einmal je Lauf.
//
//   DB_STAND_ALT, DB_STAND_NEU   Datenbank (postgresql://…), SQL-Datei oder Verzeichnis
//                                mit kanonischen Quellen; ohne Angabe die migrierte Datenbank
//   DB_SICHTEN_BERICHT           Ordner für die Meldungen, sonst ein neuer unter tmp

import { mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from 'pg';
import { LAUF_VARIABLE, mitDatenbank, prozessDatenbank } from '../prozess-datenbank';
import { gewaehlterZustand, ORDNER_VARIABLE, standSchreiben } from './lauf';
import { sichten, standLesen } from './stand';

export default async function aufbau(): Promise<void> {
  const zustand = gewaehlterZustand(process.env);
  const lauf = process.env[LAUF_VARIABLE];
  const url = process.env['EVIDENCE_DB_ADMIN_URL'] ?? process.env['DATABASE_URL'];
  if (!zustand || !url || !lauf) {
    throw new Error('DB_SICHTEN braucht die Kopien je Testprozess (./prozess-datenbanken.ts).');
  }
  const ordner = process.env[ORDNER_VARIABLE] ?? mkdtempSync(join(tmpdir(), 'sichten-'));
  mkdirSync(ordner, { recursive: true });
  process.env[ORDNER_VARIABLE] = ordner;

  const quelle = decodeURIComponent(new URL(url).pathname.slice(1));
  const db = new Client({ connectionString: mitDatenbank(url, prozessDatenbank(quelle, lauf, 1)) });
  await db.connect();
  try {
    const alt = await standLesen(db, process.env['DB_STAND_ALT']);
    const neu = await standLesen(db, process.env['DB_STAND_NEU']);
    const stand = sichten(alt, neu);
    if (stand.tabellen.length + stand.funktionen.length === 0) {
      throw new Error('DB_SICHTEN: Die beiden Policy-Stände unterscheiden sich nicht.');
    }
    standSchreiben(ordner, stand);
    console.log(
      `Policy-Stände: ${stand.tabellen.length} Tabellen und ${stand.funktionen.length} Funktionen ` +
        `verschieden, Lauf mit „${zustand}“, Bericht in ${ordner}`,
    );
  } finally {
    await db.end();
  }
}
