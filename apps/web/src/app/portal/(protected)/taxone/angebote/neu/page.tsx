// taxone im Portal: Angebot schreiben (F6, ADR 0016). Fachkatalog: FIBU-PORTAL-001
import type { Metadata } from 'next';
import { DocumentEditor } from '@taxone/ui';
import { portalPage } from '@/components/portal-page';
import { fibuPortalSeite } from '@/server/fibu/seite';
import { taxoneLesen } from '@/server/fibu/taxone/sichten';
import { finalizeDraft, saveDraft } from '../../_aktionen/belege';
import { saveCustomer } from '../../_aktionen/stammdaten';
import { TaxoneAnsicht } from '../../_components/ansicht';
import { TaxoneZustand } from '../../_components/zustand';

export const metadata: Metadata = { title: 'Angebot schreiben' };

async function TaxoneNewOfferPage() {
  const seite = await fibuPortalSeite();
  if (!seite.ok) return <TaxoneZustand zustand={seite.zustand} />;
  const data = await taxoneLesen(seite, 'portalEditorLesen');
  if (!data.ok) return <TaxoneZustand zustand={data.zustand} />;
  return (
    <TaxoneAnsicht
      ansicht={DocumentEditor}
      kind="offer"
      data={data.daten}
      actions={{ saveDraft, finalizeDraft, saveCustomer }}
    />
  );
}

export default portalPage(TaxoneNewOfferPage);
