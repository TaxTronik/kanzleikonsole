// Fachkatalog: ACCESS-TENANT-RLS-001
import { withTenantContext, type TxClient } from '@taxtronik/db/tenant-context';

/** Ein Personalkonto mit seiner Kanzlei. */
export interface StaffAccountRef {
  tenantId: string;
  staffUserId: string;
}

/**
 * Transaktion im Kontext des Kontos selbst, für Anmeldung und Sitzungsprüfung: Es ist dann
 * Akteur seiner eigenen Zeile, auch ohne Rolle und als Prüferkonto.
 */
export function withStaffAccount<T>(
  { tenantId, staffUserId }: StaffAccountRef,
  fn: (tx: TxClient) => Promise<T>,
): Promise<T> {
  return withTenantContext({ tenantId, actorId: staffUserId, actorType: 'STAFF' }, fn);
}
