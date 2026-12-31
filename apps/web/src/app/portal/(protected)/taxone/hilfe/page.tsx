// taxone im Portal: Hilfe (F6, ADR 0016). Fachkatalog: FIBU-PORTAL-001
import type { Metadata } from 'next';
import { HelpView } from '@taxone/ui';
import { portalPage } from '@/components/portal-page';
import { fibuPortalSeite } from '@/server/fibu/portal-seite';
import { taxoneLesen } from '@/server/fibu/taxone/sichten';
import { markWelcomeSeen, restartOnboarding } from '../_aktionen/stammdaten';
import { TaxoneAnsicht } from '../_components/ansicht';
import { TaxoneZustand } from '../_components/zustand';

export const metadata: Metadata = { title: 'Hilfe' };

async function TaxoneHelpPage() {
  const seite = await fibuPortalSeite();
  if (!seite.ok) return <TaxoneZustand zustand={seite.zustand} />;
  const status = await taxoneLesen(seite, 'portalEinrichtungsstandLesen');
  if (!status.ok) return <TaxoneZustand zustand={status.zustand} />;
  return (
    <TaxoneAnsicht
      ansicht={HelpView}
      status={status.daten}
      mailboxAddress={null}
      restartable
      actions={{ markWelcomeSeen, restartOnboarding }}
    />
  );
}

export default portalPage(TaxoneHelpPage);
