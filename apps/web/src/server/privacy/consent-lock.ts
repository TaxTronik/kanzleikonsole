import type { TxClient } from '@taxtronik/db';

/**
 * Serialisiert die Einwilligungsnachweise eines Mandanten, damit „jüngster
 * Stand lesen, neuen Stand schreiben“ keinen gleichzeitigen Widerruf übergeht.
 * Wer auch den Katalog sperrt (catalog-lock.ts), sperrt ihn vorher.
 */
export async function lockClientConsentTx(tx: TxClient, clientId: string): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${'privacy.client_consent:' + clientId}::text, 0))`;
}
