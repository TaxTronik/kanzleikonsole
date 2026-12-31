import { redirect } from 'next/navigation';
import Link from 'next/link';
import { randomUUID } from 'node:crypto';
import { ArrowLeft } from 'lucide-react';
import { requireStaffPage } from '@/server/auth/staff-page';
import { requireStaffModulePage } from '@/server/settings/module-page';
import { withTenantContext } from '@taxtronik/db';
import { readModules } from '@/server/settings/modules';
import { NewPoaForm } from './form';
import { canAccessClientTx, hasStaffPermission } from '@/server/auth/rbac';
import { hasClientPickerOptionTx } from '@/server/clients/picker';
import type { ClientPickerFilter } from '@/lib/client-picker';
import { ClientPrerequisiteEmptyState } from '@/components/client-prerequisite-empty-state';
import { isUuid } from '@/lib/uuid';
import { berlinYmd } from '@/lib/fmt';
import { resolveInitialPoaClientId } from './client-selection';
import { parsePoaCreateReturnContext } from './return-context';

// Auswählbar wie bisher: freigegeben, Mandat nicht beendet, nicht anonymisiert.
const POA_CLIENT_FILTERS: ClientPickerFilter[] = ['active', 'notEnded', 'notAnonymized'];

type SearchParams = {
  clientId?: string;
  from?: string;
  pendingDocumentId?: string;
  uploadIntentId?: string;
};

export default async function NewPoaPage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}) {
  const session = await requireStaffPage({ admin: true, deniedRedirect: '/staff/poa' });
  await requireStaffModulePage('poa');

  const query = await searchParams;
  const returnContext = parsePoaCreateReturnContext(query.from);
  const requestedClientId =
    typeof query.clientId === 'string' && isUuid(query.clientId) ? query.clientId : undefined;
  const pendingDocumentId =
    typeof query.pendingDocumentId === 'string' && isUuid(query.pendingDocumentId)
      ? query.pendingDocumentId
      : undefined;
  const uploadIntentId =
    typeof query.uploadIntentId === 'string' && isUuid(query.uploadIntentId)
      ? query.uploadIntentId
      : undefined;
  const { tenantId, staffId } = session.user;
  const ctx = { tenantId, actorId: staffId, actorType: 'STAFF' as const };
  const modules = await readModules(ctx);
  if (modules.poaMode === 'PDF_TEMPLATE' && !pendingDocumentId && !uploadIntentId) {
    const params = new URLSearchParams();
    if (requestedClientId) params.set('clientId', requestedClientId);
    if (returnContext) params.set('from', returnContext);
    params.set('uploadIntentId', randomUUID());
    redirect(`/staff/poa/new?${params.toString()}`);
  }
  // Statt des gesamten Bestands samt aller Kontakte lädt die Seite nur den
  // ausdrücklich angeforderten Mandanten; die übrige Auswahl sucht serverseitig.
  const { requestedClient, hasClients } = await withTenantContext(ctx, async (tx) => {
    const requested =
      requestedClientId && (await canAccessClientTx(tx, session, requestedClientId))
        ? await tx.client.findFirst({
            // Der angeforderte Mandant bleibt auch vor der finalen Aktivierung
            // (allowActive) auswählbar, beendete/anonymisierte Mandate nicht.
            where: { id: requestedClientId, anonymizedAt: null, mandateEndedAt: null },
            select: {
              id: true,
              name: true,
              contacts: {
                where: { active: true },
                orderBy: { fullName: 'asc' },
                select: { id: true, fullName: true, email: true },
              },
            },
          })
        : null;
    return {
      requestedClient: requested,
      hasClients:
        requested !== null || (await hasClientPickerOptionTx(tx, session, POA_CLIENT_FILTERS)),
    };
  });
  // Ein expliziter Onboarding-Kontext darf niemals still auf einen anderen
  // Mandanten zurueckfallen; unzugaengliche/falsche IDs enden mit einer
  // klaren Meldung.
  const { initialClientId, initialClient, requestedClientAvailable } = resolveInitialPoaClientId(
    requestedClient,
    requestedClientId,
  );
  const onboardingClientId =
    returnContext === 'onboarding' && requestedClientId === initialClientId
      ? initialClientId
      : undefined;

  return (
    <div className="p-4 sm:p-6 lg:p-8 max-w-3xl">
      <div className="flex items-start gap-4 mb-6">
        <Link
          href={
            onboardingClientId
              ? `/staff/clients/onboarding/${onboardingClientId}?step=poa`
              : '/staff/poa'
          }
          aria-label="Zurück"
          className="text-disabled hover:text-secondary mt-1"
        >
          <ArrowLeft className="h-5 w-5" />
        </Link>
        <h1 className="text-2xl font-bold text-primary">Neue Vollmacht</h1>
      </div>

      {modules.poaMode === 'OFF' ? (
        <div className="card p-8 text-center text-sm text-muted">
          Das Vollmachten-Modul ist deaktiviert (Einstellungen &rarr; Module).
        </div>
      ) : query.clientId && !requestedClientAvailable ? (
        <div className="alert-error-sm">
          Der aus dem Onboarding übergebene Mandant ist nicht mehr vorhanden oder für Sie nicht
          zugaenglich. Es wurde kein anderer Mandant vorausgewaehlt.
        </div>
      ) : !hasClients ? (
        <ClientPrerequisiteEmptyState
          canCreateClient={hasStaffPermission(session, 'CLIENT_CREATE')}
        />
      ) : (
        <NewPoaForm
          poaMode={modules.poaMode}
          initialValidFrom={berlinYmd(new Date())}
          initialClient={initialClient}
          initialPendingDocumentId={pendingDocumentId}
          uploadIntentId={uploadIntentId}
          returnContext={onboardingClientId ? returnContext : undefined}
        />
      )}
    </div>
  );
}
