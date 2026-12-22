'use server';

import { z } from 'zod';
import { slugify as slugifyLib } from '@/lib/slugify';
import type { TxClient } from '@taxtronik/db';
import { istRechnungsvorlage } from '@taxtronik/mail/rechnung-vorlagen';
import { ActionError, withStaff, type ActionResult } from '@/server/actions/staff-action';
import { audit } from '@/server/actions/audit';
import { assertFormRevision } from '@/server/actions/form-revision';
import { invoiceCategoryState } from '@/server/actions/record-states';

function slugify(s: string): string {
  return slugifyLib(s, { separator: '-', maxLength: 60 });
}

const REVALIDATE = '/staff/admin/invoice-categories';
const UNIQUE_ERR = 'Ein Rechnungstyp mit diesem Slug existiert bereits.';

const SaveSchema = z.object({
  id: z.string().uuid().nullable().optional(),
  /** Stand, aus dem die Eingaben stammen (`formRevision`); nur beim Bearbeiten. */
  expectedRevision: z.string().optional(),
  name: z.string().min(1).max(120),
  slug: z.string().max(60).optional().or(z.literal('')),
  emailTemplateId: z.string().uuid().nullish(),
  active: z.boolean(),
});

/** Eigene Rechnungsvorlage der Kanzlei; eine bereits gespeicherte Zuordnung bleibt zulässig. */
async function checkedTemplateIdTx(
  tx: TxClient,
  { id, emailTemplateId }: Pick<z.infer<typeof SaveSchema>, 'id' | 'emailTemplateId'>,
): Promise<string | null> {
  if (!emailTemplateId) return null;
  const template = await tx.emailTemplate.findUnique({
    where: { id: emailTemplateId },
    select: { slug: true, category: true },
  });
  if (template && !template.slug && istRechnungsvorlage(template.category)) return emailTemplateId;
  const current = id
    ? await tx.invoiceCategory.findUnique({ where: { id }, select: { emailTemplateId: true } })
    : null;
  if (current?.emailTemplateId === emailTemplateId) return emailTemplateId;
  throw new ActionError('Bitte eine E-Mail-Vorlage der Kategorie „Rechnung“ wählen.');
}

/** Sperrt den Rechnungstyp und bricht ab, wenn ihn inzwischen jemand geändert hat. */
async function assertCurrentCategoryTx(tx: TxClient, id: string, expected: string | undefined) {
  await tx.$queryRaw`SELECT id FROM invoice_category WHERE id = ${id}::uuid FOR NO KEY UPDATE`;
  const stored = await tx.invoiceCategory.findUnique({ where: { id } });
  if (!stored) throw new ActionError('Rechnungstyp nicht gefunden.');
  assertFormRevision(expected, invoiceCategoryState(stored), 'Die Angaben des Rechnungstyps');
  return stored;
}

export async function saveInvoiceCategoryAction(
  input: z.infer<typeof SaveSchema>,
): Promise<ActionResult> {
  const parsed = SaveSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: 'Validierungsfehler.' };
  const slug =
    parsed.data.slug && parsed.data.slug.trim()
      ? slugify(parsed.data.slug)
      : slugify(parsed.data.name);
  if (!slug) return { ok: false, error: 'Slug konnte nicht erzeugt werden.' };

  return withStaff(
    async (tx, { tenantId, ctx }) => {
      const stored = parsed.data.id
        ? await assertCurrentCategoryTx(tx, parsed.data.id, parsed.data.expectedRevision)
        : null;
      const emailTemplateId = await checkedTemplateIdTx(tx, parsed.data);
      if (parsed.data.id) {
        await tx.invoiceCategory.update({
          where: { id: parsed.data.id },
          data: {
            name: parsed.data.name.trim(),
            slug,
            emailTemplateId,
            // Nur das vorige Image liest den Slug; er darf nicht auf eine abgewählte
            // Vorlage zeigen (docs/operations/release.md, Abschnitt 4).
            ...(stored?.emailTemplateId === emailTemplateId ? {} : { emailTemplateSlug: null }),
            active: parsed.data.active,
          },
        });
        await audit(tx, ctx, {
          action: 'invoice_category.update',
          resourceType: 'invoice_category',
          resourceId: parsed.data.id,
          after: { name: parsed.data.name, slug, active: parsed.data.active },
        });
      } else {
        const last = await tx.invoiceCategory.findFirst({
          orderBy: { sortOrder: 'desc' },
          select: { sortOrder: true },
        });
        const created = await tx.invoiceCategory.create({
          data: {
            tenantId,
            name: parsed.data.name.trim(),
            slug,
            emailTemplateId,
            active: parsed.data.active,
            sortOrder: (last?.sortOrder ?? 0) + 10,
          },
        });
        await audit(tx, ctx, {
          action: 'invoice_category.create',
          resourceType: 'invoice_category',
          resourceId: created.id,
          after: { name: parsed.data.name, slug },
        });
      }
    },
    {
      requireAdmin: true,
      modeModule: 'invoices',
      uniqueError: UNIQUE_ERR,
      revalidate: REVALIDATE,
    },
  );
}

export async function deleteInvoiceCategoryAction(input: { id: string }): Promise<ActionResult> {
  const parsed = z.object({ id: z.string().uuid() }).safeParse(input);
  if (!parsed.success) return { ok: false, error: 'Validierungsfehler.' };

  return withStaff(
    async (tx, { ctx }) => {
      const c = await tx.invoiceCategory.findUnique({ where: { id: parsed.data.id } });
      // INV-LIFECYCLE-FREEZE-001: Der Typ einer festgeschriebenen Rechnung ist
      // unveränderlich; die Datenbank wiese das Löschen ohne Erklärung ab.
      const issued = await tx.invoice.count({
        where: { categoryId: parsed.data.id, status: { not: 'DRAFT' } },
      });
      if (issued > 0) {
        throw new ActionError(
          `Der Rechnungstyp ist in ${issued} festgeschriebenen ${issued === 1 ? 'Rechnung' : 'Rechnungen'} verwendet und lässt sich nicht löschen. Bitte stattdessen deaktivieren.`,
        );
      }
      await tx.invoiceCategory.delete({ where: { id: parsed.data.id } });
      await audit(tx, ctx, {
        action: 'invoice_category.delete',
        resourceType: 'invoice_category',
        resourceId: parsed.data.id,
        before: { name: c?.name ?? null, slug: c?.slug ?? null },
      });
    },
    { requireAdmin: true, modeModule: 'invoices', revalidate: REVALIDATE },
  );
}
