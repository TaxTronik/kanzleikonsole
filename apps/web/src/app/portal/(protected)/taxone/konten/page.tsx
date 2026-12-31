// taxone im Portal: Konten (F6, ADR 0016). Fachkatalog: FIBU-PORTAL-001
// `portalKontenLesen` mit `?jahr` (ohne gültiges Jahr: das laufende, fibu).
import type { Metadata } from 'next';
import { LedgerView } from '@taxone/ui';
import { portalPage } from '@/components/portal-page';
import { fibuPortalSeite } from '@/server/fibu/portal-seite';
import { taxoneLesen } from '@/server/fibu/taxone/sichten';
import { saveAccount, saveAdvisorAccount } from '../_aktionen/eingang';
import { JAHR, nurGueltig, type Suchparameter } from '../_components/seite';
import { TaxoneAnsicht } from '../_components/ansicht';
import { TaxoneZustand } from '../_components/zustand';

export const metadata: Metadata = { title: 'Konten' };

async function TaxoneAccountsPage({ searchParams }: { searchParams: Promise<Suchparameter> }) {
  const seite = await fibuPortalSeite();
  if (!seite.ok) return <TaxoneZustand zustand={seite.zustand} />;
  const jahr = nurGueltig((await searchParams).jahr, JAHR);
  const overview = await taxoneLesen(seite, 'portalKontenLesen', {
    query: jahr ? { jahr } : {},
  });
  if (!overview.ok) return <TaxoneZustand zustand={overview.zustand} />;
  return (
    <TaxoneAnsicht
      ansicht={LedgerView}
      key={overview.daten.period.start}
      overview={overview.daten}
      advisor={false}
      actions={{ saveAccount, saveAdvisorAccount }}
    />
  );
}

export default portalPage(TaxoneAccountsPage);
