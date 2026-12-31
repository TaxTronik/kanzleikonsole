// taxone im Portal: Rechnungsdesign (F6, ADR 0016). Fachkatalog: FIBU-PORTAL-001
// Logo und Beispielrechnung über die Routen /api/portal/taxone/[mandantId]/design/*.
import type { Metadata } from 'next';
import { todayInGermany } from '@taxone/core/client';
import { DesignForm } from '@taxone/ui';
import { portalPage } from '@/components/portal-page';
import { fibuPortalSeite } from '@/server/fibu/portal-seite';
import { taxoneLesen } from '@/server/fibu/taxone/sichten';
import { removeLogo, saveDesign, saveLogo } from '../../_aktionen/stammdaten';
import { TaxoneAnsicht } from '../../_components/ansicht';
import { TaxoneZustand } from '../../_components/zustand';

export const metadata: Metadata = { title: 'Design' };

async function TaxoneDesignPage() {
  const seite = await fibuPortalSeite();
  if (!seite.ok) return <TaxoneZustand zustand={seite.zustand} />;
  const settings = await taxoneLesen(seite, 'portalEinstellungenLesen');
  if (!settings.ok) return <TaxoneZustand zustand={settings.zustand} />;
  return (
    <TaxoneAnsicht
      ansicht={DesignForm}
      settings={settings.daten}
      today={todayInGermany()}
      actions={{ saveDesign, saveLogo, removeLogo }}
    />
  );
}

export default portalPage(TaxoneDesignPage);
