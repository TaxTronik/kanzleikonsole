import { redirect } from 'next/navigation';
import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';
import { loginPath } from '@/server/auth/login-path';
import { portalAuth } from '@/server/auth/portal';
import { requirePortalModulePage } from '@/server/settings/portal-module-page';
import { withTenantContext } from '@taxtronik/db';
import { readPortalFeatures } from '@/server/settings/portal-features';
import { BWA_PERIOD_ORDER } from '@/server/bwa/period';
import { bwaPlanBases } from '@/server/bwa/plan-basis';
import { portalPage } from '@/components/portal-page';
import { berlinTodayUtcMidnight } from '@/lib/fmt';
import { CreatePlan } from './create-plan';

async function NewPlanPage() {
  const session = await portalAuth();
  if (!session?.user) redirect(await loginPath('portal'));
  await requirePortalModulePage('bwa');
  const { tenantId, contactId, clientId } = session.user;
  const features = await readPortalFeatures({
    tenantId,
    actorId: contactId,
    actorType: 'CLIENT_CONTACT',
  });
  if (!features.bwaView || !features.bwaPlanning) redirect('/portal/bwa');

  const periods = await withTenantContext(
    { tenantId, actorId: contactId, actorType: 'CLIENT_CONTACT' },
    (tx) =>
      tx.bwaPeriod.findMany({
        where: { clientId },
        orderBy: BWA_PERIOD_ORDER,
        select: {
          id: true,
          periodKey: true,
          periodType: true,
          source: true,
          fromDate: true,
          toDate: true,
          positions: { select: { number: true, amount: true } },
        },
      }),
  );

  const { bases, teilperioden } = bwaPlanBases(periods);

  const currentYear = berlinTodayUtcMidnight().getUTCFullYear();

  return (
    <div className="p-8 max-w-3xl">
      <Link href="/portal/bwa" className="back-link mb-3">
        <ArrowLeft className="h-3 w-3" />
        Auswertungen
      </Link>
      <h1 className="text-2xl font-bold text-primary mb-1">Neue Planrechnung</h1>
      <p className="text-muted text-sm mb-6">
        Drei Schritte: Basis wählen — Achsen anpassen — speichern.
      </p>
      <CreatePlan bases={bases} teilperioden={teilperioden} defaultYear={currentYear + 1} />
    </div>
  );
}

export default portalPage(NewPlanPage);
