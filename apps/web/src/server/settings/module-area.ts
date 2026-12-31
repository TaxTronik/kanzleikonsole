import { cache } from 'react';
import { notFound } from 'next/navigation';
import type { TenantContext } from '@taxtronik/db';
import { isModuleAreaEnabled, type ModuleAreaKey } from '@/lib/module-registry';
import { readModules, type ModuleConfig } from './modules';

const readModulesOnce = cache(
  (tenantId: string, actorId: string, actorType: TenantContext['actorType']) =>
    readModules({ tenantId, actorId, actorType }),
);

/** 404, wenn der Registry-Bereich ausgeschaltet ist; liest die Module je Anfrage einmal. */
export async function requireModuleArea(
  ctx: TenantContext & { actorId: string },
  area: ModuleAreaKey,
): Promise<ModuleConfig> {
  const modules = await readModulesOnce(ctx.tenantId, ctx.actorId, ctx.actorType);
  if (!isModuleAreaEnabled(modules, area)) notFound();
  return modules;
}
