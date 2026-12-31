// =============================================================================
// Gemeinsame Mandanten-Zugriffspolicy fuer Web-App und Worker.
//
// Benachrichtigungen koennen erst deutlich nach einer Zuweisung entstehen.
// Deshalb reicht es nicht, Empfaenger nur beim Anlegen zu pruefen: direkt vor
// dem Versand muss der aktuelle OPEN/RESTRICTED-/Vertraulich-Stand gelten.
// Dieses leichte Subpath-Modul zieht bewusst keinen Owner-Client ein.
// =============================================================================

import type { Prisma } from '@prisma/client';
import type { TxClient } from './tenant-context';
import { readTenantSettingValue } from './tenant-settings';

/**
 * Nur Konten von Personen der Kanzlei (`staff_user.account_kind = STAFF`),
 * nie Prüferkonten (FIBU_AUDITOR, F5/ADR 0016). Prüferkonten liegen in
 * `staff_user`, weil sie sich über die Staff-Anmeldung anmelden; sie haben
 * aber keine Staff-Sitzung, keine Rollen und Rechte (Trigger) und gehören in
 * keine Liste, Auswahl oder Empfängermenge von Personen (Zuständige,
 * Bearbeiter, Erwähnungen, Benachrichtigungen, Termine, Vertretungen). Jede
 * solche Abfrage auf `staffUser` nimmt diese Bedingung in ihr `where` auf.
 * Ausnahmen: die Benutzerverwaltung (die Leitung sperrt dort auch
 * Prüferkonten), Anmeldung und Sitzung (server/auth/staff.ts) sowie reine
 * Namensauflösung schon gespeicherter IDs.
 */
export const NUR_PERSONAL = {
  accountKind: 'STAFF',
} as const satisfies Prisma.StaffUserWhereInput;

export type ClientAccessMode = 'OPEN' | 'RESTRICTED';

export interface AccessPolicy {
  clientAccessMode: ClientAccessMode;
}

export const DEFAULT_ACCESS_POLICY: AccessPolicy = { clientAccessMode: 'OPEN' };

export function decideClientAccess(input: {
  isAdmin: boolean;
  mode: ClientAccessMode;
  vertraulich: boolean;
  isResponsible: boolean;
}): boolean {
  if (input.isAdmin) return true;
  if (input.mode === 'OPEN' && !input.vertraulich) return true;
  return input.isResponsible;
}

/** Schlüssel des Zugriffsmodells in `tenant_setting`. */
export const SETTING_KEY_ACCESS = 'access';

/** Zugriffsmodell aus dem gespeicherten Wert; `undefined` ist die Voreinstellung. */
export function accessPolicyFromSetting(stored: unknown): AccessPolicy {
  if (stored === undefined) return { ...DEFAULT_ACCESS_POLICY };
  const value = stored as Partial<AccessPolicy>;
  return { clientAccessMode: value.clientAccessMode === 'RESTRICTED' ? 'RESTRICTED' : 'OPEN' };
}

export async function readAccessPolicyTx(tx: TxClient, tenantId: string): Promise<AccessPolicy> {
  return accessPolicyFromSetting(await readTenantSettingValue(tx, tenantId, SETTING_KEY_ACCESS));
}

/**
 * Liefert aus einer beliebigen Mitarbeiterliste nur aktuell aktive Personen,
 * die den Mandanten nach dessen jetziger Policy sehen duerfen.
 *
 * ADMIN/PARTNER bleiben stets berechtigt. Im OPEN-Modus sind alle aktiven
 * Tenant-Mitarbeiter fuer nicht vertrauliche Mandanten berechtigt; andernfalls
 * braucht es eine BERUFSTRAEGER-/HAUPTBEARBEITER-Zuordnung. Prüferkonten sind
 * nie berechtigt (`NUR_PERSONAL`): Sie sehen Mandantendaten nur über eine
 * Freigabe in fibu, nie über die Zugriffsregeln der Konsole.
 */
export async function filterStaffAccessClientTx(
  tx: TxClient,
  tenantId: string,
  staffIds: readonly string[],
  clientId: string,
): Promise<Set<string>> {
  const byClient = await filterStaffAccessClientsTx(tx, tenantId, new Map([[clientId, staffIds]]));
  return byClient.get(clientId)!;
}

/**
 * Batch-Variante von filterStaffAccessClientTx für viele Mandanten (P-15) in
 * einer Abfrage. Das Urteil fällt die Datenbank (`app.staff_client_access_pairs`)
 * auch ohne Sicht auf die Zuständigkeiten. Zu einem Mandanten, den die fragende
 * Person selbst nicht öffnen darf, nennt sie niemanden; Systemprozess und Kontakt
 * erhalten jeden Berechtigten. Die Transaktion braucht den Kontext der Kanzlei
 * `tenantId`; ohne ihn oder mit einem anderen ist niemand berechtigt.
 *
 * Liefert für jeden übergebenen Mandanten einen (ggf. leeren) Eintrag.
 */
export async function filterStaffAccessClientsTx(
  tx: TxClient,
  tenantId: string,
  staffIdsByClient: ReadonlyMap<string, readonly string[]>,
): Promise<Map<string, Set<string>>> {
  const allowedByClient = new Map<string, Set<string>>();
  const clientIds: string[] = [];
  const staffIds: string[] = [];
  for (const [clientId, requested] of staffIdsByClient) {
    allowedByClient.set(clientId, new Set());
    if (!clientId) continue;
    for (const staffId of new Set(requested)) {
      if (!staffId) continue;
      clientIds.push(clientId);
      staffIds.push(staffId);
    }
  }
  if (staffIds.length === 0) return allowedByClient;

  const pairs = await tx.$queryRaw<Array<{ clientId: string; staffId: string }>>`
    SELECT client_id::text AS "clientId", staff_id::text AS "staffId"
      FROM app.staff_client_access_pairs(${clientIds}::uuid[], ${staffIds}::uuid[])
     WHERE app.current_tenant_id() = ${tenantId}::uuid
  `;
  for (const { clientId, staffId } of pairs) allowedByClient.get(clientId)?.add(staffId);
  return allowedByClient;
}

export async function canStaffAccessClientTx(
  tx: TxClient,
  tenantId: string,
  staffId: string,
  clientId: string,
): Promise<boolean> {
  return (await filterStaffAccessClientTx(tx, tenantId, [staffId], clientId)).has(staffId);
}
