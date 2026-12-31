import type { Prisma } from '@prisma/client';
import { withTenantContext, type TenantContext, type TxClient } from '@taxtronik/db';
import { NUR_PERSONAL } from '@taxtronik/db/staff-client-access';
import { containsIgnoringCase } from '@taxtronik/db/like-pattern';
import type { StaffSession } from '@/server/auth/staff';
import { accessibleClientsWhereFor } from '@/server/auth/rbac';
import { MANAGED_DOC_SELECT, toManagedDoc } from '@/server/documents/managed-docs';
import { descendants } from '@/components/document-browser-utils';
import { buildFolderDocumentCounts } from '@/components/document-explorer-performance';
import { clampListPage, listPageCount, searchTerm } from '@/lib/list-page';
import { isUuid } from '@/lib/uuid';
import { RESEARCH_MARKING_SELECT, submittableResearchTx } from '@/server/reminders/research';
import { readRequestCreationOptionsTx } from '@/server/request-creation-options';
import type { ModuleConfig } from '@/server/settings/modules';
import { loadMailDeliveryTx } from '@/server/mail/delivery-status';
import { loadFormerStaffTx } from '@/server/util/former-staff';
import { CLIENT_DONE_REMINDERS_CAP } from './reminders/done-limit';

export const CLIENT_REQUESTS_CAP = 50;
/** So viele erledigte Telefonzettel zeigt das Cockpit; offene zeigt es alle. */
export const CLIENT_DONE_PHONE_NOTES_CAP = 20;
const CLIENT_TAX_DEADLINES_CAP = 12;
const CLIENT_APPOINTMENTS_CAP = 5;
const CLIENT_WORKFLOWS_CAP = 6;
export const CLIENT_DOCUMENTS_PAGE_SIZE = 50;
export const CLIENT_DOCUMENTS_SEARCH_MAX = 200;

// =============================================================================
// Mandanten-Cockpit in drei Transaktionen (Review-Befunde P-07 und K-04):
//   1. Kopf (blockierend): Mandant, Zuständige, Ansprechpartner, GwG-Status,
//      Zähler für Navigation/Onboarding, Custom-Felder und Anforderungsvorlagen.
//   2. Blöcke (gestreamt): Jeder Block hat einen eigenen Loader (load*BlockTx)
//      und ein eigenes Promise (startClientCockpitBlocks). Alle laufen in EINER
//      Tenant-Transaktion, die parallel zum Kopf startet; ein Block erscheint,
//      sobald SEINE Abfragen fertig sind, nicht erst nach allen anderen.
//   3. Dokumente (gestreamt, loadClientDocumentsPage) — nach dem Kopf.
// Vorher liefen alle Abfragen nacheinander in EINER Transaktion, bevor das
// erste Byte kam. Jede Transaktion prüft den Zugriff selbst (Backstop).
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

/**
 * Positiver Tenant- und RESTRICTED-/Vertraulichkeits-Backstop in derselben
 * Transaktion wie die Daten. Layout, Seite und gestreamte Blöcke rendern
 * parallel; kein Loader darf allein auf den Layout-Guard bauen.
 */
async function accessibleClientWhereTx(
  tx: TxClient,
  ctx: TenantContext,
  session: StaffSession,
  clientId: string,
) {
  return {
    id: clientId,
    tenantId: ctx.tenantId,
    ...(await accessibleClientsWhereFor(tx, session)),
  };
}

export async function loadClientCockpitHeader(
  ctx: TenantContext,
  session: StaffSession,
  clientId: string,
) {
  return withTenantContext(ctx, async (tx) => {
    const client = await tx.client.findFirst({
      where: await accessibleClientWhereTx(tx, ctx, session, clientId),
      include: {
        contacts: { where: { active: true }, orderBy: { fullName: 'asc' } },
        gwgChecks: { orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: 1 },
        responsibilities: {
          include: { staff: { select: { id: true, fullName: true } } },
        },
        _count: {
          select: {
            poas: true,
            gwgInvites: true,
            gwgChecks: true,
            requests: true,
          },
        },
      },
    });
    if (!client) {
      const exists = await tx.client.findUnique({
        where: { id: clientId, tenantId: ctx.tenantId },
        select: { id: true },
      });
      return exists ? ({ status: 'forbidden' } as const) : ({ status: 'not_found' } as const);
    }

    const [pendingChangeRequests, customDefs, customValues, requestCreationOptions] =
      await Promise.all([
        tx.clientMasterChangeRequest.count({
          where: { clientId, status: 'PENDING' },
        }),
        tx.clientCustomFieldDef.findMany({
          where: { active: true },
          orderBy: [{ position: 'asc' }, { createdAt: 'asc' }],
        }),
        tx.clientCustomFieldValue.findMany({
          where: { clientId },
        }),
        readRequestCreationOptionsTx(tx),
      ]);

    return {
      status: 'ok' as const,
      data: {
        client,
        pendingChangeRequests,
        customDefs,
        customValues,
        ...requestCreationOptions,
      },
    };
  });
}

/** Kopfdaten eines zugänglichen Mandanten (Status `ok` von loadClientCockpitHeader). */
export type ClientCockpitHeaderData = Extract<
  Awaited<ReturnType<typeof loadClientCockpitHeader>>,
  { status: 'ok' }
>['data'];
export type ClientCockpitClient = ClientCockpitHeaderData['client'];

// Auswahl von Personen der Kanzlei: nie Prüferkonten (NUR_PERSONAL, F6).
const STAFF_OPTION_QUERY = {
  where: { active: true, ...NUR_PERSONAL },
  orderBy: { fullName: 'asc' },
  select: { id: true, fullName: true },
} as const;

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
            owner: { select: { id: true, fullName: true } },
          },
        })
      : Promise.resolve([]),
    modules.appointments
      ? tx.appointmentRequest.findMany({
          where: { clientId, status: 'PENDING' },
          orderBy: { createdAt: 'desc' },
          select: {
            id: true,
            subject: true,
            notes: true,
            createdAt: true,
            preferredStaffId: true,
            proposedSlots: true,
            createdByContactRel: { select: { fullName: true } },
          },
        })
      : Promise.resolve([]),
  ]);
  return {
    taxDeadlines: taxDeadlines.slice(0, CLIENT_TAX_DEADLINES_CAP),
    moreTaxDeadlines: taxDeadlines.length > CLIENT_TAX_DEADLINES_CAP,
    upcomingAppointments: upcomingAppointments.slice(0, CLIENT_APPOINTMENTS_CAP),
    moreAppointments: upcomingAppointments.length > CLIENT_APPOINTMENTS_CAP,
    pendingAppointmentRequests,
  };
}

/** Mitarbeiterauswahl für Terminanfragen, Wiedervorlagen und Telefonnotizen. */
export function loadStaffOptionsTx(tx: TxClient) {
  return tx.staffUser.findMany(STAFF_OPTION_QUERY);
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

/**
 * Nicht archivierte Wiedervorlagen: alle offenen nach Fälligkeit, dann die zuletzt
 * erledigten. Auch für das Nachladen (api/staff/clients/[id]/reminders).
 */
export async function loadRemindersBlockTx(tx: TxClient, clientId: string) {
  const include = {
    riskMarkings: RESEARCH_MARKING_SELECT,
    assignees: { select: { staffId: true }, orderBy: { createdAt: 'asc' } },
  } satisfies Prisma.ClientReminderInclude;
  const own = { clientId, archivedAt: null };
  return [
    ...(await tx.clientReminder.findMany({
      where: { ...own, doneAt: null },
      orderBy: { dueDate: 'asc' },
      include,
    })),
    ...(await tx.clientReminder.findMany({
      where: { ...own, doneAt: { not: null } },
      orderBy: [{ doneAt: 'desc' }, { dueDate: 'asc' }],
      take: CLIENT_DONE_REMINDERS_CAP,
      include,
    })),
  ];
}

/** Telefonzettel: alle offenen, die neuesten zuerst, dann die zuletzt erledigten. */
export async function loadPhoneNotesBlockTx(tx: TxClient, clientId: string) {
  const include = {
    reminders: {
      orderBy: [{ doneAt: { sort: 'asc', nulls: 'first' } }, { dueDate: 'asc' }],
      select: { id: true, subject: true, dueDate: true, doneAt: true },
    },
  } satisfies Prisma.PhoneNoteInclude;
  return [
    ...(await tx.phoneNote.findMany({
      where: { clientId, doneAt: null },
      orderBy: { createdAt: 'desc' },
      include,
    })),
    ...(await tx.phoneNote.findMany({
      where: { clientId, doneAt: { not: null } },
      orderBy: [{ doneAt: 'desc' }, { createdAt: 'desc' }],
      take: CLIENT_DONE_PHONE_NOTES_CAP,
      include,
    })),
  ];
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
export type StaffOptions = Awaited<ReturnType<typeof loadStaffOptionsTx>>;
export type UpcomingBlockData = Awaited<ReturnType<typeof loadUpcomingBlockTx>> & {
  staffList: StaffOptions;
};
export type WorkflowsBlockData = Awaited<ReturnType<typeof loadWorkflowsBlockTx>>;
export interface RemindersBlockData {
  reminders: Awaited<ReturnType<typeof loadRemindersBlockTx>>;
  /** Deaktivierte Zuständige und Erfassende; sie fehlen in `staffList`. */
  formerStaff: StaffOptions;
  /** Rechercheaufträge, zu denen die Person ein Ergebnis einreichen kann. */
  submittableResearch: Set<string>;
  staffList: StaffOptions;
}
export interface PhoneNotesBlockData {
  phoneNotes: Awaited<ReturnType<typeof loadPhoneNotesBlockTx>>;
  /** Deaktivierte Empfänger; sie fehlen in `staffList`. */
  formerStaff: StaffOptions;
  staffList: StaffOptions;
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
        });
  const staffList: Promise<StaffOptions> =
    modules.appointments || modules.reminders || modules.phoneNotes
      ? loadStaffOptionsTx(tx)
      : Promise.resolve([]);
  const workflows = modules.workflows
    ? loadWorkflowsBlockTx(tx, clientId)
    : Promise.resolve({ workflows: [], moreWorkflows: false });
  const reminders = modules.reminders ? loadRemindersBlockTx(tx, clientId) : Promise.resolve([]);
  const phoneNotes = modules.phoneNotes ? loadPhoneNotesBlockTx(tx, clientId) : Promise.resolve([]);
  const binders = modules.binders ? loadBindersBlockTx(tx, clientId) : Promise.resolve([]);
  const handovers = modules.handovers ? loadHandoversBlockTx(tx, clientId) : Promise.resolve([]);
  return {
    requests,
    upcoming: Promise.all([upcoming, staffList]).then(([data, staff]) => ({
      ...data,
      staffList: staff,
    })),
    workflows,
    reminders: Promise.all([reminders, staffList]).then(async ([rows, staff]) => ({
      reminders: rows,
      submittableResearch: await submittableResearchTx(tx, session, clientId, rows),
      formerStaff: await loadFormerStaffTx(
        tx,
        rows.flatMap((row) => [row.createdByStaff, ...row.assignees.map((a) => a.staffId)]),
        staff,
      ),
      staffList: staff,
    })),
    phoneNotes: Promise.all([phoneNotes, staffList]).then(async ([rows, staff]) => ({
      phoneNotes: rows,
      formerStaff: await loadFormerStaffTx(
        tx,
        rows.map((row) => row.forwardToStaff),
        staff,
      ),
      staffList: staff,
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
    const accessible = await tx.client.findFirst({
      where: await accessibleClientWhereTx(tx, ctx, session, clientId),
      select: { id: true },
    });
    if (!accessible) {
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
    const accessWhere = await accessibleClientsWhereFor(tx, session);
    const accessibleClient = await tx.client.findFirst({
      where: { id: clientId, tenantId: ctx.tenantId, ...accessWhere },
      select: { id: true },
    });
    if (!accessibleClient) return null;

    const baseWhere = { tenantId: ctx.tenantId, clientId };
    const stateWhere = {
      ...baseWhere,
      deletedAt: query.deleted ? { not: null } : null,
    };
    const [folders, perFolder, datevDocument] = await Promise.all([
      tx.documentFolder.findMany({
        where: baseWhere,
        select: { id: true, name: true, parentId: true },
        orderBy: { name: 'asc' },
      }),
      tx.document.groupBy({
        by: ['folderId'],
        where: stateWhere,
        _count: { _all: true },
      }),
      tx.document.findFirst({
        where: {
          ...baseWhere,
          deletedAt: null,
          classification: { in: ['GOBD_INVOICE', 'GOBD_CONTRACT', 'GOBD_TAX'] },
        },
        select: { id: true },
      }),
    ]);

    // Unbekannte oder fremde Ordner-IDs fallen auf „Alle“ zurück.
    const folder =
      query.folder === 'none' || folders.some((candidate) => candidate.id === query.folder)
        ? query.folder
        : 'all';
    const q = searchTerm(query.q, CLIENT_DOCUMENTS_SEARCH_MAX);
    const documentWhere = {
      ...stateWhere,
      ...(folder === 'none'
        ? { folderId: null }
        : folder !== 'all'
          ? { folderId: { in: [...descendants(folders, folder)] } }
          : {}),
      ...(q ? { title: containsIgnoringCase(q) } : {}),
    };
    const totalCount = await tx.document.count({ where: documentWhere });

    const totalPages = listPageCount(totalCount, CLIENT_DOCUMENTS_PAGE_SIZE);
    const page = clampListPage(query.page, totalCount, CLIENT_DOCUMENTS_PAGE_SIZE);
    const skip = (page - 1) * CLIENT_DOCUMENTS_PAGE_SIZE;
    const rows = await tx.document.findMany({
      where: documentWhere,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      skip,
      take: CLIENT_DOCUMENTS_PAGE_SIZE,
      select: MANAGED_DOC_SELECT,
    });

    const counts = buildFolderDocumentCounts(
      folders,
      perFolder.map((row) => ({ folderId: row.folderId, count: row._count._all })),
    );
    return {
      folders,
      documents: rows.map(toManagedDoc),
      totalCount,
      totalPages,
      page,
      from: totalCount === 0 ? 0 : skip + 1,
      to: skip + rows.length,
      hasDatevDocuments: datevDocument !== null,
      deleted: query.deleted,
      folder,
      q,
      folderCounts: {
        all: perFolder.reduce((sum, row) => sum + row._count._all, 0),
        none: counts.withoutFolder,
        byId: Object.fromEntries(counts.byId),
      },
    };
  });
}
