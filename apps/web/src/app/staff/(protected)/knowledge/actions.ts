'use server';

import { z } from 'zod';
import { slugify as slugifyLib } from '@/lib/slugify';
import { loadListPage, searchTerm, type ListPage, type ListParam } from '@/lib/list-page';
import { randomBytes } from 'node:crypto';
import { redirect } from 'next/navigation';
import { revalidatePath } from 'next/cache';
import { Prisma } from '@prisma/client';
import { withTenantContext, type TxClient } from '@taxtronik/db';
import { isUniqueViolation } from '@taxtronik/db/database-error';
import {
  staffAction,
  staffActionGuard,
  withStaffModule,
  ActionError,
  parseFormData,
  type ActionResult as BaseActionResult,
  type StaffCtx,
} from '@/server/actions/staff-action';
import { audit } from '@/server/actions/audit';
import { articleUsageTx, removeArticleLinksTx } from '@/server/knowledge/article-links';
import { parseSearchSnippet, type SnippetSegment } from './search-snippet';

const withKnowledgeStaff = withStaffModule('knowledge');

export type ActionResult = BaseActionResult;

function slugify(s: string): string {
  return slugifyLib(s, { separator: '-', maxLength: 80 }) || 'eintrag';
}

const CategorySchema = z.object({
  name: z.string().min(1).max(200),
  parentId: z.string().uuid().optional().or(z.literal('')),
});

export async function createCategoryAction(
  _prev: ActionResult | null,
  formData: FormData,
): Promise<ActionResult> {
  const parsed = parseFormData(CategorySchema, formData);
  if (!parsed.ok) return parsed;
  const slug = slugify(parsed.data.name);

  // Kategorien sind Wissensstruktur — Pflege via ADMIN/PARTNER, Artikel können
  // alle Mitarbeiter schreiben.
  return withKnowledgeStaff(
    async (tx, { tenantId, ctx }) => {
      // Q-4: parentId muss zum Tenant gehören. RLS filtert Lesepfade, aber
      // der FK akzeptiert jede UUID, die im DB-Cluster existiert — sonst kann
      // ein UI-Bug (oder ein direkter API-Call mit fremder parentId) eine
      // Kategorie unter einer Cross-Tenant-Eltern-Kategorie verankern.
      // Symmetrisch zu M-1.
      if (parsed.data.parentId) {
        const parent = await tx.kbCategory.findFirst({
          where: { id: parsed.data.parentId },
          select: { id: true },
        });
        if (!parent) throw new ActionError('Übergeordnete Kategorie nicht in diesem Tenant.');
      }
      const cat = await tx.kbCategory.create({
        data: {
          tenantId,
          name: parsed.data.name,
          slug,
          parentId: parsed.data.parentId || null,
        },
      });
      await audit(tx, ctx, {
        action: 'kb.category.create',
        resourceType: 'kb_category',
        resourceId: cat.id,
        after: { name: parsed.data.name, slug },
      });
    },
    { requireAdmin: true, revalidate: '/staff/knowledge' },
  );
}

const AttachmentIdsSchema = z
  .string()
  .max(20_000)
  .optional()
  .default('[]')
  .transform((raw, ctx) => {
    try {
      return JSON.parse(raw) as unknown;
    } catch {
      ctx.addIssue({ code: 'custom', message: 'Anhangsliste ist ungültig.' });
      return z.NEVER;
    }
  })
  .pipe(z.array(z.string().uuid()).max(50))
  .transform((ids) => [...new Set(ids)]);

const ArticleSchema = z
  .object({
    title: z.string().min(1).max(300),
    body: z.string().min(1).max(100000),
    categoryId: z.string().uuid().optional().or(z.literal('')),
    published: z.enum(['1', 'on', 'true']).optional(),
    attachmentIds: AttachmentIdsSchema,
    attachmentDraftToken: z.string().uuid().optional().or(z.literal('')),
  })
  .superRefine((article, ctx) => {
    if (article.attachmentIds.length > 0 && !article.attachmentDraftToken) {
      ctx.addIssue({
        code: 'custom',
        path: ['attachmentDraftToken'],
        message: 'Anhangszuordnung fehlt.',
      });
    }
  });

type ArticleInput = z.infer<typeof ArticleSchema>;

/** categoryId Tenant-Sanity, falls gesetzt (symmetrisch zu Q-4). */
async function assertCategoryTx(tx: TxClient, categoryId: string | undefined): Promise<void> {
  if (!categoryId) return;
  const cat = await tx.kbCategory.findFirst({
    where: { id: categoryId },
    select: { id: true },
  });
  if (!cat) throw new ActionError('Kategorie nicht in diesem Tenant.');
}

async function createArticleTx(
  tx: TxClient,
  g: StaffCtx,
  data: ArticleInput,
  slug: string,
): Promise<string> {
  await assertCategoryTx(tx, data.categoryId);
  const article = await tx.kbArticle.create({
    data: {
      tenantId: g.tenantId,
      title: data.title,
      slug,
      body: data.body,
      categoryId: data.categoryId || null,
      published: !!data.published,
      authorId: g.staffId,
    },
  });
  if (data.attachmentIds.length > 0) {
    if (!data.attachmentDraftToken) {
      throw new ActionError('Anhangszuordnung fehlt. Bitte Seite neu laden.');
    }
    const claimed = await tx.kbAttachment.updateMany({
      where: {
        id: { in: data.attachmentIds },
        tenantId: g.tenantId,
        articleId: null,
        draftToken: data.attachmentDraftToken,
        uploadedBy: g.staffId,
      },
      data: { articleId: article.id },
    });
    if (claimed.count !== data.attachmentIds.length) {
      throw new ActionError(
        'Mindestens ein Anhang gehört nicht zu diesem Artikelentwurf. Bitte Seite neu laden.',
      );
    }
  }
  await audit(tx, g, {
    action: 'kb.article.create',
    resourceType: 'kb_article',
    resourceId: article.id,
    after: {
      title: data.title,
      slug,
      published: !!data.published,
      attachmentCount: data.attachmentIds.length,
    },
  });
  return article.id;
}

export async function createArticleAction(
  _prev: ActionResult | null,
  formData: FormData,
): Promise<ActionResult> {
  const result = await staffAction({
    guard: { module: 'knowledge' },
    parse: () => parseFormData(ArticleSchema, formData),
    run: async (g, data) => {
      const baseSlug = slugify(data.title);
      // Q-6: Der Unique-Index entscheidet über den Slug. Sein Konflikt bricht die
      // Transaktion ab (25P02), deshalb beginnt jeder Versuch eine neue.
      for (let attempt = 0; attempt < 5; attempt++) {
        const slug = attempt === 0 ? baseSlug : `${baseSlug}-${randomBytes(2).toString('hex')}`;
        try {
          return {
            id: await withTenantContext(g.ctx, (tx) => createArticleTx(tx, g, data, slug)),
          };
        } catch (error) {
          if (!isUniqueViolation(error)) throw error;
        }
      }
      return {
        ok: false,
        error: 'Der Artikel konnte nicht angelegt werden. Bitte einen anderen Titel wählen.',
      };
    },
    revalidate: '/staff/knowledge',
  });
  if (!result.ok) return result;
  redirect(`/staff/knowledge/${result.id}`); // wirft (never) — NACH der Tx
}

const UpdateArticleSchema = ArticleSchema.extend({
  id: z.string().uuid(),
  /** `updatedAt` des Artikels beim Öffnen des Formulars. */
  expectedUpdatedAt: z.iso.datetime().transform((value) => new Date(value)),
});

export async function updateArticleAction(
  _prev: ActionResult | null,
  formData: FormData,
): Promise<ActionResult> {
  const result = await staffAction({
    guard: { module: 'knowledge' },
    parse: () => parseFormData(UpdateArticleSchema, formData),
    run: async ({ tenantId, staffId, ctx }, data) => {
      const attachmentDraftToken = data.attachmentDraftToken;
      if (data.attachmentIds.length > 0 && !attachmentDraftToken) {
        return { ok: false, error: 'Anhangszuordnung fehlt. Bitte Seite neu laden.' };
      }

      await withTenantContext(ctx, async (tx) => {
        const before = await tx.kbArticle.findUnique({ where: { id: data.id } });
        if (!before) throw new ActionError('Artikel nicht gefunden.');
        await assertCategoryTx(tx, data.categoryId);
        // Nur auf dem geöffneten Stand speichern, sonst ginge die Fassung einer
        // anderen Person verloren.
        const updated = await tx.kbArticle.updateMany({
          where: { id: data.id, updatedAt: data.expectedUpdatedAt },
          data: {
            title: data.title,
            body: data.body,
            categoryId: data.categoryId || null,
            published: !!data.published,
          },
        });
        if (updated.count === 0) {
          throw new ActionError(
            'Der Artikel wurde inzwischen geändert. Bitte die eigenen Änderungen sichern und die Seite neu laden.',
          );
        }
        if (data.attachmentIds.length > 0) {
          const attachments = await tx.kbAttachment.findMany({
            where: { id: { in: data.attachmentIds }, tenantId },
            select: { id: true, articleId: true, draftToken: true, uploadedBy: true },
          });
          const valid = attachments.every(
            (attachment) =>
              attachment.articleId === data.id ||
              (attachment.articleId === null &&
                attachment.uploadedBy === staffId &&
                attachment.draftToken === attachmentDraftToken),
          );
          if (attachments.length !== data.attachmentIds.length || !valid) {
            throw new ActionError(
              'Mindestens ein Anhang gehört nicht zu diesem Artikel. Bitte Seite neu laden.',
            );
          }
          await tx.kbAttachment.updateMany({
            where: {
              id: { in: data.attachmentIds },
              tenantId,
              articleId: null,
              draftToken: attachmentDraftToken,
              uploadedBy: staffId,
            },
            data: { articleId: data.id },
          });
        }
        await audit(tx, ctx, {
          action: 'kb.article.update',
          resourceType: 'kb_article',
          resourceId: data.id,
          before: { title: before.title, published: before.published },
          after: {
            title: data.title,
            published: !!data.published,
            attachmentCount: data.attachmentIds.length,
          },
        });
      });
      revalidatePath(`/staff/knowledge/${data.id}`);
      return { id: data.id };
    },
    revalidate: '/staff/knowledge',
  });
  if (!result.ok) return result;
  redirect(`/staff/knowledge/${result.id}`); // wirft (never) — NACH der Tx
}

/** KNOWLEDGE-CONTEXT-001: Verwendungen als Leitfaden, für die Rückfrage vor dem Löschen. */
export async function articleUsageAction(input: { id: string }) {
  const parsed = z.object({ id: z.string().uuid() }).safeParse(input);
  if (!parsed.success) return { ok: false as const, error: 'Artikel nicht gefunden.' };
  return withKnowledgeStaff(async (tx) => ({ usage: await articleUsageTx(tx, parsed.data.id) }), {
    requireAdmin: true,
  });
}

export async function deleteArticleAction(
  _prev: ActionResult | null,
  formData: FormData,
): Promise<ActionResult> {
  const result = await staffAction({
    guard: { requireAdmin: true, module: 'knowledge' },
    // S2: UUID-Validation.
    parse: () => parseFormData(z.object({ id: z.string().uuid() }), formData),
    run: async ({ ctx }, { id }) => {
      await withTenantContext(ctx, async (tx) => {
        const before = await tx.kbArticle.findUnique({ where: { id } });
        if (!before) throw new ActionError('Artikel nicht gefunden.');
        await tx.kbArticle.delete({ where: { id } });
        // KNOWLEDGE-CONTEXT-001: ohne verwaiste Verweise in Vorlagen und Vorgängen.
        const removedLinks = await removeArticleLinksTx(tx, id);
        await audit(tx, ctx, {
          action: 'kb.article.delete',
          resourceType: 'kb_article',
          resourceId: id,
          before: { title: before.title },
          after: { removedLinks },
        });
      });
    },
    revalidate: '/staff/knowledge',
  });
  if (!result.ok) return result;
  redirect('/staff/knowledge'); // wirft (never) — NACH der Tx
}

export interface SearchHit {
  id: string;
  title: string;
  slug: string;
  /**
   * Klartextsegmente statt HTML (Stored-XSS-Schutz, C1): ts_headline escapet
   * den Artikeltext nicht. Die Seite rendert die Segmente als Textknoten.
   */
  snippet: SnippetSegment[];
  rank: number;
  categoryName: string | null;
  authorName: string;
  createdAt: Date;
  /** Entwürfe sind auffindbar wie über ihre Adresse und tragen das Kennzeichen „Entwurf“. */
  published: boolean;
}

const SEARCH_PAGE_SIZE = 30;

/**
 * Volltextsuche mit ts_rank + ts_headline für Snippet, seitenweise mit Trefferzahl.
 * Query wird per `plainto_tsquery` aus User-Input erzeugt (sicher gegen TS-Syntax-Injection).
 * StartSel/StopSel entsprechen SNIPPET_START_SEL/SNIPPET_STOP_SEL (search-snippet.ts).
 */
export async function searchArticles(
  query: string,
  page?: ListParam,
): Promise<ListPage<SearchHit>> {
  const g = await staffActionGuard({ module: 'knowledge' });
  const q = searchTerm(query);
  if (!g.ok || !q) return { rows: [], page: 1, pageSize: SEARCH_PAGE_SIZE, totalCount: 0 };

  return withTenantContext(
    g.ctx,
    (tx) =>
      loadListPage(page, SEARCH_PAGE_SIZE, {
        count: () => countArticleHitsTx(tx, q),
        load: (range) => loadArticleHitsTx(tx, q, range),
      }),
    { isolationLevel: 'RepeatableRead' },
  );
}

const matches = (q: string) => Prisma.sql`a.search_vec @@ plainto_tsquery('german', ${q})`;

async function countArticleHitsTx(tx: TxClient, q: string): Promise<number> {
  const [row] = await tx.$queryRaw<Array<{ count: number }>>`
    SELECT count(*)::int AS count FROM kb_article a WHERE ${matches(q)}`;
  return row?.count ?? 0;
}

async function loadArticleHitsTx(
  tx: TxClient,
  q: string,
  { skip, take }: { skip: number; take: number },
): Promise<SearchHit[]> {
  const rows = await tx.$queryRaw<
    Array<{
      id: string;
      title: string;
      slug: string;
      snippet: string;
      rank: number;
      category_name: string | null;
      author_name: string;
      created_at: Date;
      published: boolean;
    }>
  >`
      SELECT
        a.id,
        a.title,
        a.slug,
        ts_headline(
          'german',
          a.body,
          plainto_tsquery('german', ${q}),
          'StartSel=<mark>, StopSel=</mark>, MaxFragments=2, MaxWords=20, MinWords=8'
        ) AS snippet,
        ts_rank(a.search_vec, plainto_tsquery('german', ${q})) AS rank,
        c.name AS category_name,
        COALESCE(s.full_name, 'Unbekannter Verfasser') AS author_name,
        a.created_at,
        a.published
      FROM kb_article a
      LEFT JOIN kb_category c ON c.id = a.category_id
      LEFT JOIN staff_user s ON s.id = a.author_id AND s.tenant_id = a.tenant_id
      WHERE ${matches(q)}
      ORDER BY rank DESC, a.id
      LIMIT ${take} OFFSET ${skip}
    `;
  return rows.map((r) => ({
    id: r.id,
    title: r.title,
    slug: r.slug,
    snippet: parseSearchSnippet(r.snippet),
    rank: r.rank,
    categoryName: r.category_name,
    authorName: r.author_name,
    createdAt: r.created_at,
    published: r.published,
  }));
}
