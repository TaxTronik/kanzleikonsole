// =============================================================================
// reminders-daily-Worker
//
// Tägliche Sammlung von Reminder-Notifications:
//   - Einspruchsfristen (TaxNotice.appealDeadline): 14 / 7 / 1 Tage davor
//   - Wiedervorlagen (ClientReminder.dueDate): heute fällig + überfällig
//   - Pendelordner (PendingBinder.expectedReturnAt): überfällig
//
// Idempotent über die `notification`-Tabelle: heutige Dedupe-Keys werden je
// Abschnitt einmal als Set geladen; die verbleibenden Einträge legt
// notify(…, { dedupe: 'daily' }) sanitisiert an (ON CONFLICT DO NOTHING gegen
// den Daily-Dedupe-Index, R-11).
//
// P-15: Ein Tenant wird in Abschnitten von höchstens CLIENT_CHUNK_SIZE
// Mandanten verarbeitet, jeder in einer eigenen kurzen Transaktion (Sperren,
// Revalidierung, Zugriffsfilter, Insert). Vorher lief der ganze Tenant in einer
// 15-s-Transaktion mit FOR UPDATE auf alle Quellzeilen und 3–4 Zugriffsabfragen
// je Mandant; ab einigen tausend Mandanten riss das Limit und der Tageslauf
// fiel komplett aus. Der Zugriffsfilter liest Policy, Rollen, Vertraulichkeit
// und Zuständigkeiten jetzt einmal je Abschnitt (filterStaffAccessClientsTx).
// Die Entscheidung je Empfänger bleibt dieselbe.
//
// Empfänger (F-10, ACCESS-NOTIFICATION-RECIPIENT-001): Mandantenbezogene
// Hinweise gehen nur an aktive, aktuell berechtigte Empfänger; bleibt niemand,
// an die aktiven, berechtigten ADMIN/PARTNER. Interne Wiedervorlagen ohne
// Mandant haben keinen Rückfall.
//
// Ein Fehler in einem Tenant hält die folgenden nicht auf; der Lauf scheitert
// danach, damit der Ausfall in Queue-Status und Logs sichtbar bleibt.
//
// Fachregeln: TAX-NOTICE-APPEAL-001, TAX-CONTROL-STATUS-001,
// ACCESS-NOTIFICATION-RECIPIENT-001
// =============================================================================

import { createWorker } from '../worker-factory';
import { JOB_QUEUES } from '@taxtronik/config/job-queues';
import type { NotificationKind } from '@prisma/client';
import { withSystemContext } from '@taxtronik/db';
import { Prisma } from '@taxtronik/db/prisma-client';
import { filterStaffAccessClientsTx, NUR_PERSONAL } from '@taxtronik/db/staff-client-access';
import type { TxClient } from '@taxtronik/db/tenant-context';
import { connection, type ChecksJob } from '../queues';
import { log } from '../logger';
import { prismaOwner } from '../prisma-owner';
import { notify } from '../notify';
import { berlinTodayUtcMidnight, wholeDaysBetween } from '../date-util';
import { readWorkerTenantModules } from '../module-gate';

const DAY_MS = 24 * 60 * 60 * 1000;
/** Mandanten je Abschnittstransaktion (P-15). */
export const CLIENT_CHUNK_SIZE = 200;
/** Abschnittsschlüssel interner Wiedervorlagen ohne Mandant. */
const INTERNAL_CHUNK_KEY = '';
const APPEAL_REMINDER_DAYS = [1, 7, 14] as const;
const CLOSED_APPEAL_NOTICE_STATUSES = [
  'EINSPRUCH',
  'ABGEHOLFEN',
  'TEILABHILFE',
  'TEILEINSPRUCHSENTSCHEIDUNG',
  'ZURUECKGEWIESEN',
  'KLAGE',
  'BESTANDSKRAEFTIG',
] as const;

interface DailyNotification {
  staffId: string | null;
  kind: NotificationKind;
  resourceType: string;
  resourceId: string;
  title: string;
  body: string;
  href: string;
  /** Nur fuer den unmittelbar vor Persistenz ausgefuehrten Empfaenger-Check. */
  clientId?: string | null;
  /**
   * Gesetzliche Frist: Empfaenger und Fristqualifikation im Insert-Tx erneut
   * aus dem aktuellen TaxNotice-/Mandantenzugriffsstand bestimmen.
   */
  recipientPolicy?: 'TAX_NOTICE_DEADLINE' | 'CLIENT_REMINDER_DUE' | 'PENDING_BINDER_OVERDUE';
  deadlineAt?: Date;
}

function dailyNotificationKey(notification: {
  staffId: string | null;
  kind: NotificationKind;
  resourceId: string | null;
}): string {
  return JSON.stringify([notification.staffId, notification.kind, notification.resourceId]);
}

async function lockDailyNotificationSourcesTx(
  tx: TxClient,
  tenantId: string,
  groups: DailyNotification[][],
): Promise<void> {
  const sourceIds = (policy: NonNullable<DailyNotification['recipientPolicy']>) =>
    [
      ...new Set(
        groups
          .flat()
          .filter((candidate) => candidate.recipientPolicy === policy)
          .map((candidate) => candidate.resourceId),
      ),
    ].sort();

  const noticeIds = sourceIds('TAX_NOTICE_DEADLINE');
  const reminderIds = sourceIds('CLIENT_REMINDER_DUE');
  const binderIds = sourceIds('PENDING_BINDER_OVERDUE');

  // TAX-NOTICE-APPEAL-001 / TAX-CONTROL-STATUS-001: feste Tabellenfolge und
  // UUID-Sortierung verhindern zyklische Locks bei überlappenden Worker-Läufen.
  // Erst unter den gehaltenen Zeilenlocks werden Status, Frist und Empfänger
  // erneut gelesen; der Notification-Insert folgt in derselben Transaktion.
  if (noticeIds.length > 0) {
    await tx.$queryRaw(
      Prisma.sql`
        SELECT "id"
          FROM public."tax_notice"
         WHERE "tenant_id" = ${tenantId}::uuid
           AND "id" IN (${Prisma.join(noticeIds.map((id) => Prisma.sql`${id}::uuid`))})
         ORDER BY "id"
         FOR UPDATE
      `,
    );
  }
  if (reminderIds.length > 0) {
    await tx.$queryRaw(
      Prisma.sql`
        SELECT "id"
          FROM public."client_reminder"
         WHERE "tenant_id" = ${tenantId}::uuid
           AND "id" IN (${Prisma.join(reminderIds.map((id) => Prisma.sql`${id}::uuid`))})
         ORDER BY "id"
         FOR UPDATE
      `,
    );
  }
  if (binderIds.length > 0) {
    await tx.$queryRaw(
      Prisma.sql`
        SELECT "id"
          FROM public."pending_binder"
         WHERE "tenant_id" = ${tenantId}::uuid
           AND "id" IN (${Prisma.join(binderIds.map((id) => Prisma.sql`${id}::uuid`))})
         ORDER BY "id"
         FOR UPDATE
      `,
    );
  }
}

async function createDailyNotifications(
  tenantId: string,
  now: Date,
  groups: DailyNotification[][],
): Promise<number[]> {
  const candidatesBeforeAccessCheck = groups.flat();
  if (candidatesBeforeAccessCheck.length === 0) return groups.map(() => 0);

  // Der Daily-Dedupe-Index bucketisiert created_at in UTC-Tage. Mit exakt
  // demselben Fenster eliminiert die Vorab-Abfrage bekannte Keys als Set;
  // das Überspringen von Index-Konflikten in notify() bleibt der Race-Backstop.
  const createdAtGte = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()),
  );
  const createdAtLt = new Date(createdAtGte.getTime() + DAY_MS);

  // S-01: Sperren, Revalidierung, Zugriffsfilter und Insert über die App-Rolle
  // im SYSTEM-Kontext des Tenants (RLS).
  return withSystemContext(tenantId, async (tx) => {
    await lockDailyNotificationSourcesTx(tx, tenantId, groups);
    const noticeResolvedGroups = await resolveTaxNoticeDeadlineRecipientsTx(tx, tenantId, groups);
    const reminderResolvedGroups = await resolveCurrentReminderRecipientsTx(
      tx,
      tenantId,
      noticeResolvedGroups,
    );
    const resolvedGroups = await filterCurrentBinderCandidatesTx(
      tx,
      tenantId,
      reminderResolvedGroups,
    );
    const filteredGroups = await filterCurrentRecipientsTx(tx, tenantId, resolvedGroups);
    const candidates = filteredGroups.flat();
    if (candidates.length === 0) return groups.map(() => 0);

    const existing = await tx.notification.findMany({
      where: {
        tenantId,
        createdAt: { gte: createdAtGte, lt: createdAtLt },
        kind: { in: Array.from(new Set(candidates.map((candidate) => candidate.kind))) },
        // Der Dedupe-Schlüssel enthält die Ressource: nur die dieses Abschnitts lesen.
        resourceId: {
          in: Array.from(new Set(candidates.map((candidate) => candidate.resourceId))),
        },
      },
      select: { staffId: true, kind: true, resourceId: true },
    });
    const seen = new Set(existing.map(dailyNotificationKey));
    const insertedCounts: number[] = [];

    for (const group of filteredGroups) {
      const pending = group.filter((candidate) => {
        const key = dailyNotificationKey(candidate);
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      });
      if (pending.length === 0) {
        insertedCounts.push(0);
        continue;
      }

      // R-11: Tages-Dedupe — jede Erinnerung wird angelegt (Sanitizer in notify),
      // der Tages-Dedupe-Index bleibt Race-Backstop.
      const result = await notify(
        tx,
        pending.map((candidate) => ({
          tenantId,
          clientId: candidate.clientId ?? null,
          staffId: candidate.staffId,
          kind: candidate.kind,
          title: candidate.title,
          body: candidate.body,
          href: candidate.href,
          resourceType: candidate.resourceType,
          resourceId: candidate.resourceId,
        })),
        { dedupe: 'daily' },
      );
      insertedCounts.push(result.created);
    }

    return insertedCounts;
  });
}

/**
 * P-15: verteilt die Kandidaten eines Tenants auf Abschnitte von höchstens
 * CLIENT_CHUNK_SIZE Mandanten (interne Wiedervorlagen bilden einen eigenen
 * Schlüssel) und schreibt jeden Abschnitt in einer eigenen Transaktion. Eine
 * Ressource gehört genau einem Mandanten, die Dedupe-Schlüssel der Abschnitte
 * überschneiden sich daher nicht. Die Reihenfolge ist stabil (sortierte
 * Mandanten-IDs), sodass überlappende Läufe in derselben Folge sperren.
 */
export function chunkDailyNotificationsByClient(
  groups: DailyNotification[][],
  chunkSize: number = CLIENT_CHUNK_SIZE,
): DailyNotification[][][] {
  const keyOf = (candidate: DailyNotification) => candidate.clientId ?? INTERNAL_CHUNK_KEY;
  const keys = [...new Set(groups.flat().map(keyOf))].sort();
  const chunks: DailyNotification[][][] = [];
  for (let offset = 0; offset < keys.length; offset += chunkSize) {
    const chunkKeys = new Set(keys.slice(offset, offset + chunkSize));
    chunks.push(
      groups.map((group) => group.filter((candidate) => chunkKeys.has(keyOf(candidate)))),
    );
  }
  return chunks;
}

async function createDailyNotificationsInChunks(
  tenantId: string,
  now: Date,
  groups: DailyNotification[][],
): Promise<number[]> {
  const totals = groups.map(() => 0);
  for (const chunk of chunkDailyNotificationsByClient(groups)) {
    const counts = await createDailyNotifications(tenantId, now, chunk);
    counts.forEach((count, index) => {
      totals[index] = (totals[index] ?? 0) + count;
    });
  }
  return totals;
}

/**
 * TAX-CONTROL-STATUS-001: Abschluss, Faelligkeit und Zuweisung einer
 * Wiedervorlage koennen sich nach dem Kandidaten-Read aendern. Der Insert-Tx liest
 * deshalb den aktuellen Quellvorgang und ersetzt veraltete Empfaenger durch
 * die jetzige Zuweisung. Nicht mehr offene oder verschobene Eintraege fallen
 * fail-closed heraus.
 */
async function resolveCurrentReminderRecipientsTx(
  tx: TxClient,
  tenantId: string,
  groups: DailyNotification[][],
): Promise<DailyNotification[][]> {
  const candidates = groups
    .flat()
    .filter((candidate) => candidate.recipientPolicy === 'CLIENT_REMINDER_DUE');
  if (candidates.length === 0) return groups;

  const deadlineTimestamps = [
    ...new Set(
      candidates
        .map((candidate) => candidate.deadlineAt?.getTime())
        .filter((value): value is number => value !== undefined),
    ),
  ];
  const currentReminders = await tx.clientReminder.findMany({
    where: {
      id: { in: [...new Set(candidates.map((candidate) => candidate.resourceId))] },
      tenantId,
      doneAt: null,
      archivedAt: null,
      dueDate: { in: deadlineTimestamps.map((timestamp) => new Date(timestamp)) },
      OR: [{ clientId: null }, { client: { mandateEndedAt: null } }],
    },
    select: {
      id: true,
      clientId: true,
      dueDate: true,
      createdByStaff: true,
      assignees: { select: { staffId: true } },
    },
  });
  const currentById = new Map(currentReminders.map((reminder) => [reminder.id, reminder]));

  return groups.map((group) =>
    group.flatMap((candidate) => {
      if (candidate.recipientPolicy !== 'CLIENT_REMINDER_DUE') return [candidate];
      const current = currentById.get(candidate.resourceId);
      if (
        !current ||
        current.clientId !== (candidate.clientId ?? null) ||
        !candidate.deadlineAt ||
        current.dueDate.getTime() !== candidate.deadlineAt.getTime()
      ) {
        return [];
      }
      const recipients = [
        ...new Set(
          current.assignees.length > 0
            ? current.assignees.map((assignee) => assignee.staffId)
            : [current.createdByStaff],
        ),
      ];
      return recipients.map((staffId) => ({ ...candidate, staffId }));
    }),
  );
}

/**
 * TAX-CONTROL-STATUS-001: Auch der Pendelordner muss unmittelbar vor dem
 * Insert noch beim Mandanten, ueberfaellig und im Status WITH_CLIENT sein.
 * Der aktuelle Ersteller wird danach durch die gemeinsame Zugriffskontrolle
 * auf Aktivitaet und Mandantenzugriff geprueft.
 */
async function filterCurrentBinderCandidatesTx(
  tx: TxClient,
  tenantId: string,
  groups: DailyNotification[][],
): Promise<DailyNotification[][]> {
  const candidates = groups
    .flat()
    .filter((candidate) => candidate.recipientPolicy === 'PENDING_BINDER_OVERDUE');
  if (candidates.length === 0) return groups;

  const deadlineTimestamps = [
    ...new Set(
      candidates
        .map((candidate) => candidate.deadlineAt?.getTime())
        .filter((value): value is number => value !== undefined),
    ),
  ];
  const currentBinders = await tx.pendingBinder.findMany({
    where: {
      id: { in: [...new Set(candidates.map((candidate) => candidate.resourceId))] },
      tenantId,
      client: { mandateEndedAt: null },
      status: 'WITH_CLIENT',
      expectedReturnAt: { in: deadlineTimestamps.map((timestamp) => new Date(timestamp)) },
    },
    select: {
      id: true,
      clientId: true,
      createdByStaff: true,
      expectedReturnAt: true,
    },
  });
  const currentById = new Map(currentBinders.map((binder) => [binder.id, binder]));

  return groups.map((group) =>
    group.flatMap((candidate) => {
      if (candidate.recipientPolicy !== 'PENDING_BINDER_OVERDUE') return [candidate];
      const current = currentById.get(candidate.resourceId);
      if (
        !current ||
        !candidate.clientId ||
        current.clientId !== candidate.clientId ||
        !candidate.deadlineAt ||
        !current.expectedReturnAt ||
        current.expectedReturnAt.getTime() !== candidate.deadlineAt.getTime()
      ) {
        return [];
      }
      return [{ ...candidate, staffId: current.createdByStaff }];
    }),
  );
}

/**
 * TAX-NOTICE-APPEAL-001 / TAX-CONTROL-STATUS-001:
 *
 * Ein TaxNotice-Reminder darf weder eine globale Notification (`staffId =
 * null`) erzeugen noch einen veralteten Empfaenger verwenden. Der aktuelle
 * Frist- und Zugriffsstand wird deshalb in derselben Tenant-Transaktion wie
 * der Insert erneut gelesen. Prioritaet: weiterhin berechtigter dokumentierter
 * Pruefer, aktive Hauptbearbeiter, aktive ADMIN/PARTNER. Gibt es kein aktuelles
 * Ziel, wird fail-closed keine Notification angelegt.
 */
async function resolveTaxNoticeDeadlineRecipientsTx(
  tx: TxClient,
  tenantId: string,
  groups: DailyNotification[][],
): Promise<DailyNotification[][]> {
  const candidates = groups
    .flat()
    .filter((candidate) => candidate.recipientPolicy === 'TAX_NOTICE_DEADLINE');
  if (candidates.length === 0) return groups;

  const noticeIds = [...new Set(candidates.map((candidate) => candidate.resourceId))];
  const deadlineTimestamps = [
    ...new Set(
      candidates
        .map((candidate) => candidate.deadlineAt?.getTime())
        .filter((value): value is number => value !== undefined),
    ),
  ];
  if (deadlineTimestamps.length === 0) {
    return groups.map((group) =>
      group.filter((candidate) => candidate.recipientPolicy !== 'TAX_NOTICE_DEADLINE'),
    );
  }

  const currentNotices = await tx.taxNotice.findMany({
    where: {
      id: { in: noticeIds },
      tenantId,
      client: { mandateEndedAt: null },
      appealDeadline: { in: deadlineTimestamps.map((timestamp) => new Date(timestamp)) },
      appealFiledAt: null,
      deadlineCalculationStatus: 'CALCULATED',
      manualReviewRequired: false,
      status: { notIn: [...CLOSED_APPEAL_NOTICE_STATUSES] },
    },
    select: {
      id: true,
      clientId: true,
      reviewedBy: true,
      appealDeadline: true,
      deadlineCalculationStatus: true,
      manualReviewRequired: true,
    },
  });
  const currentById = new Map(currentNotices.map((notice) => [notice.id, notice]));

  const validCurrent = candidates.flatMap((candidate) => {
    const current = currentById.get(candidate.resourceId);
    if (
      !current ||
      !candidate.clientId ||
      current.clientId !== candidate.clientId ||
      !candidate.deadlineAt ||
      !current.appealDeadline ||
      current.appealDeadline.getTime() !== candidate.deadlineAt.getTime() ||
      current.deadlineCalculationStatus !== 'CALCULATED' ||
      current.manualReviewRequired
    ) {
      return [];
    }
    return [{ candidate, current }];
  });

  const preferredByClient = new Map<string, Set<string>>();
  for (const { current } of validCurrent) {
    if (!current.reviewedBy) continue;
    const ids = preferredByClient.get(current.clientId) ?? new Set<string>();
    ids.add(current.reviewedBy);
    preferredByClient.set(current.clientId, ids);
  }
  const allowedPreferredByClient = await filterStaffAccessClientsTx(
    tx,
    tenantId,
    new Map([...preferredByClient].map(([clientId, staffIds]) => [clientId, [...staffIds]])),
  );

  const fallbackClientIds = [
    ...new Set(
      validCurrent
        .filter(
          ({ current }) =>
            !current.reviewedBy ||
            !(allowedPreferredByClient.get(current.clientId)?.has(current.reviewedBy) ?? false),
        )
        .map(({ current }) => current.clientId),
    ),
  ];

  const hauptbearbeiterByClient = new Map<string, string[]>();
  if (fallbackClientIds.length > 0) {
    const responsibilities = await tx.clientResponsibility.findMany({
      where: {
        tenantId,
        clientId: { in: fallbackClientIds },
        role: 'HAUPTBEARBEITER',
        staff: { tenantId, active: true },
      },
      select: { clientId: true, staffId: true },
    });
    for (const responsibility of responsibilities) {
      const ids = hauptbearbeiterByClient.get(responsibility.clientId) ?? [];
      ids.push(responsibility.staffId);
      hauptbearbeiterByClient.set(responsibility.clientId, ids);
    }
    const candidatesByClient = new Map(
      fallbackClientIds.map((clientId) => [
        clientId,
        [...new Set(hauptbearbeiterByClient.get(clientId) ?? [])],
      ]),
    );
    const allowedByClient = await filterStaffAccessClientsTx(tx, tenantId, candidatesByClient);
    for (const [clientId, ids] of candidatesByClient) {
      const allowed = allowedByClient.get(clientId);
      hauptbearbeiterByClient.set(
        clientId,
        ids.filter((staffId) => allowed?.has(staffId) ?? false),
      );
    }
  }

  const adminFallbackClientIds = fallbackClientIds.filter(
    (clientId) => (hauptbearbeiterByClient.get(clientId)?.length ?? 0) === 0,
  );
  const adminsByClient = new Map<string, string[]>();
  if (adminFallbackClientIds.length > 0) {
    const activeAdminPartners = await tx.staffUser.findMany({
      where: {
        tenantId,
        active: true,
        roles: { some: { role: { in: ['ADMIN', 'PARTNER'] } } },
      },
      select: { id: true },
    });
    const adminPartnerIds = [...new Set(activeAdminPartners.map((staff) => staff.id))];
    const allowedByClient = await filterStaffAccessClientsTx(
      tx,
      tenantId,
      new Map(adminFallbackClientIds.map((clientId) => [clientId, adminPartnerIds])),
    );
    for (const clientId of adminFallbackClientIds) {
      const allowed = allowedByClient.get(clientId);
      adminsByClient.set(
        clientId,
        adminPartnerIds.filter((staffId) => allowed?.has(staffId) ?? false),
      );
    }
  }

  return groups.map((group) =>
    group.flatMap((candidate) => {
      if (candidate.recipientPolicy !== 'TAX_NOTICE_DEADLINE') return [candidate];
      const current = currentById.get(candidate.resourceId);
      if (
        !current ||
        !candidate.clientId ||
        current.clientId !== candidate.clientId ||
        !candidate.deadlineAt ||
        !current.appealDeadline ||
        current.appealDeadline.getTime() !== candidate.deadlineAt.getTime() ||
        current.deadlineCalculationStatus !== 'CALCULATED' ||
        current.manualReviewRequired
      ) {
        return [];
      }

      const preferredAllowed =
        current.reviewedBy &&
        (allowedPreferredByClient.get(current.clientId)?.has(current.reviewedBy) ?? false);
      const hauptbearbeiter = hauptbearbeiterByClient.get(current.clientId) ?? [];
      const recipients = preferredAllowed
        ? [current.reviewedBy!]
        : hauptbearbeiter.length > 0
          ? hauptbearbeiter
          : (adminsByClient.get(current.clientId) ?? []);
      return recipients.map((staffId) => ({ ...candidate, staffId }));
    }),
  );
}

/**
 * Eine Zuweisung kann aus einer frueheren OPEN-Phase stammen. Fuer jeden
 * mandantenbezogenen Kandidaten wird deshalb innerhalb derselben Tenant-Tx
 * wie der Notification-Insert die aktuelle Policy erneut ausgewertet. Bei
 * internen Wiedervorlagen ohne Mandant wird wenigstens die aktive
 * Tenant-Zugehoerigkeit des aktuellen Empfaengers verlangt.
 *
 * F-10: Faellt bei einer mandantenbezogenen Wiedervorlage oder einem
 * Pendelordner jeder Empfaenger heraus, treten die aktiven, berechtigten
 * ADMIN/PARTNER an seine Stelle.
 */
async function filterCurrentRecipientsTx(
  tx: TxClient,
  tenantId: string,
  groups: DailyNotification[][],
): Promise<DailyNotification[][]> {
  const candidatesByClient = new Map<string, Set<string>>();
  const internalStaffIds = new Set<string>();
  for (const candidate of groups.flat()) {
    if (!candidate.staffId) continue;
    if (candidate.clientId === null) {
      internalStaffIds.add(candidate.staffId);
      continue;
    }
    if (!candidate.clientId) continue;
    const ids = candidatesByClient.get(candidate.clientId) ?? new Set<string>();
    ids.add(candidate.staffId);
    candidatesByClient.set(candidate.clientId, ids);
  }

  const allowedByClient = await filterStaffAccessClientsTx(
    tx,
    tenantId,
    new Map([...candidatesByClient].map(([clientId, staffIds]) => [clientId, [...staffIds]])),
  );
  const activeInternalStaff = new Set(
    internalStaffIds.size === 0
      ? []
      : // Interne Aufgaben: nie an Prüferkonten (NUR_PERSONAL, F6).
        (
          await tx.staffUser.findMany({
            where: { id: { in: [...internalStaffIds] }, tenantId, active: true, ...NUR_PERSONAL },
            select: { id: true },
          })
        ).map((staff) => staff.id),
  );

  const isCurrentRecipient = (candidate: DailyNotification): boolean =>
    candidate.clientId === undefined ||
    (candidate.staffId !== null &&
      (candidate.clientId === null
        ? activeInternalStaff.has(candidate.staffId)
        : (allowedByClient.get(candidate.clientId)?.has(candidate.staffId) ?? false)));

  // F-10 (ACCESS-NOTIFICATION-RECIPIENT-001): Bleibt bei einer mandantenbezogenen
  // Wiedervorlage oder einem Pendelordner kein aktiver, berechtigter Empfänger,
  // geht der Hinweis an die aktiven, berechtigten ADMIN/PARTNER (wie bei der
  // Einspruchsfrist und in notification-recipients.ts). Interne Wiedervorlagen
  // ohne Mandant haben keinen solchen Rückfall.
  const sourceKey = (candidate: DailyNotification) =>
    JSON.stringify([candidate.kind, candidate.resourceId]);
  const reached = new Set<string>();
  const orphanedClientBySource = new Map<string, string>();
  for (const candidate of groups.flat()) {
    if (
      candidate.recipientPolicy !== 'CLIENT_REMINDER_DUE' &&
      candidate.recipientPolicy !== 'PENDING_BINDER_OVERDUE'
    ) {
      continue;
    }
    const { clientId } = candidate;
    if (!clientId) continue;
    const key = sourceKey(candidate);
    if (isCurrentRecipient(candidate)) reached.add(key);
    else orphanedClientBySource.set(key, clientId);
  }
  for (const key of reached) orphanedClientBySource.delete(key);

  const fallbackByClient = new Map<string, string[]>();
  if (orphanedClientBySource.size > 0) {
    const activeAdminPartners = await tx.staffUser.findMany({
      where: {
        tenantId,
        active: true,
        roles: { some: { role: { in: ['ADMIN', 'PARTNER'] } } },
      },
      select: { id: true },
    });
    const adminPartnerIds = [...new Set(activeAdminPartners.map((staff) => staff.id))];
    if (adminPartnerIds.length > 0) {
      const orphanedClientIds = [...new Set(orphanedClientBySource.values())];
      const allowedAdminsByClient = await filterStaffAccessClientsTx(
        tx,
        tenantId,
        new Map(orphanedClientIds.map((clientId) => [clientId, adminPartnerIds])),
      );
      for (const clientId of orphanedClientIds) {
        const allowed = allowedAdminsByClient.get(clientId);
        fallbackByClient.set(
          clientId,
          adminPartnerIds.filter((staffId) => allowed?.has(staffId) ?? false),
        );
      }
    }
  }

  // Je Quelle genau einmal ersetzen, auch bei mehreren verworfenen Empfängern.
  const replaced = new Set<string>();
  return groups.map((group) =>
    group.flatMap((candidate) => {
      if (isCurrentRecipient(candidate)) return [candidate];
      const key = sourceKey(candidate);
      const clientId = orphanedClientBySource.get(key);
      if (clientId === undefined || replaced.has(key)) return [];
      replaced.add(key);
      return (fallbackByClient.get(clientId) ?? []).map((staffId) => ({ ...candidate, staffId }));
    }),
  );
}

/** Kandidaten eines Tenants lesen und abschnittsweise schreiben; Zähler je Art. */
async function runTenantReminders(
  tenantId: string,
  now: Date,
  today: Date,
  appealDates: Date[],
): Promise<number[]> {
  const modules = await readWorkerTenantModules(tenantId);
  // S-01: Kandidaten über die App-Rolle im SYSTEM-Kontext des Tenants (RLS);
  // eine Transaktion, die drei Abfragen laufen darin nacheinander.
  const loadCandidates = (tx: TxClient) =>
    Promise.all([
      // Exakt die drei relevanten @db.Date-Tage statt aller künftigen
      // Bescheide zu laden und anschließend im Worker zu filtern.
      modules.taxNotices
        ? tx.taxNotice.findMany({
            where: {
              tenantId,
              client: { mandateEndedAt: null },
              appealDeadline: { in: appealDates },
              appealFiledAt: null,
              deadlineCalculationStatus: 'CALCULATED',
              manualReviewRequired: false,
              status: { notIn: [...CLOSED_APPEAL_NOTICE_STATUSES] },
            },
            select: {
              id: true,
              kind: true,
              period: true,
              appealDeadline: true,
              client: { select: { id: true, name: true } },
              reviewedBy: true,
              deadlineCalculationStatus: true,
              manualReviewRequired: true,
            },
          })
        : Promise.resolve([]),
      modules.reminders
        ? tx.clientReminder.findMany({
            where: {
              tenantId,
              // Interne Aufgaben haben keinen Mandanten — der Mandats-Filter
              // darf sie nicht mit aussortieren.
              OR: [{ clientId: null }, { client: { mandateEndedAt: null } }],
              doneAt: null,
              archivedAt: null,
              dueDate: { lte: today },
            },
            select: {
              id: true,
              dueDate: true,
              subject: true,
              assignees: { select: { staffId: true } },
              createdByStaff: true,
              client: { select: { id: true, name: true } },
            },
          })
        : Promise.resolve([]),
      modules.binders
        ? tx.pendingBinder.findMany({
            where: {
              tenantId,
              client: { mandateEndedAt: null },
              status: 'WITH_CLIENT',
              expectedReturnAt: { not: null, lt: today },
            },
            select: {
              id: true,
              label: true,
              expectedReturnAt: true,
              createdByStaff: true,
              client: { select: { id: true, name: true } },
            },
          })
        : Promise.resolve([]),
    ]);
  const noCandidates: Awaited<ReturnType<typeof loadCandidates>> = [[], [], []];
  // Ohne aktives Teilmodul keine Transaktion (wie zuvor keine Abfrage).
  const [notices, reminders, binders] =
    modules.taxNotices || modules.reminders || modules.binders
      ? await withSystemContext(tenantId, loadCandidates)
      : noCandidates;

  const appealNotifications: DailyNotification[] = [];
  for (const n of notices) {
    if (
      !n.appealDeadline ||
      n.deadlineCalculationStatus !== 'CALCULATED' ||
      n.manualReviewRequired
    ) {
      continue;
    }
    const days = wholeDaysBetween(today, n.appealDeadline);
    // Defense in depth für Mock-/Altwerte; die Query ist bereits exakt.
    if (days !== 1 && days !== 7 && days !== 14) continue;
    const labelDays = days === 1 ? 'morgen' : `in ${days} Tagen`;
    appealNotifications.push({
      staffId: n.reviewedBy,
      kind: 'TAX_NOTICE_APPEAL_REMINDER',
      resourceType: 'tax_notice',
      resourceId: n.id,
      title: `Einspruchsfrist ${labelDays}: ${n.client.name}`,
      body: `${n.kind} ${n.period} — Frist ${n.appealDeadline.toISOString().slice(0, 10)}`,
      href: `/staff/clients/${n.client.id}/notices`,
      clientId: n.client.id,
      recipientPolicy: 'TAX_NOTICE_DEADLINE',
      deadlineAt: n.appealDeadline,
    });
  }

  // Bei mehreren Zustaendigen bekommt JEDE Person die Faelligkeit — die
  // Aufgabe bleibt dieselbe, aber erinnert werden muessen alle. Ohne
  // Zuweisung erinnert sich die anlegende Person selbst.
  const reminderNotifications: DailyNotification[] = reminders.flatMap((reminder) => {
    const empfaenger =
      reminder.assignees.length > 0
        ? reminder.assignees.map((a) => a.staffId)
        : [reminder.createdByStaff];
    const wo = reminder.client ? `Mandant ${reminder.client.name}` : 'Intern';
    return empfaenger.map((staffId) => ({
      staffId,
      kind: 'CLIENT_REMINDER_DUE' as const,
      resourceType: 'client_reminder',
      resourceId: reminder.id,
      title: `Wiedervorlage fällig: ${reminder.subject}`,
      body: `${wo} · ${reminder.dueDate.toISOString().slice(0, 10)}`,
      href: reminder.client ? `/staff/clients/${reminder.client.id}` : '/staff/reminders',
      clientId: reminder.client?.id ?? null,
      recipientPolicy: 'CLIENT_REMINDER_DUE' as const,
      deadlineAt: reminder.dueDate,
    }));
  });

  const binderNotifications: DailyNotification[] = [];
  for (const binder of binders) {
    if (!binder.expectedReturnAt) continue;
    const days = wholeDaysBetween(binder.expectedReturnAt, today);
    binderNotifications.push({
      staffId: binder.createdByStaff,
      kind: 'PENDING_BINDER_OVERDUE',
      resourceType: 'pending_binder',
      resourceId: binder.id,
      title: `Pendelordner überfällig: ${binder.label}`,
      body: `Mandant ${binder.client.name} — seit ${days} Tag${days === 1 ? '' : 'en'} ausstehend`,
      href: `/staff/clients/${binder.client.id}`,
      clientId: binder.client.id,
      recipientPolicy: 'PENDING_BINDER_OVERDUE',
      deadlineAt: binder.expectedReturnAt,
    });
  }

  return createDailyNotificationsInChunks(tenantId, now, [
    appealNotifications,
    reminderNotifications,
    binderNotifications,
  ]);
}

export const remindersDailyWorker = createWorker<ChecksJob>(
  JOB_QUEUES.remindersDaily.name,
  async (job) => {
    // S-01: Die mandantenübergreifende Tenant-Liste (nur IDs) liest der Owner-Client.
    const tenantIds = job.data.tenantId
      ? [job.data.tenantId]
      : (await prismaOwner.tenant.findMany({ select: { id: true } })).map((t) => t.id);

    const now = new Date();
    const today = berlinTodayUtcMidnight(now);
    const appealDates = APPEAL_REMINDER_DAYS.map(
      (days) => new Date(today.getTime() + days * DAY_MS),
    );
    const counts = { appeal: 0, reminders: 0, binders: 0 };

    const failures: Array<{ tenantId: string; message: string }> = [];

    for (const tenantId of tenantIds) {
      try {
        const [appeal, reminderCount, binderCount] = await runTenantReminders(
          tenantId,
          now,
          today,
          appealDates,
        );
        counts.appeal += appeal ?? 0;
        counts.reminders += reminderCount ?? 0;
        counts.binders += binderCount ?? 0;
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        failures.push({ tenantId, message });
        log.error({ tenantId, err: message }, 'reminders-daily: Tenant fehlgeschlagen');
      }
    }

    log.info(counts, 'reminders-daily: done');
    // Alle Tenants sind bearbeitet. Ein Ausfall darf den Lauf nicht als
    // erfolgreich abschließen (wie gwg-expiry-check).
    if (failures.length > 0) {
      throw new Error(
        `reminders-daily: ${failures.length} von ${tenantIds.length} Tenants fehlgeschlagen (${failures
          .map(({ tenantId, message }) => `${tenantId}: ${message}`)
          .join('; ')})`,
      );
    }
    return counts;
  },
  { connection, concurrency: 1 },
);
