// taxone im Portal: „Alles in Ordnung?“ (F6, ADR 0016). Fachkatalog: FIBU-PORTAL-001
import type { Metadata } from 'next';
import { HealthView } from '@taxone/ui';
import { portalPage } from '@/components/portal-page';
import { fibuPortalSeite } from '@/server/fibu/portal-seite';
import { taxoneLesen } from '@/server/fibu/taxone/sichten';
import { TaxoneAnsicht } from '../_components/ansicht';
import { TaxoneZustand } from '../_components/zustand';

export const metadata: Metadata = { title: 'Alles in Ordnung?' };

async function TaxoneHealthPage() {
  const seite = await fibuPortalSeite();
  if (!seite.ok) return <TaxoneZustand zustand={seite.zustand} />;
  const report = await taxoneLesen(seite, 'portalPruefungLesen');
  if (!report.ok) return <TaxoneZustand zustand={report.zustand} />;
  return <TaxoneAnsicht ansicht={HealthView} report={report.daten} />;
}

export default portalPage(TaxoneHealthPage);
