// taxone im Portal: Fahrt eintragen (F6, ADR 0016). Fachkatalog: FIBU-PORTAL-001
import type { Metadata } from 'next';
import { TripFormView } from '@taxone/ui';
import { portalPage } from '@/components/portal-page';
import { fibuPortalSeite } from '@/server/fibu/portal-seite';
import { taxoneLesen } from '@/server/fibu/taxone/sichten';
import { deleteTrip, savePlace, saveTrip } from '../../_aktionen/fahrten';
import { einzeln, type Suchparameter } from '../../_components/seite';
import { TaxoneAnsicht } from '../../_components/ansicht';
import { TaxoneZustand } from '../../_components/zustand';

export const metadata: Metadata = { title: 'Fahrt eintragen' };

async function TaxoneNewTripPage({ searchParams }: { searchParams: Promise<Suchparameter> }) {
  const seite = await fibuPortalSeite();
  if (!seite.ok) return <TaxoneZustand zustand={seite.zustand} />;
  const data = await taxoneLesen(seite, 'portalFahrteditorLesen');
  if (!data.ok) return <TaxoneZustand zustand={data.zustand} />;
  const unterwegs = einzeln((await searchParams).unterwegs);
  return (
    <TaxoneAnsicht
      ansicht={TripFormView}
      data={data.daten}
      actions={{ saveTrip, deleteTrip, savePlace }}
      endDriveDefault={unterwegs === '1'}
    />
  );
}

export default portalPage(TaxoneNewTripPage);
