import { redirect } from 'next/navigation';
import { AssistancePage } from '@/components/client-assistance/assistance-page';
import { portalAccess } from '@/server/actions/portal-access';
import { loginPath } from '@/server/auth/login-path';
import { portalAuth } from '@/server/auth/portal';
import { requirePortalModulePage } from '@/server/settings/portal-module-page';
import { portalPage } from '@/components/portal-page';
import { saveAction, archiveAction, reimportAction } from './actions';
async function Page({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const modules = await requirePortalModulePage('clientAssistance');
  const session = await portalAuth();
  if (!session?.user) redirect(await loginPath('portal'));
  return (
    <AssistancePage
      access={portalAccess}
      modules={modules}
      clientId={session.user.clientId}
      search={await searchParams}
      saveAction={saveAction}
      archiveAction={archiveAction}
      reimportAction={reimportAction}
    />
  );
}

export default portalPage(Page);
