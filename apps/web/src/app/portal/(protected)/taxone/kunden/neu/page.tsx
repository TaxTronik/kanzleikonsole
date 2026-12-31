// taxone im Portal: neuer Kunde (F6, ADR 0016). Fachkatalog: FIBU-PORTAL-001
// Das Formular braucht keine Daten; die Einstellungen liest die Seite nur, damit
// ohne Freischaltung (403 PORTAL_GESPERRT) oder bei Störung der Hinweis steht.
import type { Metadata } from 'next';
import { CustomerFormView } from '@taxone/ui';
import { portalPage } from '@/components/portal-page';
import { fibuPortalSeite } from '@/server/fibu/portal-seite';
import { taxoneLesen } from '@/server/fibu/taxone/sichten';
import { saveCustomer } from '../../_aktionen/stammdaten';
import { TaxoneAnsicht } from '../../_components/ansicht';
import { TaxoneZustand } from '../../_components/zustand';

export const metadata: Metadata = { title: 'Neuer Kunde' };

async function TaxoneNewCustomerPage() {
  const seite = await fibuPortalSeite();
  if (!seite.ok) return <TaxoneZustand zustand={seite.zustand} />;
  const einstellungen = await taxoneLesen(seite, 'portalEinstellungenLesen');
  if (!einstellungen.ok) return <TaxoneZustand zustand={einstellungen.zustand} />;
  return <TaxoneAnsicht ansicht={CustomerFormView} saveCustomer={saveCustomer} />;
}

export default portalPage(TaxoneNewCustomerPage);
