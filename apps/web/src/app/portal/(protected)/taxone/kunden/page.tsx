// taxone im Portal: Kunden (F6, ADR 0016). Fachkatalog: FIBU-PORTAL-001
// Archivierte Kunden blendet die Liste aus (Quellstand kunden/page.tsx).
import type { Metadata } from 'next';
import { CustomerList } from '@taxone/ui';
import { portalPage } from '@/components/portal-page';
import { fibuPortalSeite } from '@/server/fibu/seite';
import { taxoneLesen } from '@/server/fibu/taxone/sichten';
import { TaxoneAnsicht } from '../_components/ansicht';
import { TaxoneZustand } from '../_components/zustand';

export const metadata: Metadata = { title: 'Kunden' };

async function TaxoneCustomersPage() {
  const seite = await fibuPortalSeite();
  if (!seite.ok) return <TaxoneZustand zustand={seite.zustand} />;
  const customers = await taxoneLesen(seite, 'portalKundenLesen');
  if (!customers.ok) return <TaxoneZustand zustand={customers.zustand} />;
  return (
    <TaxoneAnsicht
      ansicht={CustomerList}
      customers={customers.daten.filter((customer) => !customer.archived)}
    />
  );
}

export default portalPage(TaxoneCustomersPage);
