import { NextResponse } from 'next/server';
import { staffAuth } from '@/server/auth/staff';
import { withTenantContext } from '@taxtronik/db';
import { readLatestNotificationsTx } from '@/server/notifications/latest';
import { readUnreadNotificationSummaryTx } from '@/server/notifications/unread-summary';

const LIMIT = 8;

export async function GET() {
  const session = await staffAuth();
  if (!session?.user) {
    return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  }
  const { tenantId, staffId } = session.user;

  const { items, summary } = await withTenantContext(
    { tenantId, actorId: staffId, actorType: 'STAFF' },
    async (tx) => ({
      items: await readLatestNotificationsTx(tx, staffId, LIMIT),
      summary: await readUnreadNotificationSummaryTx(tx, staffId),
    }),
  );

  return NextResponse.json(
    {
      items: items.map((i) => ({
        ...i,
        createdAt: i.createdAt.toISOString(),
        readAt: i.readAt?.toISOString() ?? null,
      })),
      ...summary,
    },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}
