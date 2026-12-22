'use server';

import { z } from 'zod';
import { withTenantContext } from '@taxtronik/db';
import {
  parseFormData,
  staffAction,
  withStaff,
  type ActionResult,
} from '@/server/actions/staff-action';
import { markSharedReadTx } from './mark-read';
import { readUnreadNotificationSummaryTx } from './unread-summary';

const IdSchema = z.object({ id: z.string().uuid() });
/** Je Hinweis prüft PostgreSQL den Zugriff erneut; so bleibt jede Transaktion kurz. */
const READ_BATCH_SIZE = 1_000;
const REVALIDATE = ['/staff/notifications', '/staff/dashboard'];

export async function markNotificationReadByIdAction(input: { id: string }): Promise<ActionResult> {
  const parsed = IdSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: 'Validierungsfehler.' };

  return withStaff(
    async (tx, { staffId }) => {
      const { count } = await tx.notification.updateMany({
        where: { id: parsed.data.id, staffId, readAt: null },
        data: { readAt: new Date() },
      });
      if (count === 0) await markSharedReadTx(tx, staffId, { id: parsed.data.id }, 1);
    },
    { revalidate: REVALIDATE },
  );
}

export async function markNotificationReadAction(
  _prev: ActionResult | null,
  formData: FormData,
): Promise<ActionResult> {
  // F6: UUID-Validation statt nur typeof — sonst werfen Prisma-Updates erst
  // zur Laufzeit mit "Invalid uuid".
  const parsed = parseFormData(IdSchema, formData);
  if (!parsed.ok) return parsed;
  return markNotificationReadByIdAction(parsed.data);
}

export async function markAllNotificationsReadAction(
  _prev: ActionResult | null,
  _formData: FormData,
): Promise<ActionResult> {
  return staffAction({
    run: async ({ ctx, staffId }) => {
      const { latestUnreadAt } = await withTenantContext(ctx, (tx) =>
        readUnreadNotificationSummaryTx(tx, staffId, 1),
      );
      if (!latestUnreadAt) return;
      // Was erst während des Markierens eintrifft, hat noch niemand gesehen.
      const until = new Date(latestUnreadAt);
      const readAt = new Date();
      let marked: number;
      do {
        ({ count: marked } = await withTenantContext(ctx, (tx) =>
          tx.notification.updateMany({
            where: { staffId, readAt: null, createdAt: { lte: until } },
            data: { readAt },
            limit: READ_BATCH_SIZE,
          }),
        ));
      } while (marked > 0);
      do {
        marked = await withTenantContext(ctx, (tx) =>
          markSharedReadTx(tx, staffId, { until }, READ_BATCH_SIZE),
        );
      } while (marked > 0);
    },
    revalidate: REVALIDATE,
  });
}
