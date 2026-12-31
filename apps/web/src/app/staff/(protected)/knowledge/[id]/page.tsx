import { notFound } from 'next/navigation';
import Link from 'next/link';
import {
  ArrowLeft,
  CalendarDays,
  Download,
  FileText,
  Image as ImageIcon,
  Paperclip,
  Pencil,
  UserRound,
} from 'lucide-react';
import { requireStaffPage } from '@/server/auth/staff-page';
import { requireStaffModulePage } from '@/server/settings/module-page';
import { withTenantContext } from '@taxtronik/db';
import { isStaffAdmin } from '@/server/auth/rbac';
import { ARTICLE_ATTACHMENTS, articleAttachment } from '@/server/knowledge/article-attachments';
import { DeleteArticleForm } from './delete-article-form';
import { MarkdownContent } from '@/components/markdown-content';
import { fmtDateShort } from '@/lib/fmt';
import { notFoundUnlessUuid } from '@/lib/page-uuid';

export default async function KbArticlePage({ params }: { params: Promise<{ id: string }> }) {
  const session = await requireStaffPage();
  await requireStaffModulePage('knowledge');

  const { id } = await params;
  notFoundUnlessUuid(id);
  const { tenantId, staffId } = session.user;

  const article = await withTenantContext(
    { tenantId, actorId: staffId, actorType: 'STAFF' },
    async (tx) => {
      const a = await tx.kbArticle.findUnique({
        where: { id },
        include: {
          category: { select: { name: true } },
          attachments: ARTICLE_ATTACHMENTS,
        },
      });
      if (a) {
        const author = await tx.staffUser.findFirst({
          where: { id: a.authorId },
          select: { fullName: true },
        });
        // Am Prisma-Client vorbei: Dessen @updatedAt setzte sonst bei jedem Aufruf
        // „Aktualisiert“ und die Reihenfolge der Artikelliste neu.
        await tx.$executeRaw`UPDATE kb_article SET view_count = view_count + 1 WHERE id = ${id}::uuid`;
        return {
          ...a,
          attachments: a.attachments.map(articleAttachment),
          authorName: author?.fullName ?? 'Unbekannter Verfasser',
        };
      }
      return null;
    },
  );

  if (!article) notFound();

  return (
    <div className="mx-auto max-w-6xl p-4 sm:p-8">
      <div className="mb-6 grid grid-cols-[auto_minmax(0,1fr)] items-start gap-3 lg:grid-cols-[auto_minmax(0,1fr)_auto]">
        <Link
          href="/staff/knowledge"
          aria-label="Zurück"
          className="text-disabled hover:text-secondary mt-1"
        >
          <ArrowLeft className="h-5 w-5" />
        </Link>
        <div className="min-w-0 [overflow-wrap:anywhere]">
          <div className="flex flex-wrap items-center gap-3 mb-1">
            <h1 className="text-2xl font-bold text-primary">{article.title}</h1>
            {!article.published && <span className="badge-gray">Entwurf</span>}
          </div>
          <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-muted">
            <span>{article.category?.name ?? 'Ohne Kategorie'}</span>
            <span className="inline-flex items-center gap-1.5">
              <UserRound className="h-4 w-4" />
              Verfasst von {article.authorName}
            </span>
            <span className="inline-flex items-center gap-1.5">
              <CalendarDays className="h-4 w-4" />
              Erstellt am {fmtDateShort(article.createdAt)}
            </span>
            <span>Aktualisiert {fmtDateShort(article.updatedAt)}</span>
            <span>{article.viewCount} Aufrufe</span>
          </div>
        </div>
        <div className="col-span-full flex flex-wrap gap-2 lg:col-span-1">
          <Link
            href={`/staff/knowledge/${article.id}/edit`}
            className="btn-secondary text-xs py-1.5"
          >
            <Pencil className="h-3.5 w-3.5" />
            Bearbeiten
          </Link>
          {isStaffAdmin(session) && (
            <DeleteArticleForm
              id={article.id}
              title={article.title}
              attachments={article.attachments.length}
            />
          )}
        </div>
      </div>

      <MarkdownContent
        as="article"
        className="card prose max-w-none p-10 [&_a:hover]:underline [&_a]:text-brand-700 [&_blockquote]:border-l-4 [&_blockquote]:border-strong [&_blockquote]:pl-4 [&_blockquote]:text-secondary [&_code]:rounded [&_code]:bg-gray-100 [&_code]:px-1 [&_h1]:text-2xl [&_h1]:font-bold [&_h2]:mb-2 [&_h2]:mt-6 [&_h2]:text-xl [&_h2]:font-semibold [&_h3]:text-lg [&_h3]:font-semibold [&_img]:my-8 [&_img]:max-h-[44rem] [&_img]:max-w-full [&_img]:rounded-xl [&_img]:border [&_img]:border-default [&_img]:object-contain [&_li]:my-1 [&_ol]:ml-6 [&_ol]:list-decimal [&_p]:my-3 [&_pre]:overflow-x-auto [&_pre]:rounded [&_pre]:bg-gray-100 [&_pre]:p-3 [&_ul]:ml-6 [&_ul]:list-disc"
        source={article.body}
      />

      {article.attachments.length > 0 && (
        <section className="card mt-6 p-6">
          <div className="mb-4 flex items-center gap-2">
            <Paperclip className="h-4 w-4 text-muted" />
            <h2 className="text-sm font-semibold text-primary">
              Anhänge ({article.attachments.length})
            </h2>
          </div>
          <ul className="grid gap-2 sm:grid-cols-2">
            {article.attachments.map((attachment) => {
              const isImage = attachment.mimeType.startsWith('image/');
              return (
                <li key={attachment.id}>
                  <a
                    href={`/api/staff/knowledge/attachments/${attachment.id}?download=1`}
                    className="flex items-center gap-3 rounded-lg border border-default px-4 py-3 text-sm text-secondary hover:bg-gray-50 hover:text-primary"
                  >
                    {isImage ? (
                      <ImageIcon className="h-5 w-5 shrink-0 text-blue-600" />
                    ) : (
                      <FileText className="h-5 w-5 shrink-0 text-violet-600" />
                    )}
                    <span className="min-w-0 flex-1 truncate">{attachment.displayName}</span>
                    <Download className="h-4 w-4 shrink-0 text-muted" />
                  </a>
                </li>
              );
            })}
          </ul>
        </section>
      )}
    </div>
  );
}
