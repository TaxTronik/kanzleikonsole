// taxone im Portal: feste Termine der Woche (F6, ADR 0016). Fachkatalog: FIBU-PORTAL-001
import type { Metadata } from 'next';
import { WeekPlanView } from '@taxone/ui';
import { portalPage } from '@/components/portal-page';
import { fibuPortalSeite } from '@/server/fibu/portal-seite';
import { taxoneLesen } from '@/server/fibu/taxone/sichten';
import { findDailyCustomers, removePlanSlot, savePlanSlot } from '../../_aktionen/fragen';
import { TaxoneAnsicht } from '../../_components/ansicht';
import { TaxoneZustand } from '../../_components/zustand';

export const metadata: Metadata = { title: 'Feste Termine' };

async function TaxoneWeekPlanPage() {
  const seite = await fibuPortalSeite();
  if (!seite.ok) return <TaxoneZustand zustand={seite.zustand} />;
  const plan = await taxoneLesen(seite, 'portalWochenplanLesen');
  if (!plan.ok) return <TaxoneZustand zustand={plan.zustand} />;
  return (
    <TaxoneAnsicht
      ansicht={WeekPlanView}
      plan={plan.daten}
      actions={{ savePlanSlot, removePlanSlot, findDailyCustomers }}
    />
  );
}

export default portalPage(TaxoneWeekPlanPage);
