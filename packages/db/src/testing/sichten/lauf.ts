// Schalter und Dateien eines Laufs mit zwei Policy-Ständen (./stand.ts, ./beobachter.ts).

import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Client } from 'pg';
import { LAUF_VARIABLE } from '../prozess-datenbank';
import type { Ende, Unterschied, Zaehler } from './beobachter';
import { KENNZEICHEN, ZUSTAENDE, type Sichten, type Zustand } from './stand';

/** Setzt der globale Aufbau: Ordner mit stand.json und den Meldungen der Testprozesse. */
export const ORDNER_VARIABLE = 'DB_SICHTEN_BERICHT';

/** `vergleich` beobachtet, `alt` und `neu` lassen die Suiten nur mit einem Stand laufen. */
export function gewaehlterZustand(env: NodeJS.ProcessEnv): Zustand | null {
  const wert = env['DB_SICHTEN'];
  if (!wert) return null;
  const zustand = ZUSTAENDE.find((z) => z === wert);
  if (!zustand) throw new Error(`DB_SICHTEN muss ${ZUSTAENDE.join(', ')} sein: ${wert}`);
  return zustand;
}

/**
 * Suiten, deren Gegenstand der Beobachter selbst verändert. Sie laufen im Vergleich mit
 * dem alten Stand und brauchen einen eigenen Lauf mit DB_SICHTEN=neu.
 */
export const AUSGENOMMEN: Readonly<Record<string, string>> = {
  'apps/web/src/server/notifications/__tests__/notification-read-cost-db.test.ts':
    'zählt gelesene Zeilen im Ausführungsplan',
  'packages/db/src/__tests__/client-access-comparison.test.ts':
    'kopiert die Datenbank und baut eigene Policies nebeneinander',
  'packages/db/src/__tests__/rls-current-tenant-helper.test.ts':
    'verbietet current_setting in Policies',
  'packages/db/src/__tests__/sichten.test.ts': 'prüft den Beobachter selbst',
};

export type Meldung =
  | ({ art: 'unterschied'; suite: string; test: string; ende: Ende } & Unterschied)
  | { art: 'anweisung'; fingerabdruck: string; text: string }
  | ({ art: 'suite'; suite: string } & Zaehler)
  | {
      art: 'abdeckung';
      suite: string;
      tabelle: string;
      akteursart: string;
      fingerabdruck: string;
      verglichen: number;
      verborgen: number;
    };

const STAND = 'stand.json';

export const standSchreiben = (ordner: string, stand: Sichten) =>
  writeFileSync(join(ordner, STAND), JSON.stringify(stand));

export const standDesLaufs = (ordner: string) =>
  JSON.parse(readFileSync(join(ordner, STAND), 'utf8')) as Sichten;

export const melden = (ordner: string, meldungen: readonly Meldung[]) =>
  appendFileSync(
    // Prozessnummern wiederholen sich zwischen Containern, die Kennung des Laufs nicht.
    join(ordner, `${process.env[LAUF_VARIABLE] ?? 'lauf'}-${process.pid}.jsonl`),
    meldungen.map((m) => `${JSON.stringify(m)}\n`).join(''),
  );

/** Bringt die Datenbank in den Zustand, wenn sie nicht schon darin ist. */
export async function umschalten(db: Client, stand: Sichten, zustand: Zustand): Promise<void> {
  const { rows } = await db.query<{ ist: string | null }>(
    `SELECT obj_description('app'::regnamespace) AS ist`,
  );
  if (rows[0]!.ist !== KENNZEICHEN + zustand) await db.query(stand.skripte[zustand]);
}
