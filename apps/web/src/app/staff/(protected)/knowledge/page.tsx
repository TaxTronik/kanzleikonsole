import Link from 'next/link';
import { BookOpen, CalendarDays, Plus, UserRound } from 'lucide-react';
import { requireStaffPage } from '@/server/auth/staff-page';
import { requireStaffModulePage } from '@/server/settings/module-page';
import { withTenantContext } from '@taxtronik/db';
import { searchArticles } from './actions';
import { fmtDateShort } from '@/lib/fmt';
import { isUuid } from '@/lib/uuid';
import { loadListPage, searchTerm, type ListParam } from '@/lib/list-page';
import { FilterForm } from '@/components/filter-form';
import { ListPageNav } from '@/components/offset-pagination';
import { countsBy } from '@/server/db/counts-by';
import { InlineCategoryForm } from './inline-category-form';

const PAGE_SIZE = 50;

export default async function KnowledgePage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; cat?: string; drafts?: string; page?: ListParam }>;
}) {
  const session = await requireStaffPage();
  await requireStaffModulePage('knowledge');

  const sp = await searchParams;
  const query = searchTerm(sp.q);
  // Entwürfe öffnet jede Person mit dem Modul über ihre Adresse; hier stehen sie
  // getrennt von den veröffentlichten Artikeln.
  const showDrafts = sp.drafts === '1';
  const catFilter = !showDrafts && sp.cat && isUuid(sp.cat) ? sp.cat : undefined;
  const { tenantId, staffId } = session.user;

  const searchHits = query ? await searchArticles(query, sp.page) : null;
  const shown = { published: !showDrafts, ...(catFilter ? { categoryId: catFilter } : {}) };

  const [categories, publishedByCategory, articles, draftCount, staffUsers] =
    await withTenantContext(
      { tenantId, actorId: staffId, actorType: 'STAFF' },
      async (tx) =>
        Promise.all([
          tx.kbCategory.findMany({
            orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
          }),
          // Alle Kategorien stehen in der Seitenleiste, daher ohne ID-Filter.
          tx.kbArticle.groupBy({
            by: ['categoryId'],
            where: { published: true, categoryId: { not: null } },
            _count: { _all: true },
          }),
          loadListPage(sp.page, PAGE_SIZE, {
            count: () => tx.kbArticle.count({ where: shown }),
            load: (range) =>
              tx.kbArticle.findMany({
                ...range,
                where: shown,
                orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }],
                include: { category: { select: { name: true } } },
              }),
          }),
          tx.kbArticle.count({ where: { published: false } }),
          tx.staffUser.findMany({
            select: { id: true, fullName: true },
          }),
        ]),
      { isolationLevel: 'RepeatableRead' },
    );
  const articleCount = countsBy(publishedByCategory, 'categoryId');
  const staffNames = new Map(staffUsers.map((staff) => [staff.id, staff.fullName]));

  return (
    <div className="min-w-0 p-4 sm:p-6 lg:p-8">
      <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0">
          <h1 className="text-2xl font-bold text-primary mb-1">Wissensdatenbank</h1>
          <p className="text-muted text-sm">
            Interne Anleitungen, Vorlagen und Verfahrensbeschreibungen.
          </p>
        </div>
        <Link href="/staff/knowledge/new" className="btn-primary shrink-0">
          <Plus className="h-3.5 w-3.5 shrink-0" />
          Neuer Artikel
        </Link>
      </div>

      {/* Suchbar */}
      <FilterForm werte={query} className="mb-6" action="/staff/knowledge">
        <input
          type="search"
          name="q"
          className="input"
          placeholder="Volltextsuche (deutsch, mit Stemming)…"
          defaultValue={query}
        />
      </FilterForm>

      {searchHits ? (
        <div className="card overflow-hidden">
          <div className="px-6 py-4 border-b border-default">
            <h2 className="text-sm font-medium text-primary">
              {searchHits.totalCount} Treffer für „{query}"
            </h2>
          </div>
          {searchHits.totalCount === 0 ? (
            <p className="px-6 py-10 text-sm text-disabled text-center">Nichts gefunden.</p>
          ) : (
            <ul className="divide-y divide-border-subtle">
              {searchHits.rows.map((h) => (
                <li key={h.id} className="px-6 py-4">
                  <Link
                    href={`/staff/knowledge/${h.id}`}
                    className="block hover:bg-gray-50 -mx-6 px-6"
                  >
                    <div className="flex items-center gap-2">
                      <p className="font-medium text-primary">{h.title}</p>
                      {!h.published && <span className="badge-gray">Entwurf</span>}
                    </div>
                    <div className="mb-2 mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted">
                      {h.categoryName && <span>{h.categoryName}</span>}
                      <span className="inline-flex items-center gap-1">
                        <UserRound className="h-3.5 w-3.5" />
                        {h.authorName}
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <CalendarDays className="h-3.5 w-3.5" />
                        Erstellt am {fmtDateShort(h.createdAt)}
                      </span>
                    </div>
                    <p className="text-sm text-secondary [&_mark]:bg-yellow-200 [&_mark]:px-0.5">
                      {h.snippet.map((segment, index) =>
                        segment.mark ? <mark key={index}>{segment.text}</mark> : segment.text,
                      )}
                    </p>
                  </Link>
                </li>
              ))}
            </ul>
          )}
          <ListPageNav list={searchHits} basePath="/staff/knowledge" query={{ q: query }} />
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-4 gap-6">
          {/* Kategorien */}
          <aside className="card p-4 h-fit">
            <h2 className="text-xs font-medium text-muted uppercase tracking-wide mb-3">
              Kategorien
            </h2>
            <ul className="space-y-1">
              <li>
                <Link
                  href="/staff/knowledge"
                  className={
                    !catFilter && !showDrafts
                      ? 'block px-3 py-2 text-sm rounded-md bg-brand-50 text-brand-accessible font-medium'
                      : 'block px-3 py-2 text-sm rounded-md hover:bg-gray-100 text-secondary'
                  }
                >
                  Alle Artikel
                </Link>
              </li>
              <li>
                <Link
                  href="/staff/knowledge?drafts=1"
                  className={
                    showDrafts
                      ? 'flex items-center justify-between px-3 py-2 text-sm rounded-md bg-brand-50 text-brand-accessible font-medium'
                      : 'flex items-center justify-between px-3 py-2 text-sm rounded-md hover:bg-gray-100 text-secondary'
                  }
                >
                  <span>Entwürfe</span>
                  <span className="text-xs text-disabled">{draftCount}</span>
                </Link>
              </li>
              {categories.map((c) => (
                <li key={c.id}>
                  <Link
                    href={`/staff/knowledge?cat=${c.id}`}
                    className={
                      catFilter === c.id
                        ? 'flex items-center justify-between px-3 py-2 text-sm rounded-md bg-brand-50 text-brand-accessible font-medium'
                        : 'flex items-center justify-between px-3 py-2 text-sm rounded-md hover:bg-gray-100 text-secondary'
                    }
                  >
                    <span>{c.name}</span>
                    <span className="text-xs text-disabled">{articleCount(c.id)}</span>
                  </Link>
                </li>
              ))}
              {categories.length === 0 && (
                <li className="text-sm text-disabled px-3 py-2">Noch keine Kategorien</li>
              )}
            </ul>
            <InlineCategoryForm
              categories={categories.map((category) => ({
                id: category.id,
                name: category.name,
              }))}
            />
          </aside>

          {/* Artikel-Liste */}
          <div className="lg:col-span-3 card overflow-hidden">
            {articles.totalCount === 0 ? (
              <div className="px-6 py-16 text-center">
                <BookOpen className="h-12 w-12 text-disabled mx-auto mb-3" />
                <p className="text-sm text-disabled">
                  {showDrafts ? 'Keine Entwürfe.' : 'Noch keine Artikel.'}
                </p>
              </div>
            ) : (
              <ul className="divide-y divide-border-subtle">
                {articles.rows.map((a) => (
                  <li key={a.id} className="px-6 py-4 hover:bg-gray-50">
                    <Link href={`/staff/knowledge/${a.id}`} className="block">
                      <div className="flex items-center gap-2 mb-1">
                        <p className="font-medium text-primary">{a.title}</p>
                        {!a.published && <span className="badge-gray">Entwurf</span>}
                      </div>
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted">
                        <span>{a.category?.name ?? 'Ohne Kategorie'}</span>
                        <span className="inline-flex items-center gap-1">
                          <UserRound className="h-3.5 w-3.5" />
                          {staffNames.get(a.authorId) ?? 'Unbekannter Verfasser'}
                        </span>
                        <span className="inline-flex items-center gap-1">
                          <CalendarDays className="h-3.5 w-3.5" />
                          Erstellt am {fmtDateShort(a.createdAt)}
                        </span>
                        <span>Aktualisiert {fmtDateShort(a.updatedAt)}</span>
                      </div>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
            <ListPageNav
              list={articles}
              basePath="/staff/knowledge"
              query={{ cat: catFilter, drafts: showDrafts ? '1' : undefined }}
            />
          </div>
        </div>
      )}
    </div>
  );
}
