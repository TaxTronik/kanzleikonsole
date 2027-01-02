// =============================================================================
// Rollen gelten für den ganzen Server, die Kopien je Prozess trennen sie nicht
// (prozess-datenbanken.ts). Ändern zwei Suiten gleichzeitig dieselbe Rolle, bricht
// PostgreSQL die zweite mit „tuple concurrently updated“ ab. Suiten, die Attribute
// der Dienstrollen ändern, tun das deshalb unter dieser Sperre. Dasselbe gilt, wenn sie
//  - eine Datenbank mit Rolleneinstellungen löschen: Der Rollenabgleich geht alle
//    durch und bricht sonst mit „database … was concurrently dropped“ ab,
//  - serverweite Vorgaben (ALTER ROLE … SET ohne IN DATABASE) setzen, entfernen
//    oder prüfen.
// =============================================================================

import { Client } from 'pg';
import { vi } from 'vitest';
import { requireDatabaseUrl } from '../prisma-adapter';

// Das Warten auf die Sperre zählt zum Test. Der längste Halter braucht auf dem Runner über 20 s,
// die Vorgabe von 30 s reichte für einen Wartenden nicht sicher.
vi.setConfig({ testTimeout: 180_000, hookTimeout: 180_000 });

const SPERRE = "hashtextextended('taxtronik-tests/dienstrollen', 0)";

/** Führt `lauf` aus, während keine andere Suite des Servers Dienstrollen ändert. */
export async function mitRollensperre<T>(lauf: () => Promise<T>): Promise<T> {
  // Sperren gelten je Datenbank; gemeinsam ist allen Prozessen nur diese.
  const url = new URL(requireDatabaseUrl(process.env['DATABASE_URL'], 'DATABASE_URL'));
  url.pathname = '/postgres';
  const db = new Client({ connectionString: url.toString() });
  await db.connect();
  try {
    await db.query(`SELECT pg_advisory_lock(${SPERRE})`);
    return await lauf();
  } finally {
    await db.end();
  }
}
