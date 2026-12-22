import { AssistancePage } from '@/components/client-assistance/assistance-page';
import { requireModulePage } from '@/server/settings/module-page';
import { portalPage } from '@/components/portal-page';
import { saveAction, archiveAction, reimportAction } from './actions';
async function Page({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  await requireModulePage('portal', 'clientAssistance');
  return (
    <AssistancePage
      surface="portal"
      search={await searchParams}
      saveAction={saveAction}
      archiveAction={archiveAction}
      reimportAction={reimportAction}
    />
  );
}

export default portalPage(Page);
