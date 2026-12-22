import type { TxClient } from '@taxtronik/db';

/**
 * Hält die Mandantenzeile bis zum Ende der Transaktion fest: Gelesener Stand,
 * Vergleich und Schreiben gelten dann auch bei gleichzeitigem Speichern.
 */
export async function lockClientRowTx(tx: TxClient, clientId: string): Promise<void> {
  await tx.$queryRaw`SELECT id FROM client WHERE id = ${clientId}::uuid FOR UPDATE`;
}
