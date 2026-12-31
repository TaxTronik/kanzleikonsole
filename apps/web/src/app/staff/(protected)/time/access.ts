import type { Prisma } from '@prisma/client';
import type { TxClient } from '@taxtronik/db';
import type { ClientAccessWhere } from '@/server/auth/client-access-filter';

/**
 * Kein Relationsfilter wie in den übrigen Listen: Die Seite lädt nur die eigenen
 * Einträge des Tages und prüft die wenigen dort referenzierten Mandanten gegen die
 * Sichtbarkeitsregel.
 */
export function visibleClientsWhere(
  ids: string[],
  clientAccess: ClientAccessWhere,
): Prisma.ClientWhereInput {
  return { AND: [{ id: { in: ids } }, clientAccess] };
}

/**
 * Einträge, deren Mandant unter den sichtbaren ist; interne Zeiten (ohne Mandant)
 * bleiben. Ein nicht gefundener Mandant gilt als gesperrt, denn die Datenbank kann
 * ihn vor der Person verbergen. Admin/Partner (Regel `{}`) sperrt nichts.
 */
export function withVisibleClients<T extends { clientId: string | null }>(
  entries: readonly T[],
  clientAccess: ClientAccessWhere,
  visibleClientIds: { has(id: string): boolean },
): T[] {
  if (Object.keys(clientAccess).length === 0) return [...entries];
  return entries.filter((entry) => entry.clientId === null || visibleClientIds.has(entry.clientId));
}

/**
 * Der eigene laufende Eintrag, auch wenn der Mandant inzwischen gesperrt ist
 * (ACCESS-CLIENT-MODE-001); deshalb ohne Mandant und Beschreibung.
 */
export async function runningEntryTx(
  tx: TxClient,
): Promise<{ id: string; startedAt: Date } | undefined> {
  const [running] = await tx.$queryRaw<Array<{ id: string; startedAt: Date }>>`
    SELECT entry_id::text AS id, started_at AS "startedAt" FROM app.time_entry_running_own()`;
  return running;
}

/** Beendet den eigenen laufenden Eintrag; `undefined`, wenn keiner läuft. */
export async function stopRunningEntryTx(
  tx: TxClient,
): Promise<{ id: string; startedAt: Date; endedAt: Date } | undefined> {
  const [stopped] = await tx.$queryRaw<Array<{ id: string; startedAt: Date; endedAt: Date }>>`
    SELECT entry_id::text AS id, started_at AS "startedAt", ended_at AS "endedAt"
      FROM app.time_entry_stop_own()`;
  return stopped;
}
