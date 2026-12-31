import type { DocumentClassification, Prisma } from '@prisma/client';
import { withTenantContext, type TenantContext, type TxClient } from '@taxtronik/db';
import { NUR_PERSONAL } from '@taxtronik/db/staff-client-access';
import { containsIgnoringCase } from '@taxtronik/db/like-pattern';
import type { StaffSession } from '@/server/auth/staff';
import { canViewClientTx } from '@/server/auth/rbac';
import { MANAGED_DOC_SELECT, toManagedDoc } from '@/server/documents/managed-docs';
import { descendants } from '@/components/document-browser-utils';
import { buildFolderDocumentCounts } from '@/components/document-explorer-performance';
import { clampListPage, listPageCount, searchTerm } from '@/lib/list-page';
import { cappedTotal } from '@/lib/list-cap';
import { isUuid } from '@/lib/uuid';
import { loadResearchMarkingsTx, submittableResearchTx } from '@/server/reminders/research';
import type { ModuleConfig } from '@/server/settings/modules';
import { loadMailDeliveryTx } from '@/server/mail/delivery-status';
import { CLIENT_DONE_REMINDERS_CAP } from './reminders/done-limit';

export const CLIENT_REQUESTS_CAP = 50;
/** So viele erledigte Telefonzettel zeigt das Cockpit; offene zeigt es alle. */
export const CLIENT_DONE_PHONE_NOTES_CAP = 20;
const CLIENT_TAX_DEADLINES_CAP = 12;
const CLIENT_APPOINTMENTS_CAP = 5;
const CLIENT_APPOINTMENT_REQUESTS_CAP = 100;
const CLIENT_WORKFLOWS_CAP = 6;
export const CLIENT_DOCUMENTS_PAGE_SIZE = 50;
export const CLIENT_DOCUMENTS_SEARCH_MAX = 200;

// =============================================================================
// Mandanten-Cockpit in drei Transaktionen (Review-Befunde P-07 und K-04):
//   1. Kopf (blockierend): Mandant, Zuständige, Ansprechpartner, GwG-Status,
//      Zähler für Navigation/Onboarding und Custom-Felder.
//   2. Blöcke (gestreamt): Jeder Block hat einen eigenen Loader (load*BlockTx)
//      und ein eigenes Promise (startClientCockpitBlocks). Alle laufen in EINER
//      Tenant-Transaktion, die parallel zum Kopf startet; ein Block erscheint,
//      sobald SEINE Abfragen fertig sind, nicht erst nach allen anderen.
//   3. Dokumente (gestreamt, loadClientDocumentsPage) — nach dem Kopf.
// Vorher liefen alle Abfragen nacheinander in EINER Transaktion, bevor das
// erste Byte kam. Layout, Seite und gestreamte Blöcke rendern parallel; kein
// Loader darf allein auf den Layout-Guard bauen. Deshalb prüft jede Transaktion
// den Zugriff selbst (Backstop), zusätzlich zu den Policies der Datenbank.
//
// Jede Anweisung kostet Planung samt Policies, oft mehr als ihre Zeilen. Deshalb:
// Folgeabfragen einmal für offene und erledigte Einträge zusammen, Namen aus der schon
// geladenen Auswahl, keine Abfrage zu leeren Listen. Die Obergrenze hält
// __tests__/anweisungen-db.test.tsx.
//
// Bewusst keine eigene Transaktion je Block: Eine Transaktion hält eine
// Pool-Verbindung (App-Pool standardmäßig 10 je Prozess, DEFAULT_POOL_MAX);
// sieben Blocktransaktionen neben Kopf und Dokumenten belegten pro
// Cockpit-Aufruf fast den ganzen Pool. Die Abfragen einer Transaktion laufen
// ohnehin nacheinander (serializeTx), daher verliert das gemeinsame Streaming
// nichts gegenüber getrennten Loadern auf derselben Verbindung.
// =============================================================================

/** Module, nach denen die Blockabfragen gewählt werden (abgeschaltet = keine Abfrage). */
export type CockpitModules = Pick<
  ModuleConfig,
  'taxNotices' | 'appointments' | 'workflows' | 'reminders' | 'binders' | 'handovers' | 'phoneNotes'
>;

export async function loadClientCockpitHeader(
  ctx: TenantContext,
  session: StaffSession,
  clientId: string,
) {
  return withTenantContext(ctx, async (tx) => {
    if (!(await canViewClientTx(tx, session, clientId))) return { status: 'forbidden' } as const;
    const client = await tx.client.findUnique({
      where: { id: clientId, tenantId: ctx.tenantId },
      include: {
        contacts: { where: { active: true }, orderBy: { fullName: 'asc' } },
        gwgChecks: { orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: 1 },
        responsibilities: {
          include: { staff: { select: { id: true, fullName: true } } },
        },
        // Abzeichen an den Reitern Vollmachten und Stammdaten.
        _count: {
          select: { poas: true, masterChangeRequests: { where: { status: 'PENDING' } } },
        },
      },
    });
    if (!client) return { status: 'not_found' } as const;

    const [customDefs, onboardingCounts] = await Promise.all([
      tx.clientCustomFieldDef.findMany({
        where: { active: true },
        orderBy: [{ position: 'asc' }, { createdAt: 'asc' }],
      }),
      client.onboardingCompletedAt ? null : loadOnboardingCountsTx(tx, clientId),
    ]);
    const customValues =
      customDefs.length === 0
        ? []
        : await tx.clientCustomFieldValue.findMany({ where: { clientId } });

    return {
      status: 'ok' as const,
      data: {
        client,
        onboardingCounts,
        pendingChangeRequests: client._count.masterChangeRequests,
        customDefs,
        customValues,
      },
    };
  });
}

/** Zahlen für den Hinweis auf ein offenes Onboarding; danach zeigt sie niemand. */
async function loadOnboardingCountsTx(tx: TxClient, clientId: string) {
  return {
    gwgInvites: await tx.gwgOnboardingInvite.count({ where: { clientId } }),
    requests: await tx.request.count({ where: { clientId } }),
  };
}

/** Kopfdaten eines zugänglichen Mandanten (Status `ok` von loadClientCockpitHeader). */
export type ClientCockpitHeaderData = Extract<
  Awaited<ReturnType<typeof loadClientCockpitHeader>>,
  { status: 'ok' }
>['data'];
export type ClientCockpitClient = ClientCockpitHeaderData['client'];

/** Person zur Auswahl oder zu einem gespeicherten Verweis. */
export interface StaffOption {
  id: string;
  fullName: string;
}

// -----------------------------------------------------------------------------
// Loader je Block. Sie bekommen die Transaktion des Cockpits und laden nur die
// Daten IHRES Blocks; startClientCockpitBlocks setzt sie zusammen.
// -----------------------------------------------------------------------------

/** Anforderungen (immer, unabhängig von Modulen), höchstens CLIENT_REQUESTS_CAP. */
export function loadRequestsBlockTx(tx: TxClient, clientId: string) {
  return tx.request.findMany({
    where: { clientId },
    orderBy: [{ status: 'asc' }, { createdAt: 'desc' }],
    take: CLIENT_REQUESTS_CAP,
    select: {
      id: true,
      title: true,
      status: true,
      priority: true,
      dueAt: true,
      responses: {
        take: 1,
        orderBy: { createdAt: 'desc' },
        select: { createdAt: true },
      },
    },
  });
}

/**
 * Nächste Steuertermine (Bescheide-Modul) und Termine samt allen offenen Terminanfragen
 * (Termin-Modul). Ein Eintrag über der Grenze sagt, ob es weitere gibt.
 */
export async function loadUpcomingBlockTx(
  tx: TxClient,
  clientId: string,
  modules: Pick<CockpitModules, 'taxNotices' | 'appointments'>,
  now: Date,
) {
  const [taxDeadlines, upcomingAppointments, pendingAppointmentRequests] = await Promise.all([
    modules.taxNotices
      ? tx.taxDeadline.findMany({
          where: {
            clientId,
            status: { in: ['PLANNED', 'REMINDED', 'IN_PROGRESS', 'OVERDUE'] },
          },
          orderBy: { dueDate: 'asc' },
          take: CLIENT_TAX_DEADLINES_CAP + 1,
        })
      : Promise.resolve([]),
    modules.appointments
      ? tx.appointment.findMany({
          where: { clientId, status: { not: 'CANCELLED' }, endsAt: { gte: now } },
          orderBy: { startsAt: 'asc' },
          take: CLIENT_APPOINTMENTS_CAP + 1,
          select: {
            id: true,
            title: true,
            startsAt: true,
            endsAt: true,
            location: true,
            status: true,
            ownerStaffId: true,
          },
        })
      : Promise.resolve([]),
    modules.appointments
      ? tx.appointmentRequest.findMany({
          where: { clientId, status: 'PENDING' },
          orderBy: { createdAt: 'desc' },
          take: CLIENT_APPOINTMENT_REQUESTS_CAP,
          select: {
            id: true,
            subject: true,
            notes: true,
            createdAt: true,
            preferredStaffId: true,
            proposedSlots: true,
            createdByContact: true,
          },
        })
      : Promise.resolve([]),
  ]);
  const contactNames = await loadContactNamesTx(
    tx,
    pendingAppointmentRequests.map((request) => request.createdByContact),
  );
  return {
    taxDeadlines: taxDeadlines.slice(0, CLIENT_TAX_DEADLINES_CAP),
    moreTaxDeadlines: taxDeadlines.length > CLIENT_TAX_DEADLINES_CAP,
    upcomingAppointments: upcomingAppointments.slice(0, CLIENT_APPOINTMENTS_CAP),
    moreAppointments: upcomingAppointments.length > CLIENT_APPOINTMENTS_CAP,
    pendingAppointmentRequests: pendingAppointmentRequests.map((request) => ({
      ...request,
      contactName: contactNames.get(request.createdByContact ?? '') ?? null,
    })),
    pendingAppointmentRequestCount: await cappedTotal(
      pendingAppointmentRequests,
      CLIENT_APPOINTMENT_REQUESTS_CAP,
      () => tx.appointmentRequest.count({ where: { clientId, status: 'PENDING' } }),
    ),
  };
}

async function loadContactNamesTx(
  tx: TxClient,
  ids: ReadonlyArray<string | null>,
): Promise<Map<string, string>> {
  const known = [...new Set(ids.filter((id) => id !== null))];
  if (known.length === 0) return new Map();
  const contacts = await tx.clientContact.findMany({
    where: { id: { in: known } },
    select: { id: true, fullName: true },
  });
  return new Map(contacts.map((contact) => [contact.id, contact.fullName]));
}

interface CockpitStaff {
  /** Auswahl für Terminanfragen, Wiedervorlagen und Telefonnotizen. */
  staffList: StaffOption[];
  /** Genannte Personen, die in der Auswahl fehlen: Ohne sie wirkte ihr Vorgang unzugewiesen. */
  former(referencedIds: ReadonlyArray<string | null>): StaffOption[];
}
const NO_STAFF: CockpitStaff = { staffList: [], former: () => [] };

/** Alle Personen der Kanzlei in einer Abfrage, auch deaktivierte; nie Prüferkonten (F6). */
export async function loadCockpitStaffTx(tx: TxClient): Promise<CockpitStaff> {
  const everyone = await tx.staffUser.findMany({
    where: { ...NUR_PERSONAL },
    orderBy: { fullName: 'asc' },
    select: { id: true, fullName: true, active: true },
  });
  const option = ({ id, fullName }: StaffOption): StaffOption => ({ id, fullName });
  return {
    staffList: everyone.filter((person) => person.active).map(option),
    former: (referencedIds) => {
      const referenced = new Set(referencedIds);
      return everyone.filter((p) => !p.active && referenced.has(p.id)).map(option);
    },
  };
}

/** Die zuletzt gestarteten aktiven Workflows; `moreWorkflows` sagt, ob es weitere gibt. */
export async function loadWorkflowsBlockTx(tx: TxClient, clientId: string) {
  const workflows = await tx.workflowInstance.findMany({
    where: { clientId, status: 'ACTIVE' },
    orderBy: { startedAt: 'desc' },
    take: CLIENT_WORKFLOWS_CAP + 1,
    include: {
      items: { select: { id: true, doneAt: true, dueDate: true } },
    },
  });
  return {
    workflows: workflows.slice(0, CLIENT_WORKFLOWS_CAP),
    moreWorkflows: workflows.length > CLIENT_WORKFLOWS_CAP,
  };
}

/** Zeilen einer gemeinsamen Folgeabfrage je Schlüssel, in der Reihenfolge der Abfrage. */
function groupRows<K, T>(rows: readonly T[], key: (row: T) => K): Map<K, T[]> {
  const groups = new Map<K, T[]>();
  for (const row of rows) {
    const group = groups.get(key(row));
    if (group) group.push(row);
    else groups.set(key(row), [row]);
  }
  return groups;
}

/** So viele offene Einträge neben den erledigten passen in die erste Abfrage. */
export const COCKPIT_OPEN_ROWS = 100;

/**
 * Alle offenen Einträge, dann die `doneCap` zuletzt erledigten. `load` sortiert nach
 * `doneAt` absteigend mit NULL zuerst; damit liefert fast immer EINE Abfrage beides.
 * Reicht sie nicht, folgt je eine für die offenen und die erledigten.
 */
async function loadOpenThenDone<T extends { doneAt: Date | null }>(
  doneCap: number,
  load: (query: { where: { doneAt?: null | { not: null } }; take?: number }) => Promise<T[]>,
): Promise<T[]> {
  const take = COCKPIT_OPEN_ROWS + doneCap;
  const rows = await load({ where: {}, take });
  const open = rows.filter((row) => row.doneAt === null).length;
  if (rows.length < take || rows.length - open >= doneCap) return rows.slice(0, open + doneCap);
  return [
    ...(await load({ where: { doneAt: null } })),
    ...(await load({ where: { doneAt: { not: null } }, take: doneCap })),
  ];
}

/**
 * Nicht archivierte Wiedervorlagen: alle offenen nach Fälligkeit, dann die zuletzt
 * erledigten. Auch für das Nachladen (api/staff/clients/[id]/reminders).
 */
export async function loadRemindersBlockTx(tx: TxClient, clientId: string) {
  const reminders = await loadOpenThenDone(CLIENT_DONE_REMINDERS_CAP, ({ where, take }) =>
    tx.clientReminder.findMany({
      where: { ...where, clientId, archivedAt: null },
      orderBy: [{ doneAt: { sort: 'desc', nulls: 'first' } }, { dueDate: 'asc' }],
      take,
    }),
  );
  if (reminders.length === 0) return [];
  const reminderIds = reminders.map((reminder) => reminder.id);
  const markings = await loadResearchMarkingsTx(tx, reminderIds);
  const assignees = groupRows(
    await tx.clientReminderAssignee.findMany({
      where: { reminderId: { in: reminderIds } },
      orderBy: { createdAt: 'asc' },
      select: { reminderId: true, staffId: true },
    }),
    (assignee) => assignee.reminderId,
  );
  return reminders.map((reminder) => ({
    ...reminder,
    riskMarkings: markings.get(reminder.id) ?? [],
    assignees: (assignees.get(reminder.id) ?? []).map(({ staffId }) => ({ staffId })),
  }));
}

/** Telefonzettel: alle offenen, die neuesten zuerst, dann die zuletzt erledigten. */
export async function loadPhoneNotesBlockTx(tx: TxClient, clientId: string) {
  const notes = await loadOpenThenDone(CLIENT_DONE_PHONE_NOTES_CAP, ({ where, take }) =>
    tx.phoneNote.findMany({
      where: { ...where, clientId },
      orderBy: [{ doneAt: { sort: 'desc', nulls: 'first' } }, { createdAt: 'desc' }],
      take,
    }),
  );
  if (notes.length === 0) return [];
  const reminders = groupRows(
    await tx.clientReminder.findMany({
      where: { phoneNoteId: { in: notes.map((note) => note.id) } },
      orderBy: [{ doneAt: { sort: 'asc', nulls: 'first' } }, { dueDate: 'asc' }],
      select: { id: true, subject: true, dueDate: true, doneAt: true, phoneNoteId: true },
    }),
    (reminder) => reminder.phoneNoteId,
  );
  return notes.map((note) => ({
    ...note,
    reminders: (reminders.get(note.id) ?? []).map(({ phoneNoteId: _, ...reminder }) => reminder),
  }));
}

/** Alle Pendelordner: Eine eigene Übersicht gibt es nicht. */
export function loadBindersBlockTx(tx: TxClient, clientId: string) {
  return tx.pendingBinder.findMany({
    where: { clientId },
    orderBy: [{ status: 'asc' }, { createdAt: 'desc' }],
  });
}

/** Alle Anlieferungen samt Zustellstatus der Abhol-Mail (F-08). */
export async function loadHandoversBlockTx(tx: TxClient, clientId: string) {
  const handovers = await tx.clientHandover.findMany({
    where: { clientId },
    orderBy: [{ status: 'asc' }, { receivedAt: 'desc' }],
  });
  const handoverMail = await loadMailDeliveryTx(tx, {
    resourceType: 'client_handover',
    resourceIds: handovers.map((handover) => handover.id),
  });
  return handovers.map((handover) => ({
    ...handover,
    mailDelivery: handoverMail.get(handover.id) ?? [],
  }));
}

export type RequestsBlockData = Awaited<ReturnType<typeof loadRequestsBlockTx>>;
export type UpcomingBlockData = Awaited<ReturnType<typeof loadUpcomingBlockTx>> & {
  /** Deaktivierte Termininhaber; sie fehlen in `staffList`. */
  formerStaff: StaffOption[];
  staffList: StaffOption[];
};
export type WorkflowsBlockData = Awaited<ReturnType<typeof loadWorkflowsBlockTx>>;
export interface RemindersBlockData {
  reminders: Awaited<ReturnType<typeof loadRemindersBlockTx>>;
  /** Deaktivierte Zuständige und Erfassende; sie fehlen in `staffList`. */
  formerStaff: StaffOption[];
  /** Rechercheaufträge, zu denen die Person ein Ergebnis einreichen kann. */
  submittableResearch: Set<string>;
  staffList: StaffOption[];
}
export interface PhoneNotesBlockData {
  phoneNotes: Awaited<ReturnType<typeof loadPhoneNotesBlockTx>>;
  /** Deaktivierte Empfänger; sie fehlen in `staffList`. */
  formerStaff: StaffOption[];
  staffList: StaffOption[];
}
export type BindersBlockData = Awaited<ReturnType<typeof loadBindersBlockTx>>;
export type HandoversBlockData = Awaited<ReturnType<typeof loadHandoversBlockTx>>;

interface CockpitBlockData {
  requests: RequestsBlockData;
  upcoming: UpcomingBlockData;
  workflows: WorkflowsBlockData;
  reminders: RemindersBlockData;
  phoneNotes: PhoneNotesBlockData;
  binders: BindersBlockData;
  handovers: HandoversBlockData;
}

/**
 * Ein Promise je gestreamtem Block. `null`, wenn der Zugriff (inzwischen)
 * fehlt — der Block rendert dann nichts. Blöcke abgeschalteter Module laden
 * nichts und liefern leere Listen.
 */
export type ClientCockpitBlockLoads = {
  [K in keyof CockpitBlockData]: Promise<CockpitBlockData[K] | null>;
};

/** Startet die Blockabfragen in fester Reihenfolge (so laufen sie auch nacheinander). */
function startBlockQueries(
  tx: TxClient,
  session: StaffSession,
  clientId: string,
  modules: CockpitModules,
  now: Date,
): { [K in keyof CockpitBlockData]: Promise<CockpitBlockData[K]> } {
  const requests = loadRequestsBlockTx(tx, clientId);
  const upcoming =
    modules.taxNotices || modules.appointments
      ? loadUpcomingBlockTx(tx, clientId, modules, now)
      : Promise.resolve({
          taxDeadlines: [],
          moreTaxDeadlines: false,
          upcomingAppointments: [],
          moreAppointments: false,
          pendingAppointmentRequests: [],
          pendingAppointmentRequestCount: 0,
        });
  const staff: Promise<CockpitStaff> =
    modules.appointments || modules.reminders || modules.phoneNotes
      ? loadCockpitStaffTx(tx)
      : Promise.resolve(NO_STAFF);
  const workflows = modules.workflows
    ? loadWorkflowsBlockTx(tx, clientId)
    : Promise.resolve({ workflows: [], moreWorkflows: false });
  const reminders = modules.reminders ? loadRemindersBlockTx(tx, clientId) : Promise.resolve([]);
  const phoneNotes = modules.phoneNotes ? loadPhoneNotesBlockTx(tx, clientId) : Promise.resolve([]);
  const binders = modules.binders ? loadBindersBlockTx(tx, clientId) : Promise.resolve([]);
  const handovers = modules.handovers ? loadHandoversBlockTx(tx, clientId) : Promise.resolve([]);
  return {
    requests,
    upcoming: Promise.all([upcoming, staff]).then(([data, { staffList, former }]) => ({
      ...data,
      formerStaff: former(data.upcomingAppointments.map(({ ownerStaffId }) => ownerStaffId)),
      staffList,
    })),
    workflows,
    reminders: Promise.all([reminders, staff]).then(async ([rows, { staffList, former }]) => ({
      reminders: rows,
      submittableResearch: await submittableResearchTx(tx, session, clientId, rows),
      formerStaff: former(
        rows.flatMap((row) => [row.createdByStaff, ...row.assignees.map((a) => a.staffId)]),
      ),
      staffList,
    })),
    phoneNotes: Promise.all([phoneNotes, staff]).then(([rows, { staffList, former }]) => ({
      phoneNotes: rows,
      formerStaff: former(rows.map((row) => row.forwardToStaff)),
      staffList,
    })),
    binders,
    handovers,
  };
}

/**
 * Startet die Daten aller gestreamten Blöcke in EINER Tenant-Transaktion mit
 * eigenem Zugriffs-Backstop und liefert sofort ein Promise je Block. Die
 * Transaktion bleibt offen, bis jeder Block seine Daten hat; ein Fehler rollt
 * sie zurück und erreicht die betroffenen Blöcke über ihr eigenes Promise.
 */
export function startClientCockpitBlocks(
  ctx: TenantContext,
  session: StaffSession,
  clientId: string,
  modules: CockpitModules,
  now: Date = new Date(),
): ClientCockpitBlockLoads {
  let started: (queries: ReturnType<typeof startBlockQueries> | null) => void = () => undefined;
  let failed: (error: unknown) => void = () => undefined;
  const queries = new Promise<ReturnType<typeof startBlockQueries> | null>((resolve, reject) => {
    started = resolve;
    failed = reject;
  });
  void withTenantContext(ctx, async (tx) => {
    if (!(await canViewClientTx(tx, session, clientId))) {
      started(null);
      return;
    }
    const running = startBlockQueries(tx, session, clientId, modules, now);
    started(running);
    const outcomes = await Promise.allSettled(Object.values(running));
    const failure = outcomes.find((outcome) => outcome.status === 'rejected');
    if (failure) throw failure.reason;
  }).catch((error: unknown) => failed(error));

  function load<K extends keyof CockpitBlockData>(key: K): Promise<CockpitBlockData[K] | null> {
    const promise = queries.then((running) => (running ? running[key] : null));
    // Gerenderte Blöcke sehen einen Fehler über ihr eigenes await; für Blöcke,
    // die nicht gerendert werden (abgeschaltetes Modul), bleibt er unbehandelt.
    promise.catch(() => undefined);
    return promise;
  }
  return {
    requests: load('requests'),
    upcoming: load('upcoming'),
    workflows: load('workflows'),
    reminders: load('reminders'),
    phoneNotes: load('phoneNotes'),
    binders: load('binders'),
    handovers: load('handovers'),
  };
}

export function parseClientDocumentsPage(value: string | string[] | undefined): number {
  const raw = Array.isArray(value) ? value[0] : value;
  if (!raw || !/^\d+$/.test(raw)) return 1;
  const page = Number(raw);
  return Number.isSafeInteger(page) && page >= 1 ? page : 1;
}

export function parseClientDocumentsDeleted(value: string | string[] | undefined): boolean {
  const raw = Array.isArray(value) ? value[0] : value;
  return raw === '1';
}

/** Belege des DATEV-Exports (api/staff/clients/[id]/datev-belege-export). */
const DATEV_BELEGE: ReadonlySet<DocumentClassification> = new Set([
  'GOBD_INVOICE',
  'GOBD_CONTRACT',
  'GOBD_TAX',
]);

/** URL-Zustand der Dokumentliste im Mandanten-Tab. */
export interface ClientDocumentsQuery {
  page: number;
  deleted: boolean;
  /** 'all' | 'none' (ohne Ordner) | Ordner-ID (inkl. Unterordner) */
  folder: string;
  /** Titelsuche (Teilstring, ohne Groß-/Kleinschreibung) */
  q: string;
}

export function parseClientDocumentsFolder(value: string | string[] | undefined): string {
  const raw = Array.isArray(value) ? value[0] : value;
  if (raw === 'none') return 'none';
  return raw && isUuid(raw) ? raw : 'all';
}

export function parseClientDocumentsSearch(value: string | string[] | undefined): string {
  return searchTerm(value, CLIENT_DOCUMENTS_SEARCH_MAX);
}

function documentRowsTx(tx: TxClient, where: Prisma.DocumentWhereInput, skip: number) {
  return tx.document.findMany({
    where,
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    skip,
    take: CLIENT_DOCUMENTS_PAGE_SIZE,
    select: MANAGED_DOC_SELECT,
  });
}
type DocumentRows = Awaited<ReturnType<typeof documentRowsTx>>;

/** Zahl der Dokumente je Ordner und Einstufung; enthält `rows` alle, ohne Abfrage. */
async function countDocumentsTx(
  tx: TxClient,
  where: Prisma.DocumentWhereInput,
  rows: DocumentRows | null,
): Promise<Array<Pick<DocumentRows[number], 'folderId' | 'classification'> & { count: number }>> {
  if (rows && rows.length < CLIENT_DOCUMENTS_PAGE_SIZE) {
    return rows.map(({ folderId, classification }) => ({ folderId, classification, count: 1 }));
  }
  const counted = await tx.document.groupBy({
    by: ['folderId', 'classification'],
    where,
    _count: { _all: true },
  });
  return counted.map(({ _count, ...row }) => ({ ...row, count: _count._all }));
}

/**
 * Eine Seite der Mandanten-Dokumente. Ordner und Suche filtern serverseitig
 * über ALLE Dokumente des Mandanten (nicht nur die geladene Seite); Zählung und
 * Blättern laufen über die gefilterte Menge. Die Ordnerzähler gelten für alle
 * Dokumente des Aktiv-/Gelöscht-Zustands.
 */
export async function loadClientDocumentsPage(
  ctx: TenantContext,
  session: StaffSession,
  clientId: string,
  query: ClientDocumentsQuery,
) {
  return withTenantContext(ctx, async (tx) => {
    if (!(await canViewClientTx(tx, session, clientId))) return null;

    const baseWhere = { tenantId: ctx.tenantId, clientId };
    const stateWhere = {
      ...baseWhere,
      deletedAt: query.deleted ? { not: null } : null,
    };
    const q = searchTerm(query.q, CLIENT_DOCUMENTS_SEARCH_MAX);
    // Die Ansicht beim Öffnen der Akte kennt ihre Seite, bevor gezählt ist.
    const firstRows =
      query.folder === 'all' && !q && query.page === 1
        ? await documentRowsTx(tx, stateWhere, 0)
        : null;
    // Ordnerzähler, Gesamtzahl und die Frage nach DATEV-Belegen aus einer Abfrage.
    const [folders, perFolder] = await Promise.all([
      tx.documentFolder.findMany({
        where: baseWhere,
        select: { id: true, name: true, parentId: true },
        orderBy: { name: 'asc' },
      }),
      countDocumentsTx(tx, stateWhere, firstRows),
    ]);
    // Der DATEV-Export umfasst nur nicht gelöschte Belege.
    const hasDatevDocuments = query.deleted
      ? (await tx.document.findFirst({
          where: { ...baseWhere, deletedAt: null, classification: { in: [...DATEV_BELEGE] } },
          select: { id: true },
        })) !== null
      : perFolder.some((row) => DATEV_BELEGE.has(row.classification));

    // Unbekannte oder fremde Ordner-IDs fallen auf „Alle“ zurück.
    const folder =
      query.folder === 'none' || folders.some((candidate) => candidate.id === query.folder)
        ? query.folder
        : 'all';
    const subtree = folder === 'all' || folder === 'none' ? null : descendants(folders, folder);
    const inScope = (folderId: string | null) =>
      folder === 'all' ||
      (subtree ? folderId !== null && subtree.has(folderId) : folderId === null);
    const documentWhere = {
      ...stateWhere,
      ...(folder === 'none' ? { folderId: null } : {}),
      ...(subtree ? { folderId: { in: [...subtree] } } : {}),
      ...(q ? { title: containsIgnoringCase(q) } : {}),
    };
    const totalCount = q
      ? await tx.document.count({ where: documentWhere })
      : perFolder.reduce((sum, row) => sum + (inScope(row.folderId) ? row.count : 0), 0);

    const totalPages = listPageCount(totalCount, CLIENT_DOCUMENTS_PAGE_SIZE);
    const page = clampListPage(query.page, totalCount, CLIENT_DOCUMENTS_PAGE_SIZE);
    const skip = (page - 1) * CLIENT_DOCUMENTS_PAGE_SIZE;
    const rows = firstRows ?? (await documentRowsTx(tx, documentWhere, skip));

    const counts = buildFolderDocumentCounts(folders, perFolder);
    return {
      folders,
      documents: rows.map(toManagedDoc),
      totalCount,
      totalPages,
      page,
      from: totalCount === 0 ? 0 : skip + 1,
      to: skip + rows.length,
      hasDatevDocuments,
      deleted: query.deleted,
      folder,
      q,
      folderCounts: {
        all: perFolder.reduce((sum, row) => sum + row.count, 0),
        none: counts.withoutFolder,
        byId: Object.fromEntries(counts.byId),
      },
    };
  });
}
