import type { DocumentClassification, Prisma } from '@prisma/client';
import { withTenantContext } from '@taxtronik/db';
import { FileText, Search } from 'lucide-react';
import Link from 'next/link';
import { redirect } from 'next/navigation';

import { documentVersionMime } from '@taxtronik/db/document-version-mime';
import {
  documentVersionReadiness,
  isDocumentVersionReady,
} from '@taxtronik/db/document-version-ready';
import { containsIgnoringCase } from '@taxtronik/db/like-pattern';
import { DocumentPreviewButton } from '@/components/document-preview';
import { OffsetPagination } from '@/components/offset-pagination';
import { ScanState } from '@/components/scan-state';
import { DOCUMENT_CLASSIFICATION_LABELS } from '@/lib/domain-labels';
import { fmtBytes, fmtDateShort } from '@/lib/fmt';
import { loginPath } from '@/server/auth/login-path';
import { portalAuth } from '@/server/auth/portal';
import { readInstanzName } from '@/server/settings/instanz-name';
import { hasInlinePreview } from '@/server/storage/preview-mime';
import {
  PORTAL_LIST_PAGE_SIZE,
  clampPortalListPage,
  firstPortalSearchParam,
  normalizePortalListQuery,
  parsePortalListPage,
} from '@/server/portal/list-query';
import { portalPage } from '@/components/portal-page';
import { FilterForm } from '@/components/filter-form';

const portalClassificationLabels: Readonly<Record<DocumentClassification, string>> = {
  GOBD_INVOICE: 'Rechnung',
  GOBD_CONTRACT: 'Vertrag',
  GOBD_TAX: 'Steuer',
  GWG_EVIDENCE: DOCUMENT_CLASSIFICATION_LABELS.GWG_EVIDENCE ?? 'GwG-Nachweis',
  PERSONNEL: DOCUMENT_CLASSIFICATION_LABELS.PERSONNEL ?? 'Personal',
  STAFF_PRIVATE: DOCUMENT_CLASSIFICATION_LABELS.STAFF_PRIVATE ?? 'Intern',
  GENERAL: DOCUMENT_CLASSIFICATION_LABELS.GENERAL ?? 'Allgemein',
};

const classifications = Object.keys(portalClassificationLabels) as DocumentClassification[];
type SearchParams = Record<string, string | string[] | undefined>;

interface PortalDocument {
  id: string;
  title: string;
  mimeType: string;
  classification: DocumentClassification;
  versions: { mimeType: string | null; scanStatus: string; scanCompletedAt: Date | null }[];
}

/** Auge nur, wenn der Dialog die ausgelieferte (neueste) Fassung darstellt. */
function PortalPreview({ document }: { document: PortalDocument }) {
  const version = document.versions[0];
  if (
    !isDocumentVersionReady(version) ||
    !hasInlinePreview({
      title: document.title,
      classification: document.classification,
      mimeType: documentVersionMime(document, version),
    })
  )
    return null;
  return (
    <DocumentPreviewButton
      documentId={document.id}
      documentTitle={document.title}
      apiPrefix="/api/portal"
    />
  );
}

/** Verlinkt erst nach bestandener Virenprüfung; vorher liefert die Route nichts aus. */
function PortalDocumentLink({
  document,
  className,
}: {
  document: PortalDocument;
  className: string;
}) {
  const version = document.versions[0];
  if (version && !isDocumentVersionReady(version))
    return (
      <span className={className}>
        {document.title} <ScanState state={documentVersionReadiness(version)} />
      </span>
    );
  return (
    <a
      href={`/api/portal/documents/${document.id}/download`}
      className={`${className} hover:underline`}
    >
      {document.title}
    </a>
  );
}

async function PortalDocumentsPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const session = await portalAuth();
  if (!session?.user) redirect(await loginPath('portal'));

  const { tenantId, contactId, clientId } = session.user;
  const instanzName = await readInstanzName({
    tenantId,
    actorId: contactId,
    actorType: 'CLIENT_CONTACT',
  });
  const sp = await searchParams;
  const query = normalizePortalListQuery(sp.q);
  const requestedPage = parsePortalListPage(sp.page);
  const classificationInput = firstPortalSearchParam(sp.classification);
  const classification = classifications.includes(classificationInput as DocumentClassification)
    ? (classificationInput as DocumentClassification)
    : null;

  const { documents, totalCount, page } = await withTenantContext(
    { tenantId, actorId: contactId, actorType: 'CLIENT_CONTACT' },
    async (tx) => {
      // Fachkatalog DOC-PORTAL-SHARING-001: exakt derselbe Mandanten-,
      // Freigabe- und Löschfilter wie Download und Vorschau. RLS bleibt als
      // zusätzlicher Schutz für speziell klassifizierte Dokumente aktiv.
      const where: Prisma.DocumentWhereInput = {
        clientId,
        deletedAt: null,
        sharedWithClientAt: { not: null },
        // `loadDocumentDelivery` verweigert diese Dokumente jedem Portalakteur
        // ebenfalls explizit; die Liste darf sich nicht allein auf RLS stützen.
        requiresPayrollAccess: false,
        ...(classification ? { classification } : {}),
        ...(query ? { title: containsIgnoringCase(query) } : {}),
      };
      const count = await tx.document.count({ where });
      const safePage = clampPortalListPage(requestedPage, count);
      const rows = await tx.document.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        skip: (safePage - 1) * PORTAL_LIST_PAGE_SIZE,
        take: PORTAL_LIST_PAGE_SIZE,
        select: {
          id: true,
          title: true,
          classification: true,
          mimeType: true,
          createdAt: true,
          versions: {
            orderBy: { versionNo: 'desc' },
            take: 1,
            select: { sizeBytes: true, mimeType: true, scanStatus: true, scanCompletedAt: true },
          },
        },
      });
      return { documents: rows, totalCount: count, page: safePage };
    },
  );

  const baseQs = new URLSearchParams();
  if (query) baseQs.set('q', query);
  if (classification) baseQs.set('classification', classification);
  const hasFilters = Boolean(query || classification);

  return (
    <div className="p-4 sm:p-8">
      <h1 className="text-2xl font-bold text-primary mb-1">Dokumente</h1>
      <p className="text-muted text-sm mb-6">
        Dokumente, die zwischen Ihnen und {instanzName} ausgetauscht wurden.
      </p>

      <FilterForm
        werte={{ query, classification }}
        action="/portal/documents"
        className="card p-4 mb-4"
      >
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-[minmax(0,1fr)_14rem_auto] sm:items-end">
          <div className="relative">
            <label className="sr-only" htmlFor="portal-document-search">
              Dokumente durchsuchen
            </label>
            <Search
              aria-hidden="true"
              className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-disabled"
            />
            <input
              id="portal-document-search"
              type="search"
              name="q"
              className="input pl-9"
              defaultValue={query}
              maxLength={120}
              placeholder="Dokumenttitel"
            />
          </div>
          <div>
            <label className="sr-only" htmlFor="portal-document-classification">
              Dokumenttyp filtern
            </label>
            <select
              id="portal-document-classification"
              name="classification"
              className="input"
              defaultValue={classification ?? ''}
            >
              <option value="">Alle Typen</option>
              {classifications.map((value) => (
                <option key={value} value={value}>
                  {portalClassificationLabels[value]}
                </option>
              ))}
            </select>
          </div>
          <div className="flex gap-2">
            {hasFilters ? (
              <Link href="/portal/documents" className="btn-secondary flex-1 sm:flex-none">
                Zurücksetzen
              </Link>
            ) : null}
            <button type="submit" className="btn-primary flex-1 sm:flex-none">
              Anwenden
            </button>
          </div>
        </div>
      </FilterForm>

      <div className="card overflow-hidden">
        {documents.length === 0 ? (
          <div className="px-6 py-16 text-center">
            <FileText className="h-12 w-12 text-disabled mx-auto mb-3" />
            <p className="text-sm text-disabled">Keine Dokumente gefunden.</p>
          </div>
        ) : (
          <>
            <ul className="divide-y divide-border-subtle md:hidden">
              {documents.map((document) => {
                const version = document.versions[0];
                return (
                  <li key={document.id} className="p-4">
                    <div className="flex min-w-0 items-start gap-2">
                      <PortalPreview document={document} />
                      <div className="min-w-0">
                        <PortalDocumentLink
                          document={document}
                          className="block break-words font-medium text-primary"
                        />
                        <dl className="mt-2 grid grid-cols-2 gap-x-4 gap-y-1 text-xs text-muted">
                          <div>
                            <dt className="sr-only">Typ</dt>
                            <dd>{portalClassificationLabels[document.classification]}</dd>
                          </div>
                          <div className="text-right">
                            <dt className="sr-only">Datum</dt>
                            <dd>{fmtDateShort(document.createdAt)}</dd>
                          </div>
                          <div>
                            <dt className="sr-only">Größe</dt>
                            <dd>{version ? fmtBytes(Number(version.sizeBytes)) : '—'}</dd>
                          </div>
                        </dl>
                      </div>
                    </div>
                  </li>
                );
              })}
            </ul>
            <table className="hidden w-full text-sm md:table">
              <thead>
                <tr className="bg-gray-50 border-b border-default">
                  <th className="th">Titel</th>
                  <th className="th">Typ</th>
                  <th className="th">Größe</th>
                  <th className="th">Datum</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border-subtle">
                {documents.map((document) => {
                  const version = document.versions[0];
                  return (
                    <tr key={document.id} className="hover:bg-gray-50">
                      <td className="px-6 py-4 font-medium text-primary">
                        <div className="flex items-center gap-2">
                          <PortalPreview document={document} />
                          <PortalDocumentLink document={document} className="break-words" />
                        </div>
                      </td>
                      <td className="px-6 py-4 text-secondary">
                        {portalClassificationLabels[document.classification]}
                      </td>
                      <td className="px-6 py-4 text-secondary">
                        {version ? fmtBytes(Number(version.sizeBytes)) : '—'}
                      </td>
                      <td className="px-6 py-4 text-secondary">
                        {fmtDateShort(document.createdAt)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            <OffsetPagination
              basePath="/portal/documents"
              baseQs={baseQs}
              page={page}
              pageSize={PORTAL_LIST_PAGE_SIZE}
              totalCount={totalCount}
            />
          </>
        )}
      </div>
    </div>
  );
}

export default portalPage(PortalDocumentsPage);
