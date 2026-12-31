'use server';

import { z } from 'zod';
import { revalidatePath } from 'next/cache';
import {
  withStaff,
  ActionError,
  type ActionResult as BaseActionResult,
} from '@/server/actions/staff-action';
import { assertClientAccessTx } from '@/server/auth/rbac';
import { audit } from '@/server/actions/audit';

export type ActionResult = BaseActionResult;

/**
 * „Empfangsbestätigung" eines Dokuments. Markiert nur, wer wann gesehen hat —
 * GoBD-Beweis, dass die Belege vorlagen.
 */
export async function acknowledgeDocumentAction(input: {
  documentId: string;
  acknowledged: boolean;
}): Promise<ActionResult> {
  const parsed = z
    .object({
      documentId: z.string().uuid(),
      acknowledged: z.boolean(),
    })
    .safeParse(input);
  if (!parsed.success) return { ok: false, error: 'Validierungsfehler.' };

  const r = await withStaff(async (tx, { staffId, session, ctx }) => {
    const doc = await tx.document.findUnique({
      where: { id: parsed.data.documentId, deletedAt: null },
      select: { id: true, title: true, clientId: true },
    });
    if (!doc) throw new ActionError('Dokument nicht gefunden.');
    if (doc.clientId) await assertClientAccessTx(tx, session, doc.clientId);

    // Beleg ist die erste Bestätigung: Ein zweiter Aufruf ersetzt weder Zeit noch Person.
    const { count } = await tx.document.updateMany({
      where: {
        id: parsed.data.documentId,
        acknowledgedAt: parsed.data.acknowledged ? null : { not: null },
      },
      data: parsed.data.acknowledged
        ? { acknowledgedAt: new Date(), acknowledgedByStaff: staffId }
        : { acknowledgedAt: null, acknowledgedByStaff: null },
    });
    if (count === 0) return { clientId: doc.clientId };
    await audit(tx, ctx, {
      action: parsed.data.acknowledged ? 'document.acknowledge' : 'document.unacknowledge',
      resourceType: 'document',
      resourceId: doc.id,
      after: { title: doc.title },
    });
    return { clientId: doc.clientId };
  });

  if (r.ok) {
    revalidatePath('/staff/documents');
    revalidatePath(`/staff/documents/${parsed.data.documentId}`);
    if (r.clientId) revalidatePath(`/staff/clients/${r.clientId}`);
  }
  return r;
}
