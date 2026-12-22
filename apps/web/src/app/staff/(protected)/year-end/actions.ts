'use server';
import { z } from 'zod';
import { withStaff, ActionError } from '@/server/actions/staff-action';
import { assertModuleEnabledTx } from '@/server/settings/modules';
import { freezeFormSchema } from '@/server/forms/schema-snapshot';
import { zuweisungsfehler } from '@/server/forms/zahlen-und-grenzen';
import { berlinWallClockToUtc, isCalendarDay } from '@/lib/fmt';
import { returnCampaignSubmissionTx } from '@/server/workflows/year-end-return';
import {
  rolloutCampaignTx,
  YEAR_END_ROLLOUT_MAX_CLIENTS,
} from '@/server/workflows/year-end-rollout';
import { audit } from '@/server/actions/audit';
import { formEntries, parseFormData } from '@/server/actions/form-data';

export async function returnCampaignSubmissionAction(data: FormData) {
  const parsed = z
    .object({
      entryId: z.uuid(),
      note: z.string().trim().min(10).max(2000),
      updatedAt: z.iso.datetime().transform((value) => new Date(value)),
    })
    .safeParse(formEntries(data));
  if (!parsed.success)
    return { ok: false, error: 'Vorgang und mandantensichtbare Rückfrage prüfen.' };
  return withStaff(
    async (tx, g) => {
      await assertModuleEnabledTx(tx, g.tenantId, 'forms');
      await returnCampaignSubmissionTx(tx, g, parsed.data);
    },
    {
      module: 'yearEndCampaigns',
      revalidate: ['/staff/year-end', '/staff/forms', '/portal/forms', '/portal/requests'],
    },
  );
}

export async function createCampaignAction(data: FormData) {
  const parsed = z
    .object({
      name: z.string().trim().min(2).max(150),
      year: z.coerce.number().int().min(2000).max(2200),
      templateId: z.string().uuid(),
      due: z.string().refine(isCalendarDay),
    })
    .safeParse(formEntries(data));
  if (!parsed.success) return { ok: false, error: 'Name, Jahr, Vorlage und Zieltermin prüfen.' };
  return withStaff(
    async (tx, g) => {
      await assertModuleEnabledTx(tx, g.tenantId, 'forms');
      await tx.$queryRaw`SELECT id FROM form_template WHERE id=${parsed.data.templateId}::uuid FOR SHARE`;
      const template = await tx.formTemplate.findUnique({
        where: { id: parsed.data.templateId },
        include: { fields: { orderBy: { position: 'asc' } } },
      });
      if (!template?.active || !template.fields.length)
        throw new ActionError('Aktive Vorlage mit Feldern erforderlich.');
      const mangel = zuweisungsfehler(template.fields);
      if (mangel) throw new ActionError(mangel);
      const campaign = await tx.yearEndCampaign.create({
        data: {
          tenantId: g.tenantId,
          name: parsed.data.name,
          year: parsed.data.year,
          templateId: template.id,
          schemaSnapshot: freezeFormSchema(template) as object,
          dueAt: berlinWallClockToUtc(`${parsed.data.due}T23:59`)!,
          createdByStaff: g.staffId,
        },
      });
      await audit(tx, g, {
        action: 'year_end.campaign.created',
        resourceType: 'year_end_campaign',
        resourceId: campaign.id,
        after: { year: campaign.year, fieldCount: template.fields.length },
      });
    },
    { module: 'yearEndCampaigns', requireAdmin: true, revalidate: '/staff/year-end' },
  );
}

export async function rolloutCampaignAction(data: FormData) {
  // Mehrfachauswahl `clientId` (repeatable) → clientIds.
  const parsed = parseFormData(
    z
      .object({
        campaignId: z.string().uuid(),
        clientId: z.array(z.string().uuid()).min(1).max(YEAR_END_ROLLOUT_MAX_CLIENTS),
      })
      .transform(({ campaignId, clientId }) => ({ campaignId, clientIds: clientId })),
    data,
    {
      repeatable: ['clientId'],
      absentAsNull: true,
      errorMessage: `Kampagne und 1–${YEAR_END_ROLLOUT_MAX_CLIENTS} Mandanten auswählen.`,
    },
  );
  if (!parsed.ok) return parsed;
  return withStaff(
    async (tx, g) => {
      await assertModuleEnabledTx(tx, g.tenantId, 'forms');
      const campaign = await tx.yearEndCampaign.findUnique({
        where: { id: parsed.data.campaignId },
      });
      if (!campaign) throw new ActionError('Kampagne nicht gefunden.');
      await tx.$queryRaw`SELECT id FROM year_end_campaign WHERE id=${campaign.id}::uuid FOR UPDATE`;
      // P-19: vorab laden und gesammelt anlegen statt sechs Statements je Mandant.
      const created = await rolloutCampaignTx(tx, g, campaign, parsed.data.clientIds);
      await audit(tx, g, {
        action: 'year_end.campaign.rolled_out',
        resourceType: 'year_end_campaign',
        resourceId: campaign.id,
        after: { created },
      });
    },
    {
      module: 'yearEndCampaigns',
      requireAdmin: true,
      revalidate: '/staff/year-end',
      transactionIsolationLevel: 'Serializable',
    },
  );
}
