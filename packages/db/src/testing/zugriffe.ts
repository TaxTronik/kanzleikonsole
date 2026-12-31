// =============================================================================
// Zählt Tabellenzugriffe und Anweisungen für DB-Suiten, die den Aufwand einer
// Abfrage oder einer Seite prüfen.
//
// Die RLS-Funktionen lesen je geprüfter Zeile dieselben Tabellen (Kontakt,
// Kanzleiperson). Die Zahl dieser Zugriffe sagt, wie viele Zeilen eine Abfrage
// geprüft hat, unabhängig davon, wie schnell der Rechner ist.
// =============================================================================

import type { Prisma } from '@prisma/client';
import { Client } from 'pg';
import type { PrismaClientInstance } from '../prisma-client';

type Transaktion = Pick<Prisma.TransactionClient, '$queryRaw'>;

/** Scans auf `tabelle` und ihre Indizes in der laufenden Transaktion. */
async function scans(tx: Transaktion, tabelle: string): Promise<number> {
  const [zeile] = await tx.$queryRaw<Array<{ n: number }>>`
    SELECT (pg_stat_get_xact_numscans(${tabelle}::regclass)
            + coalesce(sum(pg_stat_get_xact_numscans(indexrelid)), 0))::int AS n
      FROM pg_index WHERE indrelid = ${tabelle}::regclass`;
  return zeile!.n;
}

/** Führt `work` in der Transaktion `tx` aus und zählt dabei die Zugriffe auf `tabelle`. */
export async function mitZugriffen<T>(
  tx: Transaktion,
  tabelle: string,
  work: () => Promise<T>,
): Promise<{ result: T; zugriffe: number }> {
  const vorher = await scans(tx, tabelle);
  const result = await work();
  return { result, zugriffe: (await scans(tx, tabelle)) - vorher };
}

/**
 * Meldet jede Abfrage eines Clients, der mit `log: [{ emit: 'event', level: 'query' }]`
 * angelegt ist. `PrismaClient` aus prisma-client.ts ist absichtlich nicht
 * generisch; der Ereignistyp steht deshalb nur hier.
 */
export function beiAbfrage(
  client: PrismaClientInstance,
  melde: (ereignis: Prisma.QueryEvent) => void,
): void {
  (
    client as unknown as { $on(typ: 'query', melde: (ereignis: Prisma.QueryEvent) => void): void }
  ).$on('query', melde);
}

/**
 * Führt `work` aus und sammelt die Anweisungen aller Verbindungen dieses Prozesses. Beginn,
 * Ende und Kontext der Transaktionen fehlen darin: Sie kosten weder Planung noch Policies.
 */
export async function mitAnweisungen<T>(
  work: () => Promise<T>,
): Promise<{ result: T; anweisungen: string[] }> {
  const original = Client.prototype.query as (...args: unknown[]) => unknown;
  const anweisungen: string[] = [];
  Client.prototype.query = function (this: Client, ...args: unknown[]) {
    const [abfrage] = args as [string | { text: string }];
    const sql = typeof abfrage === 'string' ? abfrage : abfrage.text;
    if (/^\s*(select|insert|update|delete|with)\b/i.test(sql) && !/\bset_config\(/i.test(sql))
      anweisungen.push(sql);
    return original.apply(this, args);
  } as typeof Client.prototype.query;
  try {
    return { result: await work(), anweisungen };
  } finally {
    Client.prototype.query = original as typeof Client.prototype.query;
  }
}
