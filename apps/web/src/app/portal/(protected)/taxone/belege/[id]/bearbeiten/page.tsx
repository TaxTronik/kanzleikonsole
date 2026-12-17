// taxone im Portal: Entwurf bearbeiten (F6, ADR 0016). Fachkatalog: FIBU-PORTAL-001
import type { Metadata } from 'next';
import { fibuPortalSeite } from '@/server/fibu/seite';
import { TaxoneZustand } from '../../../_components/zustand';
import { renderEditPage } from '../document-page';

export const metadata: Metadata = { title: 'Entwurf bearbeiten' };

export default async function TaxoneEditDocumentPage(props: { params: Promise<{ id: string }> }) {
  const seite = await fibuPortalSeite();
  if (!seite.ok) return <TaxoneZustand zustand={seite.zustand} />;
  return renderEditPage(seite, 'belege', props);
}
