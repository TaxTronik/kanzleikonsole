import Link from 'next/link';

import { Receipt, Plus, FileDown } from 'lucide-react';
import { requireStaffPage } from '@/server/auth/staff-page';
import { requireStaffModulePage } from '@/server/settings/module-page';
import { accessibleClientsWhereFor, hasStaffPermission } from '@/server/auth/rbac';
import { withClientAccess } from '@/server/auth/client-access-filter';
import { isSentInvoicePastDue } from '@/server/invoicing/due-status';
import {
  INVOICE_LIST_ORDER,
  invoiceListCursor,
  invoicesAfterCursor,
} from '@/server/invoicing/list-cursor';
import { withTenantContext } from '@taxtronik/db';
import { Pagination } from '@/components/pagination';
import type { Prisma, InvoiceStatus } from '@prisma/client';

import { berlinTodayUtcMidnight, fmtDateShort, fmtEUR } from '@/lib/fmt';
import { INVOICE_STATUS_LABELS } from '@/lib/domain-labels';
const PAGE_SIZE = 50;

export default async function InvoicesPage({
  searchParams,
}: {
  searchParams: Promise<{ status?: string; cursor?: string }>;
}) {
  const session = await requireStaffPage();
  await requireStaffModulePage('invoices');

  const sp = await searchParams;
  const filterStatus =
    sp.status && Object.hasOwn(INVOICE_STATUS_LABELS, sp.status)
      ? (sp.status as keyof typeof INVOICE_STATUS_LABELS)
      : null;

  const { tenantId, staffId } = session.user;

  const where: Prisma.InvoiceWhereInput = {};
  if (filterStatus) where.status = filterStatus as InvoiceStatus;
  const after = invoicesAfterCursor(sp.cursor);

  const [invoices, totalCount] = await withTenantContext(
    { tenantId, actorId: staffId, actorType: 'STAFF' },
    async (tx) => {
      // Zugriffsmodell (vertraulich-Flag / RESTRICTED): Rechnungen
      // gesperrter Mandanten ausblenden (konsistent zum CSV-Export).
      const visible = withClientAccess(where, await accessibleClientsWhereFor(tx, session));
      return Promise.all([
        tx.invoice.findMany({
          where: after ? { AND: [visible, after] } : visible,
          orderBy: INVOICE_LIST_ORDER,
          take: PAGE_SIZE + 1,
          include: { client: { select: { id: true, name: true } } },
        }),
        tx.invoice.count({ where: visible }),
      ]);
    },
  );

  const hasNext = invoices.length > PAGE_SIZE;
  const visible = invoices.slice(0, PAGE_SIZE);
  const nextCursor = hasNext ? invoiceListCursor(visible[visible.length - 1]!) : null;
  const baseQs = new URLSearchParams();
  if (filterStatus) baseQs.set('status', filterStatus);

  const tabs = [
    { key: '', label: 'Alle' },
    { key: 'DRAFT', label: 'Entwurf' },
    { key: 'SENT', label: 'Versendet' },
    { key: 'PAID', label: 'Bezahlt' },
    { key: 'CANCELLED', label: 'Storniert' },
  ];
  // INV-DUE-OVERDUE-001: @db.Date erst ab dem folgenden Berliner Kalendertag überfällig.
  const today = berlinTodayUtcMidnight();

  return (
    <div className="p-4 sm:p-8">
      <div className="flex flex-wrap items-end justify-between gap-4 mb-6">
        <div>
          <h1 className="text-2xl font-bold text-primary mb-1">Rechnungen</h1>
        </div>
        <div className="flex flex-wrap gap-2">
          <a
            href={`/api/staff/invoices/export${filterStatus ? '?status=' + filterStatus : ''}`}
            className="btn-secondary"
          >
            <FileDown className="h-3.5 w-3.5" />
            CSV
          </a>
          {hasStaffPermission(session, 'INVOICE_MANAGE') && (
            <Link href="/staff/invoices/new" className="btn-primary">
              <Plus className="h-3.5 w-3.5" />
              Neue Rechnung
            </Link>
          )}
        </div>
      </div>

      <div className="border-b border-default mb-4">
        <nav className="-mb-px flex flex-wrap gap-x-4 gap-y-1 sm:gap-x-6">
          {tabs.map((t) => {
            const active = (filterStatus ?? '') === t.key;
            const href = t.key ? `/staff/invoices?status=${t.key}` : '/staff/invoices';
            return (
              <Link
                key={t.key}
                href={href}
                className={
                  active
                    ? 'border-b-2 border-brand-600 text-brand-700 px-1 py-2 text-sm font-medium'
                    : 'border-b-2 border-transparent text-muted hover:text-secondary px-1 py-2 text-sm font-medium'
                }
              >
                {t.label}
              </Link>
            );
          })}
        </nav>
      </div>

      <div className="card overflow-hidden">
        {visible.length === 0 ? (
          <div className="px-6 py-16 text-center">
            <Receipt className="h-12 w-12 text-disabled mx-auto mb-3" />
            <p className="text-sm text-disabled">Keine Rechnungen gefunden.</p>
          </div>
        ) : (
          <>
            <div
              className="overflow-x-auto"
              role="region"
              aria-label="Rechnungen"
              // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- Horizontale Tabellenspalten müssen per Tastatur erreichbar sein.
              tabIndex={0}
            >
              <table className="w-full text-sm">
                <thead>
                  <tr className="bg-gray-50 border-b border-default">
                    <th className="th">Nr.</th>
                    <th className="th">Mandant</th>
                    <th className="th">Datum</th>
                    <th className="th">Fällig</th>
                    <th className="th th-right">Brutto</th>
                    <th className="th">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border-subtle">
                  {visible.map((i) => {
                    const overdue = isSentInvoicePastDue(i, today);
                    return (
                      <tr key={i.id} className="hover:bg-gray-50">
                        <td className="px-6 py-4 font-medium text-primary">
                          <Link href={`/staff/invoices/${i.id}`} className="hover:underline">
                            {i.number}
                          </Link>
                        </td>
                        <td className="px-6 py-4 text-secondary">{i.client.name}</td>
                        <td className="px-6 py-4 text-secondary">{fmtDateShort(i.issueDate)}</td>
                        <td
                          className={
                            overdue ? 'px-6 py-4 text-red-700' : 'px-6 py-4 text-secondary'
                          }
                        >
                          {i.stornoOfId ? '—' : fmtDateShort(i.dueDate)}
                        </td>
                        <td className="px-6 py-4 text-right font-mono tabular-nums">
                          {fmtEUR(i.totalAmount)}
                        </td>
                        <td className="px-6 py-4">
                          {i.status === 'DRAFT' && (
                            <span className="badge-gray">{INVOICE_STATUS_LABELS[i.status]}</span>
                          )}
                          {i.status === 'SENT' &&
                            (overdue ? (
                              <span className="badge-red">Überfällig</span>
                            ) : (
                              <span className="badge-yellow">
                                {INVOICE_STATUS_LABELS[i.status]}
                              </span>
                            ))}
                          {i.status === 'PAID' && (
                            <span className="badge-green">{INVOICE_STATUS_LABELS[i.status]}</span>
                          )}
                          {i.status === 'OVERDUE' && (
                            <span className="badge-red">{INVOICE_STATUS_LABELS[i.status]}</span>
                          )}
                          {i.status === 'CANCELLED' && (
                            <span className="badge-gray">{INVOICE_STATUS_LABELS[i.status]}</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <Pagination
              basePath="/staff/invoices"
              baseQs={baseQs}
              currentCursor={after && sp.cursor ? sp.cursor : null}
              nextCursor={nextCursor}
              totalCount={totalCount}
              shownCount={visible.length}
            />
          </>
        )}
      </div>
    </div>
  );
}
