import { notFound } from 'next/navigation';
import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';
import { requireClientPageAccess } from '@/server/auth/client-page-access';
import { requireStaffModulePage } from '@/server/settings/module-page';
import { withTenantContext } from '@taxtronik/db';
import { BWA_PERIOD_ORDER } from '@/server/bwa/period';
import { loadBwaPlansTx } from '@/server/bwa/plans';
import { BwaDashboard } from '@/components/bwa/bwa-dashboard';

export default async function StaffClientBwaDashboardPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id: clientId } = await params;
  const session = await requireClientPageAccess(clientId);
  await requireStaffModulePage('bwa');
  const { tenantId, staffId } = session.user;

  const data = await withTenantContext(
    { tenantId, actorId: staffId, actorType: 'STAFF' },
    async (tx) => {
      const client = await tx.client.findUnique({
        where: { id: clientId },
        select: { id: true, name: true },
      });
      if (!client) return null;
      const [periods, planned] = await Promise.all([
        tx.bwaPeriod.findMany({
          where: { clientId },
          orderBy: BWA_PERIOD_ORDER,
          include: { positions: true },
        }),
        loadBwaPlansTx(tx, clientId),
      ]);
      return { client, periods, ...planned };
    },
  );

  if (!data) notFound();
  const { client, periods, plans, planCount } = data;

  return (
    <div className="p-8 max-w-6xl">
      <Link
        href={`/staff/clients/${clientId}/bwa`}
        className="inline-flex items-center gap-1 text-sm text-muted hover:text-primary mb-3"
      >
        <ArrowLeft className="h-3 w-3" />
        BWA-Import
      </Link>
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
        linkPrefix={`/staff/clients/${clientId}/bwa/plans`}
        newPlanHref={`/staff/clients/${clientId}/bwa/plans/new`}
        title={`Auswertungen: ${client.name}`}
        subtitle="Interne Sicht — entspricht der Portal-Sicht des Mandanten. Pläne sind nach Herkunft markiert."
      />
    </div>
  );
}
