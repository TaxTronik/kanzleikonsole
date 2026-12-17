// taxone in der Mandantenakte: Leistungskatalog (F6, ADR 0016)
// Fachkatalog: FIBU-PORTAL-001; im Dienst FIBU-CATALOG-001
// Katalog, Betriebe und Einstellungen aus fibu; pflegen darf, wer „Buchen“ hat.
import { CatalogView } from '@taxone/ui';
import { fibuMandantSeite } from '@/server/fibu/seite';
import { taxoneLesenOptional } from '@/server/fibu/taxone/sichten';
import { FibuNoPermission, fibuRechte } from '../../fibu/_components/fibu-frame';
import { TaxoneKanzleiHinweis, TaxoneKanzleiZustand } from '../_components/rahmen';
import { kanzleiHinweis } from '../_components/seite';

export default async function TaxoneKanzleiCatalogPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const seite = await fibuMandantSeite(id);
  if (!seite.ok) return <TaxoneKanzleiZustand zustand={seite.zustand} />;
  const rechte = fibuRechte(seite.akteur);
  if (!rechte.any) {
    return (
      <TaxoneKanzleiHinweis>
        <FibuNoPermission />
      </TaxoneKanzleiHinweis>
    );
  }
  const [catalog, businessUnits, settings] = await Promise.all([
    taxoneLesenOptional(seite, 'taxoneLeistungenLesen'),
    taxoneLesenOptional(seite, 'taxoneBetriebeLesen'),
    taxoneLesenOptional(seite, 'taxoneEinstellungenLesen'),
  ]);
  const hinweis = kanzleiHinweis(seite.mandantId, catalog, businessUnits, settings);
  if (
    hinweis ||
    !catalog.ok ||
    !businessUnits.ok ||
    !settings.ok ||
    !catalog.daten ||
    !businessUnits.daten ||
    !settings.daten
  ) {
    return hinweis;
  }
  return (
    <CatalogView
      catalog={catalog.daten}
      businessUnits={businessUnits.daten}
      settings={settings.daten}
      canManage={rechte.book}
    />
  );
}
