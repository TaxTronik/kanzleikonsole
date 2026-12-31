import type { TxClient } from '@taxtronik/db';
import { ActionError } from '@/server/actions/action-error';

/**
 * Serialisiert die Einwilligungsnachweise eines Mandanten, damit „jüngster
 * Stand lesen, neuen Stand schreiben“ keinen gleichzeitigen Widerruf übergeht.
 * Das Portal sperrt dieselbe Zeile über app.portal_lock_client(). Wer auch den
 * Katalog sperrt (catalog-lock.ts), sperrt ihn vorher.
 */
export async function lockClientConsentTx(tx: TxClient, clientId: string): Promise<void> {
  const locked = await tx.$queryRaw<Array<{ id: string }>>`
    SELECT id FROM client WHERE id = ${clientId}::uuid FOR UPDATE`;
  // Ohne Änderungsrecht am Mandanten liefert die Zeilensperre unter RLS keine Zeile.
  if (locked.length !== 1) throw new ActionError('Kein Zugriff auf diesen Mandanten.');
}
