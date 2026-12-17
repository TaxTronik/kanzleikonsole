// taxone im Portal: Angebot (F6, ADR 0016). Fachkatalog: FIBU-PORTAL-001
import type { Metadata } from 'next';
import { fibuPortalSeite } from '@/server/fibu/seite';
import { TaxoneZustand } from '../../_components/zustand';
import { renderDocumentPage } from '../../belege/[id]/document-page';

export const metadata: Metadata = { title: 'Beleg' };

export default async function TaxoneOfferPage(props: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ neu?: string | string[] }>;
}) {
  const seite = await fibuPortalSeite();
  if (!seite.ok) return <TaxoneZustand zustand={seite.zustand} />;
  return renderDocumentPage(seite, 'angebote', props);
}
