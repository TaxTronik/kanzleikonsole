// taxone im Portal: Angebote (F6, ADR 0016). Fachkatalog: FIBU-PORTAL-001
import type { Metadata } from 'next';
import { DocumentList } from '@taxone/ui';
import { fibuPortalSeite } from '@/server/fibu/seite';
import { taxoneLesen } from '@/server/fibu/taxone/sichten';
import { TaxoneAnsicht } from '../_components/ansicht';
import { TaxoneZustand } from '../_components/zustand';

export const metadata: Metadata = { title: 'Angebote' };

export default async function TaxoneOffersPage() {
  const seite = await fibuPortalSeite();
  if (!seite.ok) return <TaxoneZustand zustand={seite.zustand} />;
  const documents = await taxoneLesen(seite, 'portalBelegeLesen', { query: { kind: 'offer' } });
  if (!documents.ok) return <TaxoneZustand zustand={documents.zustand} />;
  return (
    <TaxoneAnsicht
      ansicht={DocumentList}
      mandant={seite.mandantId}
      kind="offer"
      documents={documents.daten}
    />
  );
}
