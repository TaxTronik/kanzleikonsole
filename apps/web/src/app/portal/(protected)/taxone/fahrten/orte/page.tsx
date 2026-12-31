// taxone im Portal: Orte (F6, ADR 0016). Fachkatalog: FIBU-PORTAL-001
import type { Metadata } from 'next';
import { PlacesView } from '@taxone/ui';
import { portalPage } from '@/components/portal-page';
import { fibuPortalSeite } from '@/server/fibu/portal-seite';
import { taxoneLesen } from '@/server/fibu/taxone/sichten';
import { savePlace } from '../../_aktionen/fahrten';
import { TaxoneAnsicht } from '../../_components/ansicht';
import { TaxoneZustand } from '../../_components/zustand';

export const metadata: Metadata = { title: 'Orte' };

async function TaxonePlacesPage() {
  const seite = await fibuPortalSeite();
  if (!seite.ok) return <TaxoneZustand zustand={seite.zustand} />;
  const overview = await taxoneLesen(seite, 'portalFahrtenLesen');
  if (!overview.ok) return <TaxoneZustand zustand={overview.zustand} />;
  return (
    <TaxoneAnsicht
      ansicht={PlacesView}
      places={overview.daten.places}
      distances={overview.daten.distances}
      savePlace={savePlace}
    />
  );
}

export default portalPage(TaxonePlacesPage);
