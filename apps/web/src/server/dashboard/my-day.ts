import type { Prisma } from '@prisma/client';
import type { TxClient } from '@taxtronik/db';
import {
  stepCompletable,
  WORKFLOW_STEP_STATE_SELECT,
  workflowStepState,
} from '@/lib/workflow-step-state';
import {
  withClientAccess,
  optionalClientAccessFilter,
  type ClientAccessWhere,
} from '@/server/auth/client-access-filter';

const DEFAULT_MY_DAY_LIMIT = 20;

export type MyDayEntry =
  | {
      kind: 'workflow';
      id: string;
      title: string;
      href: string;
      context: string;
      dueAt: Date | null;
      sortAt: Date | null;
      /** Direkt abhakbar: manuelle Aufgabe oder bereits ausgeführter Schritt. */
      completable: boolean;
    }
  | {
      kind: 'reminder';
      id: string;
      title: string;
      href: string;
      context: string;
      dueAt: Date;
      sortAt: Date;
    }
  | {
      kind: 'appointment';
      id: string;
      title: string;
      href: string;
      context: string;
      startsAt: Date;
      endsAt: Date;
      sortAt: Date;
    }
  | {
      kind: 'phone-note';
      id: string;
      title: string;
      href: string;
      context: string;
      receivedAt: Date;
      sortAt: Date;
    };

export interface MyDaySources {
  workflows: boolean;
  reminders: boolean;
  appointments: boolean;
  phoneNotes: boolean;
}

const ALL_MY_DAY_SOURCES: MyDaySources = {
  workflows: true,
  reminders: true,
  appointments: true,
  phoneNotes: true,
};

/**
 * Begrenzt die Kandidaten je Quelle, bevor die jeweilige Ansicht priorisiert.
 * Enthält nur Objekte, für die der aktuelle Mitarbeiter tatsächlich zuständig ist.
 */
export async function loadMyDayCandidates(
  tx: TxClient,
  staffId: string,
  clientAccess?: ClientAccessWhere,
  now = new Date(),
  sources: MyDaySources = ALL_MY_DAY_SOURCES,
  limit = DEFAULT_MY_DAY_LIMIT,
): Promise<MyDayEntry[]> {
  const queryLimit = Math.max(1, Math.min(200, Math.trunc(limit)));
  // clientId nullable (Wiedervorlagen, Termine, Telefonzettel): Einträge ohne
  // Mandantenbezug bleiben sichtbar.
  const nullableClientVisibility = optionalClientAccessFilter(clientAccess);

  // Zugewiesen oder selbst angelegt ohne Zuweisung: zwei Abfragen, die sich nicht überschneiden.
  // Als ODER in einer Abfrage prüft PostgreSQL jede offene Wiedervorlage der Kanzlei.
  const openReminders = (mine: Prisma.ClientReminderWhereInput) =>
    tx.clientReminder.findMany({
      where: { doneAt: null, ...nullableClientVisibility, ...mine },
      orderBy: [{ dueDate: 'asc' }, { createdAt: 'asc' }],
      take: queryLimit,
      select: {
        id: true,
        subject: true,
        dueDate: true,
        createdAt: true,
        client: { select: { name: true } },
      },
    });

  const [workflowItems, reminders, appointments, phoneNotes] = await Promise.all([
    sources.workflows
      ? tx.workflowItem.findMany({
          where: {
            assigneeStaffId: staffId,
            doneAt: null,
            instance: withClientAccess({ status: 'ACTIVE' as const }, clientAccess),
          },
          orderBy: [{ dueDate: { sort: 'asc', nulls: 'last' } }, { createdAt: 'asc' }],
          take: queryLimit,
          select: {
            ...WORKFLOW_STEP_STATE_SELECT,
            id: true,
            title: true,
            dueDate: true,
            instance: {
              select: { clientId: true, name: true, client: { select: { name: true } } },
            },
          },
        })
      : Promise.resolve([]),
    sources.reminders
      ? Promise.all([
          openReminders({ assignees: { some: { staffId } } }),
          openReminders({ assignees: { none: {} }, createdByStaff: staffId }),
        ]).then((parts) =>
          parts
            .flat()
            .sort(
              (a, b) =>
                a.dueDate.getTime() - b.dueDate.getTime() ||
                a.createdAt.getTime() - b.createdAt.getTime(),
            )
            .slice(0, queryLimit),
        )
      : Promise.resolve([]),
    sources.appointments
      ? tx.appointment.findMany({
          where: {
            ownerStaffId: staffId,
            status: { not: 'CANCELLED' },
            endsAt: { gte: now },
            ...nullableClientVisibility,
          },
          orderBy: { startsAt: 'asc' },
          take: queryLimit,
          select: {
            id: true,
            title: true,
            startsAt: true,
            endsAt: true,
            location: true,
            client: { select: { name: true } },
          },
        })
      : Promise.resolve([]),
    sources.phoneNotes
      ? tx.phoneNote.findMany({
          where: {
            forwardToStaff: staffId,
            doneAt: null,
            ...nullableClientVisibility,
          },
          orderBy: { createdAt: 'asc' },
          take: queryLimit,
          select: {
            id: true,
            subject: true,
            callerName: true,
            createdAt: true,
            client: { select: { name: true } },
          },
        })
      : Promise.resolve([]),
  ]);

  const entries: MyDayEntry[] = [
    ...workflowItems.map((item) => ({
      kind: 'workflow' as const,
      id: item.id,
      title: item.title,
      href: `/staff/clients/${item.instance.clientId}/workflows`,
      context: `${item.instance.client.name} · ${item.instance.name}`,
      dueAt: item.dueDate,
      sortAt: item.dueDate,
      completable: stepCompletable(item.kind, workflowStepState(item, now)),
    })),
    ...reminders.map((reminder) => ({
      kind: 'reminder' as const,
      id: reminder.id,
      title: reminder.subject,
      href: `/staff/reminders/${reminder.id}`,
      context: reminder.client?.name ?? 'Intern (ohne Mandant)',
      dueAt: reminder.dueDate,
      sortAt: reminder.dueDate,
    })),
    ...appointments.map((appointment) => ({
      kind: 'appointment' as const,
      id: appointment.id,
      title: appointment.title,
      href: '/staff/calendar',
      context: [appointment.client?.name, appointment.location].filter(Boolean).join(' · '),
      startsAt: appointment.startsAt,
      endsAt: appointment.endsAt,
      sortAt: appointment.startsAt,
    })),
    ...phoneNotes.map((note) => ({
      kind: 'phone-note' as const,
      id: note.id,
      title: note.subject,
      href: '/staff/phone-notes',
      context: [note.callerName, note.client?.name].filter(Boolean).join(' · '),
      receivedAt: note.createdAt,
      sortAt: note.createdAt,
    })),
  ];

  return entries;
}

/** Persönliche, chronologisch begrenzte Arbeitsliste für das Dashboard. */
export async function loadMyDayEntries(
  tx: TxClient,
  staffId: string,
  clientAccess?: ClientAccessWhere,
  now = new Date(),
  sources: MyDaySources = ALL_MY_DAY_SOURCES,
  limit = DEFAULT_MY_DAY_LIMIT,
): Promise<MyDayEntry[]> {
  const queryLimit = Math.max(1, Math.min(200, Math.trunc(limit)));
  const entries = await loadMyDayCandidates(tx, staffId, clientAccess, now, sources, queryLimit);
  return entries
    .sort((a, b) => {
      if (a.sortAt === null) return b.sortAt === null ? a.title.localeCompare(b.title, 'de') : 1;
      if (b.sortAt === null) return -1;
      const byDate = a.sortAt.getTime() - b.sortAt.getTime();
      return byDate || a.title.localeCompare(b.title, 'de');
    })
    .slice(0, queryLimit);
}
