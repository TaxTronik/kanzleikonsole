import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ArrowLeft } from 'lucide-react';
import { guardSubsumtionPage } from '../_guard';
import {
  loadAnalysis,
  loadArchivedResearchResults,
  loadResearchResults,
  loadResearchRequests,
  loadReviewableCatalogMarkingIds,
  scoreMarkingSuggestions,
  sourceDocRevision,
} from '@/server/risk';
import type { SubsumtionRights } from '@/server/risk/rights';
import type { ListParam } from '@/lib/list-page';
import { loadClientWorkflows } from '@/server/workflows/queries';
import { SubsumtionWorkspace } from '../subsumtion-workspace';
import { EditableAnalysisTitle } from '../editable-title';
import { WorkflowSection } from '../../workflows/workflow-section';
import { StartWorkflowForm } from '../../workflows/start-form';
import { withTenantContext } from '@taxtronik/db';
import { loadAnalysisDocuments } from '@/server/documents/managed-docs';
import {
  greiftVertraulichkeit,
  redactSachverhalt,
  VERTRAULICHER_TITEL,
} from '@/lib/subsumtion-redaction';
import { DocumentExplorer } from '@/components/document-explorer';
import type {
  AnalysisDTO,
  MarkingDTO,
  NormRefDTO,
  ResearchResultDTO,
  ResearchRequestDTO,
} from '../_ui';

/** `verdeckt`: Das Aktenregal bleibt Zugewiesenen verborgen, auch als Verweis. */
function toResearchResult(
  r: Awaited<ReturnType<typeof loadResearchResults>>[number],
  verdeckt: boolean,
): ResearchResultDTO {
  return {
    id: r.id,
    title: r.title,
    requestId: r.request?.id ?? null,
    requestTitle: r.request?.title ?? null,
    body: r.body,
    status: r.status,
    markingId: r.markingId,
    shelfDocumentId: verdeckt ? null : r.shelfDocumentId,
    archivedAt: null,
    source: r.source,
    receivedAt: r.receivedAt.toISOString(),
    suggestions: [],
  };
}

/**
 * RISK-CONFIDENTIAL-ANALYSIS-001: Wer nur eine Markierung zur Recherche zugewiesen
 * bekam, erhält bei Vertraulichkeit ausschließlich diese Textstelle, unter
 * neutralem Titel, weil der echte schon Inhalt ist. Die Kürzung passiert VOR dem
 * Aufbau des DTOs: alles Weitere (Editor, Panels, Recherche) arbeitet auf dem
 * gekürzten Text und dessen Offsets.
 */
function analysisView(
  analysis: NonNullable<Awaited<ReturnType<typeof loadAnalysis>>>,
  { canWrite, readableMarkingIds = [] }: SubsumtionRights,
) {
  if (greiftVertraulichkeit({ vertraulich: analysis.vertraulich, canWrite })) {
    return {
      verdeckt: true,
      titel: VERTRAULICHER_TITEL,
      sichtbar: redactSachverhalt(analysis.sourceText, analysis.markings, readableMarkingIds),
      // sourceDoc traegt den KOMPLETTEN formatierten Sachverhalt — die Ansicht faellt
      // auf den gekuerzten Plaintext zurueck.
      formatierung: { sourceDoc: null, sourceDocRevision: null },
    };
  }
  return {
    verdeckt: false,
    titel: analysis.title,
    sichtbar: { text: analysis.sourceText, markings: analysis.markings },
    formatierung: {
      sourceDoc: analysis.sourceDoc ?? null,
      sourceDocRevision: sourceDocRevision(analysis.sourceDoc),
    },
  };
}

export default async function AnalysisPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string; analysisId: string }>;
  searchParams: Promise<{ archiv?: ListParam; page?: ListParam }>;
}) {
  const { id, analysisId } = await params;
  const { archiv, page: archivePage } = await searchParams;
  const { ctx, staffId, staffOptions, engineConfigured, floatingToolbarDefault, canWrite, rights } =
    await guardSubsumtionPage(id, analysisId);

  const analysis = await loadAnalysis(ctx, analysisId);
  if (!analysis || analysis.clientId !== id) notFound();

  const { verdeckt, titel, sichtbar, formatierung } = analysisView(analysis, rights);
  // Unbeteiligte erfahren hier so wenig wie in der Liste.
  if (verdeckt && !rights.readableMarkingIds?.length) notFound();

  // Alle weiteren Lesezugriffe sind voneinander unabhängig (brauchen nur
  // analysisId/clientId) → EIN paralleler Batch statt fünf sequenzieller
  // Round-Trips. Das In-Memory-Scoring der Recherche-Vorschläge nutzt danach die
  // schon mit `analysis` geladenen Markierungen (kein N+1).
  // Bei Vertraulichkeit haengt auch alles Abgeleitete an den freigegebenen
  // Stellen: ein Rechercheergebnis oder -auftrag zu einer fremden Markierung
  // zitiert deren Fundstelle und wuerde die Kuerzung sonst umgehen.
  const sichtbareMarkingIds = new Set(sichtbar.markings.map((m) => m.id));
  const imBlick = (markingId: string | null) =>
    !verdeckt || (markingId != null && sichtbareMarkingIds.has(markingId));

  const [
    rawResults,
    rawArchivedResults,
    rawRequests,
    wf,
    aktenregalDocs,
    clientInfo,
    reviewableCatalogMarkingIds,
  ] = await Promise.all([
    loadResearchResults(ctx, analysisId),
    loadArchivedResearchResults(ctx, analysisId),
    loadResearchRequests(ctx, analysisId),
    loadClientWorkflows(ctx, { clientId: id, analysisId, archivePage }),
    verdeckt ? [] : loadAnalysisDocuments(ctx, analysisId),
    withTenantContext(ctx, (tx) =>
      tx.client.findUnique({ where: { id }, select: { allowActive: true, name: true } }),
    ),
    loadReviewableCatalogMarkingIds(
      ctx,
      sichtbar.markings.map((marking) => ({ id: marking.id, begriffId: marking.begriffId })),
    ),
  ]);

  // Rechercheergebnisse + (für NEU) heuristische Zuordnungs-Vorschläge.
  const openMarkings = sichtbar.markings
    .filter((m) => m.status === 'OFFEN' || m.status === 'IN_PRUEFUNG')
    .map((m) => ({ id: m.id, begriff: m.begriff, normAnker: m.normAnker, status: m.status }));
  const researchResults = rawResults
    .filter((r) => imBlick(r.markingId))
    .map((r) => ({
      ...toResearchResult(r, verdeckt),
      // Vorschläge nur für ungeprüfte Ergebnisse — ein verworfenes soll nicht
      // erneut zur Zuordnung einladen.
      suggestions: r.status === 'NEU' ? scoreMarkingSuggestions(r, openMarkings) : [],
    }));
  const archivedResearchResults = rawArchivedResults
    .filter((r) => imBlick(r.markingId))
    .map((r) => ({
      ...toResearchResult(r, verdeckt),
      archivedAt: r.archivedAt?.toISOString() ?? null,
    }));

  // Outbound: gesendete Rechercheaufträge (für den Recherche-Hub).
  const researchRequests: ResearchRequestDTO[] = rawRequests
    .filter((r) => imBlick(r.markingId))
    .map((r) => ({
      id: r.id,
      markingId: r.markingId,
      title: r.title,
      begriff: r.marking?.begriff ?? null,
      prompt: r.prompt,
      includeSachverhalt: r.includeSachverhalt,
      status: r.status,
      createdAt: r.createdAt.toISOString(),
      createdById: r.createdById,
      resultCount: r.resultCount,
    }));

  // Aufgaben-Tab: Workflows dieses Sachverhalts — exakt die WorkflowSection des
  // Builders (kein Doppel-Code), gescopt per analysisId. Als fertiger Server-Slot.
  const aufgaben = (
    <div className="space-y-4">
      <div className="flex items-start justify-between gap-3 flex-wrap">
        <p className="text-sm text-muted max-w-xl">
          Workflows zu diesem Sachverhalt — bauen + ausführen wie im Workflow-Builder, aber nur für
          diese Analyse.
        </p>
        <StartWorkflowForm
          clientId={id}
          templates={wf.templates}
          staffOptions={wf.staffList}
          analysisId={analysisId}
        />
      </div>
      <WorkflowSection
        clientId={id}
        instances={wf.instances}
        archive={wf.archive}
        archiveNav={{
          basePath: `/staff/clients/${id}/subsumtion/${analysisId}`,
          query: { view: 'aufgaben', archiv },
        }}
        staffList={wf.staffList}
        formTemplates={wf.formTemplates}
        requestTemplates={wf.requestTemplates}
        emailTemplates={wf.emailTemplates}
        emptyHint="Noch kein Workflow zu diesem Sachverhalt — oben einen starten (Vorlage oder eigener Workflow)."
      />
    </div>
  );

  // Aktenregal-Tab: Dokumente dieses Sachverhalts — reuse DocumentExplorer,
  // gescopt per analysisId (Uploads setzen analysis_id; GwG-Gate wie am Mandanten).
  // Bei Vertraulichkeit nur für die volle Stufe: Dokumenttitel nennen den Fall.
  const aktenregal = verdeckt ? null : (
    <DocumentExplorer
      variant="embedded"
      clientId={id}
      analysisId={analysisId}
      // Die Commit-Route verlangt Schreibrecht und eine offene Analyse; hier nur
      // ausblenden, was sie ohnehin ablehnt.
      canUpload={(clientInfo?.allowActive ?? false) && canWrite && !analysis.archivedAt}
      scopeLabel={titel ?? clientInfo?.name ?? 'Sachverhalt'}
      folders={[]}
      documents={aktenregalDocs}
    />
  );

  const dto: AnalysisDTO = {
    id: analysis.id,
    sourceText: sichtbar.text,
    title: titel,
    textHash: analysis.textHash,
    ...formatierung,
    vertraulich: analysis.vertraulich,
    verdeckt,
    llmEnrichedAt: analysis.llmEnrichedAt ? analysis.llmEnrichedAt.toISOString() : null,
    archivedAt: analysis.archivedAt ? analysis.archivedAt.toISOString() : null,
    markings: sichtbar.markings.map((m): MarkingDTO => ({
      id: m.id,
      start: m.start,
      end: m.end,
      matchedText: m.matchedText,
      herkunft: m.herkunft,
      engineStatus: m.engineStatus,
      streitig: m.streitig,
      begriffId: m.begriffId,
      catalogReviewable: reviewableCatalogMarkingIds.has(m.id),
      begriff: m.begriff,
      normAnker: m.normAnker,
      normRefs: Array.isArray(m.normRefs) ? (m.normRefs as unknown as NormRefDTO[]) : null,
      normketten: m.normketten ?? null,
      governanceTyp: m.governanceTyp,
      schadensintensitaet: m.schadensintensitaet,
      wahrscheinlichkeit: m.wahrscheinlichkeit,
      kaskadenreichweite: m.kaskadenreichweite,
      kontrolle: m.kontrolle,
      status: m.status,
      notiz: m.notiz,
      verantwortlichId: m.verantwortlichId,
      delegation: m.reminder
        ? {
            reminderId: m.reminder.id,
            dueDate: m.reminder.dueDate.toISOString(),
            doneAt: m.reminder.doneAt?.toISOString() ?? null,
          }
        : null,
      farbe: m.farbe,
      label: m.label,
    })),
  };

  // Bewusst ohne max-w: Dokument + Panel + Recherche profitieren von der
  // vollen Breite (weniger Scrollen).
  return (
    <div className="p-4 sm:p-6 lg:p-8">
      <div className="flex items-center gap-3 mb-6">
        <Link
          href={`/staff/clients/${id}/subsumtion`}
          className="text-disabled hover:text-secondary shrink-0"
        >
          <ArrowLeft className="h-5 w-5" />
        </Link>
        {verdeckt ? (
          <h1 className="text-2xl font-bold text-primary truncate">{titel}</h1>
        ) : (
          <EditableAnalysisTitle clientId={id} analysisId={analysisId} initialTitle={titel} />
        )}
      </div>
      <SubsumtionWorkspace
        clientId={id}
        staffOptions={staffOptions}
        clientDocuments={[]}
        researchResults={researchResults}
        archivedResearchResults={archivedResearchResults}
        researchRequests={researchRequests}
        aufgaben={aufgaben}
        aktenregal={aktenregal}
        engineConfigured={engineConfigured}
        floatingToolbarDefault={floatingToolbarDefault}
        canWrite={canWrite}
        currentStaffId={staffId}
        initial={dto}
      />
    </div>
  );
}
