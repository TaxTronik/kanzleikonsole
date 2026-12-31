import type { ClientResponsibilityRole } from '@prisma/client';
import type { TxClient } from '@taxtronik/db';

// Fachkatalog: ACCESS-TENANT-RLS-001
//
// Personen der Kanzlei, wie das Portal sie nennt: nur Kennung und Anzeigename. staff_user
// trägt Passwort-Hash und TOTP-Geheimnis; ein Kontakt liest die Tabelle deshalb nie selbst.
// Kanzlei und Mandant nimmt die Datenbank aus dem Kontext des Kontakts.

export interface PortalStaffName {
  id: string;
  fullName: string;
}

/** Anzeigenamen zu Kennungen aus eigenen Vorgängen, auch von Ausgeschiedenen. */
export async function portalStaffNamesTx(
  tx: TxClient,
  staffIds: Iterable<string | null | undefined>,
): Promise<Map<string, string>> {
  const ids = [...new Set(staffIds)].filter((id): id is string => Boolean(id));
  if (ids.length === 0) return new Map();
  const rows = await tx.$queryRaw<PortalStaffName[]>`
    SELECT staff_id::text AS id, full_name AS "fullName"
      FROM app.portal_staff_names(${ids}::uuid[])`;
  return new Map(rows.map((row) => [row.id, row.fullName]));
}

/** Aktive Personen mit Zugriff auf den eigenen Mandanten, nach Name. */
export async function portalStaffOptionsTx(tx: TxClient): Promise<PortalStaffName[]> {
  return tx.$queryRaw<PortalStaffName[]>`
    SELECT staff_id::text AS id, full_name AS "fullName" FROM app.portal_staff_options()`;
}

/** Berufsträger und Hauptbearbeiter des eigenen Mandanten, älteste Zuordnung zuerst. */
export async function portalResponsibleStaffTx(
  tx: TxClient,
): Promise<Array<{ role: ClientResponsibilityRole; staff: PortalStaffName }>> {
  const rows = await tx.$queryRaw<Array<PortalStaffName & { role: ClientResponsibilityRole }>>`
    SELECT role::text AS role, staff_id::text AS id, full_name AS "fullName"
      FROM app.portal_responsible_staff()`;
  return rows.map(({ role, id, fullName }) => ({ role, staff: { id, fullName } }));
}
