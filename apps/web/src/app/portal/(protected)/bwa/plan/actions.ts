'use server';

import { withTenantContext } from '@taxtronik/db';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';

import {
  portalAction,
  type ActionFailure,
  type ActionResult,
  type PortalCtx,
} from '@/server/actions/portal-action';
import {
  CreateBwaPlanSchema,
  DeleteBwaPlanSchema,
  UpdateBwaPlanSchema,
  createBwaPlanTx,
  deleteBwaPlanTx,
  updateBwaPlanTx,
  type CreateBwaPlanInput,
  type UpdateBwaPlanInput,
} from '@/server/bwa/plans';
import { checkPortalWriteLimit } from '@/server/rate-limit';
import { assertPortalFeature } from '@/server/settings/portal-features';

/**
 * Gemeinsames Tor aller Planungsaktionen: Schreiblimit und beide Funktions-
 * schalter (Planung setzt freigegebene Auswertungen voraus).
 */
async function planningGateFailure({ ctx, contactId }: PortalCtx): Promise<ActionFailure | null> {
  const rateLimit = await checkPortalWriteLimit(contactId);
  if (!rateLimit.ok) {
    return {
      ok: false,
      error: `Zu viele Aktionen. Bitte ${Math.ceil(rateLimit.retryAfter / 60)} Min. warten.`,
    };
  }
  await assertPortalFeature(ctx, 'bwaView');
  await assertPortalFeature(ctx, 'bwaPlanning');
  return null;
}

/** `shownClientId`: der angezeigte Mandant (components/shown-client.tsx). */
export async function createPlanAction(
  shownClientId: string | null,
  input: CreateBwaPlanInput,
): Promise<ActionResult> {
  const result = await portalAction({
    guard: { module: 'bwa', shownClientId },
    run: async (guard) => {
      const { tenantId, contactId, clientId, ctx } = guard;
      const refused = await planningGateFailure(guard);
      if (refused) return refused;
      const parsed = CreateBwaPlanSchema.safeParse(input);
      if (!parsed.success) return { ok: false, error: 'Validierungsfehler.' };

      const planId = await withTenantContext(ctx, (tx) =>
        createBwaPlanTx(tx, {
          tenantId,
          clientId,
          actor: { id: contactId, type: 'CLIENT_CONTACT' },
          data: parsed.data,
        }),
      );
      return { planId };
    },
    revalidate: '/portal/bwa',
  });
  if (!result.ok) return result;
  redirect(`/portal/bwa/plan/${result.planId}`);
}

export async function updatePlanAction(
  input: UpdateBwaPlanInput,
): Promise<ActionResult & { revision?: string }> {
  return portalAction({
    guard: { module: 'bwa' },
    run: async (guard) => {
      const { tenantId, contactId, clientId, ctx } = guard;
      const refused = await planningGateFailure(guard);
      if (refused) return refused;
      const parsed = UpdateBwaPlanSchema.safeParse(input);
      if (!parsed.success) return { ok: false, error: 'Validierungsfehler.' };

      const revision = await withTenantContext(ctx, (tx) =>
        updateBwaPlanTx(tx, {
          tenantId,
          clientId,
          actor: { id: contactId, type: 'CLIENT_CONTACT' },
          data: parsed.data,
        }),
      );
      revalidatePath(`/portal/bwa/plan/${parsed.data.planId}`);
      return { revision };
    },
    revalidate: '/portal/bwa',
  });
}

export async function deletePlanAction(input: { planId: string }): Promise<ActionResult> {
  return portalAction({
    guard: { module: 'bwa' },
    run: async (guard) => {
      const { tenantId, contactId, clientId, ctx } = guard;
      const refused = await planningGateFailure(guard);
      if (refused) return refused;
      const parsed = DeleteBwaPlanSchema.safeParse(input);
      if (!parsed.success) return { ok: false, error: 'Validierungsfehler.' };

      await withTenantContext(ctx, (tx) =>
        deleteBwaPlanTx(tx, {
          tenantId,
          clientId,
          planId: parsed.data.planId,
          actor: { id: contactId, type: 'CLIENT_CONTACT' },
        }),
      );
    },
    revalidate: '/portal/bwa',
  });
}
