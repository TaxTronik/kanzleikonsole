import type { Prisma } from '@prisma/client';
import { z } from 'zod';

/** Reihenfolge der Rechnungsliste; die ID entscheidet nur bei gleichem Rechnungsdatum. */
export const INVOICE_LIST_ORDER = [
  { issueDate: 'desc' },
  { id: 'desc' },
] satisfies Prisma.InvoiceOrderByWithRelationInput[];

const CursorSchema = z.tuple([z.iso.date(), z.uuid()]);

export function invoiceListCursor(last: { issueDate: Date; id: string }): string {
  return `${last.issueDate.toISOString().slice(0, 10)}_${last.id}`;
}

/**
 * Bedingung für alle Rechnungen nach dem Cursor in INVOICE_LIST_ORDER. null bei
 * fehlendem oder ungültigem Cursor: Die Liste beginnt dann auf der ersten Seite.
 */
export function invoicesAfterCursor(
  cursor: string | string[] | undefined,
): Prisma.InvoiceWhereInput | null {
  if (typeof cursor !== 'string') return null;
  const parsed = CursorSchema.safeParse(cursor.split('_'));
  if (!parsed.success) return null;
  const [day, id] = parsed.data;
  const issueDate = new Date(`${day}T00:00:00.000Z`);
  return { OR: [{ issueDate: { lt: issueDate } }, { issueDate, id: { lt: id } }] };
}
