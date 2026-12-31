// taxone im Portal: Rechnungen (F6, ADR 0016). Fachkatalog: FIBU-PORTAL-001
// `portalBelegeLesen?kind=invoice`: eine Seite der Rechnungen samt Stornobelegen
// (TX1-LST-001). Zustand, Jahr und Seite stehen in der Adresse (`readDocumentList`).
import type { Metadata } from 'next';
import { DocumentList, readDocumentList } from '@taxone/ui';
import { BelegartQuerySchema } from '@taxtronik/fibu-contract';
import { portalPage } from '@/components/portal-page';
import { fibuPortalSeite } from '@/server/fibu/portal-seite';
import { taxoneLesen } from '@/server/fibu/taxone/sichten';
import { TaxoneAnsicht } from '../_components/ansicht';
import { queryAus, type Suchparameter } from '../_components/seite';
import { TaxoneZustand } from '../_components/zustand';

export const metadata: Metadata = { title: 'Rechnungen' };

async function TaxoneInvoicesPage({ searchParams }: { searchParams: Promise<Suchparameter> }) {
  const seite = await fibuPortalSeite();
  if (!seite.ok) return <TaxoneZustand zustand={seite.zustand} />;
  const { state, year, page } = readDocumentList(await searchParams);
  const documents = await taxoneLesen(seite, 'portalBelegeLesen', {
    query: {
      ...queryAus(BelegartQuerySchema, { zustand: state, jahr: year, seite: page }),
      kind: 'invoice',
    },
  });
  if (!documents.ok) return <TaxoneZustand zustand={documents.zustand} />;
  return <TaxoneAnsicht ansicht={DocumentList} kind="invoice" page={documents.daten} />;
}

export default portalPage(TaxoneInvoicesPage);
