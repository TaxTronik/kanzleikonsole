import type { TxClient } from '@taxtronik/db';
import { documentVersionMime } from '@taxtronik/db/document-version-mime';
import { clampListPage } from '@/lib/list-page';

export interface ReminderHistoryOptions {
  commentsPage?: number;
  attachmentsPage?: number;
}

/** Called only after the root ticket ACL; latest history is page one. */
export async function loadReminderHistoryTx(
  tx: TxClient,
  tenantId: string,
  reminderId: string,
  options: ReminderHistoryOptions,
) {
  const commentsWhere = { tenantId, reminderId };
  const attachmentsWhere = { tenantId, reminderId, deletedAt: null };
  const commentsTotal = await tx.clientReminderNote.count({ where: commentsWhere });
  const attachmentsTotal = await tx.document.count({ where: attachmentsWhere });
  const commentsPageSize = 200;
  const attachmentsPageSize = 50;
  const commentsPage = clampListPage(options.commentsPage, commentsTotal, commentsPageSize);
  const attachmentsPage = clampListPage(
    options.attachmentsPage,
    attachmentsTotal,
    attachmentsPageSize,
  );
  const discussion = await tx.clientReminderNote.findMany({
    where: commentsWhere,
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: commentsPageSize,
    skip: (commentsPage - 1) * commentsPageSize,
    select: { id: true, staffId: true, body: true, createdAt: true },
  });
  const attachments = await tx.document.findMany({
    where: attachmentsWhere,
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: attachmentsPageSize,
    skip: (attachmentsPage - 1) * attachmentsPageSize,
    select: {
      id: true,
      title: true,
      mimeType: true,
      createdAt: true,
      ownerStaffId: true,
      versions: { orderBy: { versionNo: 'desc' }, take: 1, select: { mimeType: true } },
    },
  });
  return {
    discussion: discussion.reverse(),
    attachments: attachments.reverse().map(({ versions, ...document }) => ({
      ...document,
      mimeType: documentVersionMime(document, versions[0]),
    })),
    pagination: {
      commentsPage,
      commentsTotal,
      commentsPageSize,
      attachmentsPage,
      attachmentsTotal,
      attachmentsPageSize,
    },
  };
}
