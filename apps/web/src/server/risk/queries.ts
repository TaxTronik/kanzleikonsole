// =============================================================================
// Lese-Queries für den Subsumtions-Workspace (tenant-scoped, RLS).
// =============================================================================

import { withTenantContext, type TenantContext } from '@taxtronik/db';
import { countsBy, idsOf } from '@/server/db/counts-by';

/** Kopfdaten einer Subsumtion für die Mandanten-Liste. */
export async function listAnalyses(ctx: TenantContext, clientId: string) {
  return withTenantContext(ctx, async (tx) => {
    const analyses = await tx.riskAnalysis.findMany({
      where: { clientId },
      orderBy: { createdAt: 'desc' },
      take: 100,
      select: {
        id: true,
        title: true,
        textHash: true,
        katalogVersion: true,
        engineVersion: true,
        vertraulich: true,
        llmEnrichedAt: true,
        createdAt: true,
        createdById: true,
      },
    });
    const markings = await tx.riskMarking.groupBy({
      by: ['analysisId'],
      where: { analysisId: { in: idsOf(analyses) } },
      _count: { _all: true },
    });
    const markingCount = countsBy(markings, 'analysisId');
    return analyses.map((a) => ({ ...a, markingCount: markingCount(a.id) }));
  });
}

const DOCX_MIME = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

/**
 * Aus dem Object-Store extrahierbare Mandanten-Dokumente (PDF/DOCX/Text). Es
 * zählt der Typ der neuesten Fassung, ohne eigene Angabe der des Dokuments
 * (documentVersionMime); so bleibt die Begrenzung auf 100 Treffer exakt.
 */
export async function listExtractableDocuments(ctx: TenantContext, clientId: string) {
  return withTenantContext(
    ctx,
    (tx) =>
      tx.$queryRaw<Array<{ id: string; title: string; mimeType: string; typeName: string | null }>>`
        SELECT d.id, d.title, typ.mime AS "mimeType", t.name AS "typeName"
          FROM document d
          LEFT JOIN document_type t ON t.id = d.document_type_id
          LEFT JOIN LATERAL (
            SELECT v.mime_type
              FROM document_version v
             WHERE v.document_id = d.id
             ORDER BY v.version_no DESC
             LIMIT 1
          ) neueste ON TRUE
         CROSS JOIN LATERAL (SELECT COALESCE(neueste.mime_type, d.mime_type) AS mime) typ
         WHERE d.client_id = ${clientId}::uuid
           AND d.deleted_at IS NULL
           AND (typ.mime IN ('application/pdf', ${DOCX_MIME}) OR starts_with(typ.mime, 'text/'))
         ORDER BY d.created_at DESC
         LIMIT 100
      `,
  );
}

/** Rechercheergebnisse (von n8n) zu einer Analyse — zugeordnet oder NEU. */
export async function loadResearchResults(ctx: TenantContext, analysisId: string) {
  return withTenantContext(ctx, (tx) =>
    tx.riskResearchResult.findMany({
      where: {
        archivedAt: null,
        OR: [{ request: { analysisId } }, { marking: { analysisId } }],
      },
      orderBy: { receivedAt: 'desc' },
      take: 100,
      select: {
        id: true,
        title: true,
        body: true,
        status: true,
        markingId: true,
        shelfDocumentId: true,
        archivedAt: true,
        source: true,
        receivedAt: true,
        request: { select: { id: true, title: true } },
      },
    }),
  );
}

/** Archivierte Rechercheergebnisse, die im Hub unter den gesendeten Aufträgen
 *  erscheinen und von dort reaktiviert oder endgültig gelöscht werden können. */
export async function loadArchivedResearchResults(ctx: TenantContext, analysisId: string) {
  return withTenantContext(ctx, (tx) =>
    tx.riskResearchResult.findMany({
      where: {
        archivedAt: { not: null },
        OR: [{ request: { analysisId } }, { marking: { analysisId } }],
      },
      orderBy: { archivedAt: 'desc' },
      take: 100,
      select: {
        id: true,
        title: true,
        body: true,
        status: true,
        markingId: true,
        shelfDocumentId: true,
        archivedAt: true,
        source: true,
        receivedAt: true,
        request: { select: { id: true, title: true } },
      },
    }),
  );
}

/** Gesendete Rechercheaufträge (Outbound an n8n) zu einer Analyse — für den
 *  Recherche-Hub. Lädt NICHT `mapping`/`anonymizedPayload` (sensibel/unnötig);
 *  `marking.begriff` als lesbares Label, `resultCount` für „N Antworten". */
export async function loadResearchRequests(ctx: TenantContext, analysisId: string) {
  return withTenantContext(ctx, async (tx) => {
    const requests = await tx.riskResearchRequest.findMany({
      where: { analysisId },
      orderBy: { createdAt: 'desc' },
      take: 100,
      select: {
        id: true,
        markingId: true,
        title: true,
        prompt: true,
        includeSachverhalt: true,
        status: true,
        createdAt: true,
        createdById: true,
        marking: { select: { begriff: true } },
      },
    });
    const results = await tx.riskResearchResult.groupBy({
      by: ['researchRequestId'],
      where: { researchRequestId: { in: idsOf(requests) } },
      _count: { _all: true },
    });
    const resultCount = countsBy(results, 'researchRequestId');
    return requests.map((r) => ({ ...r, resultCount: resultCount(r.id) }));
  });
}

/** Eine Subsumtion samt Sachverhalt + allen Markierungen, oder null. */
export async function loadAnalysis(ctx: TenantContext, analysisId: string) {
  return withTenantContext(ctx, (tx) =>
    tx.riskAnalysis.findUnique({
      where: { id: analysisId },
      include: {
        markings: {
          orderBy: { start: 'asc' },
          include: {
            reminder: { select: { id: true, dueDate: true, doneAt: true } },
          },
        },
      },
    }),
  );
}
