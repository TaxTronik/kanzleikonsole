import { notFound } from 'next/navigation';
import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';
import { requireClientPageAccess } from '@/server/auth/client-page-access';
import { requireStaffModulePage } from '@/server/settings/module-page';
import { withTenantContext } from '@taxtronik/db';
import { PlanEditor } from '@/components/bwa/plan-editor';
import { ActorBadge } from '@/components/bwa/actor-badge';
import { updateStaffPlanAction, deleteStaffPlanAction } from '../actions';
import { fmtDateTimeShort } from '@/lib/fmt';
import { notFoundUnlessUuid } from '@/lib/page-uuid';
import { formRevision } from '@/server/actions/form-revision';
import { bwaPlanState } from '@/server/actions/record-states';

export default async function StaffPlanDetailPage({
  params,
}: {
  params: Promise<{ id: string; planId: string }>;
}) {
  const { id: clientId, planId } = await params;
  const session = await requireClientPageAccess(clientId);
  notFoundUnlessUuid(planId);
  await requireStaffModulePage('bwa');
  const { tenantId, staffId } = session.user;

  const plan = await withTenantContext(
    { tenantId, actorId: staffId, actorType: 'STAFF' },
    async (tx) => {
      const p = await tx.bwaPlan.findFirst({
        where: { id: planId, clientId },
        include: {
          lines: true,
          basePeriod: { select: { id: true, periodKey: true } },
        },
      });
      if (!p) return null;
      // Created/Updated-By Namen auflösen
      const [createdByContact, updatedByContact, createdByStaff, updatedByStaff] =
        await Promise.all([
          p.createdByType === 'CLIENT_CONTACT'
            ? tx.clientContact.findUnique({
                where: { id: p.createdBy },
                select: { fullName: true },
              })
            : Promise.resolve(null),
          p.updatedByType === 'CLIENT_CONTACT' && p.updatedBy
            ? tx.clientContact.findUnique({
                where: { id: p.updatedBy },
                select: { fullName: true },
              })
            : Promise.resolve(null),
          p.createdByType === 'STAFF'
            ? tx.staffUser.findUnique({ where: { id: p.createdBy }, select: { fullName: true } })
            : Promise.resolve(null),
          p.updatedByType === 'STAFF' && p.updatedBy
            ? tx.staffUser.findUnique({ where: { id: p.updatedBy }, select: { fullName: true } })
            : Promise.resolve(null),
        ]);
      return {
        ...p,
        createdByName: createdByContact?.fullName ?? createdByStaff?.fullName ?? '—',
        updatedByName: updatedByContact?.fullName ?? updatedByStaff?.fullName ?? '—',
      };
    },
  );
  if (!plan) notFound();

  const actorInfo = (
    <div className="card p-4 flex flex-wrap items-center gap-3">
      <ActorBadge
        createdByType={plan.createdByType as 'STAFF' | 'CLIENT_CONTACT'}
        updatedByType={
          plan.updatedByType === 'STAFF'
            ? 'STAFF'
            : plan.updatedByType === 'CLIENT_CONTACT'
              ? 'CLIENT_CONTACT'
              : null
        }
      />
      <div className="text-xs text-secondary">
        Erstellt von <strong>{plan.createdByName}</strong> am {fmtDateTimeShort(plan.createdAt)}
        {plan.updatedBy && plan.updatedBy !== plan.createdBy && (
          <>
            {' · '}
            zuletzt geändert von <strong>{plan.updatedByName}</strong> am{' '}
            {fmtDateTimeShort(plan.updatedAt)}
          </>
        )}
      </div>
    </div>
  );

  return (
    <div className="p-8 max-w-3xl">
      <Link href={`/staff/clients/${clientId}/bwa/plans`} className="back-link mb-3">
        <ArrowLeft className="h-3 w-3" />
        Auswertungen
      </Link>
      <h1 className="text-2xl font-bold text-primary mb-1">{plan.name}</h1>
      <p className="text-muted text-sm mb-6">
        Planjahr {plan.year}
        {plan.basePeriod && ` · Basis: ${plan.basePeriod.periodKey}`}
        {' · '}
        {plan.status === 'FINAL' ? 'Status: Final' : 'Status: Entwurf'}
      </p>

      <PlanEditor
        planId={plan.id}
        revision={formRevision(bwaPlanState(plan))}
        initial={{
          name: plan.name,
          notes: plan.notes ?? '',
          status: plan.status === 'FINAL' ? 'FINAL' : 'DRAFT',
          lines: plan.lines.map((l) => ({
            axis: l.axis as
              | 'REVENUE'
              | 'PERSONNEL'
              | 'OTHER_COSTS'
              | 'DEPRECIATION'
              | 'MATERIAL'
              | 'OTHER_INCOME'
              | 'TAXES',
            amount: Number(l.amount.toString()),
            note: l.note ?? '',
          })),
        }}
        backHref={`/staff/clients/${clientId}/bwa/plans`}
        onUpdate={updateStaffPlanAction.bind(null, clientId)}
        onDelete={deleteStaffPlanAction.bind(null, clientId)}
        actorInfo={actorInfo}
      />
    </div>
  );
}
