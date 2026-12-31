import { assertClientAccessTx } from '@/server/auth/rbac';
import { staffActionGuard } from './staff-action';
import type { SurfaceAccess } from './surface-access';

/** Kanzlei: Zugriff auf den Mandanten nach ACCESS-CLIENT-MODE-001. */
export const staffAccess: SurfaceAccess = {
  surface: 'staff',
  async guard({ module, staffPermission }) {
    const g = await staffActionGuard({
      module,
      ...(staffPermission ? { requirePermission: staffPermission } : {}),
    });
    if (!g.ok) return g;
    return {
      ok: true,
      ctx: g.ctx,
      tenantId: g.tenantId,
      assertClientTx: (tx, clientId) => assertClientAccessTx(tx, g.session, clientId),
    };
  },
};
