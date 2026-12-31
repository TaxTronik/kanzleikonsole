import { redirect } from 'next/navigation';
import type { ModuleAreaKey } from '@/lib/module-registry';
import { loginPath } from '@/server/auth/login-path';
import { portalAuth } from '@/server/auth/portal';
import { requireModuleArea } from './module-area';
import type { ModuleConfig } from './modules';

/** Seiten-Gate der Modulseiten des Portals; Zweck und Guard-Test in ./module-page.ts. */
export async function requirePortalModulePage(area: ModuleAreaKey): Promise<ModuleConfig> {
  const session = await portalAuth();
  if (!session?.user) redirect(await loginPath('portal'));
  const { tenantId, contactId } = session.user;
  return requireModuleArea({ tenantId, actorId: contactId, actorType: 'CLIENT_CONTACT' }, area);
}
