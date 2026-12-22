import type { StaffCtx } from '@/server/actions/staff-action';
import { retagDocuments, type RetagInput } from '../retag';

/**
 * Ein Dokument über den einzigen produktiven Weg umklassifizieren (Auswahl der
 * Bulk-Aktion). `changed: false`: Der Typ war schon gesetzt.
 */
export async function retagEinzeln(staff: StaffCtx, documentId: string, input: RetagInput) {
  const result = await retagDocuments(staff, [documentId], input, { startedAt: Date.now() });
  if (!result.ok) return result;
  const [rejected] = result.rejected;
  if (rejected) return { ok: false as const, error: rejected.error };
  return result.changedClients.length > 0
    ? { ok: true as const, changed: true as const, clientId: result.changedClients[0]! }
    : { ok: true as const, changed: false as const };
}
