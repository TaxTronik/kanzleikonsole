// =============================================================================
// Fachkatalog: ACCESS-CLIENT-MODE-001
// Dokumentzahl der Dashboard-Kachel, kurz zwischengespeichert.
//
// Die Zählung liest unter RLS jede Dokumentzeile der Kanzlei (0,1 bis 0,3 s bei
// einigen hunderttausend Dokumenten). Das Dashboard gehört zum Standardlayout und
// lädt sich alle zwei Minuten neu, die Zahl ändert sich dagegen kaum.
//
// Gespeichert wird je Person UND Sichtbarkeitsregel: RLS blendet Lohn- und
// vertrauliche Analyse-Dokumente je Person aus, `clientAccess` gesperrte
// Mandanten. Nur die Zahl liegt im Cache, nie ein Inhalt. Eine geänderte
// Zuordnung wirkt auf die Kachel spätestens nach DOCUMENT_COUNT_TTL_MS.
// =============================================================================

import type { TxClient } from '@taxtronik/db';
import {
  optionalClientAccessFilter,
  type ClientAccessWhere,
} from '@/server/auth/client-access-filter';

export const DOCUMENT_COUNT_TTL_MS = 10 * 60_000;
/** Obergrenze der Einträge; älteste zuerst verworfen. */
const MAX_ENTRIES = 500;

const cache = new Map<string, { value: number; expiresAt: number }>();

/** Nur für Tests: Zwischenspeicher leeren. */
export function resetDocumentCountCache(): void {
  cache.clear();
}

/** Aktive Dokumente, die die Person sehen darf (Dokumente ohne Mandant eingeschlossen). */
export async function visibleDocumentCountTx(
  tx: TxClient,
  viewer: { tenantId?: string; staffId: string; clientAccess?: ClientAccessWhere },
  now: number = Date.now(),
): Promise<number> {
  const key = JSON.stringify([viewer.tenantId, viewer.staffId, viewer.clientAccess ?? {}]);
  const hit = cache.get(key);
  if (hit && hit.expiresAt > now) return hit.value;

  const value = await tx.document.count({
    where: { deletedAt: null, ...optionalClientAccessFilter(viewer.clientAccess) },
  });
  cache.delete(key);
  cache.set(key, { value, expiresAt: now + DOCUMENT_COUNT_TTL_MS });
  if (cache.size > MAX_ENTRIES) cache.delete(cache.keys().next().value!);
  return value;
}
