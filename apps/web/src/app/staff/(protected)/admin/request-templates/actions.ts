'use server';

import { z } from 'zod';
import { withStaff, ActionError, type ActionResult } from '@/server/actions/staff-action';
import { audit } from '@/server/actions/audit';
import { assertFormRevision } from '@/server/actions/form-revision';
import { requestTemplateState } from '@/server/actions/record-states';
import { assertTemplateUnusedTx } from '@/server/workflows/template-usage';

const REVALIDATE = '/staff/admin/request-templates';

const SaveSchema = z.object({
  id: z.string().uuid().nullable(),
  /** Stand, aus dem die Eingaben stammen (`formRevision`); nur beim Bearbeiten. */
  expectedRevision: z.string().optional(),
  name: z.string().min(2).max(120),
  category: z.string().max(60).nullable(),
  title: z.string().min(2).max(200),
  description: z.string().min(2).max(5000),
  priority: z.enum(['LOW', 'NORMAL', 'HIGH', 'URGENT']),
  dueAfterDays: z.number().int().min(0).max(365).nullable(),
  formTemplateId: z.string().uuid().nullable(),
  active: z.boolean(),
});

export async function saveRequestTemplateAction(
  input: z.infer<typeof SaveSchema>,
): Promise<ActionResult> {
  const parsed = SaveSchema.safeParse(input);
  if (!parsed.success)
    return { ok: false, error: parsed.error.issues[0]?.message ?? 'Validierungsfehler.' };
  const { expectedRevision, ...data } = parsed.data;

  return withStaff(
    async (tx, { tenantId, staffId, ctx }) => {
      if (data.id) {
        await tx.$queryRaw`SELECT id FROM request_template WHERE id = ${data.id}::uuid FOR NO KEY UPDATE`;
        const before = await tx.requestTemplate.findUnique({ where: { id: data.id } });
        if (!before) throw new ActionError('Vorlage nicht gefunden.');
        assertFormRevision(
          expectedRevision,
          requestTemplateState(before),
          'Die Angaben der Vorlage',
        );
        await tx.requestTemplate.update({
          where: { id: data.id },
          data: {
            name: data.name,
            category: data.category,
            title: data.title,
            description: data.description,
            priority: data.priority,
            dueAfterDays: data.dueAfterDays,
            formTemplateId: data.formTemplateId,
            active: data.active,
          },
        });
        await audit(tx, ctx, {
          action: 'request_template.update',
          resourceType: 'request_template',
          resourceId: data.id,
          before,
          after: data,
        });
      } else {
        const dup = await tx.requestTemplate.findFirst({ where: { name: data.name } });
        if (dup) throw new ActionError('Name bereits vergeben.');
        const last = await tx.requestTemplate.findFirst({
          orderBy: { sortOrder: 'desc' },
          select: { sortOrder: true },
        });
        const created = await tx.requestTemplate.create({
          data: {
            tenantId,
            name: data.name,
            category: data.category,
            title: data.title,
            description: data.description,
            priority: data.priority,
            dueAfterDays: data.dueAfterDays,
            formTemplateId: data.formTemplateId,
            active: data.active,
            sortOrder: (last?.sortOrder ?? 0) + 10,
            createdByStaff: staffId,
          },
        });
        await audit(tx, ctx, {
          action: 'request_template.create',
          resourceType: 'request_template',
          resourceId: created.id,
          after: data,
        });
      }
    },
    { requireAdmin: true, revalidate: REVALIDATE },
  );
}

export async function deleteRequestTemplateAction(input: { id: string }): Promise<ActionResult> {
  const parsed = z.object({ id: z.string().uuid() }).safeParse(input);
  if (!parsed.success) return { ok: false, error: 'Validierungsfehler.' };

  return withStaff(
    async (tx, { tenantId, ctx }) => {
      const t = await tx.requestTemplate.findUnique({ where: { id: parsed.data.id } });
      if (!t) throw new ActionError('Vorlage nicht gefunden.');
      await assertTemplateUnusedTx(tx, tenantId, 'requestTemplateId', t.id);
      await tx.requestTemplate.delete({ where: { id: parsed.data.id } });
      await audit(tx, ctx, {
        action: 'request_template.delete',
        resourceType: 'request_template',
        resourceId: parsed.data.id,
        before: { name: t.name, title: t.title },
      });
    },
    { requireAdmin: true, revalidate: REVALIDATE },
  );
}
