// taxone im Portal: Beleg (F6, ADR 0016). Fachkatalog: FIBU-PORTAL-001
import type { Metadata } from 'next';
import { portalPage } from '@/components/portal-page';
import { notFoundUnlessUuid } from '@/lib/page-uuid';
import { fibuPortalSeite } from '@/server/fibu/portal-seite';
import { TaxoneZustand } from '../../_components/zustand';
import { renderDocumentPage } from './document-page';

export const metadata: Metadata = { title: 'Beleg' };

async function TaxoneDocumentPage(props: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ neu?: string | string[] }>;
}) {
  const seite = await fibuPortalSeite();
  notFoundUnlessUuid((await props.params).id);
  if (!seite.ok) return <TaxoneZustand zustand={seite.zustand} />;
  return renderDocumentPage(seite, 'belege', props);
}

export default portalPage(TaxoneDocumentPage);
