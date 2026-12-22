// taxone im Portal: Fahrten (F6, ADR 0016). Fachkatalog: FIBU-PORTAL-001
import type { Metadata } from 'next';
import { TravelView } from '@taxone/ui';
import { portalPage } from '@/components/portal-page';
import { fibuPortalSeite } from '@/server/fibu/seite';
import { taxoneLesen } from '@/server/fibu/taxone/sichten';
import { issueTravelStatement, savePlace } from '../_aktionen/fahrten';
import { TaxoneAnsicht } from '../_components/ansicht';
import { TaxoneZustand } from '../_components/zustand';

export const metadata: Metadata = { title: 'Fahrten' };

async function TaxoneTravelPage() {
  const seite = await fibuPortalSeite();
  if (!seite.ok) return <TaxoneZustand zustand={seite.zustand} />;
  const overview = await taxoneLesen(seite, 'portalFahrtenLesen');
  if (!overview.ok) return <TaxoneZustand zustand={overview.zustand} />;
  return (
    <TaxoneAnsicht
      ansicht={TravelView}
      overview={overview.daten}
      actions={{ issueTravelStatement, savePlace }}
    />
  );
}

export default portalPage(TaxoneTravelPage);
