// =============================================================================
// Zugriffsmodell pro Tenant — wie weit dürfen Mitarbeiter mandantenübergreifend
// arbeiten?
//
//   OPEN (Default): jeder aktive Mitarbeiter darf an JEDEM Mandanten des Tenants
//     arbeiten. Die Accountability trägt die Audit-Hash-Chain (jeder Zugriff
//     protokolliert). Passt zur vertrauensbasierten Kanzleikultur und ist nach
//     § 203 StGB / § 62 StBerG zulässig (Gehilfen sind ohnehin verschwiegen).
//     Einzelne Mandanten lassen sich per `client.vertraulich` abschirmen.
//   RESTRICTED: nur Admin/Partner + die zugeordneten Berufsträger/Hauptbearbeiter
//     (ClientResponsibility) sehen einen Mandanten — das frühere Verhalten.
//
// Liegt in `tenant_setting.access` als JSON. Bewusst eigener Settings-Key (eine
// Sicherheits-Policy, kein Feature-Toggle). Der Import zieht nur den leichten
// tenant-context-Subpath (kein Owner-Client) — damit rbac.ts es nutzen kann,
// ohne reine Unit-Tests zu beschweren.
// =============================================================================

import type { TxClient } from '@taxtronik/db';
import { cache } from 'react';
import { withTenantContext } from '@taxtronik/db/tenant-context';
import type { TenantContext } from '@taxtronik/db';
import {
  accessPolicyFromSetting,
  readAccessPolicyTx as readStoredAccessPolicyTx,
  SETTING_KEY_ACCESS,
  type AccessPolicy,
} from '@taxtronik/db/staff-client-access';
import { writeTenantSettingValue } from '@taxtronik/db/tenant-settings';
import { loadedLayoutSettings } from './layout-settings';

export {
  DEFAULT_ACCESS_POLICY,
  decideClientAccess,
  type AccessPolicy,
  type ClientAccessMode,
} from '@taxtronik/db/staff-client-access';

/**
 * Zugriffsmodell für eine Prüfung auf bestehender Transaktion. Mit `staffId` gilt der Wert,
 * den dieselbe Anfrage beim Rendern schon gelesen hat (layout-settings.ts); in Server
 * Actions und Routen gibt es ihn nicht, dort wird immer gelesen. Er überlebt die Anfrage
 * nie, und die Policies der Datenbank lesen das Modell ohnehin je Anweisung selbst.
 */
export async function readAccessPolicyTx(
  tx: TxClient,
  tenantId: string,
  staffId?: string,
): Promise<AccessPolicy> {
  const loaded =
    staffId === undefined
      ? undefined
      : loadedLayoutSettings({ tenantId, actorId: staffId, actorType: 'STAFF' });
  return loaded ? accessPolicyFromSetting(loaded.access) : readStoredAccessPolicyTx(tx, tenantId);
}

// Standalone-Variante (eigene Tx) — wird im Zugriffs-Gate pro Request u. U.
// mehrfach gerufen. cache() request-scoped auf Primitiven (s. modules.ts).
const readAccessPolicyCached = cache(
  (
    tenantId: string,
    actorId: TenantContext['actorId'],
    actorType: TenantContext['actorType'],
  ): Promise<AccessPolicy> =>
    withTenantContext({ tenantId, actorId, actorType }, (tx) =>
      readStoredAccessPolicyTx(tx, tenantId),
    ),
);

export function readAccessPolicy(ctx: TenantContext): Promise<AccessPolicy> {
  return readAccessPolicyCached(ctx.tenantId, ctx.actorId, ctx.actorType);
}

/** AUDIT-HASH-CHAIN-001: use the caller transaction to commit setting and audit together. */
export async function writeAccessPolicyTx(
  tx: TxClient,
  ctx: TenantContext,
  cfg: AccessPolicy,
): Promise<void> {
  await writeTenantSettingValue(tx, {
    tenantId: ctx.tenantId,
    key: SETTING_KEY_ACCESS,
    value: cfg as object,
    updatedBy: ctx.actorId,
  });
}
