// =============================================================================
// Mandantenpost: Hinweismails, deren Versand ohne Ergebnis abbrach.
//
// Fachkatalog: ACCESS-NOTIFICATION-RECIPIENT-001,
// PORTAL-INBOX-SUBMISSION-001 (Entwurf).
//
// Vor dem Versand einer Hinweismail schreibt die Web-Anwendung
// `client_activity_mail_claimed` ins Journal, danach `…_completed` oder
// `…_failed`. Bricht sie dazwischen ab, fehlt das Ergebnis, und die Kanzlei
// erfährt nichts. Ob der Mailserver die Mail angenommen hat, lässt sich nicht
// feststellen: Der Eintrag wird deshalb als unklar abgeschlossen, nie erneut
// versandt und nicht zum erneuten Senden angeboten.
// =============================================================================

import { withSystemContext, type TxClient } from '@taxtronik/db';
import { filterStaffAccessClientTx } from '@taxtronik/db/staff-client-access';
import { EvidenceService, LocalTimestampAdapter } from '@taxtronik/evidence';
import { notify } from './notify';

/** Weit über der Dauer eines Versands; ein laufender bleibt unberührt. */
const ABANDONED_AFTER_MS = 60 * 60_000;
/** Ältere Einträge klärt niemand mehr. */
const LOOKBACK_MS = 90 * 24 * 60 * 60_000;
const BATCH_SIZE = 50;

const evidence = new EvidenceService(new LocalTimestampAdapter());

interface AbandonedClaim {
  messageId: string;
  threadId: string;
  clientId: string;
  staffId: string | null;
  /** Der Mandant hat auf die Antwort noch nicht reagiert. */
  awaitingClient: boolean;
}

/** Schließt abgebrochene Hinweismails eines Tenants ab; liefert deren Zahl. */
export async function closeAbandonedInboxMailClaims(tenantId: string, now: Date): Promise<number> {
  let total = 0;
  let count: number;
  do {
    count = await withSystemContext(tenantId, (tx) => closeBatch(tx, tenantId, now));
    total += count;
  } while (count === BATCH_SIZE);
  return total;
}

async function closeBatch(tx: TxClient, tenantId: string, now: Date): Promise<number> {
  const claims = await tx.$queryRaw<AbandonedClaim[]>`
    SELECT message.id::text AS "messageId",
           message.thread_id::text AS "threadId",
           message.client_id::text AS "clientId",
           claim.actor_id::text AS "staffId",
           (thread.status = 'OPEN' AND thread.attention = 'CLIENT') AS "awaitingClient"
      FROM audit_log claim
      JOIN portal_inbox_message message
        ON message.id = claim.resource_id::uuid
       AND message.tenant_id = claim.tenant_id
      JOIN portal_inbox_thread thread
        ON thread.id = message.thread_id
       AND thread.tenant_id = message.tenant_id
     WHERE claim.tenant_id = ${tenantId}::uuid
       AND claim.action = 'portal_inbox.client_activity_mail_claimed'
       AND claim.occurred_at < ${new Date(now.getTime() - ABANDONED_AFTER_MS)}
       AND claim.occurred_at > ${new Date(now.getTime() - LOOKBACK_MS)}
       AND NOT EXISTS (
         SELECT 1
           FROM audit_log later
          WHERE later.tenant_id = claim.tenant_id
            AND later.resource_type = claim.resource_type
            AND later.resource_id = claim.resource_id
            AND later.id > claim.id
            AND later.action IN (
              'portal_inbox.client_activity_mail_claimed',
              'portal_inbox.client_activity_mail_completed',
              'portal_inbox.client_activity_mail_failed'
            )
       )
     ORDER BY claim.id
     LIMIT ${BATCH_SIZE}
  `;
  // Hinweise vor den Audit-Einträgen: Deren Kette ist bis zum Commit gesperrt.
  for (const claim of claims) {
    if (claim.awaitingClient) await notifyOffice(tx, tenantId, claim);
  }
  for (const claim of claims) {
    await evidence.record(tx, {
      tenantId,
      actorType: 'SYSTEM',
      actorId: null,
      action: 'portal_inbox.client_activity_mail_failed',
      resourceType: 'portal_inbox_message',
      resourceId: claim.messageId,
      after: { uncertainFailure: true, safeToRetry: false, reasonCode: 'CLAIM_ABANDONED' },
    });
  }
  return claims.length;
}

/** An die Person, die geantwortet hat; ohne aktuellen Zugriff kanzleiweit für Berechtigte. */
async function notifyOffice(tx: TxClient, tenantId: string, claim: AbandonedClaim): Promise<void> {
  const allowed = claim.staffId
    ? await filterStaffAccessClientTx(tx, tenantId, [claim.staffId], claim.clientId)
    : new Set<string>();
  await notify(tx, {
    tenantId,
    clientId: claim.clientId,
    staffId: claim.staffId && allowed.has(claim.staffId) ? claim.staffId : null,
    kind: 'SYSTEM_MAIL_FAILED',
    title: 'Portal-E-Mail: Versandergebnis unbekannt',
    body: 'Der Versand des neutralen Aktivitätshinweises brach ohne Ergebnis ab und muss manuell geprüft werden.',
    href: `/staff/inbox/${claim.threadId}`,
    resourceType: 'portal_inbox_thread',
    resourceId: claim.threadId,
  });
}
