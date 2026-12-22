// =============================================================================
// Offene Zuständigkeiten je Person für die Benutzerverwaltung.
//
// Beim Deaktivieren bleibt alles zugewiesen: Wiedervorlagen, Workflow-Schritte
// und Mandate warten dann auf jemanden, der sich nicht mehr anmelden kann. Die
// Übersicht nennt, was offen ist, und verlinkt die Stelle zum Umverteilen.
// Zugewiesene Portalnachrichten fehlen bewusst: Sie gehen beim Deaktivieren von
// selbst zurück in den Teamkorb (server/inbox). Zuständigkeiten im Tax-CMS führt
// der Dienst je Mandant; sein Vertrag kennt keine Abfrage je Person. Die Seite
// und die Rückfrage beim Deaktivieren sagen deshalb, dass sie hier fehlen.
// =============================================================================

import type { Prisma } from '@prisma/client';
import type { TxClient } from '@taxtronik/db';
import { berlinYmd, fmtDateShort } from '@/lib/fmt';
import { subsumtionMarkingHref } from '@/server/risk/links';
import type { ModuleConfig } from '@/server/settings/modules';

/** Einzeln verlinkte Vorgänge je Person und Art; der Rest erscheint als Anzahl. */
const ITEM_LIMIT = 20;

export interface OpenWorkItem {
  id: string;
  label: string;
  href: string;
}

export interface OpenWorkGroup {
  kind: string;
  /** „1 Termin“, „3 Termine“. */
  title: string;
  /** Ort der Umverteilung. */
  place: string;
  total: number;
  /** Nur für Personen aus `detailIds`. */
  items: OpenWorkItem[];
}

interface OpenWorkSource {
  kind: string;
  singular: string;
  plural: string;
  place: string;
  enabled: (modules: ModuleConfig) => boolean;
  count: (tx: TxClient, staffIds: string[]) => Promise<Array<[string | null, number]>>;
  items: (tx: TxClient, staffId: string) => Promise<OpenWorkItem[]>;
}

// Beendete und anonymisierte Mandate brauchen keine neue Zuständigkeit.
const RESPONSIBILITY_WHERE = {
  role: { in: ['BERUFSTRAEGER', 'HAUPTBEARBEITER'] },
  client: { anonymizedAt: null, mandateEndedAt: null },
} satisfies Prisma.ClientResponsibilityWhereInput;
const REMINDER_WHERE = {
  reminder: { doneAt: null, archivedAt: null },
} satisfies Prisma.ClientReminderAssigneeWhereInput;
const STEP_WHERE = {
  doneAt: null,
  instance: { status: { in: ['ACTIVE', 'PAUSED'] } },
} satisfies Prisma.WorkflowItemWhereInput;
const NOTE_WHERE = { doneAt: null } satisfies Prisma.PhoneNoteWhereInput;
// Archivierte Subsumtionen sind schreibgeschützt; ohne Mandant gibt es keine Seite.
const MARKING_WHERE = {
  status: { in: ['OFFEN', 'IN_PRUEFUNG'] },
  analysis: { archivedAt: null, clientId: { not: null } },
} satisfies Prisma.RiskMarkingWhereInput;
const appointmentWhere = (): Prisma.AppointmentWhereInput => ({
  endsAt: { gte: new Date() },
  status: { in: ['PLANNED', 'CONFIRMED'] },
});

const ROLE_LABELS: Record<string, string> = {
  BERUFSTRAEGER: 'Berufsträger',
  HAUPTBEARBEITER: 'Hauptbearbeitung',
};

const SOURCES: readonly OpenWorkSource[] = [
  {
    kind: 'responsibilities',
    singular: 'Mandatszuständigkeit',
    plural: 'Mandatszuständigkeiten',
    place: 'in den Stammdaten des Mandats unter „Zuständigkeit“',
    enabled: () => true,
    count: async (tx, staffIds) =>
      (
        await tx.clientResponsibility.groupBy({
          by: ['staffId'],
          where: { ...RESPONSIBILITY_WHERE, staffId: { in: staffIds } },
          _count: { _all: true },
        })
      ).map((row) => [row.staffId, row._count._all]),
    items: async (tx, staffId) =>
      (
        await tx.clientResponsibility.findMany({
          where: { ...RESPONSIBILITY_WHERE, staffId },
          orderBy: [{ client: { name: 'asc' } }, { role: 'asc' }],
          select: { id: true, role: true, client: { select: { id: true, name: true } } },
          take: ITEM_LIMIT,
        })
      ).map((row) => ({
        id: row.id,
        label: `${row.client.name} (${ROLE_LABELS[row.role] ?? row.role})`,
        href: `/staff/clients/${row.client.id}/edit`,
      })),
  },
  {
    kind: 'reminders',
    singular: 'Wiedervorlage',
    plural: 'Wiedervorlagen',
    place: 'im Ticket mit „Zuständige ändern“',
    enabled: (modules) => modules.reminders,
    count: async (tx, staffIds) =>
      (
        await tx.clientReminderAssignee.groupBy({
          by: ['staffId'],
          where: { ...REMINDER_WHERE, staffId: { in: staffIds } },
          _count: { _all: true },
        })
      ).map((row) => [row.staffId, row._count._all]),
    items: async (tx, staffId) =>
      (
        await tx.clientReminderAssignee.findMany({
          where: { ...REMINDER_WHERE, staffId },
          orderBy: [{ reminder: { dueDate: 'asc' } }, { reminderId: 'asc' }],
          select: {
            reminderId: true,
            reminder: { select: { ticketNumber: true, subject: true } },
          },
          take: ITEM_LIMIT,
        })
      ).map((row) => ({
        id: row.reminderId,
        label: `#${row.reminder.ticketNumber} ${row.reminder.subject}`,
        href: `/staff/reminders/${row.reminder.ticketNumber}`,
      })),
  },
  {
    kind: 'workflow-steps',
    singular: 'Workflow-Schritt',
    plural: 'Workflow-Schritte',
    place: 'am Schritt im Workflow des Mandats',
    enabled: (modules) => modules.workflows,
    count: async (tx, staffIds) =>
      (
        await tx.workflowItem.groupBy({
          by: ['assigneeStaffId'],
          where: { ...STEP_WHERE, assigneeStaffId: { in: staffIds } },
          _count: { _all: true },
        })
      ).map((row) => [row.assigneeStaffId, row._count._all]),
    items: async (tx, staffId) =>
      (
        await tx.workflowItem.findMany({
          where: { ...STEP_WHERE, assigneeStaffId: staffId },
          orderBy: [{ dueDate: { sort: 'asc', nulls: 'last' } }, { id: 'asc' }],
          select: {
            id: true,
            title: true,
            instance: { select: { name: true, client: { select: { id: true, name: true } } } },
          },
          take: ITEM_LIMIT,
        })
      ).map((row) => ({
        id: row.id,
        label: `${row.title} (${row.instance.name}, ${row.instance.client.name})`,
        href: `/staff/clients/${row.instance.client.id}/workflows`,
      })),
  },
  {
    kind: 'phone-notes',
    singular: 'Telefonzettel',
    plural: 'Telefonzettel',
    place: 'unter „Telefonzettel“ mit „Übertragen“',
    enabled: (modules) => modules.phoneNotes,
    count: async (tx, staffIds) =>
      (
        await tx.phoneNote.groupBy({
          by: ['forwardToStaff'],
          where: { ...NOTE_WHERE, forwardToStaff: { in: staffIds } },
          _count: { _all: true },
        })
      ).map((row) => [row.forwardToStaff, row._count._all]),
    items: async (tx, staffId) =>
      (
        await tx.phoneNote.findMany({
          where: { ...NOTE_WHERE, forwardToStaff: staffId },
          orderBy: { createdAt: 'desc' },
          select: { id: true, subject: true },
          take: ITEM_LIMIT,
        })
      ).map((row) => ({ id: row.id, label: row.subject, href: '/staff/phone-notes' })),
  },
  {
    kind: 'appointments',
    singular: 'Termin',
    plural: 'Termine',
    place: 'im Kalender beim Bearbeiten des Termins',
    enabled: (modules) => modules.appointments,
    count: async (tx, staffIds) =>
      (
        await tx.appointment.groupBy({
          by: ['ownerStaffId'],
          where: { ...appointmentWhere(), ownerStaffId: { in: staffIds } },
          _count: { _all: true },
        })
      ).map((row) => [row.ownerStaffId, row._count._all]),
    items: async (tx, staffId) =>
      (
        await tx.appointment.findMany({
          where: { ...appointmentWhere(), ownerStaffId: staffId },
          orderBy: { startsAt: 'asc' },
          select: { id: true, title: true, startsAt: true },
          take: ITEM_LIMIT,
        })
      ).map((row) => ({
        id: row.id,
        label: `${row.title} (${fmtDateShort(row.startsAt)})`,
        href: `/staff/calendar?month=${berlinYmd(row.startsAt).slice(0, 7)}`,
      })),
  },
  {
    kind: 'risk-markings',
    singular: 'Markierung',
    plural: 'Markierungen',
    place: 'in der Subsumtion an der Markierung unter „Verantwortlich“',
    enabled: (modules) => modules.risk,
    count: async (tx, staffIds) =>
      (
        await tx.riskMarking.groupBy({
          by: ['verantwortlichId'],
          where: { ...MARKING_WHERE, verantwortlichId: { in: staffIds } },
          _count: { _all: true },
        })
      ).map((row) => [row.verantwortlichId, row._count._all]),
    items: async (tx, staffId) =>
      (
        await tx.riskMarking.findMany({
          where: { ...MARKING_WHERE, verantwortlichId: staffId },
          orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
          select: {
            id: true,
            begriff: true,
            analysis: { select: { id: true, client: { select: { id: true, name: true } } } },
          },
          take: ITEM_LIMIT,
        })
      ).flatMap(({ id, begriff, analysis: { id: analysisId, client } }) =>
        client
          ? [
              {
                id,
                label: `${begriff} (${client.name})`,
                href: subsumtionMarkingHref(client.id, analysisId, id),
              },
            ]
          : [],
      ),
  },
];

/**
 * Offene Zuständigkeiten der genannten Personen; wer nichts Offenes hat, fehlt.
 * Einzelne Vorgänge lädt die Funktion nur für `detailIds`. Aufrufer: Admin/Partner
 * (die Mandantensperren gelten für sie nicht).
 */
export async function loadOpenWorkTx(
  tx: TxClient,
  {
    modules,
    staffIds,
    detailIds,
  }: { modules: ModuleConfig; staffIds: string[]; detailIds: ReadonlySet<string> },
): Promise<Map<string, OpenWorkGroup[]>> {
  const result = new Map<string, OpenWorkGroup[]>();
  if (staffIds.length === 0) return result;
  for (const source of SOURCES) {
    if (!source.enabled(modules)) continue;
    for (const [staffId, total] of await source.count(tx, staffIds)) {
      if (!staffId) continue;
      const groups = result.get(staffId) ?? [];
      groups.push({
        kind: source.kind,
        title: `${total} ${total === 1 ? source.singular : source.plural}`,
        place: source.place,
        total,
        items: detailIds.has(staffId) ? await source.items(tx, staffId) : [],
      });
      result.set(staffId, groups);
    }
  }
  return result;
}

/** „3 Wiedervorlagen, 1 Termin“ */
export function openWorkSummary(groups: readonly OpenWorkGroup[]): string {
  return groups.map((group) => group.title).join(', ');
}
