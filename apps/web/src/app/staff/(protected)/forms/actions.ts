'use server';

import { z } from 'zod';
import { revalidatePath } from 'next/cache';
import { withTenantContext } from '@taxtronik/db';
import { resolveNotificationsTx } from '@taxtronik/db/notification';
import type { FormFieldType, Prisma } from '@prisma/client';
import { enqueueClientContactsMailTx, kickMailOutboxDelivery } from '@/server/mail/outbox';
import { portalBaseUrl } from '@taxtronik/config';
import { assertClientInTenant } from '@/server/db/assert-tenant';
import { assertClientAccessTx } from '@/server/auth/rbac';
import {
  staffAction,
  withStaffModule,
  ActionError,
  parseFormData,
  type ActionResult as BaseActionResult,
} from '@/server/actions/staff-action';
import { audit } from '@/server/actions/audit';
import { assertFormRevision, formRevision } from '@/server/actions/form-revision';
import { formTemplateState } from '@/server/actions/record-states';
import { assertTemplateUnusedTx } from '@/server/workflows/template-usage';
import { GRENZFELDER, pruefeGrenzen, vorlagenfehler } from '@/server/forms/zahlen-und-grenzen';

const withFormsStaff = withStaffModule('forms');

export interface ActionResult extends BaseActionResult {
  id?: string;
}

const FIELD_TYPES: FormFieldType[] = [
  'TEXT',
  'TEXTAREA',
  'NUMBER',
  'MONEY',
  'DATE',
  'EMAIL',
  'PHONE',
  'SELECT',
  'MULTISELECT',
  'CHECKBOX',
  'FILE',
  'INFO_TEXT',
];

// ----------------------------------------------------------------------------
// Vorlagen-Verwaltung
// ----------------------------------------------------------------------------

const CreateSchema = z.object({
  name: z.string().min(2).max(100),
  description: z.string().max(500).optional(),
});

export async function createFormTemplateAction(
  _prev: ActionResult | null,
  formData: FormData,
): Promise<ActionResult> {
  const parsed = parseFormData(CreateSchema, formData);
  if (!parsed.ok) return parsed;

  // S3: Form-Templates sind Tenant-weite Konfiguration mit FILE-Feldern
  // (Mandanten-Uploads) und werden in Workflow-Steps referenziert. Symmetrisch
  // zu Workflow-Templates (F4): ADMIN/PARTNER-only.
  return withFormsStaff(
    async (tx, { tenantId, staffId, ctx }) => {
      // S7: expliziter tenantId-Filter (Defense in Depth + lesbarere Intent).
      const dup = await tx.formTemplate.findFirst({ where: { tenantId, name: parsed.data.name } });
      if (dup) throw new ActionError('Vorlage mit diesem Namen existiert bereits.');
      const t = await tx.formTemplate.create({
        data: {
          tenantId,
          name: parsed.data.name,
          description: parsed.data.description?.trim() || null,
          createdByStaff: staffId,
        },
      });
      await audit(tx, ctx, {
        action: 'form.template.create',
        resourceType: 'form_template',
        resourceId: t.id,
        after: { name: t.name },
      });
      return { id: t.id };
    },
    { requireAdmin: true, revalidate: '/staff/forms' },
  );
}

export async function setFormActiveAction(input: {
  id: string;
  active: boolean;
}): Promise<ActionResult> {
  const parsed = z.object({ id: z.string().uuid(), active: z.boolean() }).safeParse(input);
  if (!parsed.success) return { ok: false, error: 'Validierungsfehler.' };

  return withFormsStaff(
    async (tx) => {
      await tx.formTemplate.update({
        where: { id: parsed.data.id },
        data: { active: parsed.data.active },
      });
    },
    { requireAdmin: true, revalidate: '/staff/forms' },
  );
}

export async function deleteFormTemplateAction(input: { id: string }): Promise<ActionResult> {
  const parsed = z.object({ id: z.string().uuid() }).safeParse(input);
  if (!parsed.success) return { ok: false, error: 'Validierungsfehler.' };

  return withFormsStaff(
    async (tx, { tenantId, ctx }) => {
      const t = await tx.formTemplate.findUnique({
        where: { id: parsed.data.id },
        include: { _count: { select: { submissions: true, requestTemplates: true } } },
      });
      if (!t) throw new ActionError('Vorlage nicht gefunden.');
      const campaigns = await tx.yearEndCampaign.count({ where: { tenantId, templateId: t.id } });
      await assertTemplateUnusedTx(tx, tenantId, 'formTemplateId', t.id, [
        {
          count: t._count.submissions,
          singular: 'versendetes Formular',
          plural: 'versendete Formulare',
        },
        {
          count: campaigns,
          singular: 'Jahresabschluss-Kampagne',
          plural: 'Jahresabschluss-Kampagnen',
        },
        {
          count: t._count.requestTemplates,
          singular: 'Anforderungsvorlage',
          plural: 'Anforderungsvorlagen',
        },
      ]);
      await tx.formTemplate.delete({ where: { id: parsed.data.id } });
      await audit(tx, ctx, {
        action: 'form.template.delete',
        resourceType: 'form_template',
        resourceId: parsed.data.id,
        before: { name: t.name },
      });
    },
    { requireAdmin: true, revalidate: '/staff/forms' },
  );
}

// ----------------------------------------------------------------------------
// Felder speichern
// ----------------------------------------------------------------------------

// Fachkatalog: FORM-SCHEMA-SNAPSHOT-001. Minimum und Maximum werden hier geprüft und
// vereinheitlicht: Nach der Zuweisung ist der Vorlagenstand unveränderlich.
const FieldSchema = z
  .object({
    key: z
      .string()
      .min(1)
      .max(60)
      .regex(/^[a-z0-9_]+$/),
    label: z.string().min(1).max(200),
    type: z.enum(FIELD_TYPES as [FormFieldType, ...FormFieldType[]]),
    required: z.boolean(),
    helpText: z.string().max(300).nullable(),
    defaultValue: z.string().max(500).nullable(),
    minValue: z.string().max(50).nullable(),
    maxValue: z.string().max(50).nullable(),
    options: z
      .array(z.object({ value: z.string().min(1).max(100), label: z.string().min(1).max(200) }))
      .nullable(),
  })
  .transform((feld, ctx) => {
    const grenzen = pruefeGrenzen(feld);
    if (!grenzen.ok) {
      ctx.addIssue({ code: 'custom', message: grenzen.fehler });
      return z.NEVER;
    }
    return { ...feld, minValue: grenzen.minValue, maxValue: grenzen.maxValue };
  });

const SaveTemplateSchema = z.object({
  templateId: z.string().uuid(),
  /** Stand, aus dem die Eingaben stammen (`formRevision`). */
  expectedRevision: z.string().optional(),
  description: z.string().max(500).nullable(),
  introMd: z.string().max(5000).nullable(),
  fields: z.array(FieldSchema).min(1),
});

export async function saveFormTemplateAction(
  input: z.infer<typeof SaveTemplateSchema>,
): Promise<ActionResult & { revision?: string }> {
  const parsed = SaveTemplateSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues.map((i) => i.message).join('; ') };
  }

  return withFormsStaff(
    async (tx, { ctx }) => {
      const gespeichert = {
        where: { id: parsed.data.templateId },
        include: { fields: { orderBy: { position: 'asc' as const } } },
      };
      await tx.$queryRaw`SELECT id FROM form_template WHERE id = ${parsed.data.templateId}::uuid FOR NO KEY UPDATE`;
      const bisher = await tx.formTemplate.findUnique(gespeichert);
      if (!bisher) throw new ActionError('Vorlage nicht gefunden.');
      assertFormRevision(
        parsed.data.expectedRevision,
        formTemplateState(bisher),
        'Die Angaben der Vorlage',
      );
      await tx.formTemplate.update({
        where: { id: parsed.data.templateId },
        data: {
          description: parsed.data.description,
          introMd: parsed.data.introMd,
        },
      });
      await tx.formField.deleteMany({ where: { templateId: parsed.data.templateId } });
      for (let i = 0; i < parsed.data.fields.length; i++) {
        const f = parsed.data.fields[i]!;
        await tx.formField.create({
          data: {
            templateId: parsed.data.templateId,
            position: i,
            key: f.key,
            label: f.label,
            type: f.type,
            required: f.required,
            helpText: f.helpText,
            defaultValue: f.defaultValue,
            minValue: f.minValue,
            maxValue: f.maxValue,
            options: f.options as Prisma.InputJsonValue | undefined,
          },
        });
      }
      await audit(tx, ctx, {
        action: 'form.template.update',
        resourceType: 'form_template',
        resourceId: parsed.data.templateId,
        after: { fieldCount: parsed.data.fields.length },
      });
      const neu = await tx.formTemplate.findUniqueOrThrow(gespeichert);
      return { revision: formRevision(formTemplateState(neu)) };
    },
    { requireAdmin: true, revalidate: ['/staff/forms', `/staff/forms/${parsed.data.templateId}`] },
  );
}

// ----------------------------------------------------------------------------
// Anfrage starten (an Mandant senden)
// ----------------------------------------------------------------------------

const CreateSubmissionSchema = z.object({
  templateId: z.string().uuid(),
  clientId: z.string().uuid(),
});

export async function createSubmissionAction(
  input: z.infer<typeof CreateSubmissionSchema>,
): Promise<ActionResult> {
  return staffAction({
    guard: { module: 'forms' },
    run: async (g) => {
      const { tenantId, staffId, ctx } = g;

      const parsed = CreateSubmissionSchema.safeParse(input);
      if (!parsed.success) return { ok: false, error: 'Validierungsfehler.' };

      const id = await withTenantContext(ctx, async (tx) => {
        // R-2: clientId-Tenant-Sanity + Vertraulich-/RESTRICTED-Ventil
        await assertClientInTenant(tx, parsed.data.clientId);
        await assertClientAccessTx(tx, g.session, parsed.data.clientId);
        const tpl = await tx.formTemplate.findUnique({
          where: { id: parsed.data.templateId },
          include: { fields: { select: GRENZFELDER, orderBy: { position: 'asc' } } },
        });
        if (!tpl) throw new ActionError('Vorlage nicht gefunden.');
        if (!tpl.active) throw new ActionError('Vorlage ist deaktiviert.');
        const mangel = vorlagenfehler(tpl.fields);
        if (mangel) throw new ActionError(mangel);
        const sub = await tx.formSubmission.create({
          data: {
            tenantId,
            templateId: tpl.id,
            clientId: parsed.data.clientId,
            name: tpl.name,
            createdByStaff: staffId,
          },
        });
        await audit(tx, g, {
          action: 'form.submission.create',
          resourceType: 'form_submission',
          resourceId: sub.id,
          after: { templateName: tpl.name, clientId: parsed.data.clientId },
        });
        // F-08: Mandanten-Mail im selben Commit als Versandauftrag.
        await enqueueClientContactsMailTx(
          tx,
          {
            tenantId,
            clientId: parsed.data.clientId,
            purpose: 'form-sent',
            resource: { type: 'form_submission', id: sub.id },
            staffHref: `/staff/forms/submissions/${sub.id}`,
          },
          {
            slug: 'request-opened',
            vars: {
              request: { id: sub.id, title: 'Neues Formular zum Ausfüllen', description: '' },
              portalUrl: `${portalBaseUrl}/portal/forms/${sub.id}`,
            },
            n8nEvent: 'request.opened',
            n8nPayload: {
              tenantId,
              formSubmissionId: sub.id,
              clientId: parsed.data.clientId,
            },
            fallback: {
              subject: 'Neues Formular von {{tenant.name}}',
              bodyMd:
                'Sehr geehrte/r {{contact.fullName}},\n\nin Ihrem Mandantenportal liegt ein neues Formular zum Ausfüllen bereit.\n\nBitte öffnen Sie das Portal:\n{{portalUrl}}',
            },
          },
        );
        return sub.id;
      });

      kickMailOutboxDelivery();

      revalidatePath(`/staff/clients/${parsed.data.clientId}`);
      revalidatePath('/staff/forms');
      return { id };
    },
  });
}

// ----------------------------------------------------------------------------
// Review (Staff markiert Submission als geprüft)
// ----------------------------------------------------------------------------

export async function reviewSubmissionAction(input: {
  id: string;
  /** Stand der geöffneten Seite: Geprüft gelten nur die dort gezeigten Antworten. */
  updatedAt: string;
  notes?: string;
}): Promise<ActionResult> {
  const parsed = z
    .object({
      id: z.string().uuid(),
      updatedAt: z.iso.datetime().transform((value) => new Date(value)),
      notes: z.string().max(2000).optional(),
    })
    .safeParse(input);
  if (!parsed.success) return { ok: false, error: 'Validierungsfehler.' };

  // R-6: Prisma-Error-Mapping (P2025 = not found / cross-tenant) via withStaff.
  return withFormsStaff(
    async (tx, { session, staffId, ctx }) => {
      // Vertraulich-/RESTRICTED-Ventil: Submission zuerst inkl. clientId lesen.
      const sub = await tx.formSubmission.findUnique({
        where: { id: parsed.data.id },
        select: { clientId: true },
      });
      if (!sub) throw new ActionError('Formular nicht gefunden.');
      await assertClientAccessTx(tx, session, sub.clientId);
      // Nur den angezeigten, eingereichten Stand: Eine veraltete Seite darf weder ein
      // zurückgegebenes Formular für den Mandanten sperren noch eine Prüfung
      // überschreiben noch ungesehene neue Antworten als geprüft führen.
      const { count } = await tx.formSubmission.updateMany({
        where: {
          id: parsed.data.id,
          status: 'SUBMITTED',
          updatedAt: parsed.data.updatedAt,
        },
        data: {
          status: 'REVIEWED',
          reviewedAt: new Date(),
          reviewedByStaff: staffId,
          reviewNotes: parsed.data.notes ?? null,
        },
      });
      if (count === 0) {
        throw new ActionError(
          'Das Formular wurde zwischenzeitlich geändert oder bereits geprüft. Bitte die Seite neu laden.',
        );
      }
      await resolveNotificationsTx(tx, {
        tenantId: ctx.tenantId,
        resources: [{ resourceType: 'form_submission', resourceId: parsed.data.id }],
      });
      await audit(tx, ctx, {
        action: 'form.submission.review',
        resourceType: 'form_submission',
        resourceId: parsed.data.id,
        after: { status: 'REVIEWED', hasNotes: Boolean(parsed.data.notes) },
      });
    },
    { revalidate: ['/staff/forms', `/staff/forms/submissions/${parsed.data.id}`] },
  );
}
