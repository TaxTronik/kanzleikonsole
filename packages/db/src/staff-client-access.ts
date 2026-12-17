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

const KEY_ACCESS = 'access';

export async function readAccessPolicyTx(tx: TxClient, tenantId: string): Promise<AccessPolicy> {
  const stored = await readTenantSettingValue(tx, tenantId, KEY_ACCESS);
  if (stored === undefined) return { ...DEFAULT_ACCESS_POLICY };
  const value = stored as Partial<AccessPolicy>;
  return { clientAccessMode: value.clientAccessMode === 'RESTRICTED' ? 'RESTRICTED' : 'OPEN' };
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
  const uniqueStaffIds = [...new Set(staffIds)].filter(Boolean);
  if (uniqueStaffIds.length === 0) return new Set();

  const staff = await tx.staffUser.findMany({
    where: { id: { in: uniqueStaffIds }, tenantId, active: true, ...NUR_PERSONAL },
    select: { id: true, roles: { select: { role: true } } },
  });
  if (staff.length === 0) return new Set();

  const policy = await readAccessPolicyTx(tx, tenantId);
  const client = await tx.client.findFirst({
    where: { id: clientId, tenantId },
    select: { vertraulich: true },
  });
  if (!client) return new Set();

  const needResponsibility = policy.clientAccessMode === 'RESTRICTED' || client.vertraulich;
  const responsible = new Set<string>(
    needResponsibility
      ? (
          await tx.clientResponsibility.findMany({
            where: {
              tenantId,
              clientId,
              staffId: { in: staff.map((entry) => entry.id) },
              role: { in: ['BERUFSTRAEGER', 'HAUPTBEARBEITER'] },
            },
            select: { staffId: true },
          })
        ).map((entry) => entry.staffId)
      : [],
  );

  const allowed = new Set<string>();
  for (const entry of staff) {
    let isAdmin = false;
    for (const { role } of entry.roles) {
      if (role === 'ADMIN' || role === 'PARTNER') {
        isAdmin = true;
        break;
      }
    }
    if (
      decideClientAccess({
        isAdmin,
        mode: policy.clientAccessMode,
        vertraulich: client.vertraulich,
        isResponsible: responsible.has(entry.id),
      })
    ) {
      allowed.add(entry.id);
    }
  }
  return allowed;
}

/**
 * Batch-Variante von filterStaffAccessClientTx für viele Mandanten (P-15):
 * dieselbe Entscheidung je Mandant/Mitarbeiter-Paar, aber aktive Mitarbeiter
 * samt Rollen, die Tenant-Policy, die Vertraulichkeit der Mandanten und die
 * Zuständigkeiten werden je Aufruf einmal gelesen statt einmal je Mandant.
 *
 * Liefert für jeden übergebenen Mandanten einen (ggf. leeren) Eintrag.
 */
export async function filterStaffAccessClientsTx(
  tx: TxClient,
  tenantId: string,
  staffIdsByClient: ReadonlyMap<string, readonly string[]>,
): Promise<Map<string, Set<string>>> {
  const allowedByClient = new Map<string, Set<string>>();
  const requested = new Map<string, string[]>();
  for (const [clientId, staffIds] of staffIdsByClient) {
    allowedByClient.set(clientId, new Set());
    const unique = [...new Set(staffIds)].filter(Boolean);
    if (clientId && unique.length > 0) requested.set(clientId, unique);
  }
  const allStaffIds = [...new Set([...requested.values()].flat())];
  if (allStaffIds.length === 0) return allowedByClient;

  const staff = await tx.staffUser.findMany({
    where: { id: { in: allStaffIds }, tenantId, active: true, ...NUR_PERSONAL },
    select: { id: true, roles: { select: { role: true } } },
  });
  if (staff.length === 0) return allowedByClient;
  const adminById = new Map<string, boolean>();
  for (const entry of staff) {
    let isAdmin = false;
    for (const { role } of entry.roles) {
      if (role === 'ADMIN' || role === 'PARTNER') {
        isAdmin = true;
        break;
      }
    }
    adminById.set(entry.id, isAdmin);
  }

  const policy = await readAccessPolicyTx(tx, tenantId);
  const clients = await tx.client.findMany({
    where: { id: { in: [...requested.keys()] }, tenantId },
    select: { id: true, vertraulich: true },
  });
  const restrictedClientIds = clients
    .filter((client) => policy.clientAccessMode === 'RESTRICTED' || client.vertraulich)
    .map((client) => client.id);
  const responsible = new Set(
    restrictedClientIds.length === 0
      ? []
      : (
          await tx.clientResponsibility.findMany({
            where: {
              tenantId,
              clientId: { in: restrictedClientIds },
              staffId: { in: [...adminById.keys()] },
              role: { in: ['BERUFSTRAEGER', 'HAUPTBEARBEITER'] },
            },
            select: { clientId: true, staffId: true },
          })
        ).map((entry) => `${entry.clientId}\u0000${entry.staffId}`),
  );

  for (const client of clients) {
    const allowed = allowedByClient.get(client.id)!;
    for (const staffId of requested.get(client.id) ?? []) {
      const isAdmin = adminById.get(staffId);
      if (isAdmin === undefined) continue;
      if (
        decideClientAccess({
          isAdmin,
          mode: policy.clientAccessMode,
          vertraulich: client.vertraulich,
          isResponsible: responsible.has(`${client.id}\u0000${staffId}`),
        })
      ) {
        allowed.add(staffId);
      }
    }
  }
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
