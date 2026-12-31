import type { Prisma } from '@prisma/client';
import { withClientAccess } from '@/server/auth/client-access-filter';
import type { WorkBasketExtension, WorkBasketItem } from '@/server/work/basket';
import { pendingAttachmentCountsTx } from './queries';

// Fachkatalog: ACCESS-SEARCH-SCOPE-001 (Entwurf),
// ACCESS-STAFF-PERMISSION-001, ACCESS-TENANT-RLS-001.

export function portalInboxWorkExtension(tenantId: string): WorkBasketExtension {
  return {
    kind: 'portal-inbox',
    slots: ['mine', 'team'],
    async load(context): Promise<WorkBasketItem[]> {
      const rows = await context.tx.portalInboxThread.findMany({
        where: withClientAccess<Prisma.PortalInboxThreadWhereInput>(
          {
            tenantId,
            status: 'OPEN',
            attention: 'STAFF',
            assignedStaffId: context.slot === 'mine' ? context.staffId : null,
          },
          context.clientAccess,
          { tenantId, allowActive: true, anonymizedAt: null, mandateEndedAt: null },
        ),
        orderBy: [{ lastMessageAt: 'asc' }, { id: 'asc' }],
        take: context.limit,
        select: {
          id: true,
          clientId: true,
          subject: true,
          lastMessageAt: true,
          client: { select: { name: true } },
        },
      });
      const pending = await pendingAttachmentCountsTx(context.tx, tenantId, rows);
      return rows.map((row) => {
        const pendingAttachments = pending.get(row.id) ?? 0;
        return {
          key: `portal-inbox:${row.id}`,
          kind: 'portal-inbox',
          slot: context.slot,
          title: row.subject,
          context:
            row.client.name +
            (pendingAttachments
              ? ` · ${pendingAttachments} Anlage${pendingAttachments === 1 ? '' : 'n'} prüfen`
              : ''),
          href: `/staff/inbox/${row.id}`,
          bucket: 'undated',
          sortAt: row.lastMessageAt,
          occurredAt: row.lastMessageAt,
          sourceId: row.id,
        };
      });
    },
  };
}
