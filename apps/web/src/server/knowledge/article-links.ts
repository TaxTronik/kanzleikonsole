// =============================================================================
// Verknüpfungen von Wissensartikeln (Leitfäden) mit Vorlagen und Vorgängen.
// Fachkatalog: KNOWLEDGE-CONTEXT-001
//
// Die IDs stehen als Liste an Vorlagenschritt, Anforderungsvorlage,
// Workflow-Schritt und Anforderung; ein Fremdschlüssel ist auf Listen nicht
// möglich. Der Trigger app.check_wiki_context() weist jede Zeile zurück, die
// auf einen nicht vorhandenen Artikel zeigt. Deshalb prüft jede Übernahme die
// IDs hier vorher, und das Löschen eines Artikels entfernt sie überall.
// =============================================================================

import type { TxClient } from '@taxtronik/db';
import { assertFormRevision, formRevision } from '@/server/actions/form-revision';

/** Höchstzahl verknüpfter Leitfäden, wie in app.check_wiki_context(). */
export const MAX_ARTICLE_LINKS = 10;

/**
 * Noch vorhandene Artikel in der Reihenfolge der Eingabe, ohne Dopplungen.
 *
 * FOR KEY SHARE hält sie bis zum Commit: Ein gleichzeitiges Löschen wartet und
 * findet danach auch die hier übernommenen Verknüpfungen. Ein Artikel, dessen
 * Löschung schon läuft, zählt als gelöscht (SKIP LOCKED). Darauf zu warten,
 * verklemmte sich, wenn die Löschung ihrerseits auf eine hier gesperrte Zeile
 * wartet, etwa den gerade angestoßenen Workflow-Schritt.
 */
export async function availableArticleIdsTx(
  tx: TxClient,
  ids: readonly string[],
): Promise<string[]> {
  if (ids.length === 0) return [];
  const rows = await tx.$queryRaw<Array<{ id: string }>>`
    SELECT id FROM kb_article WHERE id = ANY(${[...ids]}::uuid[]) ORDER BY id
    FOR KEY SHARE SKIP LOCKED
  `;
  const vorhanden = new Set(rows.map((row) => row.id));
  return [...new Set(ids)].filter((id) => vorhanden.has(id));
}

/**
 * Bricht ab, wenn die Verknüpfungen seit dem Laden der Seite geändert wurden.
 * `loaded` und `stored`: je Ziel die Artikel-IDs. Ein inzwischen gelöschter Artikel
 * zählt nicht als Änderung; er entfällt auf beiden Seiten.
 */
export async function assertArticleLinksUnchangedTx(
  tx: TxClient,
  loaded: string[][] | undefined,
  stored: string[][],
): Promise<void> {
  const vorhanden = new Set(await availableArticleIdsTx(tx, [...(loaded ?? []), ...stored].flat()));
  const uebrig = (ziele: string[][]) => ziele.map((ids) => ids.filter((id) => vorhanden.has(id)));
  assertFormRevision(
    loaded && formRevision(uebrig(loaded)),
    uebrig(stored),
    'Die verknüpften Leitfäden',
  );
}

export interface RemovedArticleLinks {
  workflowSteps: number;
  requestTemplates: number;
  workflowItems: number;
  requests: number;
}

/**
 * Entfernt die Verknüpfungen eines gerade gelöschten Artikels. Übrig bleiben die
 * noch vorhandenen Artikel; früher verwaiste IDs würde der Trigger sonst
 * zurückweisen. Aufruf in der Transaktion, nach dem Löschen.
 */
export async function removeArticleLinksTx(
  tx: TxClient,
  articleId: string,
): Promise<RemovedArticleLinks> {
  return {
    workflowSteps: await tx.$executeRaw`
      UPDATE workflow_step s
         SET wiki_article_ids = ARRAY(
               SELECT u.id FROM unnest(s.wiki_article_ids) WITH ORDINALITY AS u(id, pos)
                 JOIN kb_article a ON a.id = u.id ORDER BY u.pos)
       WHERE ${articleId}::uuid = ANY(s.wiki_article_ids)`,
    requestTemplates: await tx.$executeRaw`
      UPDATE request_template t
         SET wiki_article_ids = ARRAY(
               SELECT u.id FROM unnest(t.wiki_article_ids) WITH ORDINALITY AS u(id, pos)
                 JOIN kb_article a ON a.id = u.id ORDER BY u.pos)
       WHERE ${articleId}::uuid = ANY(t.wiki_article_ids)`,
    workflowItems: await tx.$executeRaw`
      UPDATE workflow_item i
         SET wiki_article_ids = ARRAY(
               SELECT u.id FROM unnest(i.wiki_article_ids) WITH ORDINALITY AS u(id, pos)
                 JOIN kb_article a ON a.id = u.id ORDER BY u.pos)
       WHERE ${articleId}::uuid = ANY(i.wiki_article_ids)`,
    requests: await tx.$executeRaw`
      UPDATE request r
         SET wiki_article_ids = ARRAY(
               SELECT u.id FROM unnest(r.wiki_article_ids) WITH ORDINALITY AS u(id, pos)
                 JOIN kb_article a ON a.id = u.id ORDER BY u.pos)
       WHERE ${articleId}::uuid = ANY(r.wiki_article_ids)`,
  };
}

export interface ArticleUsage {
  /** „Vorlage: Schritt“ */
  workflowSteps: string[];
  requestTemplates: string[];
  /** Offene Schritte laufender Workflows. */
  openItems: number;
  openRequests: number;
}

/** Verwendungen eines Artikels als Leitfaden, für die Rückfrage vor dem Löschen. */
export async function articleUsageTx(tx: TxClient, articleId: string): Promise<ArticleUsage> {
  const verknuepft = { wikiArticleIds: { has: articleId } };
  const steps = await tx.workflowStep.findMany({
    where: verknuepft,
    select: { title: true, template: { select: { name: true } } },
    orderBy: [{ template: { name: 'asc' } }, { position: 'asc' }],
  });
  const templates = await tx.requestTemplate.findMany({
    where: verknuepft,
    select: { name: true },
    orderBy: { name: 'asc' },
  });
  return {
    workflowSteps: steps.map((step) => `${step.template.name}: ${step.title}`),
    requestTemplates: templates.map((template) => template.name),
    openItems: await tx.workflowItem.count({
      where: { ...verknuepft, doneAt: null, instance: { status: { in: ['ACTIVE', 'PAUSED'] } } },
    }),
    openRequests: await tx.request.count({
      where: { ...verknuepft, status: { in: ['OPEN', 'IN_PROGRESS', 'RESPONDED'] } },
    }),
  };
}
