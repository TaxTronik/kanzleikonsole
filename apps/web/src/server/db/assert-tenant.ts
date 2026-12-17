// =============================================================================
// Tenant-Sanity-Helper (Q-5, Konsolidierung von M-1 / P-7 / Q-4-Pattern).
//
// RLS-Policies blockieren Cross-Tenant-Reads, aber Prisma-Insert-Statements
// mit `clientId: <fremde-UUID>` schlagen erst beim FK-Check fehl (Existenz im
// gesamten DB-Cluster) — nicht beim Tenant-Match. Vor jedem Insert mit
// `clientId` o. ä. brauchen wir eine explizite Existenz-Prüfung im aktuellen
// Tenant-Kontext (RLS-aware).
//
// Diese Helper verlagern das Pattern aus 8+ Action-Files an eine Stelle, sodass
// neue Module nicht versehentlich vergessen, die Prüfung einzubauen.
// =============================================================================

import type { TxClient } from '@taxtronik/db';
import { NUR_PERSONAL } from '@taxtronik/db/staff-client-access';
import { ActionError } from '@/server/actions/action-error';

/**
 * Referenz liegt nicht im aktuellen Tenant (oder existiert nicht). Fachfehler
 * mit UI-tauglicher Meldung (F-03); `entity` erlaubt die Einordnung ohne Text.
 */
export class TenantScopeError extends ActionError {
  constructor(readonly entity: 'CLIENT' | 'STAFF') {
    super(entity === 'CLIENT' ? 'Mandant nicht gefunden.' : 'Mitarbeiter:in nicht gefunden.');
    this.name = 'TenantScopeError';
  }
}

/**
 * Wirft, wenn `clientId` im aktuellen Tenant-Kontext nicht existiert.
 * Aufruf-Pattern:
 *   await assertClientInTenant(tx, clientId);
 *   const note = await tx.phoneNote.create({ data: { clientId, ... } });
 */
export async function assertClientInTenant(tx: TxClient, clientId: string): Promise<void> {
  const c = await tx.client.findFirst({ where: { id: clientId }, select: { id: true } });
  if (!c) throw new TenantScopeError('CLIENT');
}

/**
 * Wirft, wenn `staffId` im aktuellen Tenant-Kontext keine Person der Kanzlei
 * ist. Für ownerStaffId / forwardToStaff / assigneeStaffId-Fälle und
 * Kompetenzen. Prüferkonten (FIBU_AUDITOR) gelten nicht als Person der
 * Kanzlei (`NUR_PERSONAL`, F6): Sie lassen sich weder als Zuständige noch als
 * Empfänger auswählen.
 */
export async function assertStaffInTenant(tx: TxClient, staffId: string): Promise<void> {
  const s = await tx.staffUser.findFirst({
    where: { id: staffId, ...NUR_PERSONAL },
    select: { id: true },
  });
  if (!s) throw new TenantScopeError('STAFF');
}
