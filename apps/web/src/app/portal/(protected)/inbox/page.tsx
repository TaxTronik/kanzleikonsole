import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { MessageSquarePlus, Search } from 'lucide-react';
import { withTenantContext } from '@taxtronik/db';
import { loginPath } from '@/server/auth/login-path';
import { portalAuth } from '@/server/auth/portal';
import { readInstanzName } from '@/server/settings/instanz-name';
import { readPortalFeatures } from '@/server/settings/portal-features';
import { listPortalInboxThreadsTx, type InboxListFilters } from '@/server/inbox/queries';
import {
  INBOX_SEARCH_MAX_LENGTH,
  INBOX_TOPICS,
  INBOX_TOPIC_LABELS,
  type InboxTopic,
} from '@/server/inbox/constants';
import { portalPage } from '@/components/portal-page';
import { OffsetPagination } from '@/components/offset-pagination';
import { SearchLimitHint } from '@/components/search-limit-hint';
import { FilterForm } from '@/components/filter-form';
import { searchTerm } from '@/lib/list-page';
import { fmtDateTimeShort } from '@/lib/fmt';

function topic(value: string | undefined): InboxTopic | undefined {
  return INBOX_TOPICS.find((candidate) => candidate === value);
}

async function PortalInboxPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const session = await portalAuth();
  if (!session?.user) redirect(await loginPath('portal'));
  const { tenantId, clientId, contactId } = session.user;
  const ctx = { tenantId, actorId: contactId, actorType: 'CLIENT_CONTACT' as const };
  const [features, instanzName] = await Promise.all([
    readPortalFeatures(ctx),
    readInstanzName(ctx),
  ]);
  if (!features.clientInbox) notFound();
  const raw = await searchParams;
  const query = searchTerm(raw.q, INBOX_SEARCH_MAX_LENGTH);
  const page = Number(raw.page ?? '1');
  const filters: InboxListFilters = {
    page,
    query,
    topic: topic(raw.topic),
    status: raw.status === 'OPEN' || raw.status === 'RESOLVED' ? raw.status : undefined,
    attention:
      raw.attention === 'STAFF' || raw.attention === 'CLIENT' || raw.attention === 'NONE'
        ? raw.attention
        : undefined,
  };
  const data = await withTenantContext(ctx, (tx) =>
    listPortalInboxThreadsTx(tx, { tenantId, clientId, contactId }, filters),
  );
  const baseQs = new URLSearchParams();
  if (query) baseQs.set('q', query);
  if (filters.topic) baseQs.set('topic', filters.topic);
  if (filters.status) baseQs.set('status', filters.status);
  if (filters.attention) baseQs.set('attention', filters.attention);

  return (
    <div className="p-4 sm:p-8">
      <div className="mb-6 flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-primary">Nachrichten</h1>
          <p className="mt-1 text-sm text-muted">
            Sicherer, asynchroner Austausch mit {instanzName}.
          </p>
        </div>
        <Link
          href="/portal/inbox/new"
          className="btn-primary inline-flex max-w-full items-center gap-2 text-left [overflow-wrap:anywhere]"
        >
          <MessageSquarePlus className="h-4 w-4 shrink-0" aria-hidden="true" />
          Nachricht an {instanzName}
        </Link>
      </div>

      <FilterForm
        werte={{ q: query, topic: filters.topic, status: filters.status }}
        className="card mb-5 grid gap-3 p-4 sm:grid-cols-2 lg:grid-cols-5"
        role="search"
      >
        <label className="sm:col-span-2">
          <span className="sr-only">Betreff oder Mandantenmetadaten durchsuchen</span>
          <span className="relative block">
            <Search
              className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-muted"
              aria-hidden="true"
            />
            <input
              className="input w-full pl-9"
              name="q"
              defaultValue={query}
              placeholder="Betreff suchen"
              maxLength={120}
            />
          </span>
        </label>
        <label>
          <span className="sr-only">Thema</span>
          <select className="input w-full" name="topic" defaultValue={filters.topic ?? ''}>
            <option value="">Alle Themen</option>
            {INBOX_TOPICS.map((value) => (
              <option key={value} value={value}>
                {INBOX_TOPIC_LABELS[value]}
              </option>
            ))}
          </select>
        </label>
        <label>
          <span className="sr-only">Status</span>
          <select className="input w-full" name="status" defaultValue={filters.status ?? ''}>
            <option value="">Alle Status</option>
            <option value="OPEN">Offen</option>
            <option value="RESOLVED">Erledigt</option>
          </select>
        </label>
        <button className="btn-secondary" type="submit">
          Filtern
        </button>
      </FilterForm>

      <section className="card overflow-hidden" aria-label="Nachrichtenverläufe">
        <SearchLimitHint paging={data.portalSearch} />
        {data.items.length === 0 ? (
          <div className="px-6 py-16 text-center">
            <MessageSquarePlus
              className="mx-auto mb-3 h-12 w-12 text-disabled"
              aria-hidden="true"
            />
            <p className="text-sm text-disabled">Keine passenden Nachrichten vorhanden.</p>
          </div>
        ) : (
          <ul className="divide-y divide-border-subtle">
            {data.items.map((item) => (
              <li key={item.id}>
                <Link
                  href={`/portal/inbox/${item.id}`}
                  className="block p-4 hover:bg-gray-50 sm:px-6"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="break-words font-medium text-primary">{item.subject}</span>
                        {item.unread ? <span className="badge-brand">Neu</span> : null}
                        {item.status === 'RESOLVED' ? (
                          <span className="badge-gray">Erledigt</span>
                        ) : null}
                        {item.attention === 'CLIENT' && item.status === 'OPEN' ? (
                          <span className="badge-yellow">Antwort von Ihnen benötigt</span>
                        ) : null}
                      </div>
                      <p className="mt-1 text-xs text-muted">{INBOX_TOPIC_LABELS[item.topic]}</p>
                    </div>
                    <time
                      className="shrink-0 text-xs text-muted"
                      dateTime={item.lastMessageAt.toISOString()}
                    >
                      {fmtDateTimeShort(item.lastMessageAt)}
                    </time>
                  </div>
                </Link>
              </li>
            ))}
          </ul>
        )}
        <OffsetPagination
          basePath="/portal/inbox"
          baseQs={baseQs}
          page={data.page}
          pageSize={data.pageSize}
          totalCount={data.total}
        />
      </section>
    </div>
  );
}

export default portalPage(PortalInboxPage);
