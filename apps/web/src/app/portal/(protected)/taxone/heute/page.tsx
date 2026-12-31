// taxone im Portal: Tagesfrage (F6, ADR 0016). Fachkatalog: FIBU-PORTAL-001
// `portalTagesfrageLesen` mit `?tag` (ohne gültigen Tag: heute in Berlin, fibu).
import type { Metadata } from 'next';
import { DailyView } from '@taxone/ui';
import { portalPage } from '@/components/portal-page';
import { fibuPortalSeite } from '@/server/fibu/portal-seite';
import { taxoneLesen } from '@/server/fibu/taxone/sichten';
import { answerDaily, findDailyCustomers } from '../_aktionen/fragen';
import { nurGueltig, TAG, type Suchparameter } from '../_components/seite';
import { TaxoneAnsicht } from '../_components/ansicht';
import { TaxoneZustand } from '../_components/zustand';

export const metadata: Metadata = { title: 'Heute' };

async function TaxoneTodayPage({ searchParams }: { searchParams: Promise<Suchparameter> }) {
  const seite = await fibuPortalSeite();
  if (!seite.ok) return <TaxoneZustand zustand={seite.zustand} />;
  const tag = nurGueltig((await searchParams).tag, TAG);
  const check = await taxoneLesen(seite, 'portalTagesfrageLesen', {
    query: tag ? { tag } : {},
  });
  if (!check.ok) return <TaxoneZustand zustand={check.zustand} />;
  return (
    <TaxoneAnsicht
      ansicht={DailyView}
      key={check.daten.date}
      check={check.daten}
      actions={{ answerDaily, findDailyCustomers }}
    />
  );
}

export default portalPage(TaxoneTodayPage);
