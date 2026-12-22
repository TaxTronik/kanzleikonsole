// taxone im Portal: neuer Kunde (F6, ADR 0016). Fachkatalog: FIBU-PORTAL-001
// Die Seite liest keine Daten; den Zugang prüft fibuPortalSeite(), die
// Freischaltung prüft fibu beim Speichern (403 PORTAL_GESPERRT) und das Layout.
import type { Metadata } from 'next';
import { CustomerFormView } from '@taxone/ui';
import { portalPage } from '@/components/portal-page';
import { fibuPortalSeite } from '@/server/fibu/seite';
import { saveCustomer } from '../../_aktionen/stammdaten';
import { TaxoneAnsicht } from '../../_components/ansicht';
import { TaxoneZustand } from '../../_components/zustand';

export const metadata: Metadata = { title: 'Neuer Kunde' };

async function TaxoneNewCustomerPage() {
  const seite = await fibuPortalSeite();
  if (!seite.ok) return <TaxoneZustand zustand={seite.zustand} />;
  return <TaxoneAnsicht ansicht={CustomerFormView} saveCustomer={saveCustomer} />;
}

export default portalPage(TaxoneNewCustomerPage);
