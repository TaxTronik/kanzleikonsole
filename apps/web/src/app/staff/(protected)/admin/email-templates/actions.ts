'use server';

import { z } from 'zod';
import { withStaff, ActionError, type ActionResult } from '@/server/actions/staff-action';
import { audit } from '@/server/actions/audit';
import { assertFormRevision } from '@/server/actions/form-revision';
import { emailTemplateState } from '@/server/actions/record-states';
import { assertTemplateUnusedTx } from '@/server/workflows/template-usage';
import { SYSTEM_STANDARD } from './system-vorlagen';

const REVALIDATE = '/staff/admin/email-templates';
const VORLAGE = 'Die Angaben der Vorlage';

const SaveSchema = z.object({
  id: z.string().uuid().nullable(),
  /** Stand, aus dem die Eingaben stammen (`formRevision`); nur beim Bearbeiten. */
  expectedRevision: z.string().optional(),
  /** Nur beim Anlegen: eigene Fassung einer System-Vorlage mit Standardtext. */
  slug: z
    .string()
    .refine((slug) => SYSTEM_STANDARD.some((v) => v.slug === slug), 'Unbekannte System-Vorlage.')
    .nullish(),
  name: z.string().min(2).max(120),
  category: z.string().max(60).nullable(),
  subject: z.string().min(2).max(200),
  bodyMd: z.string().min(2).max(10_000),
  active: z.boolean(),
});

export async function saveEmailTemplateAction(
  input: z.infer<typeof SaveSchema>,
): Promise<ActionResult> {
  const parsed = SaveSchema.safeParse(input);
  if (!parsed.success)
    return { ok: false, error: parsed.error.issues[0]?.message ?? 'Validierungsfehler.' };
  const data = parsed.data;

  return withStaff(
    async (tx, { tenantId, staffId, ctx }) => {
      if (data.id) {
        await tx.$queryRaw`SELECT id FROM email_template WHERE id = ${data.id}::uuid FOR NO KEY UPDATE`;
        const before = await tx.emailTemplate.findUnique({ where: { id: data.id } });
        if (!before) throw new ActionError('Vorlage nicht gefunden.');
        assertFormRevision(data.expectedRevision, emailTemplateState(before), VORLAGE);
        await tx.emailTemplate.update({
          where: { id: data.id },
          data: {
            name: data.name,
            category: data.category,
            subject: data.subject,
            bodyMd: data.bodyMd,
            active: data.active,
          },
        });
        await audit(tx, ctx, {
          action: 'email_template.update',
          resourceType: 'email_template',
          resourceId: data.id,
          before: { name: before.name, subject: before.subject },
          after: { name: data.name, subject: data.subject },
        });
      } else {
        // S7: expliziter tenantId-Filter (Defense in Depth + lesbarere Intent).
        const dup = await tx.emailTemplate.findFirst({ where: { tenantId, name: data.name } });
        if (dup) throw new ActionError('Name bereits vergeben.');
        const slug = data.slug ?? null;
        if (slug && (await tx.emailTemplate.findFirst({ where: { tenantId, slug } })))
          throw new ActionError('Für diesen Anlass gibt es bereits eine eigene Vorlage.');
        const last = await tx.emailTemplate.findFirst({
          orderBy: { sortOrder: 'desc' },
          select: { sortOrder: true },
        });
        const created = await tx.emailTemplate.create({
          data: {
            tenantId,
            slug,
            name: data.name,
            category: data.category,
            subject: data.subject,
            bodyMd: data.bodyMd,
            active: data.active,
            sortOrder: (last?.sortOrder ?? 0) + 10,
            createdByStaff: staffId,
          },
        });
        await audit(tx, ctx, {
          action: 'email_template.create',
          resourceType: 'email_template',
          resourceId: created.id,
          after: { name: data.name, subject: data.subject, ...(slug ? { slug } : {}) },
        });
      }
    },
    { requireAdmin: true, revalidate: REVALIDATE },
  );
}

export async function deleteEmailTemplateAction(input: { id: string }): Promise<ActionResult> {
  const parsed = z.object({ id: z.string().uuid() }).safeParse(input);
  if (!parsed.success) return { ok: false, error: 'Validierungsfehler.' };

  return withStaff(
    async (tx, { tenantId, ctx }) => {
      const t = await tx.emailTemplate.findUnique({ where: { id: parsed.data.id } });
      if (!t) throw new ActionError('Vorlage nicht gefunden.');
      if (t.slug) throw new ActionError('System-Vorlagen können nicht gelöscht werden.');
      await assertTemplateUnusedTx(tx, tenantId, 'emailTemplateId', t.id);
      await tx.emailTemplate.delete({ where: { id: parsed.data.id } });
      await audit(tx, ctx, {
        action: 'email_template.delete',
        resourceType: 'email_template',
        resourceId: parsed.data.id,
        before: { name: t.name, subject: t.subject },
      });
    },
    { requireAdmin: true, revalidate: REVALIDATE },
  );
}
