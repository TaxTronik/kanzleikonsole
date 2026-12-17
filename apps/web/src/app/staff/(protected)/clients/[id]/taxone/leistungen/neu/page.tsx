// taxone in der Mandantenakte: neue Leistung (F6, ADR 0016)
// Fachkatalog: FIBU-PORTAL-001; im Dienst FIBU-CATALOG-001
import { CatalogForm } from '@taxone/ui';
import { fibuMandantSeite } from '@/server/fibu/seite';
import { taxoneLesenOptional } from '@/server/fibu/taxone/sichten';
import { FibuNoPermission, fibuRechte } from '../../../fibu/_components/fibu-frame';
import { approveCatalogItem, saveCatalogItem } from '../../_aktionen/taxone';
import { TaxoneKanzleiHinweis, TaxoneKanzleiZustand } from '../../_components/rahmen';
import { kanzleiHinweis } from '../../_components/seite';

export default async function TaxoneKanzleiNewCatalogItemPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const seite = await fibuMandantSeite(id);
  if (!seite.ok) return <TaxoneKanzleiZustand zustand={seite.zustand} />;
  if (!fibuRechte(seite.akteur).any) {
    return (
      <TaxoneKanzleiHinweis>
        <FibuNoPermission />
      </TaxoneKanzleiHinweis>
    );
  }
  const businessUnits = await taxoneLesenOptional(seite, 'taxoneBetriebeLesen');
  const hinweis = kanzleiHinweis(seite.mandantId, businessUnits);
  if (hinweis || !businessUnits.ok || !businessUnits.daten) return hinweis;
  return (
    <CatalogForm
      businessUnits={businessUnits.daten}
      approverName={seite.session.user.fullName}
      actions={{
        saveCatalogItem: saveCatalogItem.bind(null, seite.mandantId),
        approveCatalogItem: approveCatalogItem.bind(null, seite.mandantId),
      }}
    />
  );
}
