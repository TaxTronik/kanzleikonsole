import Link from 'next/link';

import { Shield, Plus, AlertTriangle } from 'lucide-react';
import { requireStaffPage } from '@/server/auth/staff-page';

import { withTenantContext } from '@taxtronik/db';
import { ListPageNav } from '@/components/offset-pagination';
import { loadListPage, type ListParam } from '@/lib/list-page';
import { DSGVO_REQUEST_STATUS_LABELS, DSGVO_REQUEST_TYPE_LABELS } from '@/lib/domain-labels';
import { fmtDateShort, isOverdueDay } from '@/lib/fmt';

const PAGE_SIZE = 50;

export default async function DsgvoPage({
  searchParams,
}: {
  searchParams: Promise<{ page?: ListParam }>;
}) {
  const session = await requireStaffPage({ admin: true });

  const { page } = await searchParams;
  const { tenantId, staffId } = session.user;

  const requests = await withTenantContext(
    { tenantId, actorId: staffId, actorType: 'STAFF' },
    (tx) =>
      // Die Reihenfolge der Stände (Eingegangen, In Bearbeitung, …) stellt Offenes nach vorn.
      loadListPage(page, PAGE_SIZE, {
        count: () => tx.dsgvoRequest.count(),
        load: (range) =>
          tx.dsgvoRequest.findMany({
            ...range,
            orderBy: [{ status: 'asc' }, { dueDate: 'asc' }, { createdAt: 'desc' }, { id: 'asc' }],
          }),
      }),
    { isolationLevel: 'RepeatableRead' },
  );

  return (
    <div className="p-8">
      <div className="flex items-end justify-between mb-6">
        <div>
          <h1 className="text-2xl font-bold text-primary mb-1">DSGVO-Anfragen</h1>
          <p className="text-muted text-sm">
            Auskunft, Berichtigung, Löschung und weitere Betroffenenrechte (Art. 15–21).
          </p>
        </div>
        <Link href="/staff/admin/dsgvo/new" className="btn-primary">
          <Plus className="h-3.5 w-3.5" />
          Neue Anfrage
        </Link>
      </div>

      <div className="card overflow-hidden">
        {requests.totalCount === 0 ? (
          <div className="px-6 py-16 text-center">
            <Shield className="h-12 w-12 text-disabled mx-auto mb-3" />
            <p className="text-sm text-disabled">Keine DSGVO-Anfragen vorhanden.</p>
          </div>
        ) : (
          <table className="w-full text-sm">
            <thead>
              <tr className="bg-gray-50 border-b border-default">
                <th className="th">Typ</th>
                <th className="th">Betroffene Person</th>
                <th className="th">Status</th>
                <th className="th">Frist</th>
                <th className="th">Eingegangen</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border-subtle">
              {requests.rows.map((r) => {
                const overdue =
                  r.dueDate &&
                  isOverdueDay(r.dueDate) &&
                  r.status !== 'COMPLETED' &&
                  r.status !== 'REJECTED';
                return (
                  <tr key={r.id} className="hover:bg-gray-50">
                    <td className="px-6 py-3">
                      <Link
                        href={`/staff/admin/dsgvo/${r.id}`}
                        className="font-medium text-primary hover:underline"
                      >
                        {DSGVO_REQUEST_TYPE_LABELS[r.type]}
                      </Link>
                    </td>
                    <td className="px-6 py-3">
                      <p className="text-primary">{r.subjectName}</p>
                      <p className="text-xs text-muted">{r.subjectEmail}</p>
                    </td>
                    <td className="px-6 py-3">
                      {r.status === 'RECEIVED' && (
                        <span className="badge-yellow">
                          {DSGVO_REQUEST_STATUS_LABELS[r.status]}
                        </span>
                      )}
                      {r.status === 'IN_PROGRESS' && (
                        <span className="badge-yellow">
                          {DSGVO_REQUEST_STATUS_LABELS[r.status]}
                        </span>
                      )}
                      {r.status === 'COMPLETED' && (
                        <span className="badge-green">{DSGVO_REQUEST_STATUS_LABELS[r.status]}</span>
                      )}
                      {r.status === 'REJECTED' && (
                        <span className="badge-gray">{DSGVO_REQUEST_STATUS_LABELS[r.status]}</span>
                      )}
                    </td>
                    <td className={overdue ? 'px-6 py-3 text-red-700' : 'px-6 py-3 text-secondary'}>
                      <div className="flex items-center gap-1">
                        {overdue && <AlertTriangle className="h-3.5 w-3.5" />}
                        {r.dueDate ? fmtDateShort(r.dueDate) : '—'}
                      </div>
                    </td>
                    <td className="px-6 py-3 text-secondary">{fmtDateShort(r.receivedAt)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
        <ListPageNav list={requests} basePath="/staff/admin/dsgvo" />
      </div>
    </div>
  );
}
