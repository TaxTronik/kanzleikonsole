// =============================================================================
// /staff/clients/:id/change-requests
//
// Stammdaten-Änderungsanfragen des Mandanten genehmigen oder ablehnen.
// Genehmigung schreibt die Felder atomar auf den Client; sind GwG-relevante
// Felder (Name, Adresse) betroffen, verfällt eine GwG-Freigabe und ein neuer
// Entwurf entsteht — wie beim Bearbeiten durch die Kanzlei.
// =============================================================================

import type { Prisma } from '@prisma/client';
import { notFound } from 'next/navigation';
import Link from 'next/link';
import { ArrowLeft, CheckCircle2, Clock, XCircle } from 'lucide-react';
import { requireClientPageAccess } from '@/server/auth/client-page-access';
import { withTenantContext } from '@taxtronik/db';
import { ListPageNav } from '@/components/offset-pagination';
import { loadOpenFirstPage, type ListParam } from '@/lib/list-page';
import { ChangeRequestRow } from './row';
import { isUuid } from '@/lib/uuid';
import { fmtDateTimeShort } from '@/lib/fmt';
import { summarizeTaxMasterData } from '@/lib/tax-registration';
import { loadTaxMasterDataTx } from '@/server/tax-master-data/service';
import { TaxChangeRequestSchema } from '@/server/tax-master-data/schema';
import {
  MASTER_DATA_FIELDS,
  requestedMasterData,
  type MasterDataField,
} from '@/server/clients/master-change-request';
import { assertClientAccessTx } from '@/server/auth/rbac';

const FIELD_LABELS: Record<MasterDataField, string> = {
  name: 'Name',
  street: 'Straße',
  postalCode: 'PLZ',
  city: 'Ort',
  countryIso: 'Land',
  vatId: 'USt-ID',
  invoiceEmail: 'Rechnungs-Mail',
};

const PAGE_SIZE = 25;

export default async function ClientChangeRequestsPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ request?: string; page?: ListParam }>;
}) {
  const { id: clientId } = await params;
  const session = await requireClientPageAccess(clientId);
  const { request: requestId, page } = await searchParams;
  if (requestId !== undefined && !isUuid(requestId)) notFound();
  const { tenantId, staffId } = session.user;

  const result = await withTenantContext(
    { tenantId, actorId: staffId, actorType: 'STAFF' },
    async (tx) => {
      await assertClientAccessTx(tx, session, clientId);
      const client = await tx.client.findUnique({
        where: { id: clientId },
        select: {
          id: true,
          name: true,
          street: true,
          postalCode: true,
          city: true,
          countryIso: true,
          vatId: true,
          invoiceEmail: true,
        },
      });
      if (!client) return null;
      const shown = { clientId, ...(requestId ? { id: requestId } : {}) };
      const list = await loadOpenFirstPage(
        page,
        PAGE_SIZE,
        {
          open: { ...shown, status: 'PENDING' },
          rest: { ...shown, status: { not: 'PENDING' } },
        } satisfies Record<string, Prisma.ClientMasterChangeRequestWhereInput>,
        {
          count: (where) => tx.clientMasterChangeRequest.count({ where }),
          load: (where, range) =>
            tx.clientMasterChangeRequest.findMany({
              ...range,
              where,
              orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
              include: { contact: { select: { fullName: true, email: true } } },
            }),
        },
      );
      return { client, list, taxData: await loadTaxMasterDataTx(tx, tenantId, clientId) };
    },
    { isolationLevel: 'RepeatableRead' },
  );
  if (!result || (requestId && result.list.totalCount === 0)) notFound();
  const { client, list, taxData } = result;

  return (
    <div className="p-8 max-w-4xl">
      <Link
        href={requestId ? '/staff/clients/change-requests' : `/staff/clients/${client.id}`}
        className="back-link mb-3"
      >
        <ArrowLeft className="h-3 w-3" />
        {requestId ? 'Offene Stammdaten-Anträge' : 'Mandant'}
      </Link>
      <h1 className="text-2xl font-bold text-primary mb-1">Stammdaten-Änderungen</h1>
      <p className="text-muted text-sm mb-6">{client.name}</p>

      {list.totalCount === 0 ? (
        <div className="card p-8 text-center text-sm text-muted">
          Keine Änderungsanfragen vorhanden.
        </div>
      ) : (
        <>
          <ul className="space-y-3">
            {list.rows.map((r) => {
              const fields = requestedMasterData(r.fields);
              const taxRequest = TaxChangeRequestSchema.safeParse(fields.taxData);
              const rows =
                fields.taxData === undefined
                  ? MASTER_DATA_FIELDS.filter((key) => key in fields).map((key) => ({
                      key,
                      label: FIELD_LABELS[key],
                      before: client[key] ?? '',
                      after: fields[key] ?? 'Ungültiger Vorschlag',
                    }))
                  : [
                      {
                        key: 'taxData',
                        label: 'Steuerliche Stammdaten',
                        before: summarizeTaxMasterData(taxData.draft),
                        after: taxRequest.success
                          ? summarizeTaxMasterData(taxRequest.data.draft)
                          : 'Ungültiger Vorschlag',
                      },
                    ];
              return (
                <li key={r.id} className="card p-4">
                  <div className="flex items-start justify-between gap-3 mb-3">
                    <div>
                      <div className="flex items-center gap-2 mb-1">
                        <StatusBadge status={r.status} />
                        <span className="text-xs text-muted">{fmtDateTimeShort(r.createdAt)}</span>
                      </div>
                      <p className="text-sm text-secondary">
                        {r.contact.fullName}{' '}
                        <span className="text-xs text-disabled">({r.contact.email})</span>
                      </p>
                      {r.note && <p className="text-xs text-secondary italic mt-1">„{r.note}"</p>}
                    </div>
                  </div>

                  <table className="w-full text-sm border-t border-subtle">
                    <thead>
                      <tr className="text-xs text-muted">
                        <th className="text-left py-1 font-normal">Feld</th>
                        <th className="text-left py-1 font-normal">Aktueller Stand</th>
                        <th className="text-left py-1 font-normal">Neu</th>
                      </tr>
                    </thead>
                    <tbody>
                      {rows.map((row) => (
                        <tr key={row.key} className="border-t border-gray-50">
                          <td className="py-1 text-secondary">{row.label}</td>
                          <td className="py-1 text-disabled whitespace-pre-line">
                            {row.before || '—'}
                          </td>
                          <td className="py-1 font-medium text-primary whitespace-pre-line">
                            {row.after}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>

                  {r.status === 'PENDING' && (
                    <ChangeRequestRow requestId={r.id} clientId={client.id} />
                  )}
                  {r.status !== 'PENDING' && r.decisionNote && (
                    <p className="text-xs text-secondary italic mt-3 border-t pt-2 border-subtle">
                      Entscheidung: „{r.decisionNote}"
                    </p>
                  )}
                </li>
              );
            })}
          </ul>
          <div className="mt-3">
            <ListPageNav
              card
              list={list}
              basePath={`/staff/clients/${client.id}/change-requests`}
            />
          </div>
        </>
      )}
    </div>
  );
}

function StatusBadge({ status }: { status: string }) {
  if (status === 'PENDING') {
    return (
      <span className="inline-flex items-center gap-1 badge-yellow">
        <Clock className="h-3 w-3" /> In Prüfung
      </span>
    );
  }
  if (status === 'APPROVED') {
    return (
      <span className="inline-flex items-center gap-1 text-emerald-700 text-xs font-medium">
        <CheckCircle2 className="h-3 w-3" /> Genehmigt
      </span>
    );
  }
  if (status === 'REJECTED') {
    return (
      <span className="inline-flex items-center gap-1 text-red-700 text-xs font-medium">
        <XCircle className="h-3 w-3" /> Abgelehnt
      </span>
    );
  }
  return <span className="text-xs text-muted">{status}</span>;
}
