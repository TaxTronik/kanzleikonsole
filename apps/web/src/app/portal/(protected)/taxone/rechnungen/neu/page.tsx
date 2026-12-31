// taxone im Portal: Rechnung schreiben (F6, ADR 0016). Fachkatalog: FIBU-PORTAL-001
import type { Metadata } from 'next';
import { portalPage } from '@/components/portal-page';
import { fibuPortalSeite } from '@/server/fibu/portal-seite';
import { taxoneLesen } from '@/server/fibu/taxone/sichten';
import { finalizeDraft, findEditorCustomers, saveDraft } from '../../_aktionen/belege';
import { saveCustomer } from '../../_aktionen/stammdaten';
import { TaxoneEditor } from '../../_components/ansicht';
import { TaxoneZustand } from '../../_components/zustand';

export const metadata: Metadata = { title: 'Rechnung schreiben' };

async function TaxoneNewInvoicePage() {
  const seite = await fibuPortalSeite();
  if (!seite.ok) return <TaxoneZustand zustand={seite.zustand} />;
  const data = await taxoneLesen(seite, 'portalEditorLesen');
  if (!data.ok) return <TaxoneZustand zustand={data.zustand} />;
  return (
    <TaxoneEditor
      kind="invoice"
      data={data.daten}
      actions={{ saveDraft, finalizeDraft, saveCustomer, findEditorCustomers }}
    />
  );
}

export default portalPage(TaxoneNewInvoicePage);
