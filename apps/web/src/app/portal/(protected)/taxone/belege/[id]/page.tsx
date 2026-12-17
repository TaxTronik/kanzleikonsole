// taxone im Portal: Beleg (F6, ADR 0016). Fachkatalog: FIBU-PORTAL-001
import type { Metadata } from 'next';
import { fibuPortalSeite } from '@/server/fibu/seite';
import { TaxoneZustand } from '../../_components/zustand';
import { renderDocumentPage } from './document-page';

export const metadata: Metadata = { title: 'Beleg' };

export default async function TaxoneDocumentPage(props: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ neu?: string | string[] }>;
}) {
  const seite = await fibuPortalSeite();
  if (!seite.ok) return <TaxoneZustand zustand={seite.zustand} />;
  return renderDocumentPage(seite, 'belege', props);
}
