'use client';

import { ChevronRight, FileText, Plus, Receipt } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import type { DocumentPage, DocumentSummary } from '@taxone/core';
import { fmtDate, fmtEUR, type DocumentState } from '@taxone/core/client';
import { Empty, Pager, StatusBadge, fmtCount } from './bits';
import { useTaxone } from './config';
import { openRestText, unitShareText } from './money-text';
import { PageIntro } from './onboarding';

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
      <div className="tx1-row-body">
        <div className="tx1-row-text">
          <p className="tx1-row-title">{doc.customerName}</p>
          <p className="tx1-row-sub">
            {doc.projectLabel ? `${doc.projectLabel} · ` : ''}
            {doc.number ?? 'Entwurf'} · {fmtDate(doc.issueDate)}
            {doc.kind === 'invoice' && doc.status === 'open' && doc.dueDate
              ? ` · fällig ${fmtDate(doc.dueDate)}`
              : ''}
          </p>
        </div>
        <div className="flex shrink-0 flex-col items-end gap-1">
          <span className="tx1-amount">{fmtEUR(doc.grossCents)}</span>
          {/* Mit Teilzahlungen vom Konto ist weniger offen, als auf der Rechnung steht. */}
          {doc.dueCents !== undefined ? (
            <span className="text-xs text-muted tabular-nums">{openRestText(doc)}</span>
          ) : null}
          {doc.unitShare ? (
            <span className="text-xs text-muted tabular-nums">{unitShareText(doc.unitShare)}</span>
          ) : null}
          <StatusBadge kind={doc.kind} status={doc.status} overdue={doc.overdue} />
        </div>
      </div>
      <ChevronRight className="h-4 w-4 shrink-0 text-disabled" aria-hidden />
    </Link>
  );
}

/**
 * Liste der Rechnungen (samt Stornobelegen) oder der Angebote. Sie bekommt nur
 * eine Seite (TX1-LST-001); Filter, Jahr und Blättern stehen in der Adresse.
 */
export function DocumentList({ kind, page }: { kind: 'invoice' | 'offer'; page: DocumentPage }) {
  const router = useRouter();
  const { paths } = useTaxone();
  const invoice = kind === 'invoice';
  const { documents, counts, state, year, years } = page;
  const none = years.length === 0;
  const filters: Array<[DocumentState | null, string]> = [
    [null, 'Alle'],
    ['open', 'Offen'],
    ...(invoice ? ([['overdue', 'Überfällig']] as Array<[DocumentState, string]>) : []),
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

      <div className="mt-6 flex flex-wrap items-center gap-3">
        <nav className="tx1-chips" aria-label="Filter">
          {filters.map(([value, label]) => (
            <Link
              key={value ?? 'all'}
              href={paths.documentList(kind, { state: value, year })}
              className="tx1-chip"
              aria-current={state === value ? 'page' : undefined}
            >
              {label}
              <span className="tx1-chip-count">{fmtCount(counts[value ?? 'all'])}</span>
            </Link>
          ))}
        </nav>
        {years.length > 1 || year !== null ? (
          <select
            className="input w-auto"
            aria-label="Jahr"
            value={year ?? ''}
            onChange={(event) =>
              router.push(
                paths.documentList(kind, { state, year: Number(event.target.value) || null }),
              )
            }
          >
            <option value="">Alle Jahre</option>
            {[...new Set([...years, ...(year === null ? [] : [year])])]
              .sort((a, b) => b - a)
              .map((entry) => (
                <option key={entry} value={entry}>
                  {entry}
                </option>
              ))}
          </select>
        ) : null}
      </div>

      <div className="card mt-4 overflow-hidden">
        {documents.length === 0 ? (
          <Empty
            icon={invoice ? Receipt : FileText}
            title={
              none
                ? `Noch keine ${invoice ? 'Rechnungen' : 'Angebote'}`
                : 'Nichts in dieser Ansicht'
            }
            text={
              none
                ? invoice
                  ? 'Ihre erste Rechnung ist in einer Minute geschrieben.'
                  : 'Ein Angebot wird später mit einem Klick zur Rechnung.'
                : undefined
            }
            action={
              none ? (
                <Link href={newHref} className="btn-primary tx1-btn-lg">
                  {newLabel}
                </Link>
              ) : undefined
            }
          />
        ) : (
          <>
            <ul className="divide-y divide-border-subtle">
              {documents.map((doc) => (
                <li key={doc.id}>
                  <DocumentRow doc={doc} />
                </li>
              ))}
            </ul>
            <Pager
              info={page}
              label={invoice ? 'Rechnungen' : 'Angebote'}
              to={{ href: (next) => paths.documentList(kind, { state, year, page: next }) }}
            />
          </>
        )}
      </div>
    </div>
  );
}
