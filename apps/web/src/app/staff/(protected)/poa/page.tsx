import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ArrowLeft, ScrollText, Plus } from 'lucide-react';
import { requireStaffPage } from '@/server/auth/staff-page';
import { requireStaffModulePage } from '@/server/settings/module-page';
import { withTenantContext } from '@taxtronik/db';
import { ListPageNav } from '@/components/offset-pagination';
import { loadListPage, type ListParam } from '@/lib/list-page';
import { accessibleClientsWhereFor, isStaffAdmin } from '@/server/auth/rbac';
import { clientAccessFilter } from '@/server/auth/client-access-filter';
import { POA_STATUS_LABELS } from '@/lib/domain-labels';
import { fmtDateShort } from '@/lib/fmt';
import { isUuid } from '@/lib/uuid';

const PAGE_SIZE = 50;

export default async function PoaListPage({
  searchParams,
}: {
  searchParams: Promise<{ clientId?: string; page?: ListParam }>;
}) {
  const session = await requireStaffPage();
  await requireStaffModulePage('poa');

  const query = await searchParams;
  if (query.clientId && !isUuid(query.clientId)) notFound();
  const clientId = query.clientId;
  const { tenantId, staffId } = session.user;

  const result = await withTenantContext(
    { tenantId, actorId: staffId, actorType: 'STAFF' },
    async (tx) => {
      // Vollmachten gesperrter/vertraulicher Mandanten aus dieser globalen
      // Liste ausblenden (Relationsfilter, PowerOfAttorney.clientId ist NOT
      // NULL). Ein gesperrter Mandant im Filter verhält sich wie ein fehlender.
      const clientAccess = await accessibleClientsWhereFor(tx, session);

      const filteredClient = clientId
        ? await tx.client.findFirst({
            where: { AND: [{ id: clientId, tenantId }, clientAccess] },
            select: { id: true, name: true },
          })
        : null;
      if (clientId && !filteredClient) return null;

      const where = clientId ? { clientId } : clientAccessFilter(clientAccess);
      const poas = await loadListPage(query.page, PAGE_SIZE, {
        count: () => tx.powerOfAttorney.count({ where }),
        load: (range) =>
          tx.powerOfAttorney.findMany({
            ...range,
            where,
            orderBy: [{ status: 'asc' }, { createdAt: 'desc' }, { id: 'asc' }],
            include: { client: { select: { id: true, name: true } } },
          }),
      });
      return { poas, filteredClient };
    },
    { isolationLevel: 'RepeatableRead' },
  );
  if (!result) notFound();
  const { poas, filteredClient } = result;

  return (
    <div className="p-8">
      <div className="flex items-end justify-between mb-6">
        <div className="flex items-start gap-4">
          {filteredClient && (
            <Link
              href={`/staff/clients/${filteredClient.id}`}
              className="text-disabled hover:text-secondary mt-1"
              aria-label={`Zurück zu ${filteredClient.name}`}
            >
              <ArrowLeft className="h-5 w-5" />
            </Link>
          )}
          <div>
            <h1 className="text-2xl font-bold text-primary mb-1">Vollmachten</h1>
            <p className="text-muted text-sm">
              {filteredClient
                ? `Alle Vollmachten für ${filteredClient.name}`
                : 'Elektronischer Bestätigungsprozess mit inhaltsgebundenem Nachweis.'}
            </p>
          </div>
        </div>
        {isStaffAdmin(session) && (
          <Link
            href={
              filteredClient ? `/staff/poa/new?clientId=${filteredClient.id}` : '/staff/poa/new'
            }
            className="btn-primary"
          >
            <Plus className="h-3.5 w-3.5" />
            Neue Vollmacht
          </Link>
        )}
      </div>

      <div className="card overflow-hidden">
        {poas.totalCount === 0 ? (
          <div className="px-6 py-16 text-center">
            <ScrollText className="h-12 w-12 text-disabled mx-auto mb-3" />
            <p className="text-sm text-disabled">Noch keine Vollmachten.</p>
          </div>
        ) : (
          <table className="w-full text-sm">
            <thead>
              <tr className="bg-gray-50 border-b border-default">
                <th className="th">Betreff</th>
                <th className="th">Mandant</th>
                <th className="th">Unterzeichner</th>
                <th className="th">Status</th>
                <th className="th">Datum</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border-subtle">
              {poas.rows.map((p) => (
                <tr key={p.id} className="hover:bg-gray-50">
                  <td className="px-6 py-4 font-medium text-primary">
                    <Link href={`/staff/poa/${p.id}`} className="hover:underline">
                      {p.subject}
                    </Link>
                  </td>
                  <td className="px-6 py-4 text-secondary">{p.client.name}</td>
                  <td className="px-6 py-4 text-secondary">
                    {p.signerName}
                    <br />
                    <span className="text-xs text-disabled">{p.signerEmail}</span>
                  </td>
                  <td className="px-6 py-4">
                    {p.status === 'DRAFT' && (
                      <span className="badge-gray">{POA_STATUS_LABELS[p.status]}</span>
                    )}
                    {p.status === 'SENT' && (
                      <span className="badge-yellow">{POA_STATUS_LABELS[p.status]}</span>
                    )}
                    {p.status === 'SIGNED' && (
                      <span className="badge-green">{POA_STATUS_LABELS[p.status]}</span>
                    )}
                    {p.status === 'REVOKED' && (
                      <span className="badge-red">{POA_STATUS_LABELS[p.status]}</span>
                    )}
                    {p.status === 'EXPIRED' && (
                      <span className="badge-red">{POA_STATUS_LABELS[p.status]}</span>
                    )}
                  </td>
                  <td className="px-6 py-4 text-secondary">
                    {p.signedAt ? `unterz. ${fmtDateShort(p.signedAt)}` : fmtDateShort(p.createdAt)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <ListPageNav list={poas} basePath="/staff/poa" query={{ clientId }} />
      </div>
    </div>
  );
}
