// taxone im Portal: Fahrten (F6, ADR 0016). Fachkatalog: FIBU-PORTAL-001
// Je eine Seite der Fahrten (`?seite=`) und der Abrechnungen (`?abrechnungen=`,
// TX1-LST-001).
import type { Metadata } from 'next';
import { readTravelPages, TravelView } from '@taxone/ui';
import { FahrtenQuerySchema } from '@taxtronik/fibu-contract';
import { portalPage } from '@/components/portal-page';
import { fibuPortalSeite } from '@/server/fibu/portal-seite';
import { taxoneLesen } from '@/server/fibu/taxone/sichten';
import { issueTravelStatement, savePlace } from '../_aktionen/fahrten';
import { TaxoneAnsicht } from '../_components/ansicht';
import { queryAus, type Suchparameter } from '../_components/seite';
import { TaxoneZustand } from '../_components/zustand';

export const metadata: Metadata = { title: 'Fahrten' };

async function TaxoneTravelPage({ searchParams }: { searchParams: Promise<Suchparameter> }) {
  const seite = await fibuPortalSeite();
  if (!seite.ok) return <TaxoneZustand zustand={seite.zustand} />;
  const { page, statementPage } = readTravelPages(await searchParams);
  const overview = await taxoneLesen(seite, 'portalFahrtenLesen', {
    query: queryAus(FahrtenQuerySchema, { seite: page, abrechnungSeite: statementPage }),
  });
  if (!overview.ok) return <TaxoneZustand zustand={overview.zustand} />;
  return (
    <TaxoneAnsicht
      ansicht={TravelView}
      overview={overview.daten}
      actions={{ issueTravelStatement, savePlace }}
    />
  );
}

export default portalPage(TaxoneTravelPage);
