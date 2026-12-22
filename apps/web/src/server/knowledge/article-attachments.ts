// Fachkatalog: DOC-VERSION-IMMUTABILITY-001
//
// Anhänge eines Wissensartikels mit dem Dateityp der neuesten Fassung. Ausgeliefert
// wird immer die neueste Fassung (api/staff/knowledge/attachments/[id]);
// kb_attachment.mime_type kennt nur die erste.

import type { Prisma } from '@prisma/client';
import { documentVersionMime } from '@taxtronik/db/document-version-mime';

export const ARTICLE_ATTACHMENTS = {
  orderBy: { createdAt: 'asc' },
  select: {
    id: true,
    displayName: true,
    document: {
      select: {
        mimeType: true,
        versions: { orderBy: { versionNo: 'desc' }, take: 1, select: { mimeType: true } },
      },
    },
  },
} satisfies Prisma.KbArticle$attachmentsArgs;

type AttachmentRow = Prisma.KbAttachmentGetPayload<{ select: typeof ARTICLE_ATTACHMENTS.select }>;

export interface ArticleAttachment {
  id: string;
  displayName: string;
  mimeType: string;
}

export function articleAttachment({ id, displayName, document }: AttachmentRow): ArticleAttachment {
  return { id, displayName, mimeType: documentVersionMime(document, document.versions[0]) };
}
