import { withTenantContext } from '@taxtronik/db';
import { requireStaffPage } from '@/server/auth/staff-page';
import { requireStaffModulePage } from '@/server/settings/module-page';
import { AssistancePage } from '@/components/client-assistance/assistance-page';
import {
  ASSISTANCE_CLIENT_FILTERS,
  AssistanceClientSelection,
} from '@/components/client-assistance/client-selection';
import { isUuid } from '@/lib/uuid';
import { staffAccess } from '@/server/actions/staff-access';
import { hasStaffPermission } from '@/server/auth/rbac';
import { hasClientPickerOptionTx } from '@/server/clients/picker';
import { saveAction, reviewAction, archiveAction, reimportAction } from './actions';
export default async function Page({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const session = await requireStaffPage();
  const modules = await requireStaffModulePage('clientAssistance');
  const search = await searchParams;
  // Eine ungültige Kennung gilt wie keine: Es folgt die Mandantenauswahl.
  if (!search.clientId || !isUuid(search.clientId)) {
    const { tenantId, staffId } = session.user;
    // Nur die Existenz prüfen; die Auswahl sucht serverseitig (früher: die
    // ersten 500 Mandanten, alle weiteren waren hier nicht erreichbar).
    const hasClients = await withTenantContext(
      { tenantId, actorId: staffId, actorType: 'STAFF' },
      (tx) => hasClientPickerOptionTx(tx, session, ASSISTANCE_CLIENT_FILTERS),
    );
    return (
      <AssistanceClientSelection
        hasClients={hasClients}
        canCreateClient={hasStaffPermission(session, 'CLIENT_CREATE')}
      />
    );
  }
  return (
    <AssistancePage
      access={staffAccess}
      modules={modules}
      clientId={search.clientId}
      search={search}
      saveAction={saveAction}
      reviewAction={reviewAction}
      archiveAction={archiveAction}
      reimportAction={reimportAction}
    />
  );
}
