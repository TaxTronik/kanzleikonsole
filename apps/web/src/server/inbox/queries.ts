import type { Prisma } from '@prisma/client';
import type { TxClient } from '@taxtronik/db';
import { cappedTotal } from '@/lib/list-cap';
import { clampListPage, listPageCount, searchTerm, totalOfFirstRows } from '@/lib/list-page';
import type { StaffSession } from '@/server/auth/staff';
import { accessibleClientsWhereFor } from '@/server/auth/rbac';
import { withClientAccess } from '@/server/auth/client-access-filter';
import { portalStaffNamesTx } from '@/server/portal/staff';
import {
  assertActivePortalInboxIdentityTx,
  assertInboxFeatureTx,
  assertStaffInboxClientTx,
} from './access';
import {
  INBOX_PAGE_SIZE,
  INBOX_SEARCH_MAX_LENGTH,
  INBOX_STAFF_PAGE_SIZE,
  type InboxTopic,
} from './constants';
import type {
  InboxAttachmentView,
  InboxMessageView,
  InboxThreadDetail,
  InboxThreadListItem,
} from './types';
import {
  compareInboxRecency,
  encodeInboxCursor,
  inboxMetadataSearch,
  parseInboxCursor,
  PORTAL_INBOX_SEARCH_CANDIDATE_LIMIT,
  portalInboxSearchCandidatesTx,
  STAFF_INBOX_SEARCH_CANDIDATE_LIMIT,
  staffInboxSearchCandidatesTx,
} from './search';

// Fachkatalog: ACCESS-SEARCH-SCOPE-001 (Entwurf), ACCESS-TENANT-RLS-001,
// ACCESS-STAFF-PERMISSION-001, DOC-PORTAL-SHARING-001.

export interface InboxListFilters {
  page?: number;
  query?: string;
  topic?: InboxTopic;
  status?: 'OPEN' | 'RESOLVED';
  attention?: 'STAFF' | 'CLIENT' | 'NONE';
}

export interface StaffInboxListFilters extends InboxListFilters {
  scope?: 'mine' | 'team' | 'all';
  /** Keyset-Cursor der Suche (`encodeInboxCursor`); ohne Suchbegriff ignoriert. */
  cursor?: string;
}

/**
 * Blättern in einer Staff-Suche (P-10, Welle 15): Keyset statt Seitenzahl,
 * Treffer auf die jüngsten `limit` begrenzt.
 */
export interface StaffInboxSearchPaging {
  /** Mehr Treffer als `limit`; ältere fehlen und die Oberfläche sagt das. */
  truncated: boolean;
  limit: number;
  cursor: string | null;
  nextCursor: string | null;
}

export interface InboxListResult {
  items: InboxThreadListItem[];
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
  /** Nur bei einer Staff-Suche; `page`/`totalPages` sind dann 1. */
  search?: StaffInboxSearchPaging;
  /**
   * Nur bei einer Portalsuche (P-10, Welle 15): mehr Treffer als `limit`;
   * `total` zählt dann nur die jüngsten `limit` und die Oberfläche sagt das.
   */
  portalSearch?: { truncated: boolean; limit: number };
}

function normalizeQuery(value: string | undefined): string {
  return searchTerm(value, INBOX_SEARCH_MAX_LENGTH);
}

function filteredWhere(
  filters: InboxListFilters,
  surface: 'portal' | 'staff',
): Prisma.PortalInboxThreadWhereInput {
  const query = normalizeQuery(filters.query);
  return {
    ...(filters.topic ? { topic: filters.topic } : {}),
    ...(filters.status ? { status: filters.status } : {}),
    ...(filters.attention ? { attention: filters.attention } : {}),
    ...(query ? { OR: inboxMetadataSearch(query, surface) } : {}),
  };
}

function listItem(
  row: {
    id: string;
    clientId: string;
    subject: string;
    topic: InboxTopic;
    status: 'OPEN' | 'RESOLVED';
    attention: 'STAFF' | 'CLIENT' | 'NONE';
    assignedStaffId: string | null;
    lastMessageAt: Date;
    client: { name: string };
    /** Nur in der Kanzleiansicht; das Portal zeigt die Zuweisung nicht. */
    assignedStaff?: { fullName: string } | null;
    reads?: Array<{ lastReadAt: Date }>;
  },
  pendingAttachmentCount?: number,
): InboxThreadListItem {
  const lastRead = row.reads?.[0]?.lastReadAt;
  return {
    id: row.id,
    clientId: row.clientId,
    clientName: row.client.name,
    subject: row.subject,
    topic: row.topic,
    status: row.status,
    attention: row.attention,
    assignedStaffId: row.assignedStaffId,
    assignedStaffName: row.assignedStaff?.fullName ?? null,
    lastMessageAt: row.lastMessageAt,
    ...(row.reads ? { unread: !lastRead || lastRead < row.lastMessageAt } : {}),
    ...(pendingAttachmentCount !== undefined ? { pendingAttachmentCount } : {}),
  };
}

const PORTAL_LIST_ORDER: Prisma.PortalInboxThreadOrderByWithRelationInput[] = [
  { lastMessageAt: 'desc' },
  { id: 'desc' },
];

function portalListSelect(contactId: string) {
  return {
    id: true,
    clientId: true,
    subject: true,
    topic: true,
    status: true,
    attention: true,
    assignedStaffId: true,
    lastMessageAt: true,
    client: { select: { name: true } },
    reads: {
      where: { contactId },
      take: 1,
      select: { lastReadAt: true },
    },
  } satisfies Prisma.PortalInboxThreadSelect;
}

export async function listPortalInboxThreadsTx(
  tx: TxClient,
  actor: { tenantId: string; clientId: string; contactId: string },
  filters: InboxListFilters,
): Promise<InboxListResult> {
  await assertActivePortalInboxIdentityTx(tx, actor);
  const where: Prisma.PortalInboxThreadWhereInput = {
    tenantId: actor.tenantId,
    clientId: actor.clientId,
    ...filteredWhere(filters, 'portal'),
  };
  const query = normalizeQuery(filters.query);
  if (query) return searchPortalInboxThreadsTx(tx, actor, where, query, filters);

  const total = await tx.portalInboxThread.count({ where });
  const totalPages = listPageCount(total, INBOX_PAGE_SIZE);
  const page = clampListPage(filters.page, total, INBOX_PAGE_SIZE);
  const rows = await tx.portalInboxThread.findMany({
    where,
    orderBy: PORTAL_LIST_ORDER,
    skip: (page - 1) * INBOX_PAGE_SIZE,
    take: INBOX_PAGE_SIZE,
    select: portalListSelect(actor.contactId),
  });
  return {
    items: rows.map((row) => listItem(row)),
    page,
    pageSize: INBOX_PAGE_SIZE,
    total,
    totalPages,
  };
}

/**
 * Portalsuche im Posteingang (ACCESS-SEARCH-SCOPE-001, Review-Finding P-10,
 * Welle 15). Stufe 1 liefert die jüngsten Treffer des eigenen Mandanten
 * (höchstens `PORTAL_INBOX_SEARCH_CANDIDATE_LIMIT`). Stufe 2 prüft genau diese
 * IDs unter RLS mit dem unveränderten Filter (Tenant, Mandant, Suchfelder,
 * Filter); nur was dabei sichtbar bleibt, zählt. Geblättert wird wie bisher
 * über Seitenzahlen, jetzt innerhalb der geprüften Treffer; die Seite selbst
 * lädt die Lesestände nur für ihre höchstens 25 Threads.
 */
async function searchPortalInboxThreadsTx(
  tx: TxClient,
  actor: { tenantId: string; clientId: string; contactId: string },
  where: Prisma.PortalInboxThreadWhereInput,
  query: string,
  filters: InboxListFilters,
): Promise<InboxListResult> {
  const candidates = await portalInboxSearchCandidatesTx(tx, query, {
    topic: filters.topic,
    status: filters.status,
    attention: filters.attention,
  });
  const visible =
    candidates.ids.length === 0
      ? []
      : await tx.portalInboxThread.findMany({
          where: { ...where, id: { in: candidates.ids } },
          select: { id: true, lastMessageAt: true },
        });
  visible.sort(compareInboxRecency);
  const total = visible.length;
  const totalPages = listPageCount(total, INBOX_PAGE_SIZE);
  const page = clampListPage(filters.page, total, INBOX_PAGE_SIZE);
  const pageIds = visible
    .slice((page - 1) * INBOX_PAGE_SIZE, page * INBOX_PAGE_SIZE)
    .map((row) => row.id);
  const rows =
    pageIds.length === 0
      ? []
      : await tx.portalInboxThread.findMany({
          where: { ...where, id: { in: pageIds } },
          orderBy: PORTAL_LIST_ORDER,
          select: portalListSelect(actor.contactId),
        });
  return {
    items: rows.map((row) => listItem(row)),
    page,
    pageSize: INBOX_PAGE_SIZE,
    total,
    totalPages,
    portalSearch: { truncated: candidates.truncated, limit: PORTAL_INBOX_SEARCH_CANDIDATE_LIMIT },
  };
}

const STAFF_LIST_SELECT = {
  id: true,
  clientId: true,
  subject: true,
  topic: true,
  status: true,
  attention: true,
  assignedStaffId: true,
  lastMessageAt: true,
  client: { select: { name: true } },
  assignedStaff: { select: { fullName: true } },
} satisfies Prisma.PortalInboxThreadSelect;

/** Anlagen, über die die Kanzlei noch entscheidet, je Vorgang. */
export async function pendingAttachmentCountsTx(
  tx: TxClient,
  tenantId: string,
  threads: ReadonlyArray<{ id: string; clientId: string }>,
): Promise<Map<string, number>> {
  if (threads.length === 0) return new Map();
  // Anlage, Nachricht und Vorgang haben denselben Mandanten; damit greift der Index.
  const rows = await tx.$queryRaw<Array<{ threadId: string; anzahl: number }>>`
    SELECT message.thread_id AS "threadId", count(*)::int AS anzahl
      FROM portal_inbox_attachment attachment
      JOIN portal_inbox_message message
        ON message.tenant_id = attachment.tenant_id
       AND message.client_id = attachment.client_id
       AND message.id = attachment.message_id
     WHERE attachment.tenant_id = ${tenantId}::uuid
       AND attachment.client_id = ANY (${[...new Set(threads.map((thread) => thread.clientId))]}::uuid[])
       AND attachment.decision = 'PENDING_REVIEW'
       AND message.thread_id = ANY (${threads.map((thread) => thread.id)}::uuid[])
     GROUP BY message.thread_id`;
  return new Map(rows.map((row) => [row.threadId, row.anzahl]));
}

type StaffListRow = Prisma.PortalInboxThreadGetPayload<{ select: typeof STAFF_LIST_SELECT }>;
type StaffListPage = { rows: StaffListRow[]; total: number; page: number };

const STAFF_LIST_ORDER = [
  { lastMessageAt: 'desc' },
  { id: 'desc' },
] satisfies Prisma.PortalInboxThreadOrderByWithRelationInput[];

/** Mehr zugewiesene Vorgänge zählt und blättert die Datenbank. */
export const INBOX_OWN_THREADS_LIMIT = 1000;

/**
 * Seite der eigenen Vorgänge. Zählung und Seite brauchten denselben Filter über die Mandanten;
 * hier wählt eine Abfrage alle passenden Vorgänge aus, die zweite lädt die gezeigten über ihre
 * ID. `null`, wenn es mehr als die Grenze sind.
 */
async function staffPageOfOwnThreadsTx(
  tx: TxClient,
  tenantId: string,
  where: Prisma.PortalInboxThreadWhereInput,
  requested: number | undefined,
): Promise<StaffListPage | null> {
  const matching = await tx.portalInboxThread.findMany({
    where,
    orderBy: STAFF_LIST_ORDER,
    take: INBOX_OWN_THREADS_LIMIT + 1,
    select: { id: true },
  });
  const total = matching.length;
  if (total > INBOX_OWN_THREADS_LIMIT) return null;
  const page = clampListPage(requested, total, INBOX_STAFF_PAGE_SIZE);
  const ids = matching
    .slice((page - 1) * INBOX_STAFF_PAGE_SIZE, page * INBOX_STAFF_PAGE_SIZE)
    .map((thread) => thread.id);
  const rows =
    ids.length === 0
      ? []
      : await tx.portalInboxThread.findMany({
          where: { tenantId, id: { in: ids } },
          orderBy: STAFF_LIST_ORDER,
          select: STAFF_LIST_SELECT,
        });
  return { rows, total, page };
}

/** Seite einer beliebig langen Liste; gezählt wird nur, wenn die erste nicht alles zeigt. */
async function staffPageOfThreadsTx(
  tx: TxClient,
  where: Prisma.PortalInboxThreadWhereInput,
  requested: number | undefined,
): Promise<StaffListPage> {
  const load = (page: number) =>
    tx.portalInboxThread.findMany({
      where,
      orderBy: STAFF_LIST_ORDER,
      skip: (page - 1) * INBOX_STAFF_PAGE_SIZE,
      take: INBOX_STAFF_PAGE_SIZE,
      select: STAFF_LIST_SELECT,
    });
  const count = () => tx.portalInboxThread.count({ where });
  if (clampListPage(requested, Infinity, INBOX_STAFF_PAGE_SIZE) === 1) {
    const rows = await load(1);
    return { rows, total: await totalOfFirstRows(rows, INBOX_STAFF_PAGE_SIZE, count), page: 1 };
  }
  const total = await count();
  const page = clampListPage(requested, total, INBOX_STAFF_PAGE_SIZE);
  return { rows: await load(page), total, page };
}

export async function listStaffInboxThreadsTx(
  tx: TxClient,
  session: StaffSession,
  filters: StaffInboxListFilters,
): Promise<InboxListResult> {
  const { tenantId, staffId } = session.user;
  await assertInboxFeatureTx(tx, tenantId);
  const clientAccess = await accessibleClientsWhereFor(tx, session);
  const scope = filters.scope ?? 'mine';
  const query = normalizeQuery(filters.query);
  const where = withClientAccess<Prisma.PortalInboxThreadWhereInput>(
    {
      tenantId,
      ...filteredWhere(filters, 'staff'),
      ...(scope === 'mine'
        ? { assignedStaffId: staffId }
        : scope === 'team'
          ? { assignedStaffId: null }
          : {}),
    },
    clientAccess,
    { tenantId, allowActive: true, anonymizedAt: null, mandateEndedAt: null },
  );
  if (query) return searchStaffInboxThreadsTx(tx, tenantId, where, query, { ...filters, scope });

  const { rows, total, page } =
    (scope === 'mine' && (await staffPageOfOwnThreadsTx(tx, tenantId, where, filters.page))) ||
    (await staffPageOfThreadsTx(tx, where, filters.page));
  const pending = await pendingAttachmentCountsTx(tx, tenantId, rows);
  return {
    items: rows.map((row) => listItem(row, pending.get(row.id) ?? 0)),
    page,
    pageSize: INBOX_STAFF_PAGE_SIZE,
    total,
    totalPages: listPageCount(total, INBOX_STAFF_PAGE_SIZE),
  };
}

/**
 * Staff-Suche im Posteingang (ACCESS-SEARCH-SCOPE-001, Review-Finding P-10).
 * Stufe 1 liefert die jüngsten sichtbaren Treffer mit allen Listenfiltern
 * (höchstens `STAFF_INBOX_SEARCH_CANDIDATE_LIMIT`). Stufe 2 lädt genau diese
 * IDs in EINER Abfrage unter RLS mit dem unveränderten Filter; nur was RLS und
 * Filter zulassen, zählt und erscheint. Zählung und Laden bleiben auf die Grenze
 * begrenzt (Welle 15: vorher bis zu zwei Minuten bei 100.000 Threads).
 * Geblättert wird per Keyset (letzte Aktivität, ID) innerhalb dieser Treffer;
 * ältere Treffer jenseits der Grenze meldet `truncated`.
 */
async function searchStaffInboxThreadsTx(
  tx: TxClient,
  tenantId: string,
  where: Prisma.PortalInboxThreadWhereInput,
  query: string,
  filters: StaffInboxListFilters & { scope: 'mine' | 'team' | 'all' },
): Promise<InboxListResult> {
  const candidates = await staffInboxSearchCandidatesTx(tx, query, {
    topic: filters.topic,
    status: filters.status,
    attention: filters.attention,
    scope: filters.scope,
  });
  const visible =
    candidates.ids.length === 0
      ? []
      : await tx.portalInboxThread.findMany({
          where: { ...where, id: { in: candidates.ids } },
          select: STAFF_LIST_SELECT,
        });
  visible.sort(compareInboxRecency);
  const cursor = parseInboxCursor(filters.cursor);
  const remaining = cursor
    ? visible.filter((row) => compareInboxRecency(cursor, row) < 0)
    : visible;
  const rows = remaining.slice(0, INBOX_STAFF_PAGE_SIZE);
  const last = rows.at(-1);
  const pending = await pendingAttachmentCountsTx(tx, tenantId, rows);
  return {
    items: rows.map((row) => listItem(row, pending.get(row.id) ?? 0)),
    page: 1,
    pageSize: INBOX_STAFF_PAGE_SIZE,
    total: visible.length,
    totalPages: 1,
    search: {
      truncated: candidates.truncated,
      limit: STAFF_INBOX_SEARCH_CANDIDATE_LIMIT,
      cursor: cursor ? encodeInboxCursor(cursor) : null,
      nextCursor: last && remaining.length > rows.length ? encodeInboxCursor(last) : null,
    },
  };
}

const isWithheldDecision = (
  decision: string,
): decision is Exclude<InboxAttachmentView['decision'], 'ACCEPTED'> =>
  ['PENDING_REVIEW', 'REJECTED', 'BLOCKED'].includes(decision);

function attachmentView(
  attachment: {
    id: string;
    originalName: string;
    mimeType: string;
    sizeBytes: bigint;
    scanStatus: 'PENDING' | 'CLEAN' | 'BLOCKED';
    decision: 'PENDING_REVIEW' | 'ACCEPTED' | 'REJECTED' | 'BLOCKED';
    acceptedDocumentId: string | null;
    rejectionReason: string | null;
  },
  surface: 'portal' | 'staff',
): InboxAttachmentView {
  const downloadable =
    attachment.scanStatus === 'CLEAN' &&
    (attachment.decision === 'PENDING_REVIEW' || attachment.decision === 'ACCEPTED');
  return {
    id: attachment.id,
    originalName: attachment.originalName,
    mimeType: attachment.mimeType,
    sizeBytes: attachment.sizeBytes.toString(),
    scanStatus: attachment.scanStatus,
    decision: attachment.decision,
    acceptedDocumentId: attachment.acceptedDocumentId,
    rejectionReason: attachment.rejectionReason,
    downloadHref: downloadable ? `/api/${surface}/inbox/attachments/${attachment.id}` : null,
  };
}

async function staffNamesTx(
  tx: TxClient,
  staffIds: string[],
  surface: 'portal' | 'staff',
): Promise<Map<string, string>> {
  if (surface === 'portal') return portalStaffNamesTx(tx, staffIds);
  const staff = await tx.staffUser.findMany({
    where: { id: { in: staffIds } },
    select: { id: true, fullName: true },
  });
  return new Map(staff.map((entry) => [entry.id, entry.fullName]));
}

async function hydrateMessagesTx(
  tx: TxClient,
  rows: Array<{
    id: string;
    authorType: 'STAFF' | 'CLIENT_CONTACT';
    authorId: string;
    body: string;
    createdAt: Date;
    attachments: Array<{
      id: string;
      originalName: string;
      mimeType: string;
      sizeBytes: bigint;
      scanStatus: 'PENDING' | 'CLEAN' | 'BLOCKED';
      decision: 'PENDING_REVIEW' | 'ACCEPTED' | 'REJECTED' | 'BLOCKED';
      acceptedDocumentId: string | null;
      rejectionReason: string | null;
    }>;
  }>,
  surface: 'portal' | 'staff',
): Promise<InboxMessageView[]> {
  const staffIds = rows.filter((row) => row.authorType === 'STAFF').map((row) => row.authorId);
  const contactIds = rows
    .filter((row) => row.authorType === 'CLIENT_CONTACT')
    .map((row) => row.authorId);
  const staff = staffIds.length ? await staffNamesTx(tx, [...new Set(staffIds)], surface) : [];
  const contacts = contactIds.length
    ? await tx.clientContact.findMany({
        where: { id: { in: [...new Set(contactIds)] } },
        select: { id: true, fullName: true },
      })
    : [];
  const names = new Map([
    ...staff,
    ...contacts.map((entry) => [entry.id, entry.fullName] as const),
  ]);
  return rows.map((row) => ({
    id: row.id,
    authorType: row.authorType,
    authorName:
      names.get(row.authorId) ?? (row.authorType === 'STAFF' ? 'Kanzlei' : 'Portal-Kontakt'),
    body: row.body,
    createdAt: row.createdAt,
    attachments: row.attachments.map((attachment) => attachmentView(attachment, surface)),
  }));
}

const DETAIL_MESSAGES_CAP = 500;

const DETAIL_SELECT = {
  id: true,
  clientId: true,
  subject: true,
  topic: true,
  status: true,
  attention: true,
  assignedStaffId: true,
  lastMessageAt: true,
  resolvedAt: true,
  client: { select: { name: true } },
  createdByContact: { select: { fullName: true } },
} satisfies Prisma.PortalInboxThreadSelect;

async function detailFromRowTx(
  tx: TxClient,
  row: Prisma.PortalInboxThreadGetPayload<{ select: typeof DETAIL_SELECT }> & {
    assignedStaff?: { fullName: string } | null;
  },
  surface: 'portal' | 'staff',
): Promise<InboxThreadDetail> {
  const where = { threadId: row.id };
  const messages = await tx.portalInboxMessage.findMany({
    where,
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: DETAIL_MESSAGES_CAP,
    select: {
      id: true,
      authorType: true,
      authorId: true,
      body: true,
      createdAt: true,
      attachments: {
        orderBy: [{ position: 'asc' }, { id: 'asc' }],
        select: {
          id: true,
          originalName: true,
          mimeType: true,
          sizeBytes: true,
          scanStatus: true,
          decision: true,
          acceptedDocumentId: true,
          rejectionReason: true,
        },
      },
    },
  });
  return {
    ...listItem(row),
    createdByContactName: row.createdByContact.fullName,
    resolvedAt: row.resolvedAt,
    messageCount: await cappedTotal(messages, DETAIL_MESSAGES_CAP, () =>
      tx.portalInboxMessage.count({ where }),
    ),
    messages: await hydrateMessagesTx(tx, messages.reverse(), surface),
  };
}

/**
 * DOC-PORTAL-SHARING-001: Den Abruf einer übernommenen Anlage weist der Server ab,
 * sobald die Kanzlei die Freigabe des Dokuments zurücknimmt. Dann steht auch kein Link.
 */
async function removeWithdrawnDownloadsTx(tx: TxClient, detail: InboxThreadDetail): Promise<void> {
  const accepted = detail.messages
    .flatMap((message) => message.attachments)
    .filter((attachment) => attachment.decision === 'ACCEPTED');
  const ids = accepted.flatMap((attachment) => attachment.acceptedDocumentId ?? []);
  const documents = ids.length
    ? await tx.document.findMany({
        where: {
          id: { in: ids },
          clientId: detail.clientId,
          deletedAt: null,
          sharedWithClientAt: { not: null },
        },
        select: { id: true },
      })
    : [];
  const shared = new Set(documents.map((document) => document.id));
  for (const attachment of accepted) {
    if (!shared.has(attachment.acceptedDocumentId ?? '')) attachment.downloadHref = null;
  }
}

export async function getPortalInboxThreadTx(
  tx: TxClient,
  actor: { tenantId: string; clientId: string; contactId: string },
  threadId: string,
): Promise<InboxThreadDetail | null> {
  await assertActivePortalInboxIdentityTx(tx, actor);
  const row = await tx.portalInboxThread.findFirst({
    where: { id: threadId, tenantId: actor.tenantId, clientId: actor.clientId },
    select: DETAIL_SELECT,
  });
  if (!row) return null;
  const detail = await detailFromRowTx(tx, row, 'portal');
  await removeWithdrawnDownloadsTx(tx, detail);
  const receipts = await tx.$queryRaw<
    Array<{
      attachmentId: string;
      messageId: string;
      originalName: string;
      mimeType: string;
      sizeBytes: bigint;
      decision: string;
      rejectionReason: string | null;
      scanStatus: 'PENDING' | 'CLEAN' | 'BLOCKED';
    }>
  >`
    SELECT
      "attachment_id" AS "attachmentId",
      "message_id" AS "messageId",
      "original_name" AS "originalName",
      "mime_type" AS "mimeType",
      "size_bytes" AS "sizeBytes",
      "decision"::text AS "decision",
      "rejection_reason" AS "rejectionReason",
      "scan_status"::text AS "scanStatus"
    FROM app.portal_inbox_attachment_receipts(
      ${actor.tenantId}::uuid,
      ${threadId}::uuid
    )
  `;
  const messageById = new Map(detail.messages.map((message) => [message.id, message]));
  for (const receipt of receipts) {
    // Was die Abfrage oben nicht sah, kennt nur diese Projektion: ungeprüfte, abgewiesene und
    // abgelehnte Dateien, dazu solche, deren Prüfung seither fertig wurde. Unbekannte
    // Entscheidungen bleiben verborgen.
    if (!isWithheldDecision(receipt.decision)) continue;
    const message = messageById.get(receipt.messageId);
    if (!message || message.attachments.some((item) => item.id === receipt.attachmentId)) continue;
    const { attachmentId: id, decision } = receipt;
    message.attachments.push(
      attachmentView({ ...receipt, id, decision, acceptedDocumentId: null }, 'portal'),
    );
  }
  return detail;
}

/**
 * DOC-UPLOAD-JOURNAL-001: Eine unterbrochene Übernahme wird nur mit Titel und
 * Typ des ersten Versuchs fortgesetzt. Die Kanzleiansicht braucht beide Angaben
 * auch nach dem Neuladen; der Portalseite bleiben sie verborgen.
 */
async function attachBegunAcceptancesTx(tx: TxClient, detail: InboxThreadDetail): Promise<void> {
  const attachments = detail.messages.flatMap((message) => message.attachments);
  const begunIds = attachments.flatMap((attachment) =>
    attachment.decision === 'PENDING_REVIEW' && attachment.acceptedDocumentId
      ? [attachment.acceptedDocumentId]
      : [],
  );
  const documents = begunIds.length
    ? await tx.document.findMany({
        where: { id: { in: begunIds }, clientId: detail.clientId, deletedAt: null },
        select: { id: true, title: true, documentType: { select: { id: true, name: true } } },
      })
    : [];
  const begun = new Map(documents.map((document) => [document.id, document]));
  for (const attachment of attachments) {
    const document =
      attachment.decision === 'PENDING_REVIEW' && attachment.acceptedDocumentId
        ? begun.get(attachment.acceptedDocumentId)
        : undefined;
    attachment.begunAcceptance = document?.documentType
      ? {
          title: document.title,
          documentTypeId: document.documentType.id,
          documentTypeName: document.documentType.name,
        }
      : null;
  }
}

export async function getStaffInboxThreadTx(
  tx: TxClient,
  session: StaffSession,
  threadId: string,
): Promise<InboxThreadDetail | null> {
  const row = await tx.portalInboxThread.findFirst({
    where: { id: threadId, tenantId: session.user.tenantId },
    select: { ...DETAIL_SELECT, assignedStaff: { select: { fullName: true } } },
  });
  if (!row) return null;
  await assertStaffInboxClientTx(tx, session, row.clientId);
  const detail = await detailFromRowTx(tx, row, 'staff');
  await attachBegunAcceptancesTx(tx, detail);
  return detail;
}

export async function countPortalInboxNeedsClientTx(
  tx: TxClient,
  actor: { tenantId: string; clientId: string; contactId: string },
): Promise<number> {
  await assertActivePortalInboxIdentityTx(tx, actor);
  return tx.portalInboxThread.count({
    where: {
      tenantId: actor.tenantId,
      clientId: actor.clientId,
      status: 'OPEN',
      attention: 'CLIENT',
    },
  });
}
