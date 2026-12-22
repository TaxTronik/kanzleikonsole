// taxone im Portal: Kunde (F6, ADR 0016). Fachkatalog: FIBU-PORTAL-001
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { CustomerFormView } from '@taxone/ui';
import { isUuid } from '@/lib/uuid';
import { portalPage } from '@/components/portal-page';
import { fibuPortalSeite } from '@/server/fibu/seite';
import { taxoneLesen } from '@/server/fibu/taxone/sichten';
import { saveCustomer } from '../../_aktionen/stammdaten';
import { TaxoneAnsicht } from '../../_components/ansicht';
import { TaxoneZustand } from '../../_components/zustand';

export const metadata: Metadata = { title: 'Kunde' };

async function TaxoneCustomerPage({ params }: { params: Promise<{ id: string }> }) {
  const seite = await fibuPortalSeite();
  if (!seite.ok) return <TaxoneZustand zustand={seite.zustand} />;
  const { id } = await params;
  if (!isUuid(id)) notFound();
  const customer = await taxoneLesen(seite, 'portalKundeLesen', { params: { kundeId: id } });
  if (!customer.ok) return <TaxoneZustand zustand={customer.zustand} />;
  return (
    <TaxoneAnsicht
      ansicht={CustomerFormView}
      key={customer.daten.id}
      customer={customer.daten}
      saveCustomer={saveCustomer}
    />
  );
}

export default portalPage(TaxoneCustomerPage);
