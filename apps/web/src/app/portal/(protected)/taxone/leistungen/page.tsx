// taxone im Portal: Leistungen (F6, ADR 0016). Fachkatalog: FIBU-PORTAL-001
// Den Katalog pflegt die Betreuung; die Mandantin legt nur die Preise fest
// (TX1-KAT-003, `portalLeistungspreisSetzen`).
import type { Metadata } from 'next';
import { CatalogView } from '@taxone/ui';
import { portalPage } from '@/components/portal-page';
import { fibuPortalSeite } from '@/server/fibu/portal-seite';
import { taxoneLesen } from '@/server/fibu/taxone/sichten';
import { setCatalogPrice } from '../_aktionen/stammdaten';
import { stoerung } from '../_components/seite';
import { TaxoneAnsicht } from '../_components/ansicht';
import { TaxoneZustand } from '../_components/zustand';

export const metadata: Metadata = { title: 'Leistungen' };

async function TaxoneCatalogPage() {
  const seite = await fibuPortalSeite();
  if (!seite.ok) return <TaxoneZustand zustand={seite.zustand} />;
  const [catalog, businessUnits, settings] = await Promise.all([
    taxoneLesen(seite, 'portalLeistungenLesen'),
    taxoneLesen(seite, 'portalBetriebeLesen'),
    taxoneLesen(seite, 'portalEinstellungenLesen'),
  ]);
  if (!catalog.ok || !businessUnits.ok || !settings.ok) {
    return <TaxoneZustand zustand={stoerung(catalog, businessUnits, settings)} />;
  }
  return (
    <TaxoneAnsicht
      ansicht={CatalogView}
      catalog={catalog.daten}
      businessUnits={businessUnits.daten}
      settings={settings.daten}
      canManage={false}
      actions={{ setCatalogPrice }}
    />
  );
}

export default portalPage(TaxoneCatalogPage);
