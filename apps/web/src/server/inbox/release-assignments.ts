import { withTenantContext, type TenantContext } from '@taxtronik/db';
import { audit } from '@/server/actions/audit';
import { log } from '@/server/logger';

// Fachkatalog: PORTAL-INBOX-SUBMISSION-001 (Entwurf), ACCESS-STAFF-PERMISSION-001.

/** Je Verlauf folgt ein Audit-Eintrag, und die Audit-Kette ist bis zum Commit gesperrt. */
const RELEASE_BATCH_SIZE = 50;
const RELEASE_MAX_BATCHES = 10;

/**
 * Gibt offene Mandantenpost einer Person in den Teamkorb, soweit sie nach dem
 * Deaktivieren oder dem Rollen- bzw. Rechteentzug keinen Zugriff mehr hat. Ohne
 * die Freigabe stünden die Verläufe in keinem Arbeitskorb, bis der Mandant
 * erneut schreibt. Welche Zuweisung verwaist ist, entscheidet die Datenbank mit
 * derselben Regel wie beim Zuweisen.
 *
 * Erst nach dem Commit des Entzugs aufrufen. In dessen Transaktion läge die
 * Sperre der Audit-Kette vor der Sperre der Verläufe, in den Postfachwegen ist
 * es umgekehrt (Deadlock). Ein Fehler hier nimmt den Entzug nicht zurück; Reste
 * löst der Aufräumjob (portal-inbox-cleanup).
 */
export async function releaseStaleInboxAssignments(
  ctx: TenantContext,
  staffId: string,
): Promise<void> {
  try {
    for (let batch = 0; batch < RELEASE_MAX_BATCHES; batch += 1) {
      if ((await releaseBatch(ctx, staffId)) < RELEASE_BATCH_SIZE) return;
    }
  } catch (error) {
    log.error(
      {
        component: 'portal-inbox-release',
        tenantId: ctx.tenantId,
        staffId,
        errorType: error instanceof Error ? error.name : typeof error,
      },
      'stale portal inbox assignments not released',
    );
  }
}

async function releaseBatch(ctx: TenantContext, staffId: string): Promise<number> {
  return withTenantContext(ctx, async (tx) => {
    const released = await tx.$queryRaw<Array<{ threadId: string; staffId: string }>>`
      SELECT thread_id AS "threadId", previous_staff_id AS "staffId"
        FROM app.portal_inbox_release_stale_assignments(
          ${staffId}::uuid, ${RELEASE_BATCH_SIZE}::int
        )
    `;
    for (const thread of released) {
      await audit(tx, ctx, {
        action: 'portal_inbox.thread_released',
        resourceType: 'portal_inbox_thread',
        resourceId: thread.threadId,
        before: { assignedStaffId: thread.staffId },
        after: { assignedStaffId: null },
      });
    }
    return released.length;
  });
}
