import type { TenantContext, TxClient } from '@taxtronik/db';
import type { StaffPermissionName } from '@/lib/staff-permissions';
import type { BooleanModuleKey } from '@/server/settings/modules';

/** Geprüfte Sitzung einer Oberfläche für einen gemeinsamen Ablauf. */
export interface SurfaceSession {
  ok: true;
  ctx: TenantContext;
  tenantId: string;
  /** Wirft, wenn die Person nicht auf den Mandanten zugreifen darf. */
  assertClientTx(tx: TxClient, clientId: string): Promise<void>;
}

/**
 * Zugang einer Oberfläche zu Abläufen, die Kanzlei und Portal gemeinsam haben
 * (Assistenten, Personalfragebogen, Formularfassungen). Seite, Aktion oder Route
 * übergibt ihn: `staffAccess` (./staff-access) oder `portalAccess` (./portal-access).
 * Der Ablauf selbst lädt so keine Anmeldung.
 */
export interface SurfaceAccess {
  readonly surface: 'staff' | 'portal';
  guard(opts: {
    module: BooleanModuleKey;
    /** Einzelrecht der Kanzleiperson; Kontakte haben keine Einzelrechte. */
    staffPermission?: StaffPermissionName;
  }): Promise<SurfaceSession | { ok: false; error: string }>;
}
