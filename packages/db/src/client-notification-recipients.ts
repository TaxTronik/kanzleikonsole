// =============================================================================
// Empfänger mandantenbezogener Hinweise: Warnungen aus Worker-Jobs
// (resolveClientWarningRecipientsTx) und Ereignisse, die ein Mandant auslöst
// (resolveClientEventRecipientsTx).
//
// F-10 (ACCESS-NOTIFICATION-RECIPIENT-001): Zuständigkeiten (`client_responsibility`)
// überdauern eine Deaktivierung. Wer Empfänger direkt daraus ableitet, schreibt
// Hinweise an ausgeschiedene Mitarbeiter, und weil die Zuständigkeit formal noch
// besteht, greift auch kein Admin-Fallback: nach einem Personalwechsel erreicht
// die Warnung niemanden. Alle Ablauf-/Warnjobs lösen ihre Empfänger deshalb hier
// auf: nur aktive und aktuell zugriffsberechtigte Zuständige; bleibt niemand, die
// aktiven, berechtigten ADMIN/PARTNER des Tenants.
//
// Dieselbe Regel steht für Portal und Mailweg in app.client_event_recipients, weil
// ein Kontakt weder Personen noch Zuständigkeiten liest (Gleichstand:
// regelgleichstand-db.test.ts).
// =============================================================================

import type { ClientResponsibilityRole } from '@prisma/client';
import type { TxClient } from './tenant-context';
import { filterStaffAccessClientTx } from './staff-client-access';

export interface ClientWarningRecipientsInput {
  tenantId: string;
  clientId: string;
  /** Zuständige in Prioritätsreihenfolge (z. B. Hauptbearbeiter vor Berufsträger). */
  staffIds: readonly string[];
  /**
   * Eskalation: aktive ADMIN/PARTNER zusätzlich zu den Zuständigen benachrichtigen
   * (GwG-Ablauf, Stufe 3). Ohne diese Option sind sie nur der Fallback.
   */
  includeAdminPartners?: boolean;
}

async function activeAdminPartnerIdsTx(tx: TxClient, tenantId: string): Promise<string[]> {
  const admins = await tx.staffUser.findMany({
    where: { tenantId, active: true, roles: { some: { role: { in: ['ADMIN', 'PARTNER'] } } } },
    select: { id: true },
    orderBy: { id: 'asc' },
  });
  return admins.map((admin) => admin.id);
}

/**
 * Liefert die Empfänger eines mandantenbezogenen Hinweises, eindeutig und in
 * stabiler Reihenfolge (Zuständige wie übergeben, danach ADMIN/PARTNER).
 * Eine leere Liste bedeutet: kein aktiver, berechtigter Empfänger vorhanden.
 * Läuft in der Transaktion des Aufrufers, damit Prüfung und Schreiben denselben
 * Stand sehen.
 */
export async function resolveClientWarningRecipientsTx(
  tx: TxClient,
  input: ClientWarningRecipientsInput,
): Promise<string[]> {
  const { tenantId, clientId } = input;
  const responsible = [...new Set(input.staffIds)].filter(Boolean);
  const allowedResponsible = await filterStaffAccessClientTx(tx, tenantId, responsible, clientId);
  const recipients = responsible.filter((staffId) => allowedResponsible.has(staffId));
  if (recipients.length > 0 && !input.includeAdminPartners) return recipients;

  const admins = await activeAdminPartnerIdsTx(tx, tenantId);
  const allowedAdmins = await filterStaffAccessClientTx(tx, tenantId, admins, clientId);
  for (const staffId of admins) {
    if (allowedAdmins.has(staffId) && !recipients.includes(staffId)) recipients.push(staffId);
  }
  return recipients;
}

/** Wer den Mandanten laufend betreut. */
export const BETREUENDE_ROLLEN: readonly ClientResponsibilityRole[] = [
  'BERUFSTRAEGER',
  'HAUPTBEARBEITER',
];

/**
 * Empfänger eines Ereignisses aus Portal oder eingehender Mail. Eine gewünschte oder anlegende
 * Person kann ausgeschieden sein oder den Mandanten nicht mehr sehen, und nicht jeder Mandant hat
 * eine Zuständigkeit. Der Hinweis geht deshalb nacheinander an diese Person, an die aktiven
 * Zuständigen, an ADMIN/PARTNER und zuletzt an alle Berechtigten. Die Auswahl trifft die Datenbank:
 * Der Kontakt darf weder Zuständigkeiten noch Personen lesen und erfährt nur die Kennung
 * (ACCESS-TENANT-RLS-001). Zur GwG-Selbstauskunft: `app.gwg_guest_notify_submission`.
 *
 * Liefert mindestens einen Eintrag; `null` steht für alle Berechtigten der Kanzlei. Nur in
 * einer Transaktion des Kontakts dieses Mandanten oder eines Systemprozesses.
 */
export async function resolveClientEventRecipientsTx(
  tx: TxClient,
  input: {
    clientId: string;
    /** Person, die allein benachrichtigt wird, solange sie aktiv und berechtigt ist. */
    preferredStaffId?: string | null;
    /** Zuständigkeiten, die als Nächste gefragt sind; ohne Angabe alle. */
    roles?: readonly ClientResponsibilityRole[];
  },
): Promise<Array<string | null>> {
  const rows = await tx.$queryRaw<Array<{ staffId: string }>>`
    SELECT staff_id::text AS "staffId"
      FROM app.client_event_recipients(
        ${input.clientId}::uuid,
        ${input.preferredStaffId || null}::uuid,
        ${input.roles ? [...input.roles] : null}::public.client_responsibility_role[]
      )`;
  return rows.length > 0 ? rows.map((row) => row.staffId) : [null];
}
