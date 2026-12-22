// taxone in der Mandantenakte: Leistung bearbeiten und freigeben (F6, ADR 0016)
// Fachkatalog: FIBU-PORTAL-001; im Dienst FIBU-CATALOG-001
import { notFound } from 'next/navigation';
import { CatalogForm } from '@taxone/ui';
import { notFoundUnlessUuid } from '@/lib/page-uuid';
import { fibuMandantSeite } from '@/server/fibu/seite';
import { taxoneLesenOptional } from '@/server/fibu/taxone/sichten';
import { FibuNoPermission, fibuRechte } from '../../../fibu/_components/fibu-frame';
import { approveCatalogItem, saveCatalogItem } from '../../_aktionen/taxone';
import { TaxoneKanzleiHinweis, TaxoneKanzleiZustand } from '../../_components/rahmen';
import { kanzleiHinweis } from '../../_components/seite';

export default async function TaxoneKanzleiCatalogItemPage({
  params,
}: {
  params: Promise<{ id: string; itemId: string }>;
}) {
  const { id, itemId } = await params;
  const seite = await fibuMandantSeite(id);
  notFoundUnlessUuid(itemId);
  if (!seite.ok) return <TaxoneKanzleiZustand zustand={seite.zustand} />;
  if (!fibuRechte(seite.akteur).any) {
    return (
      <TaxoneKanzleiHinweis>
        <FibuNoPermission />
      </TaxoneKanzleiHinweis>
    );
  }
  const [catalog, businessUnits] = await Promise.all([
    taxoneLesenOptional(seite, 'taxoneLeistungenLesen'),
    taxoneLesenOptional(seite, 'taxoneBetriebeLesen'),
  ]);
  const hinweis = kanzleiHinweis(seite.mandantId, catalog, businessUnits);
  if (hinweis || !catalog.ok || !businessUnits.ok || !catalog.daten || !businessUnits.daten) {
    return hinweis;
  }
  const item = catalog.daten.find((entry) => entry.id === itemId.toLowerCase());
  if (!item) notFound();
  return (
    <CatalogForm
      key={`${item.id}:${item.review.status}`}
      item={item}
      businessUnits={businessUnits.daten}
      approverName={seite.session.user.fullName}
      actions={{
        saveCatalogItem: saveCatalogItem.bind(null, seite.mandantId),
        approveCatalogItem: approveCatalogItem.bind(null, seite.mandantId),
      }}
    />
  );
}
