// =============================================================================
// /staff/clients/[id]/workflows — Mandanten-Workflows
//
// Listet aktive + erledigte Workflow-Instanzen für diesen Mandanten.
// Erlaubt das Starten neuer Workflows aus den Tenant-Vorlagen.
// Die Darstellung (laufend + Archiv) liegt in WorkflowSection — dieselbe
// Komponente nutzt der Subsumtions-Tab „Aufgaben" (kein Doppel-Code).
// =============================================================================

import { notFound } from 'next/navigation';
import Link from 'next/link';
import { ArrowLeft, Workflow } from 'lucide-react';
import { requireClientPageAccess } from '@/server/auth/client-page-access';
import { requireStaffModulePage } from '@/server/settings/module-page';
import { withTenantContext } from '@taxtronik/db';
import { StartWorkflowForm } from './start-form';
import { WorkflowSection } from './workflow-section';
import type { ListParam } from '@/lib/list-page';
import { loadClientWorkflows } from '@/server/workflows/queries';

export default async function ClientWorkflowsPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ filter?: string; archiv?: ListParam; page?: ListParam }>;
}) {
  const { id: clientId } = await params;
  const session = await requireClientPageAccess(clientId);
  await requireStaffModulePage('workflows');
  const { tenantId, staffId } = session.user;
  const sp = await searchParams;
  const filter = (sp.filter ?? 'all') as 'all' | 'mine';

  // F-13: Fällige Pausen setzt der Worker-Job workflow-auto-resume fort (alle
  // 5 min); das Rendern schreibt nicht. Bis dahin zeigt WorkflowSection eine
  // abgelaufene Pause als solche an.
  const ctx = { tenantId, actorId: staffId, actorType: 'STAFF' as const };
  const client = await withTenantContext(ctx, (tx) =>
    tx.client.findUnique({ where: { id: clientId }, select: { id: true, name: true } }),
  );
  if (!client) notFound();

  const {
    instances,
    archive,
    templates,
    staffList,
    formTemplates,
    requestTemplates,
    emailTemplates,
  } = await loadClientWorkflows(ctx, {
    clientId,
    mineStaffId: filter === 'mine' ? staffId : undefined,
    archivePage: sp.page,
  });

  return (
    <div className="p-8 max-w-5xl">
      <Link href={`/staff/clients/${clientId}`} className="back-link">
        <ArrowLeft className="h-4 w-4" /> Zurück
      </Link>

      <div className="flex items-end justify-between mb-6">
        <div>
          <h1 className="page-title">
            <Workflow className="h-6 w-6 text-brand-600" />
            Workflows
          </h1>
          <p className="text-muted text-sm">{client.name}</p>
        </div>
        <StartWorkflowForm clientId={clientId} templates={templates} staffOptions={staffList} />
      </div>

      {/* Filter-Pills */}
      <div className="flex items-center gap-2 mb-4">
        <Link
          href={`/staff/clients/${clientId}/workflows`}
          className={
            filter === 'all'
              ? 'inline-flex items-center px-3 py-1 rounded-full text-xs font-medium bg-brand-600 text-on-brand'
              : 'inline-flex items-center px-3 py-1 rounded-full text-xs text-secondary bg-gray-100 hover:bg-gray-200'
          }
        >
          Alle Workflows
        </Link>
        <Link
          href={`/staff/clients/${clientId}/workflows?filter=mine`}
          className={
            filter === 'mine'
              ? 'inline-flex items-center px-3 py-1 rounded-full text-xs font-medium bg-brand-600 text-on-brand'
              : 'inline-flex items-center px-3 py-1 rounded-full text-xs text-secondary bg-gray-100 hover:bg-gray-200'
          }
        >
          Nur meine
        </Link>
      </div>

      <WorkflowSection
        clientId={clientId}
        instances={instances}
        archive={archive}
        archiveNav={{
          basePath: `/staff/clients/${clientId}/workflows`,
          query: { filter: sp.filter, archiv: sp.archiv },
        }}
        staffList={staffList}
        formTemplates={formTemplates}
        requestTemplates={requestTemplates}
        emailTemplates={emailTemplates}
      />
    </div>
  );
}
