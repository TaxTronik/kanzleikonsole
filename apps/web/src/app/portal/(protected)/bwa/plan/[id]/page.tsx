import { redirect, notFound } from 'next/navigation';
import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';
import { loginPath } from '@/server/auth/login-path';
import { portalAuth } from '@/server/auth/portal';
import { requirePortalModulePage } from '@/server/settings/portal-module-page';
import { withTenantContext } from '@taxtronik/db';
import { readInstanzName } from '@/server/settings/instanz-name';
import { readPortalFeatures } from '@/server/settings/portal-features';
import { portalPage } from '@/components/portal-page';
import { PlanEditor } from '@/components/bwa/plan-editor';
import { PlanView } from '@/components/bwa/plan-view';
import { formRevision } from '@/server/actions/form-revision';
import { bwaPlanState } from '@/server/actions/record-states';
import type { PlanAxis } from '@/lib/bwa-plan';
import { isUuid } from '@/lib/uuid';
import { updatePlanAction, deletePlanAction } from '../actions';

async function PortalPlanDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const session = await portalAuth();
  if (!session?.user) redirect(await loginPath('portal'));
  await requirePortalModulePage('bwa');
  const { id } = await params;
  if (!isUuid(id)) notFound();
  const { tenantId, contactId, clientId } = session.user;
  const ctx = { tenantId, actorId: contactId, actorType: 'CLIENT_CONTACT' as const };
  const features = await readPortalFeatures(ctx);
  if (!features.bwaView) redirect('/portal/dashboard');

  const plan = await withTenantContext(ctx, (tx) =>
    tx.bwaPlan.findFirst({
      where: { id, clientId },
      include: {
        lines: true,
        basePeriod: { select: { id: true, periodKey: true } },
      },
    }),
  );
  if (!plan) notFound();
  const lines = plan.lines.map((l) => ({
    axis: l.axis as PlanAxis,
    amount: Number(l.amount.toString()),
    note: l.note,
  }));
  const fromKanzlei = plan.createdByType !== 'CLIENT_CONTACT';

  return (
    <div className="p-8 max-w-3xl">
      <Link href="/portal/bwa" className="back-link mb-3">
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

      {fromKanzlei || !features.bwaPlanning ? (
        <PlanView
          hint={
            fromKanzlei
              ? `${await readInstanzName(ctx)} hat diese Planung erstellt. Sie können sie ansehen.`
              : 'Die Bearbeitung im Portal ist abgeschaltet. Sie können die Planung nur ansehen.'
          }
          notes={plan.notes}
          lines={lines}
        />
      ) : (
        <PlanEditor
          planId={plan.id}
          revision={formRevision(bwaPlanState(plan))}
          initial={{
            name: plan.name,
            notes: plan.notes ?? '',
            status: plan.status === 'FINAL' ? 'FINAL' : 'DRAFT',
            lines: lines.map((l) => ({ ...l, note: l.note ?? '' })),
          }}
          backHref="/portal/bwa"
          onUpdate={updatePlanAction}
          onDelete={deletePlanAction}
        />
      )}
    </div>
  );
}

export default portalPage(PortalPlanDetailPage);
