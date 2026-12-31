// =============================================================================
// Seiten-Gate der Modulseiten der Kanzlei: dieselbe Registry (lib/module-registry.ts)
// wie Navigation und Layout-Gate. Das Gegenstück des Portals ist
// ./portal-module-page.ts; jede Oberfläche lädt nur ihre eigene Anmeldung.
//
// Das Layout-Gate allein genügt nicht: Layouts rendern bei Navigation zwischen
// Unterseiten nicht erneut, und ein gezielt gebauter RSC-Request kann das
// Layout überspringen. Deshalb ruft jede Seite unter einem Registry-Pfad ihr Gate
// selbst (Guard-Test: src/__tests__/module-page-guard.test.ts). Deaktiviert → 404
// wie das Layout-Gate.
// =============================================================================

import { redirect } from 'next/navigation';
import type { ModuleAreaKey } from '@/lib/module-registry';
import { loginPath } from '@/server/auth/login-path';
import { staffAuth } from '@/server/auth/staff';
import { requireModuleArea } from './module-area';
import type { ModuleConfig } from './modules';

/** Bricht mit 404 ab, wenn der Registry-Bereich der Seite deaktiviert ist. */
export async function requireStaffModulePage(area: ModuleAreaKey): Promise<ModuleConfig> {
  const session = await staffAuth();
  if (!session?.user) redirect(await loginPath('staff'));
  const { tenantId, staffId } = session.user;
  return requireModuleArea({ tenantId, actorId: staffId, actorType: 'STAFF' }, area);
}
