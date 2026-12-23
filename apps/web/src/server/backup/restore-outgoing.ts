// =============================================================================
// Restore: beim Sichern wartender Versand
//
// Aufträge, die zum Sicherungszeitpunkt auf ihren Versand warteten, sind im
// wiederhergestellten Stand wieder fällig. Ob sie danach hinausgingen, weiß die
// Sicherung nicht. Der Restore stellt sie deshalb auf den vorhandenen Zustand
// „Ausgang unklar“: Der Worker sendet sie nicht mehr von selbst, eine Person
// prüft und gibt sie frei oder verwirft sie. Läuft nach pg_restore auf der noch
// nicht freigegebenen Datenbank; ein zweiter Lauf findet nichts mehr.
//
// Nicht betroffen sind begonnene Versuche (SENDING bzw. UNKNOWN ohne
// Eskalation): Die eskaliert der Worker selbst und wiederholt sie nie blind.
// Audit-Einträge entstehen hier nicht: Der Kopf der Kette muss nach dem Restore
// dem unabhängig verwahrten Hash entsprechen.
//
// Fachkatalog: MAIL-OUTBOX-001, TAX-DEADLINE-AUTOREQUEST-001,
// WORKFLOW-LIFECYCLE-001. Beschrieben in docs/operations/disaster-recovery.md.
// =============================================================================

import type { Prisma, PrismaClient } from '@prisma/client';
import { isDatabaseError } from '@taxtronik/db/database-error';
import { upsertNotificationTx, type NotificationUpsertInput } from '@taxtronik/db/notification';
import {
  MAIL_OUTBOX_NO_RESEND_RESOURCE_TYPES,
  MAIL_OUTBOX_PURPOSE_LABELS,
  mailOutboxHintResource,
} from '@taxtronik/mail/outbox';
import { aggregateN8nOutboxTx } from '@taxtronik/n8n-shared/outbox-enqueue';

type Db = Pick<
  PrismaClient,
  | '$transaction'
  | '$queryRaw'
  | 'mailOutbox'
  | 'taxDeadline'
  | 'n8nDelivery'
  | 'n8nOutbox'
  | 'workflowN8nDispatch'
>;
type Scope = { tenantId?: string };

const REASON =
  'Wartete zum Zeitpunkt der wiederhergestellten Sicherung; ob danach gesendet wurde, ist unklar. ' +
  'Kein automatischer Versand.';

export interface HeldDispatches {
  mails: number;
  autoRequests: number;
  n8nDeliveries: number;
  /** Ereignisse ohne Zustellung, auch noch nicht übergebene aus Workflow-Schritten. */
  n8nEvents: number;
}

/**
 * Statuswechsel und Kanzlei-Hinweis in einer Transaktion. Gibt es den Vorgang
 * nicht mehr, lehnt der Notification-Trigger den Verweis ab; dann hängt der
 * Hinweis am Mandanten (wie im Zustelljob).
 */
async function changeWithHint(
  db: Db,
  hint: NotificationUpsertInput,
  clientId: string,
  change: (tx: Prisma.TransactionClient) => Promise<boolean>,
): Promise<boolean> {
  const apply = (input: NotificationUpsertInput) =>
    db.$transaction(async (tx) => {
      if (!(await change(tx))) return false;
      await upsertNotificationTx(tx, input);
      return true;
    });
  try {
    return await apply(hint);
  } catch (error) {
    if (!isDatabaseError(error, 'FOREIGN_KEY_VIOLATION')) throw error;
    return apply({
      ...hint,
      resourceType: 'client',
      resourceId: clientId,
      href: `/staff/clients/${clientId}`,
    });
  }
}

/** Unter RLS sähe die Abfrage nichts und meldete fälschlich „kein Versand“. */
async function assertAllTenantsVisible(db: Db): Promise<void> {
  const rows = await db.$queryRaw<{ restricted: boolean }[]>`
    SELECT row_security_active('public.mail_outbox') AS "restricted"
  `;
  if (rows[0]?.restricted !== false) {
    throw new Error(
      'Wartender Versand nicht prüfbar: Die Ziel-Verbindung unterliegt der Zeilensicherheit (RLS). ' +
        'Erforderlich ist die Migrationsrolle.',
    );
  }
}

async function holdMails(db: Db, scope: Scope, now: Date): Promise<number> {
  const waiting = await db.mailOutbox.findMany({
    where: { ...scope, status: { in: ['QUEUED', 'RETRY_PENDING'] } },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    select: {
      id: true,
      tenantId: true,
      clientId: true,
      purpose: true,
      resourceType: true,
      resourceId: true,
      staffHref: true,
    },
  });
  const labels: Readonly<Record<string, string>> = MAIL_OUTBOX_PURPOSE_LABELS;

  let held = 0;
  for (const row of waiting) {
    // Mitteilungen des Tax-CMS behalten in keinem Endstatus Inhalt oder Code.
    const clearContent = MAIL_OUTBOX_NO_RESEND_RESOURCE_TYPES.has(row.resourceType);
    const hint: NotificationUpsertInput = {
      tenantId: row.tenantId,
      clientId: row.clientId,
      staffId: null,
      kind: 'SYSTEM_MAIL_FAILED',
      title: 'Versandstatus einer Mandanten-E-Mail unklar',
      body:
        `${labels[row.purpose] ?? 'Mandanten-E-Mail'}: Der Auftrag wartete, als die ` +
        'wiederhergestellte Sicherung entstand. Ob die E-Mail danach hinausging, ist unklar. ' +
        'TaxTronik sendet nicht automatisch erneut; bitte Empfang beim Mandanten prüfen.',
      href: row.staffHref,
      ...mailOutboxHintResource(row),
    };
    const changed = await changeWithHint(db, hint, row.clientId, async (tx) => {
      const { count } = await tx.mailOutbox.updateMany({
        where: { id: row.id, status: { in: ['QUEUED', 'RETRY_PENDING'] } },
        data: {
          status: 'UNKNOWN',
          nextAttemptAt: null,
          escalatedAt: now,
          lastError: REASON,
          ...(clearContent ? { payload: {}, secretVarsEnc: null } : {}),
        },
      });
      return count === 1;
    });
    if (changed) held += 1;
  }
  return held;
}

async function holdAutoRequests(db: Db, scope: Scope, now: Date): Promise<number> {
  // Eine beendete Anforderung löst der Worker ohne Versand auf (ORPHANED).
  const where = {
    autoRequestNotificationStatus: { in: ['QUEUED', 'FAILED'] },
    request: { status: { in: ['OPEN', 'IN_PROGRESS'] } },
  } satisfies Prisma.TaxDeadlineWhereInput;
  const waiting = await db.taxDeadline.findMany({
    where: { ...scope, ...where },
    orderBy: { id: 'asc' },
    select: { id: true, tenantId: true, clientId: true, requestId: true },
  });

  let held = 0;
  for (const row of waiting) {
    const hint: NotificationUpsertInput = {
      tenantId: row.tenantId,
      staffId: null,
      kind: 'TAX_DEADLINE_NOTIFICATION_FAILED',
      title: 'Versandstatus einer Auto-Anforderung ist unklar',
      body:
        'Der Hinweis an den Mandanten wartete, als die wiederhergestellte Sicherung entstand. ' +
        'Ob er danach hinausging, ist unklar. TaxTronik sendet nicht automatisch erneut; ' +
        'bitte Empfänger und Versand manuell prüfen.',
      href: `/staff/requests/${row.requestId}`,
      resourceType: 'tax_deadline',
      resourceId: row.id,
    };
    const changed = await changeWithHint(db, hint, row.clientId, async (tx) => {
      const { count } = await tx.taxDeadline.updateMany({
        where: { id: row.id, ...where },
        data: {
          autoRequestNotificationStatus: 'UNKNOWN',
          autoRequestNotificationNextAttemptAt: null,
          autoRequestNotificationEscalatedAt: now,
          autoRequestNotificationLastError: REASON,
        },
      });
      return count === 1;
    });
    if (changed) held += 1;
  }
  return held;
}

/**
 * Zustellungen enden als FAILED; eine Person mit Adminrechten wiederholt oder
 * quittiert sie unter Einstellungen → n8n. Ereignisse ohne Zustellung enden als
 * UNROUTED und lassen sich dort neu zuordnen oder ohne Versand abschließen.
 */
async function holdN8n(
  db: Db,
  scope: Scope,
): Promise<Pick<HeldDispatches, 'n8nDeliveries' | 'n8nEvents'>> {
  const waiting = await db.n8nDelivery.findMany({
    where: { ...scope, status: { in: ['PENDING', 'PROCESSING'] } },
    distinct: ['outboxId'],
    orderBy: { outboxId: 'asc' },
    select: { outboxId: true },
  });
  let n8nDeliveries = 0;
  for (const { outboxId } of waiting) {
    n8nDeliveries += await db.$transaction(async (tx) => {
      const { count } = await tx.n8nDelivery.updateMany({
        where: { outboxId, status: { in: ['PENDING', 'PROCESSING'] } },
        data: { status: 'FAILED', lastError: REASON, leaseToken: null, leaseExpiresAt: null },
      });
      await aggregateN8nOutboxTx(tx, outboxId);
      return count;
    });
  }
  const { count: unplanned } = await db.n8nOutbox.updateMany({
    where: { ...scope, status: 'PENDING', deliveries: { none: {} } },
    data: { status: 'UNROUTED', lastError: REASON },
  });
  return { n8nDeliveries, n8nEvents: unplanned + (await holdWorkflowEvents(db, scope)) };
}

/**
 * Noch nicht übergebene Ereignisse von Workflow-Schritten: als nicht
 * zugeordnetes Ereignis vormerken und den Handoff so verbuchen, wie es der
 * Worker bei UNROUTED tut. Steht das Ereignis schon in der Outbox, bestätigt der
 * Worker den Handoff über denselben Schlüssel ohne zweiten Versand; ein
 * E-Mail-Schritt vor seinem Abschluss löst noch nichts aus.
 */
async function holdWorkflowEvents(db: Db, scope: Scope): Promise<number> {
  const open = await db.workflowN8nDispatch.findMany({
    where: {
      ...scope,
      enqueuedAt: null,
      settledAt: null,
      item: { is: { OR: [{ kind: { not: 'CLIENT_EMAIL' } }, { doneAt: { not: null } }] } },
    },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    select: { id: true, tenantId: true, event: true, payload: true, createdAt: true },
  });
  let held = 0;
  for (const row of open) {
    const dedupeKey = `workflow-dispatch:${row.id}`;
    const changed = await db.$transaction(async (tx) => {
      if (await tx.n8nOutbox.findUnique({ where: { dedupeKey }, select: { id: true } })) {
        return false;
      }
      const outbox = await tx.n8nOutbox.create({
        data: {
          tenantId: row.tenantId,
          event: row.event,
          payload: row.payload as Prisma.InputJsonValue,
          occurredAt: row.createdAt,
          dedupeKey,
          status: 'UNROUTED',
          lastError: REASON,
        },
        select: { id: true },
      });
      await tx.workflowN8nDispatch.update({
        where: { id: row.id },
        data: {
          claimedAt: null,
          nextAttemptAt: null,
          outboxId: outbox.id,
          settledStatus: 'UNROUTED',
          settledAt: new Date(),
          lastError: REASON,
        },
      });
      return true;
    });
    if (changed) held += 1;
  }
  return held;
}

/**
 * Hält den zum Sicherungszeitpunkt wartenden Versand an. Ohne `tenantId` für alle
 * Kanzleien (Restore), sonst nur für diese.
 */
export async function holdWaitingDispatches(db: Db, scope: Scope = {}): Promise<HeldDispatches> {
  await assertAllTenantsVisible(db);
  const now = new Date();
  const mails = await holdMails(db, scope, now);
  const autoRequests = await holdAutoRequests(db, scope, now);
  return { mails, autoRequests, ...(await holdN8n(db, scope)) };
}

/** Meldung für die Ausgabe des Restores. */
export function heldDispatchesReport(held: HeldDispatches): string {
  const parts = [
    held.mails > 0 ? `Mandanten-E-Mails: ${held.mails}` : '',
    held.autoRequests > 0 ? `Mails zu automatischen Anforderungen: ${held.autoRequests}` : '',
    held.n8nDeliveries > 0 ? `n8n-Zustellungen: ${held.n8nDeliveries}` : '',
    held.n8nEvents > 0 ? `n8n-Ereignisse: ${held.n8nEvents}` : '',
  ].filter(Boolean);
  if (parts.length === 0) return '  Zum Sicherungszeitpunkt wartete kein Versand.\n';
  return (
    `  Wartender Versand angehalten (${parts.join(', ')}).\n` +
    '  Ob er nach der Sicherung hinausging, ist unklar; TaxTronik sendet ihn nicht von selbst.\n' +
    '  Nach dem Start prüfen: E-Mails über die Hinweise der Kanzlei, n8n unter Einstellungen → n8n.\n'
  );
}
