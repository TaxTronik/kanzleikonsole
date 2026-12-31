// taxone im Portal: Monatslauf (F6, ADR 0016). Fachkatalog: FIBU-PORTAL-001
// `portalMonatslaufLesen` mit `?monat` (ohne gültigen Monat: der laufende, fibu).
import type { Metadata } from 'next';
import { MonthlyView } from '@taxone/ui';
import { portalPage } from '@/components/portal-page';
import { fibuPortalSeite } from '@/server/fibu/portal-seite';
import { taxoneLesen } from '@/server/fibu/taxone/sichten';
import { issueDrafts, prepareMonth, sendDocuments, stopSeries } from '../_aktionen/belege';
import { MONAT, nurGueltig, type Suchparameter } from '../_components/seite';
import { TaxoneAnsicht } from '../_components/ansicht';
import { TaxoneZustand } from '../_components/zustand';

export const metadata: Metadata = { title: 'Monatslauf' };

async function TaxoneMonthlyPage({ searchParams }: { searchParams: Promise<Suchparameter> }) {
  const seite = await fibuPortalSeite();
  if (!seite.ok) return <TaxoneZustand zustand={seite.zustand} />;
  const monat = nurGueltig((await searchParams).monat, MONAT);
  const run = await taxoneLesen(seite, 'portalMonatslaufLesen', {
    query: monat ? { monat } : {},
  });
  if (!run.ok) return <TaxoneZustand zustand={run.zustand} />;
  return (
    <TaxoneAnsicht
      ansicht={MonthlyView}
      run={run.daten}
      actions={{ prepareMonth, issueDrafts, sendDocuments, stopSeries }}
    />
  );
}

export default portalPage(TaxoneMonthlyPage);
