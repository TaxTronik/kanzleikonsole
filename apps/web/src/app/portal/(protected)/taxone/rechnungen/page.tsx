// taxone im Portal: Rechnungen (F6, ADR 0016). Fachkatalog: FIBU-PORTAL-001
// `portalBelegeLesen?kind=invoice`: alle Belege außer Angeboten (fibu filtert wie
// der Quellstand rechnungen/page.tsx).
import type { Metadata } from 'next';
import { DocumentList } from '@taxone/ui';
import { portalPage } from '@/components/portal-page';
import { fibuPortalSeite } from '@/server/fibu/seite';
import { taxoneLesen } from '@/server/fibu/taxone/sichten';
import { TaxoneAnsicht } from '../_components/ansicht';
import { TaxoneZustand } from '../_components/zustand';

export const metadata: Metadata = { title: 'Rechnungen' };

async function TaxoneInvoicesPage() {
  const seite = await fibuPortalSeite();
  if (!seite.ok) return <TaxoneZustand zustand={seite.zustand} />;
  const documents = await taxoneLesen(seite, 'portalBelegeLesen', { query: { kind: 'invoice' } });
  if (!documents.ok) return <TaxoneZustand zustand={documents.zustand} />;
  return <TaxoneAnsicht ansicht={DocumentList} kind="invoice" documents={documents.daten} />;
}

export default portalPage(TaxoneInvoicesPage);
