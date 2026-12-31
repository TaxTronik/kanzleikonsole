'use server';

import { z } from 'zod';
import { revalidatePath } from 'next/cache';
import { portalBaseUrl } from '@taxtronik/config';
import { withTenantContext } from '@taxtronik/db';
import { enqueueSecretMailTx } from '@taxtronik/mail/outbox-secrets';
import { kickMailOutboxDelivery } from '@/server/mail/outbox';
import { emitN8nEvent } from '@/server/n8n/emit';
import { generateInviteToken, INVITE_TTL_DAYS } from '@/server/gwg-onboarding/service';
import { INVITEE_FIELDS, inviteInputError } from '@/server/gwg-onboarding/invitee';
import { prepareGwgInviteIssueTx } from '@/server/gwg-onboarding/invite-lifecycle';
import { prepareGwgInviteBindingTx } from '@/server/gwg-onboarding/invite-binding';
import { lockGwgCheckLifecycleTx } from '@/server/gwg/reverification';
import { assertClientInTenant } from '@/server/db/assert-tenant';
import { assertClientAccessTx } from '@/server/auth/rbac';
import { staffAction, withStaff, ActionError } from '@/server/actions/staff-action';
import { audit } from '@/server/actions/audit';
import { parseActionInput } from '@/server/actions/form-data';
import type { ActionResult } from '@/server/actions/types';

export interface InviteResult extends ActionResult {
  link?: string;
  inviteId?: string;
}

const SendSchema = z.object({
  clientId: z.string().uuid(),
  ...INVITEE_FIELDS,
  gwgCheckId: z.string().uuid().optional(),
  expectedLatestInviteId: z.string().uuid().nullable().optional(),
});

export async function sendInviteAction(input: {
  clientId: string;
  inviteName: string;
  inviteEmail: string;
  gwgCheckId?: string;
  expectedLatestInviteId?: string | null;
}): Promise<InviteResult> {
  return staffAction({
    run: async (g) => {
      const { tenantId, staffId, ctx, session } = g;
      const parsed = parseActionInput(SendSchema, input, inviteInputError);
      if (!parsed.ok) return parsed;
      const { clientId, inviteName, inviteEmail, gwgCheckId, expectedLatestInviteId } = parsed.data;

      const { raw, hash } = generateInviteToken();
      const expiresAt = new Date(Date.now() + INVITE_TTL_DAYS * 24 * 60 * 60 * 1000);
      const link = `${portalBaseUrl}/gwg-onboarding?token=${encodeURIComponent(raw)}`;

      const issuedInvite = await withTenantContext(ctx, async (tx) => {
        // U-6: clientId Tenant-Sanity — letzte unverschlossene Stelle aus
        // R-2 / S-6-Sammelfund.
        await assertClientAccessTx(tx, session, clientId);
        await assertClientInTenant(tx, clientId);
        await lockGwgCheckLifecycleTx(tx, { tenantId, clientId });
        if (expectedLatestInviteId !== undefined) {
          const latestInvite = await tx.gwgOnboardingInvite.findFirst({
            where: { tenantId, clientId },
            orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
            select: { id: true },
          });
          if ((latestInvite?.id ?? null) !== expectedLatestInviteId) {
            throw new ActionError(
              'Die Einladung wurde inzwischen geändert oder versendet. Es wurde keine weitere Einladung versendet; der aktuelle Stand wird nachgeladen.',
              'CONFLICT',
            );
          }
        }
        const binding = await prepareGwgInviteBindingTx(tx, {
          tenantId,
          clientId,
          requestedCheckId: gwgCheckId,
          bindLatestDraft: false,
        });
        if (!binding.ok) throw new ActionError(binding.error, binding.errorCode);
        const issue = await prepareGwgInviteIssueTx(tx, {
          tenantId,
          clientId,
          cancelledByStaff: staffId,
        });
        const inv = await tx.gwgOnboardingInvite.create({
          data: {
            tenantId,
            clientId,
            inviteName,
            inviteEmail,
            tokenHash: hash,
            expiresAt,
            createdByStaff: staffId,
            createdAt: issue.createdAt,
            gwgCheckId: binding.gwgCheckId,
            boundCheckRevision: binding.boundCheckRevision,
            boundClientRevision: binding.boundClientRevision,
          },
        });
        await audit(tx, g, {
          action: 'gwg.onboarding.invite',
          resourceType: 'gwg_onboarding_invite',
          resourceId: inv.id,
          after: {
            inviteName,
            inviteEmail,
            expiresAt: expiresAt.toISOString(),
            gwgCheckId: binding.gwgCheckId,
            boundCheckRevision: binding.boundCheckRevision,
            boundClientRevision: binding.boundClientRevision,
            supersededInviteCount: issue.supersededInviteCount,
          },
        });
        // F-08: Einladungsmail im selben Commit als Versandauftrag; der Link mit
        // Token liegt nur Secret-Box-verschlüsselt im Auftrag.
        await enqueueSecretMailTx(
          tx,
          {
            tenantId,
            clientId,
            purpose: 'gwg-invite',
            resource: { type: 'gwg_onboarding_invite', id: inv.id },
            staffHref: `/staff/clients/${clientId}/gwg`,
          },
          {
            slug: 'gwg-onboarding',
            to: inviteEmail,
            vars: { inviteName, inviteEmail, clientId, gwgInviteId: inv.id },
            secretVars: { link },
            fallback: {
              subject: 'Identifizierung für Ihre Mandantschaft',
              bodyMd:
                'Sehr geehrte/r {{inviteName}},\n\num Sie als Mandant aufzunehmen, sind wir gesetzlich verpflichtet, Ihre Identität nach dem Geldwäschegesetz zu prüfen.\n\nBitte füllen Sie das kurze Online-Formular über folgenden Link aus:\n\n{{link}}\n\nDer Link ist 14 Tage gültig.',
            },
          },
        );
        return { id: inv.id, gwgCheckId: binding.gwgCheckId };
      });

      kickMailOutboxDelivery();
      await emitN8nEvent(
        'gwg.invite.created',
        {
          tenantId,
          clientId,
          gwgInviteId: issuedInvite.id,
          gwgCheckId: issuedInvite.gwgCheckId,
        },
        { tenantId },
      );

      revalidatePath(`/staff/clients/${clientId}/gwg`);
      return { link, inviteId: issuedInvite.id };
    },
  });
}

export async function cancelInviteAction(input: { id: string }): Promise<InviteResult> {
  const parsed = z.object({ id: z.string().uuid() }).safeParse(input);
  if (!parsed.success) return { ok: false, error: 'Validierungsfehler.' };

  const r = await withStaff(async (tx, { tenantId, staffId, session, ctx }) => {
    const inv = await tx.gwgOnboardingInvite.findUnique({ where: { id: parsed.data.id } });
    if (!inv) throw new ActionError('Einladung nicht gefunden.', 'NOT_FOUND');
    await assertClientAccessTx(tx, session, inv.clientId);
    await lockGwgCheckLifecycleTx(tx, { tenantId, clientId: inv.clientId });
    const current = await tx.gwgOnboardingInvite.findUnique({ where: { id: parsed.data.id } });
    if (!current) return { clientId: inv.clientId };
    if (current.status === 'SUBMITTED')
      throw new ActionError('Bereits abgeschickt — kann nicht zurückgezogen werden.', 'CONFLICT');
    if (current.status !== 'PENDING' && current.status !== 'STARTED') {
      return { clientId: inv.clientId };
    }
    const cancelled = await tx.gwgOnboardingInvite.updateMany({
      where: {
        id: parsed.data.id,
        status: { in: ['PENDING', 'STARTED'] },
      },
      data: {
        status: 'CANCELLED',
        cancelledAt: new Date(),
        cancelledByStaff: staffId,
        // Token-Hash entwerten, damit der Link sofort tot ist
        tokenHash: '',
      },
    });
    if (cancelled.count === 0) {
      throw new ActionError(
        'Einladungsstatus wurde parallel geändert — bitte Seite neu laden.',
        'CONFLICT',
      );
    }
    await audit(tx, ctx, {
      action: 'gwg.onboarding.cancel',
      resourceType: 'gwg_onboarding_invite',
      resourceId: parsed.data.id,
      before: { status: current.status },
      after: { status: 'CANCELLED' },
    });
    return { clientId: inv.clientId };
  });

  if (r.ok && r.clientId) revalidatePath(`/staff/clients/${r.clientId}`);
  return r;
}
