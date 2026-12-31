// taxone im Portal: Kunden (F6, ADR 0016). Fachkatalog: FIBU-PORTAL-001
// Die erste Seite der Kunden ohne archivierte (TX1-LST-001). Weitere Seiten und die
// Suche holt die Ansicht über `findCustomers`: Ein Name gehört nicht in die Adresse.
import type { Metadata } from 'next';
import { CustomerList } from '@taxone/ui';
import { portalPage } from '@/components/portal-page';
import { fibuPortalSeite } from '@/server/fibu/portal-seite';
import { taxoneLesen } from '@/server/fibu/taxone/sichten';
import { findCustomers } from '../_aktionen/stammdaten';
import { TaxoneAnsicht } from '../_components/ansicht';
import { TaxoneZustand } from '../_components/zustand';

export const metadata: Metadata = { title: 'Kunden' };

async function TaxoneCustomersPage() {
  const seite = await fibuPortalSeite();
  if (!seite.ok) return <TaxoneZustand zustand={seite.zustand} />;
  const customers = await taxoneLesen(seite, 'portalKundenLesen');
  if (!customers.ok) return <TaxoneZustand zustand={customers.zustand} />;
  return (
    <TaxoneAnsicht ansicht={CustomerList} page={customers.daten} actions={{ findCustomers }} />
  );
}

export default portalPage(TaxoneCustomersPage);
