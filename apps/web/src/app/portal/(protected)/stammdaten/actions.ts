'use server';

import { z } from 'zod';
import type { Prisma } from '@prisma/client';
import { withTenantContext, type TxClient } from '@taxtronik/db';
import { resolveClientEventRecipientsTx } from '@/server/notifications/client-recipients';
import { notifyMany } from '@/server/notifications/service';
import { assertPortalFeature } from '@/server/settings/portal-features';
import {
  portalAction,
  ActionError,
  parseActionInput,
  type ActionResult,
} from '@/server/actions/portal-action';
import { audit } from '@/server/actions/audit';
import { countryIsoText } from '@/server/actions/country-iso';
import { postalCodeError } from '@/server/clients/master-data';
import { normalizeCountryIso } from '@/lib/countries';
import { CLIENT_TEXT_LIMITS as LIMITS, MASTER_CHANGE_NOTE_LIMIT } from '@/lib/text-limits';

const FieldsSchema = z
  .object({
    name: z.string().trim().min(1).max(LIMITS.name).optional(),
    street: z.string().max(LIMITS.street).optional(),
    postalCode: z.string().max(LIMITS.postalCode).optional(),
    city: z.string().max(LIMITS.city).optional(),
    countryIso: countryIsoText.optional(),
    invoiceEmail: z.string().email().max(LIMITS.invoiceEmail).optional().or(z.literal('')),
  })
  .strict();

const InputSchema = z.object({
  clientId: z.string().uuid(),
  fields: FieldsSchema,
  note: z.string().max(MASTER_CHANGE_NOTE_LIMIT).nullable().optional(),
});

/** Prüft die beantragte PLZ zusammen mit dem gespeicherten Land und umgekehrt. */
async function assertRequestedPostalCodeTx(
  tx: TxClient,
  clientId: string,
  requested: z.infer<typeof FieldsSchema>,
): Promise<void> {
  if (requested.postalCode === undefined && requested.countryIso === undefined) return;
  const client = await tx.client.findUnique({
    where: { id: clientId },
    select: { postalCode: true, countryIso: true },
  });
  const message = postalCodeError(
    (requested.postalCode ?? client?.postalCode)?.trim(),
    normalizeCountryIso(requested.countryIso ?? client?.countryIso),
  );
  if (message) throw new ActionError(message, 'VALIDATION_ERROR');
}

export async function submitMasterChangeAction(
  input: z.infer<typeof InputSchema>,
): Promise<ActionResult> {
  return portalAction({
    run: async (g) => {
      const { tenantId, contactId, clientId, ctx } = g;

      const parsed = parseActionInput(InputSchema, input);
      if (!parsed.ok) return parsed;
      if (parsed.data.clientId !== clientId) return { ok: false, error: 'Kein Zugriff.' };

      // F2: Feature-Flag-Guard. UI-Redirect ist nicht ausreichend — direkter
      // Action-Call (z. B. via serialisiertem Form-Submit) muss ebenfalls geblockt
      // werden, wenn das Feature im Portal deaktiviert wurde.
      await assertPortalFeature(ctx, 'stammdatenSelfService');

      const fieldEntries = Object.entries(parsed.data.fields).filter(
        ([, v]) => v !== undefined && v !== null,
      );
      if (fieldEntries.length === 0) {
        return { ok: false, error: 'Keine Änderungen.' };
      }
      const fields = Object.fromEntries(fieldEntries) as Record<string, string>;

      await withTenantContext(ctx, async (tx) => {
        await tx.$queryRaw`SELECT id FROM client WHERE id = ${clientId}::uuid AND tenant_id = ${tenantId}::uuid FOR UPDATE`;
        await assertRequestedPostalCodeTx(tx, clientId, parsed.data.fields);
        const existing = await tx.clientMasterChangeRequest.findFirst({
          where: { clientId, status: 'PENDING' },
        });
        if (existing) throw new ActionError('Es gibt bereits eine offene Änderungsanfrage.');

        const req = await tx.clientMasterChangeRequest.create({
          data: {
            tenantId,
            clientId,
            contactId,
            fields: fields as Prisma.InputJsonValue,
            note: parsed.data.note ?? null,
            status: 'PENDING',
          },
        });

        await audit(tx, g, {
          action: 'client_master_change.submit',
          resourceType: 'client_master_change_request',
          resourceId: req.id,
          after: { fields, note: parsed.data.note ?? null },
        });

        // An alle Zuständigen, sonst an die Leitung
        const recipients = await resolveClientEventRecipientsTx(tx, { tenantId, clientId });
        await notifyMany(tx, recipients, {
          tenantId,
          kind: 'CLIENT_MASTER_CHANGE_REQUEST',
          title: 'Mandant schlägt Stammdaten-Änderung vor',
          body: Object.keys(fields).join(', '),
          href: `/staff/clients/${clientId}/change-requests`,
          resourceType: 'client_master_change_request',
          resourceId: req.id,
        });
      });
    },
    revalidate: '/portal/stammdaten',
  });
}
