// taxone im Portal: Einrichtung (F6, ADR 0016). Fachkatalog: FIBU-PORTAL-001
import type { Metadata } from 'next';
import { SetupView } from '@taxone/ui';
import { fibuPortalSeite } from '@/server/fibu/seite';
import { taxoneLesen } from '@/server/fibu/taxone/sichten';
import { markWelcomeSeen, setChecklistHidden, setSetupStepChecked } from '../_aktionen/stammdaten';
import { TaxoneAnsicht } from '../_components/ansicht';
import { TaxoneZustand } from '../_components/zustand';

export const metadata: Metadata = { title: 'Einrichtung' };

export default async function TaxoneSetupPage() {
  const seite = await fibuPortalSeite();
  if (!seite.ok) return <TaxoneZustand zustand={seite.zustand} />;
  const status = await taxoneLesen(seite, 'portalEinrichtungsstandLesen');
  if (!status.ok) return <TaxoneZustand zustand={status.zustand} />;
  return (
    <TaxoneAnsicht
      ansicht={SetupView}
      mandant={seite.mandantId}
      status={status.daten}
      advisor={false}
      mailboxAddress={null}
      actions={{ markWelcomeSeen, setSetupStepChecked, setChecklistHidden }}
    />
  );
}
