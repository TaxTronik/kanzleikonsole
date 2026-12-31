// =============================================================================
// Modulschalter eines Tenants für Worker-Jobs (tenant_setting `modules`).
//
// S-01 (Folgearbeit): Der Schalter wird über die App-Rolle im SYSTEM-Kontext
// des Tenants gelesen (withSystemContext, RLS greift), nicht mehr über den
// Owner-Client. Für die Zeile des Tenants ergibt sich derselbe Wert; die
// Einstellungen anderer Tenants sind in diesem Kontext unsichtbar.
// =============================================================================

import { getFibuConfig, getTcmsConfig } from '@taxtronik/config/env-schema';
import { withSystemContext } from '@taxtronik/db';
import {
  readBooleanTenantModules,
  type BooleanTenantModuleKey,
  type BooleanTenantModules,
} from '@taxtronik/db/tenant-modules';
import { istDienstAktiv } from '@taxtronik/http-utils/dienst-client';

export function readWorkerTenantModules(tenantId: string): Promise<BooleanTenantModules> {
  return withSystemContext(tenantId, (tx) => readBooleanTenantModules(tx, tenantId));
}

export async function isWorkerTenantModuleEnabled(
  tenantId: string,
  module: BooleanTenantModuleKey,
): Promise<boolean> {
  return (await readWorkerTenantModules(tenantId))[module];
}

/**
 * TCMS Stufe 2: Ein Job darf das Tax-CMS nur aufrufen, wenn der Tenant das
 * Modul `tcms` eingeschaltet hat UND der Betrieb es deployt hat
 * (TCMS_DEPLOYMENT != disabled). Dieselbe Regel wie in der Web-App
 * (istDienstAktiv, apps/web/src/server/tcms/dienst.ts).
 */
export async function isWorkerTcmsActive(tenantId: string): Promise<boolean> {
  const config = getTcmsConfig();
  if (config === null) return false;
  return istDienstAktiv(await isWorkerTenantModuleEnabled(tenantId, 'tcms'), config);
}

/**
 * fibu-Anbindung F5 (ADR 0016, Entscheidung 6): Ein Job darf fibu nur
 * aufrufen, wenn der Tenant das Modul `fibu` eingeschaltet hat UND der Betrieb
 * den Dienst deployt hat (FIBU_DEPLOYMENT != disabled; getFibuConfig() liefert
 * dann eine vollständige Konfiguration). Dieselbe Regel wie in der Web-App
 * (istDienstAktiv, apps/web/src/server/fibu/dienst.ts).
 */
export async function isWorkerFibuActive(tenantId: string): Promise<boolean> {
  const config = getFibuConfig();
  if (config === null) return false;
  return istDienstAktiv(await isWorkerTenantModuleEnabled(tenantId, 'fibu'), config);
}
