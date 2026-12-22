// =============================================================================
// /staff/clients/[id]/elster — Steuerkonto (ELSTER-Kontoabfrage, Stufe 2).
//
// Sichtbar nur mit konfigurierter eric-bridge (isElsterConfigured); ohne
// Steuernummer am Mandanten zeigt die Seite den Erfassungs-Hinweis. Die
// Abruf-Historie ist append-only (jeder Abruf = ELSTER-Vorgang).
//
// ELSTER-PRIVACY-NOTICE-001: Vor der ersten Nutzung nimmt die Person den
// Datenschutzhinweis der Finanzverwaltung zur Kenntnis (eric-integration.md,
// Abschnitt 2); bis dahin zeigt die Seite den Hinweis statt des Formulars. Die
// Action prüft dasselbe serverseitig.
// =============================================================================

import { notFound } from 'next/navigation';
import Link from 'next/link';
import { ArrowLeft, Landmark } from 'lucide-react';
import { requireClientPageAccess } from '@/server/auth/client-page-access';
import { withTenantContext } from '@taxtronik/db';
import { isElsterConfigured } from '@taxtronik/elster';
import { OffsetPagination } from '@/components/offset-pagination';
import { fmtDateTimeShort } from '@/lib/fmt';
import { clampListPage, parseListPage, type ListParam } from '@/lib/list-page';
import { AbfrageErgebnis } from './abfrage-ergebnis';
import { KontoabfrageForm } from './kontoabfrage-form';
import { ElsterPrivacyAcknowledgement } from './privacy-acknowledgement';
import { assertClientAccessTx } from '@/server/auth/rbac';
import { elsterPrivacyStatusTx } from '@/server/elster/privacy-notice';

const ART_LABELS: Record<string, string> = {
  ZS: 'Sollstellungen',
  O: 'Offene Beträge',
  I: 'Istbuchungen',
};

const PAGE_SIZE = 25;

export default async function ElsterPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ page?: ListParam }>;
}) {
  const { id: clientId } = await params;
  const session = await requireClientPageAccess(clientId);
  const { tenantId, staffId } = session.user;
  const requestedPage = parseListPage((await searchParams).page);

  const data = await withTenantContext(
    { tenantId, actorId: staffId, actorType: 'STAFF' },
    async (tx) => {
      await assertClientAccessTx(tx, session, clientId);
      const client = await tx.client.findUnique({
        where: { id: clientId },
        select: {
          id: true,
          name: true,
          taxRegistrations: {
            where: { archivedAt: null },
            orderBy: [{ isPrimary: 'desc' }, { label: 'asc' }],
          },
        },
      });
      if (!client) return null;
      const total = await tx.elsterKontoabfrage.count({ where: { clientId } });
      const page = clampListPage(requestedPage, total, PAGE_SIZE);
      const abfragen = await tx.elsterKontoabfrage.findMany({
        where: { clientId },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (page - 1) * PAGE_SIZE,
        take: PAGE_SIZE,
      });
      const privacy = await elsterPrivacyStatusTx(tx, { tenantId, actorId: staffId });
      return { client, abfragen, total, page, privacy };
    },
  );
  if (!data) notFound();
  const { client, abfragen, total, page, privacy } = data;
  const configured = isElsterConfigured();

  return (
    <div className="p-8 max-w-4xl">
      <Link href={`/staff/clients/${clientId}`} className="back-link">
        <ArrowLeft className="h-4 w-4" /> Zurück
      </Link>

      <div className="mb-6 flex items-start gap-3">
        <Landmark className="h-6 w-6 text-brand-600 mt-1" />
        <div>
          <h1 className="text-2xl font-bold text-primary mb-1">Steuerkonto (ELSTER)</h1>
          <p className="text-muted text-sm">
            {client.name}
            {client.taxRegistrations.length > 0 ? (
              <> · {client.taxRegistrations.length} Steuerverbindung(en)</>
            ) : null}
          </p>
        </div>
      </div>

      {!configured ? (
        <div className="rounded-md border border-yellow-200 bg-yellow-50 dark:border-yellow-900 dark:bg-yellow-950/40 p-4 text-sm text-yellow-800 dark:text-yellow-300">
          Die ELSTER-Bridge ist nicht konfiguriert (<code>ELSTER_BRIDGE_URL</code>/
          <code>ELSTER_BRIDGE_TOKEN</code>). Ohne Bridge bleibt das Steuerkonto inaktiv — Deployment
          siehe eric-bridge-Doku.
        </div>
      ) : privacy.notice === null ? (
        <div
          className="rounded-md border border-red-200 bg-red-50 dark:border-red-900 dark:bg-red-950/40 p-4 text-sm text-red-800 dark:text-red-300"
          role="alert"
        >
          {privacy.problem}
        </div>
      ) : privacy.acknowledgedAt === null ? (
        <ElsterPrivacyAcknowledgement notice={privacy.notice} />
      ) : client.taxRegistrations.length === 0 ? (
        <div className="rounded-md border border-yellow-200 bg-yellow-50 dark:border-yellow-900 dark:bg-yellow-950/40 p-4 text-sm text-yellow-800 dark:text-yellow-300">
          Für diesen Mandanten ist keine Steuernummer hinterlegt.{' '}
          <Link href={`/staff/clients/${clientId}/edit`} className="underline font-medium">
            Jetzt unter „Bearbeiten" erfassen
          </Link>{' '}
          (13-stelliges ELSTER-Bundesformat).
        </div>
      ) : (
        <KontoabfrageForm clientId={clientId} registrations={client.taxRegistrations} />
      )}

      <h2 className="text-sm font-semibold text-primary mt-8 mb-3">
        Abruf-Historie{total > 0 ? ` (${total})` : ''}
      </h2>
      {abfragen.length === 0 ? (
        <p className="text-sm text-disabled">Noch keine Abfragen.</p>
      ) : (
        <div className="card overflow-hidden">
          <table className="w-full text-sm">
            <thead>
              <tr className="bg-surface-raised border-b border-default">
                <th className="text-left px-4 py-3 text-xs font-medium text-muted uppercase">
                  Zeitpunkt
                </th>
                <th className="text-left px-4 py-3 text-xs font-medium text-muted uppercase">
                  Steuernummer beim Abruf
                </th>
                <th className="text-left px-4 py-3 text-xs font-medium text-muted uppercase">
                  Art
                </th>
                <th className="text-left px-4 py-3 text-xs font-medium text-muted uppercase">
                  Steuerart
                </th>
                <th className="text-left px-4 py-3 text-xs font-medium text-muted uppercase">
                  Zeitraum
                </th>
                <th className="text-left px-4 py-3 text-xs font-medium text-muted uppercase">
                  Modus
                </th>
                <th className="text-left px-4 py-3 text-xs font-medium text-muted uppercase">
                  Status
                </th>
              </tr>
            </thead>
            {abfragen.map((a) => (
              <tbody key={a.id} className="border-b border-subtle last:border-b-0">
                <tr>
                  <td className="px-4 py-3 text-secondary">{fmtDateTimeShort(a.createdAt)}</td>
                  <td className="px-4 py-3 text-secondary font-mono">
                    {a.taxNumberSnapshot ?? 'Altbestand: nicht aufgezeichnet'}
                  </td>
                  <td className="px-4 py-3 text-primary">{ART_LABELS[a.art] ?? a.art}</td>
                  <td className="px-4 py-3 text-secondary">{a.steuerart ?? '—'}</td>
                  <td className="px-4 py-3 text-secondary font-mono">{a.zeitraum ?? '—'}</td>
                  <td className="px-4 py-3">
                    {a.echtfall ? (
                      <span className="badge badge-red">Echtfall</span>
                    ) : (
                      <span className="badge badge-gray">Test</span>
                    )}
                  </td>
                  <td className="px-4 py-3">
                    {a.ok ? (
                      <span className="badge badge-green">OK</span>
                    ) : (
                      <span className="badge badge-red">Fehler ({a.returnCode})</span>
                    )}
                  </td>
                </tr>
                <tr>
                  <td colSpan={7} className="px-4 pb-3">
                    <AbfrageErgebnis abfrage={a} />
                  </td>
                </tr>
              </tbody>
            ))}
          </table>
          {total > PAGE_SIZE && (
            <OffsetPagination
              basePath={`/staff/clients/${clientId}/elster`}
              baseQs={new URLSearchParams()}
              page={page}
              pageSize={PAGE_SIZE}
              totalCount={total}
            />
          )}
        </div>
      )}
    </div>
  );
}
