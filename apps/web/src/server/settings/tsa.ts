// =============================================================================
// Tenant-spezifische TSA-Auswahl
//
// Liegt in `tenant_setting` unter dem Key `evidence.tsa`. Speichert nur
// providerId + customUrl — die konkrete URL wird über die Provider-Tabelle
// in @taxtronik/evidence aufgelöst.
// =============================================================================

import type { TxClient } from '@taxtronik/db';
import { withTenantContext } from '@taxtronik/db';
import type { TenantContext } from '@taxtronik/db';
import { readTenantSettingValue, writeTenantSettingValue } from '@taxtronik/db/tenant-settings';
import {
  DEFAULT_TSA_PROVIDER_ID,
  TSA_SETTING_KEY,
  selectTsa,
  type SelectedTsa,
} from '@taxtronik/evidence';

export interface TsaConfig {
  providerId: string; // 'freetsa' | 'digicert' | 'dtrust' | 'custom' | …
  customUrl: string; // nur relevant wenn providerId === 'custom'
}

export interface TsaSettings {
  /**
   * Vorbelegung des Formulars. Ohne gespeicherte Auswahl GlobalSign, wenn diese
   * Vorgabe gilt; bei einer Adresse der Betriebsumgebung keine Auswahl, damit
   * Speichern ohne Änderung die Stelle nicht wechselt.
   */
  config: TsaConfig;
  /** Tatsächlich genutzte Stelle, aufgelöst wie im Worker (selectTsa). */
  active: SelectedTsa;
}

/** `envUrl` ist TIMESTAMP_AUTHORITY_URL der Betriebsumgebung. */
export async function readTsaSettings(
  ctx: TenantContext,
  envUrl: string | undefined,
): Promise<TsaSettings> {
  const value = await withTenantContext(ctx, (tx) =>
    readTenantSettingValue(tx, ctx.tenantId, TSA_SETTING_KEY),
  );
  const stored = (value ?? {}) as Partial<TsaConfig>;
  const active = selectTsa(value, envUrl);
  return {
    config: {
      providerId: stored.providerId ?? (active.source === 'env' ? '' : DEFAULT_TSA_PROVIDER_ID),
      customUrl: stored.customUrl ?? '',
    },
    active,
  };
}

/** AUDIT-HASH-CHAIN-001: use the caller transaction to commit setting and audit together. */
export async function writeTsaConfigTx(
  tx: TxClient,
  ctx: TenantContext,
  cfg: TsaConfig,
): Promise<void> {
  const stored: TsaConfig = {
    providerId: cfg.providerId.trim(),
    customUrl: cfg.customUrl.trim(),
  };
  await writeTenantSettingValue(tx, {
    tenantId: ctx.tenantId,
    key: TSA_SETTING_KEY,
    value: stored as object,
    updatedBy: ctx.actorId,
  });
}
