import { ActionError } from './action-error';
import { portalActionGuard } from './portal-action';
import type { SurfaceAccess } from './surface-access';

/** Portal: nur der Mandant der Sitzung. */
export const portalAccess: SurfaceAccess = {
  surface: 'portal',
  async guard({ module }) {
    const g = await portalActionGuard({ module });
    if (!g.ok) return g;
    return {
      ok: true,
      ctx: g.ctx,
      tenantId: g.tenantId,
      async assertClientTx(_tx, clientId) {
        if (g.clientId !== clientId) throw new ActionError('Kein Zugriff.');
      },
    };
  },
};
