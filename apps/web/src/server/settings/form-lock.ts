import type { TxClient } from '@taxtronik/db';

/**
 * Speicherungen desselben Einstellungsformulars nacheinander ausführen. Eine
 * Zeilensperre reicht nicht: Vor dem ersten Speichern gibt es keine Zeile.
 */
export async function lockTenantSettingFormTx(
  tx: TxClient,
  tenantId: string,
  form: string,
): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`tenant-setting-form:${tenantId}:${form}`}, 0))`;
}
