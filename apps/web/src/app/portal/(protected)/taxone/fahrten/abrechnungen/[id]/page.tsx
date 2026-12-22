// taxone im Portal: Fahrtkostenabrechnung (F6, ADR 0016). Fachkatalog: FIBU-PORTAL-001
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { TravelStatementDetail } from '@taxone/ui';
import { isUuid } from '@/lib/uuid';
import { portalPage } from '@/components/portal-page';
import { fibuPortalSeite } from '@/server/fibu/seite';
import { taxoneLesen } from '@/server/fibu/taxone/sichten';
import { TaxoneAnsicht } from '../../../_components/ansicht';
import { TaxoneZustand } from '../../../_components/zustand';

export const metadata: Metadata = { title: 'Fahrtkostenabrechnung' };

async function TaxoneTravelStatementPage({ params }: { params: Promise<{ id: string }> }) {
  const seite = await fibuPortalSeite();
  if (!seite.ok) return <TaxoneZustand zustand={seite.zustand} />;
  const { id } = await params;
  if (!isUuid(id)) notFound();
  const view = await taxoneLesen(seite, 'portalFahrtabrechnungLesen', {
    params: { abrechnungId: id },
  });
  if (!view.ok) return <TaxoneZustand zustand={view.zustand} />;
  return <TaxoneAnsicht ansicht={TravelStatementDetail} view={view.daten} />;
}

export default portalPage(TaxoneTravelStatementPage);
