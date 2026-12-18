// =============================================================================
// Name der Instanz in Texten der Web-App (E21).
//
// Statt des Gattungsworts „Kanzlei“ nennen Portal und Staff-Bereich die
// betreuende Stelle mit dem Namen des Tenants. Bereinigung, Länge und Rückfall
// regelt allein `instanzAnzeigename` in @taxtronik/db/instanz-name; hier liegt
// nur der Lesepfad:
//
//   - readInstanzName(ctx): für Seiten und Layouts. Nutzt die request-scoped
//     Layout-Einstellungen (layout-settings.ts), also keine weitere Transaktion,
//     und den prozessweiten Branding-Cache (Tenant-Name höchstens
//     BRANDING_CACHE_TTL_MS alt).
//   - readInstanzNameTx(tx, tenantId): in einer bereits offenen Transaktion,
//     z. B. in Server-Actions; ebenfalls über den Branding-Cache.
//
// Der Name wird als Text gerendert (React escapt). Er gehört nicht in Logs oder
// Audit-Einträge.
// =============================================================================

import type { TenantContext, TxClient } from '@taxtronik/db';
import { instanzAnzeigename } from '@taxtronik/db/instanz-name';
import { readBrandingSourceTx, readLayoutSettingsSource } from './layout-settings';

export { instanzAnzeigename, INSTANZ_NAME_RUECKFALL } from '@taxtronik/db/instanz-name';

/** Angezeigter Name der Instanz für Seiten und Layouts (request-scoped). */
export async function readInstanzName(ctx: TenantContext): Promise<string> {
  return instanzAnzeigename((await readLayoutSettingsSource(ctx)).branding.tenantName);
}

/** Angezeigter Name der Instanz in einer bestehenden Tenant-Transaktion. */
export async function readInstanzNameTx(tx: TxClient, tenantId: string): Promise<string> {
  return instanzAnzeigename((await readBrandingSourceTx(tx, tenantId)).tenantName);
}
