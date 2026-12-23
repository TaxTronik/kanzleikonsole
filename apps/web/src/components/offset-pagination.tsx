// =============================================================================
// Offset-basierte Pagination (Seitenzahlen). Wird genutzt, wo die
// Sortierreihenfolge variabel ist und Cursor-Pagination unpraktisch wäre.
// =============================================================================

import Link from 'next/link';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import {
  clampListPage,
  firstListParam,
  listPageCount,
  type ListPage,
  type ListParam,
} from '@/lib/list-page';

interface Props {
  basePath: string;
  baseQs: URLSearchParams; // ohne `page`
  page: number; // 1-basiert
  pageSize: number;
  totalCount: number;
  /** Query-Parameter der Seitenzahl (Default `page`), z. B. für eine zweite Liste. */
  pageParam?: string;
  /** Name der Navigation; nötig, wenn eine Seite mehrere geblätterte Listen hat. */
  label?: string;
}

export function OffsetPagination({
  basePath,
  baseQs,
  page,
  pageSize,
  totalCount,
  pageParam = 'page',
  label = 'Seitennavigation',
}: Props) {
  const totalPages = listPageCount(totalCount, pageSize);
  const safe = clampListPage(page, totalCount, pageSize);
  const hasPrev = safe > 1;
  const hasNext = safe < totalPages;

  function link(p: number): string {
    const qs = new URLSearchParams(baseQs);
    if (p > 1) qs.set(pageParam, String(p));
    else qs.delete(pageParam);
    const q = qs.toString();
    return q ? `${basePath}?${q}` : basePath;
  }

  const start = (safe - 1) * pageSize + 1;
  const end = Math.min(safe * pageSize, totalCount);

  return (
    <nav
      className="card-footer flex-col items-start gap-2 sm:flex-row sm:items-center"
      aria-label={label}
    >
      <span>
        {totalCount === 0
          ? '0 Treffer'
          : `${start.toLocaleString('de-DE')}–${end.toLocaleString('de-DE')} von ${totalCount.toLocaleString('de-DE')}`}
      </span>
      <div className="flex w-full items-center justify-between gap-3 sm:w-auto sm:justify-start">
        {hasPrev ? (
          <Link
            href={link(safe - 1)}
            className="text-brand-700 hover:underline inline-flex items-center gap-1"
          >
            <ChevronLeft className="h-3 w-3" />
            Zurück
          </Link>
        ) : (
          <span className="text-disabled inline-flex items-center gap-1">
            <ChevronLeft className="h-3 w-3" />
            Zurück
          </span>
        )}
        <span>
          Seite {safe} von {totalPages}
        </span>
        {hasNext ? (
          <Link
            href={link(safe + 1)}
            className="text-brand-700 hover:underline inline-flex items-center gap-1"
          >
            Weiter
            <ChevronRight className="h-3 w-3" />
          </Link>
        ) : (
          <span className="text-disabled inline-flex items-center gap-1">
            Weiter
            <ChevronRight className="h-3 w-3" />
          </span>
        )}
      </div>
    </nav>
  );
}

/**
 * Seitennavigation zu einer mit `loadListPage` geladenen Liste; ohne zweite Seite
 * nichts. Übrige Angaben der Adresse (`query`) bleiben beim Blättern erhalten. `card`
 * setzt sie unter Listen ohne eigene Karte in eine.
 */
export function ListPageNav({
  list,
  basePath,
  query = {},
  pageParam = 'page',
  label,
  card = false,
}: {
  list: Omit<ListPage<unknown>, 'rows'>;
  basePath: string;
  query?: Record<string, ListParam>;
  pageParam?: string;
  label?: string;
  card?: boolean;
}) {
  if (list.totalCount <= list.pageSize) return null;
  const baseQs = new URLSearchParams();
  for (const [name, value] of Object.entries(query)) {
    const first = firstListParam(value);
    if (first && name !== pageParam) baseQs.set(name, first);
  }
  const nav = (
    <OffsetPagination
      basePath={basePath}
      baseQs={baseQs}
      page={list.page}
      pageSize={list.pageSize}
      totalCount={list.totalCount}
      pageParam={pageParam}
      label={label}
    />
  );
  return card ? <div className="card">{nav}</div> : nav;
}
