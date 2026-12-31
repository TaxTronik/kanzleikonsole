// taxone im Portal: Start (F6, ADR 0016). Fachkatalog: FIBU-PORTAL-001
// Übersicht und Stand der Einrichtung aus fibu (`portalUebersichtLesen`,
// `portalEinrichtungsstandLesen`). Die Gesamtprüfung (`portalPruefungLesen`) rechnet
// den ganzen Bestand nach und kommt deshalb nach der Seite (TX1-LST-001); scheitert
// sie, sagt das nur ihre Karte. Darüber steht, ob das Bankkonto für Kontoauszüge fehlt
// und welche hochgeladenen Dateien fibu nicht übernommen hat (FP-A7-16,
// _components/eingangshinweise.tsx).
import { Suspense } from 'react';
import { hourInGermany } from '@taxone/core/client';
import { HealthCard, HomeView } from '@taxone/ui';
import { portalPage } from '@/components/portal-page';
import { fibuPortalSeite, type FibuPortalSeite } from '@/server/fibu/portal-seite';
import { taxoneLesen, taxoneLesenOptional } from '@/server/fibu/taxone/sichten';
import { setChecklistHidden, setSetupStepChecked } from './_aktionen/stammdaten';
import { stoerung } from './_components/seite';
import { TaxoneAnsicht } from './_components/ansicht';
import { Eingangshinweise, eingangshinweiseLesen } from './_components/eingangshinweise';
import { TaxoneZustand } from './_components/zustand';

function greeting(now: Date): string {
  const hour = hourInGermany(now);
  if (hour < 11) return 'Guten Morgen';
  if (hour < 18) return 'Guten Tag';
  return 'Guten Abend';
}

async function Gesamtpruefung({ seite }: { seite: FibuPortalSeite }) {
  const pruefung = await taxoneLesenOptional(seite, 'portalPruefungLesen');
  return pruefung.ok && pruefung.daten ? (
    <HealthCard health={pruefung.daten} />
  ) : (
    <HealthCard state="failed" />
  );
}

async function TaxoneHomePage() {
  const seite = await fibuPortalSeite();
  if (!seite.ok) return <TaxoneZustand zustand={seite.zustand} />;
  const [overview, setup, hinweise] = await Promise.all([
    taxoneLesen(seite, 'portalUebersichtLesen'),
    taxoneLesen(seite, 'portalEinrichtungsstandLesen'),
    eingangshinweiseLesen(seite),
  ]);
  if (!overview.ok || !setup.ok) return <TaxoneZustand zustand={stoerung(overview, setup)} />;
  return (
    <>
      <Eingangshinweise daten={hinweise} />
      <TaxoneAnsicht
        ansicht={HomeView}
        overview={overview.daten}
        health={
          <Suspense fallback={<HealthCard state="pending" />}>
            <Gesamtpruefung seite={seite} />
          </Suspense>
        }
        greeting={greeting(new Date())}
        setup={setup.daten}
        setupActions={{ setSetupStepChecked, setChecklistHidden }}
      />
    </>
  );
}

export default portalPage(TaxoneHomePage);
