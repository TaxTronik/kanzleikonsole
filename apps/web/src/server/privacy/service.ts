// =============================================================================
// Privacy-Service — Volltext-Rendering pro Tenant + Consent-Zugriff.
// =============================================================================

import type { TxClient } from '@taxtronik/db';
import {
  isPrivacyConfigComplete,
  readPrivacyConfigTx,
  renderPrivacyNotice,
  PRIVACY_NOTICE_VERSION,
} from './notice';

/** Ergebnis eines Renderings: Volltext + zugehörige Standardtext-Version. */
export interface RenderedNotice {
  version: number;
  body: string;
  /** Pflichtangaben sind vollständig und der Hinweis darf bestätigt werden. */
  complete: boolean;
}

/**
 * Rendert die Datenschutzhinweise für den aktuellen Tenant: lädt Kanzlei-Config,
 * Tenant-Name und die DSGVO-relevanten Dienstleister (ServiceProvider mit
 * Datenzugriff) und baut den Volltext. Läuft auf einer bestehenden Tenant-Tx.
 */
export async function renderNoticeForTenantTx(
  tx: TxClient,
  tenantId: string,
): Promise<RenderedNotice> {
  const [config, tenant, providers] = await Promise.all([
    readPrivacyConfigTx(tx, tenantId),
    tx.tenant.findUnique({ where: { id: tenantId }, select: { name: true } }),
    tx.serviceProvider.findMany({
      where: { hasDataAccess: true },
      select: { name: true, category: true },
      orderBy: { name: 'asc' },
    }),
  ]);
  const body = renderPrivacyNotice({
    kanzleiName: tenant?.name ?? 'Kanzlei',
    config,
    providers,
  });
  return { version: PRIVACY_NOTICE_VERSION, body, complete: isPrivacyConfigComplete(config) };
}
