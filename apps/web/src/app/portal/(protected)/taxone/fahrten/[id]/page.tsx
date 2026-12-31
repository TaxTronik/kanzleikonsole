// taxone im Portal: Fahrt (F6, ADR 0016). Fachkatalog: FIBU-PORTAL-001
// Eine abgerechnete Fahrt lässt sich nicht mehr ändern; gezeigt wird ihre Abrechnung.
import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';
import { TripFormView } from '@taxone/ui';
import { notFoundUnlessUuid } from '@/lib/page-uuid';
import { portalPage } from '@/components/portal-page';
import { fibuPortalSeite } from '@/server/fibu/portal-seite';
import { TAXONE_PORTAL_BASE } from '@/server/fibu/taxone/pfade';
import { taxoneLesen } from '@/server/fibu/taxone/sichten';
import { deleteTrip, savePlace, saveTrip } from '../../_aktionen/fahrten';
import { TaxoneAnsicht } from '../../_components/ansicht';
import { TaxoneZustand } from '../../_components/zustand';

export const metadata: Metadata = { title: 'Fahrt' };

async function TaxoneTripPage({ params }: { params: Promise<{ id: string }> }) {
  const seite = await fibuPortalSeite();
  const { id } = await params;
  notFoundUnlessUuid(id);
  if (!seite.ok) return <TaxoneZustand zustand={seite.zustand} />;
  const gelesen = await taxoneLesen(seite, 'portalFahrteditorLesen', { query: { id } });
  if (!gelesen.ok) return <TaxoneZustand zustand={gelesen.zustand} />;
  const data = gelesen.daten;
  if (!data.trip) notFound();
  if (data.trip.statementId) {
    redirect(`${TAXONE_PORTAL_BASE}/fahrten/abrechnungen/${data.trip.statementId}`);
  }
  return (
    <TaxoneAnsicht
      ansicht={TripFormView}
      key={data.trip.id}
      data={data}
      actions={{ saveTrip, deleteTrip, savePlace }}
    />
  );
}

export default portalPage(TaxoneTripPage);
