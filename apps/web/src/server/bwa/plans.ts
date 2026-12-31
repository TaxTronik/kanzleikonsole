import type { TxClient } from '@taxtronik/db';
import { z } from 'zod';

import { ActionError } from '@/server/actions/action-error';
import { assertFormRevision, formRevision } from '@/server/actions/form-revision';
import { bwaPlanState } from '@/server/actions/record-states';
import { evidenceService } from '@/server/container';
import { istVollesJahr } from './period';

import { BWA_PLAN_AXES } from '@/lib/bwa-plan';
import { cappedTotal } from '@/lib/list-cap';
export { BWA_PLAN_AXES } from '@/lib/bwa-plan';

const planLinesSchema = z
  .array(
    z.object({
      axis: z.enum(BWA_PLAN_AXES),
      amount: z.number(),
      note: z.string().max(300).nullable().optional(),
    }),
  )
  .max(20);

export const CreateBwaPlanSchema = z.object({
  name: z.string().min(1).max(120),
  year: z.number().int().min(2020).max(2099),
  basePeriodId: z.string().uuid().nullable().optional(),
  notes: z.string().max(5000).nullable().optional(),
  status: z.enum(['DRAFT', 'FINAL']).default('FINAL'),
  lines: planLinesSchema,
});

export const UpdateBwaPlanSchema = z.object({
  planId: z.string().uuid(),
  /** Stand, aus dem die Eingaben stammen (`formRevision`). */
  expectedRevision: z.string().optional(),
  name: z.string().min(1).max(120),
  notes: z.string().max(5000).nullable().optional(),
  status: z.enum(['DRAFT', 'FINAL']),
  lines: planLinesSchema,
});

export const DeleteBwaPlanSchema = z.object({ planId: z.string().uuid() });

export type CreateBwaPlanInput = z.infer<typeof CreateBwaPlanSchema>;
export type UpdateBwaPlanInput = z.infer<typeof UpdateBwaPlanSchema>;

type BwaPlanLineInput = CreateBwaPlanInput['lines'][number];
type BwaPlanActorType = 'STAFF' | 'CLIENT_CONTACT';

interface BwaPlanActor {
  id: string;
  type: BwaPlanActorType;
}

const PLANS_CAP = 100;

const akteurart = (type: string): BwaPlanActorType =>
  type === 'STAFF' ? 'STAFF' : 'CLIENT_CONTACT';

/**
 * Planungen eines Mandanten für die Listen in Kanzlei und Portal, jüngstes Planjahr zuerst. Kontakte
 * legen sie ohne Mengengrenze an (docs/adr/0027). Geladen werden deshalb zuerst die der Kanzlei, dann
 * die zuletzt geänderten; `planCount` nennt alle.
 */
export async function loadBwaPlansTx(tx: TxClient, clientId: string) {
  const where = { clientId };
  const rows = await tx.bwaPlan.findMany({
    where,
    // 'STAFF' steht absteigend vor 'CLIENT_CONTACT'.
    orderBy: [{ createdByType: 'desc' }, { updatedAt: 'desc' }],
    take: PLANS_CAP,
    select: {
      id: true,
      name: true,
      year: true,
      status: true,
      updatedAt: true,
      createdByType: true,
      updatedByType: true,
      lines: { select: { axis: true, amount: true } },
    },
  });
  const plans = rows
    .map((plan) => ({
      ...plan,
      createdByType: akteurart(plan.createdByType),
      updatedByType: plan.updatedByType ? akteurart(plan.updatedByType) : null,
    }))
    .sort((a, b) => b.year - a.year || b.updatedAt.getTime() - a.updatedAt.getTime());
  return {
    plans,
    planCount: await cappedTotal(rows, PLANS_CAP, () => tx.bwaPlan.count({ where })),
  };
}

/** Mandanten ändern nur eigene Planungen; die der Kanzlei bleiben Leseinhalt. */
function assertPlanWritableBy(actor: BwaPlanActor, plan: { createdByType: string }): void {
  if (actor.type === 'CLIENT_CONTACT' && plan.createdByType !== 'CLIENT_CONTACT') {
    throw new ActionError('Diese Planung können Sie nur ansehen.');
  }
}

export function uniqueBwaPlanLines(lines: BwaPlanLineInput[]): BwaPlanLineInput[] {
  const seen = new Set<string>();
  return lines.filter(({ axis }) => {
    if (seen.has(axis)) return false;
    seen.add(axis);
    return true;
  });
}

/** Der Portalprozess hat kein Löschrecht an der Tabelle (ACCESS-TENANT-RLS-001). */
async function loeschenImPortal(
  tx: TxClient,
  planId: string,
  { nurZeilen }: { nurZeilen: boolean },
): Promise<void> {
  const [plan] = await tx.$queryRaw<Array<{ gefunden: boolean }>>`
    SELECT app.portal_bwa_plan_delete(${planId}::uuid, ${nurZeilen}) AS gefunden`;
  if (!plan?.gefunden) throw new ActionError('Plan nicht gefunden.');
}

export async function assertBwaBasePeriodForClientTx(
  tx: TxClient,
  clientId: string,
  basePeriodId: string | null | undefined,
): Promise<void> {
  if (!basePeriodId) return;
  const period = await tx.bwaPeriod.findFirst({
    where: { id: basePeriodId, clientId },
    select: { periodKey: true, fromDate: true, toDate: true },
  });
  if (!period) throw new ActionError('BWA-Periode nicht gefunden.');
  if (!istVollesJahr(period)) {
    throw new ActionError(
      `Als Planbasis dienen nur volle Jahre; ${period.periodKey} ist kein volles Jahr.`,
    );
  }
}

export async function createBwaPlanTx(
  tx: TxClient,
  input: {
    tenantId: string;
    clientId: string;
    actor: BwaPlanActor;
    data: CreateBwaPlanInput;
  },
): Promise<string> {
  const { tenantId, clientId, actor, data } = input;
  await assertBwaBasePeriodForClientTx(tx, clientId, data.basePeriodId);
  const lines = uniqueBwaPlanLines(data.lines);
  const plan = await tx.bwaPlan.create({
    data: {
      tenantId,
      clientId,
      name: data.name,
      year: data.year,
      basePeriodId: data.basePeriodId ?? null,
      notes: data.notes ?? null,
      status: data.status,
      createdBy: actor.id,
      createdByType: actor.type,
      updatedBy: actor.id,
      updatedByType: actor.type,
      lines: {
        create: lines.map((line) => ({
          axis: line.axis,
          amount: line.amount,
          note: line.note ?? null,
        })),
      },
    },
    select: { id: true },
  });
  await evidenceService.record(tx, {
    tenantId,
    actorType: actor.type,
    actorId: actor.id,
    action: 'bwa_plan.create',
    resourceType: 'bwa_plan',
    resourceId: plan.id,
    after: {
      name: data.name,
      year: data.year,
      lineCount: lines.length,
      createdByType: actor.type,
    },
  });
  return plan.id;
}

/** Speichert die Planung und gibt ihren neuen Stand zurück (`formRevision`). */
export async function updateBwaPlanTx(
  tx: TxClient,
  input: {
    tenantId: string;
    clientId: string;
    actor: BwaPlanActor;
    data: UpdateBwaPlanInput;
  },
): Promise<string> {
  const { tenantId, clientId, actor, data } = input;
  const gespeichert = { where: { id: data.planId }, include: { lines: true } };
  await tx.$queryRaw`SELECT id FROM public.bwa_plan WHERE id = ${data.planId}::uuid FOR NO KEY UPDATE`;
  const plan = await tx.bwaPlan.findUnique(gespeichert);
  if (!plan) throw new ActionError('Plan nicht gefunden.');
  if (plan.clientId !== clientId) throw new ActionError('Kein Zugriff.');
  assertPlanWritableBy(actor, plan);
  assertFormRevision(data.expectedRevision, bwaPlanState(plan), 'Die Angaben der Planung');

  const lines = uniqueBwaPlanLines(data.lines);
  await tx.bwaPlan.update({
    where: { id: data.planId },
    data: {
      name: data.name,
      notes: data.notes ?? null,
      status: data.status,
      updatedBy: actor.id,
      updatedByType: actor.type,
    },
    select: { id: true },
  });
  if (actor.type === 'CLIENT_CONTACT') await loeschenImPortal(tx, data.planId, { nurZeilen: true });
  else await tx.bwaPlanLine.deleteMany({ where: { planId: data.planId } });
  if (lines.length > 0) {
    await tx.bwaPlanLine.createMany({
      data: lines.map((line) => ({
        planId: data.planId,
        axis: line.axis,
        amount: line.amount,
        note: line.note ?? null,
      })),
    });
  }
  await evidenceService.record(tx, {
    tenantId,
    actorType: actor.type,
    actorId: actor.id,
    action: 'bwa_plan.update',
    resourceType: 'bwa_plan',
    resourceId: data.planId,
    after: {
      name: data.name,
      status: data.status,
      lineCount: lines.length,
      updatedByType: actor.type,
    },
  });
  return formRevision(bwaPlanState(await tx.bwaPlan.findUniqueOrThrow(gespeichert)));
}

export async function deleteBwaPlanTx(
  tx: TxClient,
  input: {
    tenantId: string;
    clientId: string;
    planId: string;
    actor: BwaPlanActor;
  },
): Promise<void> {
  const { tenantId, clientId, planId, actor } = input;
  const plan = await tx.bwaPlan.findUnique({
    where: { id: planId },
    select: { id: true, clientId: true, createdByType: true, name: true, year: true },
  });
  if (!plan) throw new ActionError('Plan nicht gefunden.');
  if (plan.clientId !== clientId) throw new ActionError('Kein Zugriff.');
  assertPlanWritableBy(actor, plan);

  if (actor.type === 'CLIENT_CONTACT') await loeschenImPortal(tx, planId, { nurZeilen: false });
  else await tx.bwaPlan.delete({ where: { id: planId } });
  await evidenceService.record(tx, {
    tenantId,
    actorType: actor.type,
    actorId: actor.id,
    action: 'bwa_plan.delete',
    resourceType: 'bwa_plan',
    resourceId: planId,
    before: { name: plan.name, year: plan.year },
  });
}
