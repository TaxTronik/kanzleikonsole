// taxone im Portal: Rechnung schreiben (F6, ADR 0016). Fachkatalog: FIBU-PORTAL-001
import type { Metadata } from 'next';
import { DocumentEditor } from '@taxone/ui';
import { fibuPortalSeite } from '@/server/fibu/seite';
import { taxoneLesen } from '@/server/fibu/taxone/sichten';
import { finalizeDraft, saveDraft } from '../../_aktionen/belege';
import { saveCustomer } from '../../_aktionen/stammdaten';
import { TaxoneAnsicht } from '../../_components/ansicht';
import { TaxoneZustand } from '../../_components/zustand';

export const metadata: Metadata = { title: 'Rechnung schreiben' };

export default async function TaxoneNewInvoicePage() {
  const seite = await fibuPortalSeite();
  if (!seite.ok) return <TaxoneZustand zustand={seite.zustand} />;
  const data = await taxoneLesen(seite, 'portalEditorLesen');
  if (!data.ok) return <TaxoneZustand zustand={data.zustand} />;
  return (
    <TaxoneAnsicht
      ansicht={DocumentEditor}
      mandant={seite.mandantId}
      kind="invoice"
      data={data.daten}
      actions={{ saveDraft, finalizeDraft, saveCustomer }}
    />
  );
}
