// taxone im Portal: Start (F6, ADR 0016). Fachkatalog: FIBU-PORTAL-001
// Übersicht und Stand der Einrichtung aus fibu (`portalUebersichtLesen`,
// `portalEinrichtungsstandLesen`); Quellstand 76ca3380, taxone/page.tsx.
import { hourInGermany } from '@taxone/core/client';
import { HomeView } from '@taxone/ui';
import { portalPage } from '@/components/portal-page';
import { fibuPortalSeite } from '@/server/fibu/seite';
import { taxoneLesen } from '@/server/fibu/taxone/sichten';
import { setChecklistHidden, setSetupStepChecked } from './_aktionen/stammdaten';
import { stoerung } from './_components/seite';
import { TaxoneAnsicht } from './_components/ansicht';
import { TaxoneZustand } from './_components/zustand';

function greeting(now: Date): string {
  const hour = hourInGermany(now);
  if (hour < 11) return 'Guten Morgen';
  if (hour < 18) return 'Guten Tag';
  return 'Guten Abend';
}

async function TaxoneHomePage() {
  const seite = await fibuPortalSeite();
  if (!seite.ok) return <TaxoneZustand zustand={seite.zustand} />;
  const [overview, setup] = await Promise.all([
    taxoneLesen(seite, 'portalUebersichtLesen'),
    taxoneLesen(seite, 'portalEinrichtungsstandLesen'),
  ]);
  if (!overview.ok || !setup.ok) return <TaxoneZustand zustand={stoerung(overview, setup)} />;
  return (
    <TaxoneAnsicht
      ansicht={HomeView}
      overview={overview.daten}
      greeting={greeting(new Date())}
      setup={setup.daten}
      setupActions={{ setSetupStepChecked, setChecklistHidden }}
    />
  );
}

export default portalPage(TaxoneHomePage);
