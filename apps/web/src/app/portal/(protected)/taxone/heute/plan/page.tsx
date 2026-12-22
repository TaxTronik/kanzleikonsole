// taxone im Portal: feste Termine der Woche (F6, ADR 0016). Fachkatalog: FIBU-PORTAL-001
import type { Metadata } from 'next';
import { WeekPlanView } from '@taxone/ui';
import { fibuPortalSeite } from '@/server/fibu/seite';
import { taxoneLesen } from '@/server/fibu/taxone/sichten';
import { removePlanSlot, savePlanSlot } from '../../_aktionen/fragen';
import { TaxoneAnsicht } from '../../_components/ansicht';
import { TaxoneZustand } from '../../_components/zustand';

export const metadata: Metadata = { title: 'Feste Termine' };

export default async function TaxoneWeekPlanPage() {
  const seite = await fibuPortalSeite();
  if (!seite.ok) return <TaxoneZustand zustand={seite.zustand} />;
  const plan = await taxoneLesen(seite, 'portalWochenplanLesen');
  if (!plan.ok) return <TaxoneZustand zustand={plan.zustand} />;
  return (
    <TaxoneAnsicht
      ansicht={WeekPlanView}
      mandant={seite.mandantId}
      plan={plan.daten}
      actions={{ savePlanSlot, removePlanSlot }}
    />
  );
}
