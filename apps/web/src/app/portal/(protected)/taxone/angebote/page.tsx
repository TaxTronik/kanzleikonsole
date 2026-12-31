// taxone im Portal: Angebote (F6, ADR 0016). Fachkatalog: FIBU-PORTAL-001
// Eine Seite der Angebote (TX1-LST-001); Zustand, Jahr und Seite in der Adresse.
import type { Metadata } from 'next';
import { DocumentList, readDocumentList } from '@taxone/ui';
import { BelegartQuerySchema } from '@taxtronik/fibu-contract';
import { portalPage } from '@/components/portal-page';
import { fibuPortalSeite } from '@/server/fibu/portal-seite';
import { taxoneLesen } from '@/server/fibu/taxone/sichten';
import { TaxoneAnsicht } from '../_components/ansicht';
import { queryAus, type Suchparameter } from '../_components/seite';
import { TaxoneZustand } from '../_components/zustand';

export const metadata: Metadata = { title: 'Angebote' };

async function TaxoneOffersPage({ searchParams }: { searchParams: Promise<Suchparameter> }) {
  const seite = await fibuPortalSeite();
  if (!seite.ok) return <TaxoneZustand zustand={seite.zustand} />;
  const { state, year, page } = readDocumentList(await searchParams);
  const documents = await taxoneLesen(seite, 'portalBelegeLesen', {
    query: {
      ...queryAus(BelegartQuerySchema, { zustand: state, jahr: year, seite: page }),
      kind: 'offer',
    },
  });
  if (!documents.ok) return <TaxoneZustand zustand={documents.zustand} />;
  return <TaxoneAnsicht ansicht={DocumentList} kind="offer" page={documents.daten} />;
}

export default portalPage(TaxoneOffersPage);
