import type { TxClient } from '@taxtronik/db';

/**
 * Führt verzichtbare Arbeit innerhalb einer laufenden Transaktion aus. Nach
 * einem Datenbankfehler nimmt PostgreSQL in derselben Transaktion nichts mehr
 * an; ein bloßes try/catch um die Abfrage rettet die übrigen Änderungen nicht.
 * Der Savepoint nimmt nur `run` zurück. Der Fehler geht an den Aufrufer, der
 * ihn protokolliert und weiterarbeiten darf.
 */
export async function withSavepointTx<T>(tx: TxClient, run: () => Promise<T>): Promise<T> {
  await tx.$executeRaw`SAVEPOINT optional_work`;
  let result: T;
  try {
    result = await run();
  } catch (error) {
    await tx.$executeRaw`ROLLBACK TO SAVEPOINT optional_work`;
    await tx.$executeRaw`RELEASE SAVEPOINT optional_work`;
    throw error;
  }
  await tx.$executeRaw`RELEASE SAVEPOINT optional_work`;
  return result;
}
