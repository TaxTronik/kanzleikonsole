// =============================================================================
// Rechtliche Hinweise (Impressum + Datenschutzerklärung)
//
// Liegt in `tenant_setting` unter `legal`. Wird auf Login-Seiten (Staff + Portal)
// rechtsverbindlich verlinkt — überall sonst nur dezent im Footer (oder gar nicht).
//
// readLegal(ctx) liest innerhalb einer Sitzung; die Anmeldeseite, die noch keine
// Kanzlei kennt, liest über readLoginPageSettings (login-page.ts).
// =============================================================================

import type { TxClient } from '@taxtronik/db';
import type { TenantContext } from '@taxtronik/db';
import { withTenantContext } from '@taxtronik/db';
import {
  readTenantSettingValue,
  writeTenantSettingValue,
  type TenantSettingReader,
} from '@taxtronik/db/tenant-settings';

export const SETTING_KEY_LEGAL = 'legal';
const KEY = SETTING_KEY_LEGAL;

export interface LegalLinks {
  /** Vollständige URL (z. B. https://kanzlei-beispiel.de/impressum) */
  impressumUrl: string;
  /** Vollständige URL zur Datenschutzerklärung */
  privacyUrl: string;
}

export const DEFAULT_LEGAL: LegalLinks = {
  impressumUrl: '',
  privacyUrl: '',
};

/** Gespeicherte Links; ohne Eintrag die Vorgabe. */
export function legalFromStored(value: unknown): LegalLinks {
  const v = (value ?? {}) as Partial<LegalLinks>;
  return {
    impressumUrl: typeof v.impressumUrl === 'string' ? v.impressumUrl.trim() : '',
    privacyUrl: typeof v.privacyUrl === 'string' ? v.privacyUrl.trim() : '',
  };
}

export async function readLegal(ctx: TenantContext): Promise<LegalLinks> {
  return withTenantContext(ctx, (tx) => readLegalTx(tx, ctx.tenantId));
}

/** Verwendet eine bereits geöffnete Tenant-Transaktion (kein zweiter Pool-Slot). */
export async function readLegalTx(tx: TenantSettingReader, tenantId: string): Promise<LegalLinks> {
  const value = await readTenantSettingValue(tx, tenantId, KEY);
  return legalFromStored(value);
}

/** AUDIT-HASH-CHAIN-001: use the caller transaction to commit setting and audit together. */
export async function writeLegalTx(
  tx: TxClient,
  ctx: TenantContext,
  links: LegalLinks,
): Promise<void> {
  const stored = legalFromStored(links);
  await writeTenantSettingValue(tx, {
    tenantId: ctx.tenantId,
    key: KEY,
    value: stored as object,
    updatedBy: ctx.actorId,
  });
}
