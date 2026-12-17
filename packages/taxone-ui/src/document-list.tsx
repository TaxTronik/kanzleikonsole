'use client';

import { ChevronRight, FileText, Plus, Receipt } from 'lucide-react';
import Link from 'next/link';
import { useMemo, useState } from 'react';
import type { DocumentSummary } from '@taxone/core';
import { fmtDate, fmtEUR } from '@taxone/core/client';
import { Empty, StatusBadge } from './bits';
import { useTaxone } from './config';
import { PageIntro } from './onboarding';

type Filter = 'all' | 'open' | 'overdue' | 'done' | 'draft';

/** Lange Listen zeichnet die Seite in Schritten von so vielen Zeilen. */
const PAGE = 50;

export function documentHref(
  doc: Pick<DocumentSummary, 'id' | 'status' | 'kind'>,
  paths: ReturnType<typeof useTaxone>['paths'],
): string {
  return doc.status === 'draft'
    ? paths.editDocument(doc.id, doc.kind)
    : paths.document(doc.id, doc.kind);
}

export function DocumentRow({ doc }: { doc: DocumentSummary }) {
  const { paths } = useTaxone();
  return (
    <Link href={documentHref(doc, paths)} className="tx1-row">
      <div className="min-w-0 flex-1">
        <p className="tx1-row-title truncate">{doc.customerName}</p>
        <p className="tx1-row-sub truncate">
          {doc.projectLabel ? `${doc.projectLabel} · ` : ''}
          {doc.number ?? 'Entwurf'} · {fmtDate(doc.issueDate)}
          {doc.kind === 'invoice' && doc.status === 'open' && doc.dueDate
            ? ` · fällig ${fmtDate(doc.dueDate)}`
            : ''}
        </p>
      </div>
      <div className="flex shrink-0 flex-col items-end gap-1">
        <span className="tx1-amount">{fmtEUR(doc.grossCents)}</span>
        {doc.unitShare ? (
          <span className="text-xs text-muted tabular-nums">{`davon ${doc.unitShare.label} ${fmtEUR(doc.unitShare.grossCents)}`}</span>
        ) : null}
        <StatusBadge kind={doc.kind} status={doc.status} overdue={doc.overdue} />
      </div>
      <ChevronRight className="h-4 w-4 shrink-0 text-disabled" aria-hidden />
    </Link>
  );
}

/** Liste aller Rechnungen (samt Stornobelegen) oder aller Angebote. */
export function DocumentList({
  kind,
  documents,
}: {
  kind: 'invoice' | 'offer';
  documents: DocumentSummary[];
}) {
  const { paths } = useTaxone();
  const [filter, showFilter] = useState<Filter>('all');
  // Lange Listen zeichnet die Seite in Schritten; ein anderer Filter beginnt wieder vorn.
  const [limit, setLimit] = useState(PAGE);
  const setFilter = (next: Filter) => {
    showFilter(next);
    setLimit(PAGE);
  };
  const invoice = kind === 'invoice';

  const counts = useMemo(
    () => ({
      all: documents.length,
      open: documents.filter((doc) => doc.status === 'open').length,
      overdue: documents.filter((doc) => doc.overdue).length,
      done: documents.filter((doc) => doc.status === 'paid' || doc.status === 'accepted').length,
      draft: documents.filter((doc) => doc.status === 'draft').length,
    }),
    [documents],
  );
  const visible = documents.filter((doc) => {
    if (filter === 'open') return doc.status === 'open';
    if (filter === 'overdue') return doc.overdue;
    if (filter === 'done') return doc.status === 'paid' || doc.status === 'accepted';
    if (filter === 'draft') return doc.status === 'draft';
    return true;
  });
  const filters: Array<[Filter, string]> = [
    ['all', 'Alle'],
    ['open', 'Offen'],
    ...(invoice ? ([['overdue', 'Überfällig']] as Array<[Filter, string]>) : []),
    ['done', invoice ? 'Bezahlt' : 'Angenommen'],
    ['draft', 'Entwürfe'],
  ];
  const newHref = invoice ? paths.newInvoice : paths.newOffer;
  const newLabel = invoice ? 'Rechnung schreiben' : 'Angebot schreiben';

  return (
    <div className="tx1-page">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="tx1-h1">{invoice ? 'Rechnungen' : 'Angebote'}</h1>
          <p className="tx1-lead">
            {invoice ? 'Alles, was Sie abgerechnet haben.' : 'Was Sie Kunden angeboten haben.'}
          </p>
        </div>
        <Link href={newHref} className="btn-primary tx1-btn-lg">
          <Plus className="h-4 w-4" aria-hidden />
          {newLabel}
        </Link>
      </div>

      {invoice ? (
        <PageIntro
          id="invoices"
          icon={Receipt}
          title="Ihre Rechnungen an Kunden"
          points={[
            'Oben rechts schreiben Sie eine neue Rechnung: Kunde, Leistung, Menge.',
            'Ist das Geld da, öffnen Sie die Rechnung und tippen auf „Geld ist da".',
            'Eine ausgestellte Rechnung lässt sich nicht ändern, nur stornieren. So bleibt alles nachvollziehbar.',
          ]}
        />
      ) : (
        <PageIntro
          id="offers"
          icon={FileText}
          title="Angebote, bevor es eine Rechnung wird"
          points={[
            'Ein Angebot schreiben Sie wie eine Rechnung.',
            'Sagt der Kunde zu, wird daraus mit einem Tipp die Rechnung, mit allen Positionen.',
          ]}
        />
      )}

      <div className="tx1-chips mt-6" role="group" aria-label="Filter">
        {filters.map(([value, label]) => (
          <button
            key={value}
            type="button"
            className="tx1-chip"
            aria-pressed={filter === value}
            onClick={() => setFilter(value)}
          >
            {label}
            <span className="opacity-60">{counts[value]}</span>
          </button>
        ))}
      </div>

      <div className="card mt-4 overflow-hidden">
        {visible.length === 0 ? (
          <Empty
            icon={invoice ? Receipt : FileText}
            title={
              documents.length === 0
                ? `Noch keine ${invoice ? 'Rechnungen' : 'Angebote'}`
                : 'Nichts in dieser Ansicht'
            }
            text={
              documents.length === 0
                ? invoice
                  ? 'Ihre erste Rechnung ist in einer Minute geschrieben.'
                  : 'Ein Angebot wird später mit einem Klick zur Rechnung.'
                : undefined
            }
            action={
              documents.length === 0 ? (
                <Link href={newHref} className="btn-primary tx1-btn-lg">
                  {newLabel}
                </Link>
              ) : undefined
            }
          />
        ) : (
          <>
            <ul className="divide-y divide-border-subtle">
              {visible.slice(0, limit).map((doc) => (
                <li key={doc.id}>
                  <DocumentRow doc={doc} />
                </li>
              ))}
            </ul>
            {visible.length > limit ? (
              <div className="border-t border-subtle p-3 text-center">
                <button
                  type="button"
                  className="btn-secondary"
                  onClick={() => setLimit(limit + PAGE)}
                >
                  {`Weitere ${Math.min(PAGE, visible.length - limit)} zeigen`}
                </button>
              </div>
            ) : null}
          </>
        )}
      </div>
    </div>
  );
}
