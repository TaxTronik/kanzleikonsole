// =============================================================================
// Zählt Tabellenzugriffe für DB-Suiten, die den Aufwand einer Abfrage prüfen.
//
// Die RLS-Funktionen lesen je geprüfter Zeile dieselben Tabellen (Kontakt,
// Kanzleiperson). Die Zahl dieser Zugriffe sagt, wie viele Zeilen eine Abfrage
// geprüft hat, unabhängig davon, wie schnell der Rechner ist.
// =============================================================================

import type { Prisma } from '@prisma/client';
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
