'use server';

import { z } from 'zod';
import type { TxClient } from '@taxtronik/db';
import { withStaff, ActionError } from '@/server/actions/staff-action';
import { assertClientAccessTx } from '@/server/auth/rbac';
import { assertModuleEnabledTx } from '@/server/settings/modules';
import { audit } from '@/server/actions/audit';
import {
  assertArticleLinksUnchangedTx,
  availableArticleIdsTx,
  MAX_ARTICLE_LINKS,
} from '@/server/knowledge/article-links';

const targetSchema = z.object({
  type: z.enum(['STEP', 'TEMPLATE', 'ITEM', 'REQUEST']),
  id: z.string().uuid(),
});
/** Ein Schritt wird über seine Vorlage gesperrt: Deren Speichern schreibt alle Schritte neu. */
async function lockTargetTx(tx: TxClient, { type, id }: { type: 'STEP' | 'TEMPLATE'; id: string }) {
  if (type === 'TEMPLATE') {
    await tx.$queryRaw`SELECT id FROM request_template WHERE id = ${id}::uuid FOR NO KEY UPDATE`;
    return;
  }
  await tx.$queryRaw`
    SELECT id FROM workflow_template
     WHERE id = (SELECT template_id FROM workflow_step WHERE id = ${id}::uuid)
       FOR NO KEY UPDATE`;
}

export async function saveKnowledgeContextAction(input: {
  type: 'STEP' | 'TEMPLATE';
  id: string;
  articleIds: string[];
  /** Verknüpfungen, aus denen die Auswahl stammt. */
  loadedArticleIds?: string[];
}) {
  const parsed = targetSchema
    .extend({
      type: z.enum(['STEP', 'TEMPLATE']),
      articleIds: z.array(z.string().uuid()).max(MAX_ARTICLE_LINKS),
      loadedArticleIds: z.array(z.string().uuid()).optional(),
    })
    .safeParse(input);
  if (!parsed.success) return { ok: false as const, error: 'Ungültige Verknüpfung.' };
  return withStaff(
    async (tx, g) => {
      await assertModuleEnabledTx(tx, g.tenantId, 'knowledge');
      if (input.type === 'STEP') await assertModuleEnabledTx(tx, g.tenantId, 'workflows');
      const where = { id: parsed.data.id };
      const select = { wikiArticleIds: true };
      await lockTargetTx(tx, parsed.data);
      const target =
        parsed.data.type === 'STEP'
          ? await tx.workflowStep.findUnique({ where, select })
          : await tx.requestTemplate.findUnique({ where, select });
      if (!target) throw new ActionError('Vorlage nicht gefunden. Bitte Seite neu laden.');
      const { loadedArticleIds } = parsed.data;
      await assertArticleLinksUnchangedTx(tx, loadedArticleIds && [loadedArticleIds], [
        target.wikiArticleIds,
      ]);
      // KNOWLEDGE-CONTEXT-001: Bestehende Verknüpfungen dürfen bleiben, auch wenn
      // ihr Artikel nicht mehr veröffentlicht ist. Neue brauchen einen
      // veröffentlichten Artikel; gelöschte bestehende entfallen.
      const added = parsed.data.articleIds.filter((id) => !target.wikiArticleIds.includes(id));
      const articleIds = await availableArticleIdsTx(tx, parsed.data.articleIds);
      const published = await tx.kbArticle.findMany({
        where: { id: { in: added }, published: true },
        select: { id: true },
      });
      if (!added.every((id) => published.some((article) => article.id === id)))
        throw new ActionError('Nur veröffentlichte Kanzleiartikel können verknüpft werden.');
      const data = { wikiArticleIds: articleIds };
      if (parsed.data.type === 'STEP') await tx.workflowStep.update({ where, data });
      else await tx.requestTemplate.update({ where, data });
      await audit(tx, g, {
        action: 'knowledge.context.updated',
        resourceType: parsed.data.type === 'STEP' ? 'workflow_step' : 'request_template',
        resourceId: parsed.data.id,
        after: { articleIds },
      });
      return { articleIds };
    },
    { module: 'knowledgeContext', requireAdmin: true, revalidate: '/staff/knowledge/context' },
  );
}

export async function loadKnowledgeContextAction(input: { type: 'ITEM' | 'REQUEST'; id: string }) {
  const parsed = targetSchema.safeParse(input);
  if (!parsed.success) return { ok: false as const, error: 'Ungültiger Vorgang.' };
  return withStaff(
    async (tx, g) => {
      await assertModuleEnabledTx(tx, g.tenantId, 'knowledge');
      let articleIds: string[];
      if (input.type === 'ITEM') {
        await assertModuleEnabledTx(tx, g.tenantId, 'workflows');
        const item = await tx.workflowItem.findUnique({
          where: { id: input.id },
          include: { instance: { select: { clientId: true } } },
        });
        if (!item) throw new ActionError('Vorgang nicht gefunden.');
        await assertClientAccessTx(tx, g.session, item.instance.clientId);
        articleIds = item.wikiArticleIds;
      } else {
        const request = await tx.request.findUnique({ where: { id: input.id } });
        if (!request) throw new ActionError('Vorgang nicht gefunden.');
        await assertClientAccessTx(tx, g.session, request.clientId);
        articleIds = request.wikiArticleIds;
      }
      const articles = await tx.kbArticle.findMany({
        where: { id: { in: articleIds }, published: true },
        select: { id: true, title: true, body: true, updatedAt: true },
      });
      // Markdown-Quelltext statt HTML: Der Client rendert ihn über
      // MarkdownContent, der einzigen geprüften HTML-Einfügestelle.
      return {
        articles: articles.map((a) => ({
          id: a.id,
          title: a.title,
          body: a.body,
          updatedAt: a.updatedAt.toISOString(),
        })),
      };
    },
    { module: 'knowledgeContext' },
  );
}
