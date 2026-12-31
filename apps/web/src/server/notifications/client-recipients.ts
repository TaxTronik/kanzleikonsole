// =============================================================================
// Empfänger von Hinweisen, die ein Mandant auslöst (Portal, GwG-Fragebogen,
// eingehende Mail).
//
// ACCESS-NOTIFICATION-RECIPIENT-001: Eine gewünschte oder anlegende Person kann
// ausgeschieden sein oder den Mandanten nicht mehr sehen, und nicht jeder Mandant
// hat eine Zuständigkeit. Ein Hinweis geht deshalb nacheinander an diese Person,
// an die aktiven Zuständigen, an ADMIN/PARTNER und zuletzt an alle Berechtigten.
//
// Die Auswahl trifft die Datenbank: Der Kontakt darf weder Zuständigkeiten noch
// Personen der Kanzlei lesen und erfährt nur die Kennung (ACCESS-TENANT-RLS-001).
// Hinweise aus Worker-Jobs: `resolveClientWarningRecipientsTx`.
// =============================================================================

import type { ClientResponsibilityRole } from '@prisma/client';
import type { TxClient } from '@taxtronik/db';

/** Wer den Mandanten laufend betreut. */
export const BETREUENDE_ROLLEN: readonly ClientResponsibilityRole[] = [
  'BERUFSTRAEGER',
  'HAUPTBEARBEITER',
];

/**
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
