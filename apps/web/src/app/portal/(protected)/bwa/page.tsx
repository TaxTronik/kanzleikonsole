import { redirect } from 'next/navigation';
import { loginPath } from '@/server/auth/login-path';
import { portalAuth } from '@/server/auth/portal';
import { readInstanzName } from '@/server/settings/instanz-name';
import { requirePortalModulePage } from '@/server/settings/portal-module-page';
import { withTenantContext } from '@taxtronik/db';
import { readPortalFeatures } from '@/server/settings/portal-features';
import { BWA_PERIOD_ORDER } from '@/server/bwa/period';
import { loadBwaPlansTx } from '@/server/bwa/plans';
import { portalPage } from '@/components/portal-page';
import { BwaDashboard } from '@/components/bwa/bwa-dashboard';

async function PortalBwaPage() {
  const session = await portalAuth();
  if (!session?.user) redirect(await loginPath('portal'));
  await requirePortalModulePage('bwa');

  const { tenantId, contactId, clientId } = session.user;
  const features = await readPortalFeatures({
    tenantId,
    actorId: contactId,
    actorType: 'CLIENT_CONTACT',
  });
  if (!features.bwaView) redirect('/portal/dashboard');
  const instanzName = await readInstanzName({
    tenantId,
    actorId: contactId,
    actorType: 'CLIENT_CONTACT',
  });

  const { periods, plans, planCount } = await withTenantContext(
    { tenantId, actorId: contactId, actorType: 'CLIENT_CONTACT' },
    async (tx) => {
      const [periods, planned] = await Promise.all([
        tx.bwaPeriod.findMany({
          where: { clientId },
          orderBy: BWA_PERIOD_ORDER,
          select: {
            id: true,
            periodKey: true,
            source: true,
            periodType: true,
            fromDate: true,
            toDate: true,
            positions: { select: { number: true, amount: true } },
          },
        }),
        loadBwaPlansTx(tx, clientId),
      ]);
      return { periods, ...planned };
    },
  );

  return (
    <div className="p-8 max-w-6xl">
      <BwaDashboard
        periods={periods.map((p) => ({
          id: p.id,
          periodKey: p.periodKey,
          source: p.source,
          periodType: p.periodType as 'YEAR' | 'QUARTER' | 'MONTH',
          fromDate: p.fromDate,
          toDate: p.toDate,
          positions: p.positions.map((pos) => ({ number: pos.number, amount: pos.amount })),
        }))}
        plans={plans}
        planCount={planCount}
        linkPrefix="/portal/bwa/plan"
        newPlanHref={features.bwaPlanning ? '/portal/bwa/plan/new' : null}
        subtitle={`Kennzahlen aus den BWAs, die ${instanzName} eingespielt hat.`}
      />
    </div>
  );
}

export default portalPage(PortalBwaPage);
