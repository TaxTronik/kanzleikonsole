// =============================================================================
// Setup-Checkliste — fasst zusammen, was für eine produktive Inbetriebnahme
// noch konfiguriert werden muss. Anzeige im Admin-Banner, auf der
// Integrationen-Seite und (kompakt, nur Admins) auf dem Dashboard.
//
// Die reine Entscheidungsfunktion liegt importfrei in checklist.ts
// (Wahrheitstabellen-Test); hier wird nur der IST-Zustand geladen. Alle
// Punkte erledigen sich durch echte Konfiguration von selbst. Ein Admin kann
// die Einführung zusätzlich bewusst ausblenden; dieser Zustand verändert
// niemals die fachlichen Done-Bits der Checkliste.
// =============================================================================

import { withTenantContext } from '@taxtronik/db';
import type { TenantContext, TxClient } from '@taxtronik/db';
import { loadTenantSettings, readTenantSettingValue } from '@taxtronik/db/tenant-settings';
import { TAX_REGION_SETTING_KEY } from '@taxtronik/tax';
import { readSellerInfoTx, SETTING_KEY_SELLER } from '@/server/settings/tenant-settings';
import { readBrandingTx } from '@/server/settings/branding';
import { SETTING_KEY_MODULES } from '@/server/settings/layout-settings';
import { readTaxRegionSettingTx } from '@/server/settings/tax-region';
import { getSmtpStatusTx, SMTP_SETTING_KEY } from '@/server/settings/smtp';
import { readLegalTx, SETTING_KEY_LEGAL } from '@/server/settings/legal';
import {
  isPrivacyConfigComplete,
  PRIVACY_NOTICE_SETTING_KEY,
  readPrivacyConfigTx,
} from '@/server/privacy/notice';
import { buildSetupItems, isSellerSetupComplete, type SetupItem } from './checklist';
import { SETUP_DISMISSED_SETTING_KEY } from './constants';

export type { SetupItem } from './checklist';

export interface SetupStatus {
  items: SetupItem[];
  doneCount: number;
  totalCount: number;
  allDone: boolean;
  dismissed: boolean;
}

async function readDismissedTx(tx: TxClient, tenantId: string): Promise<boolean> {
  const value = await readTenantSettingValue(tx, tenantId, SETUP_DISMISSED_SETTING_KEY);
  return (value as { dismissed?: unknown } | null | undefined)?.dismissed === true;
}

/**
 * Für die Administration: vollständig auch bei ausgeblendeter Checkliste. Nur
 * offene Punkte bieten dort an, sie wieder einzublenden.
 */
export async function getSetupStatus(ctx: TenantContext): Promise<SetupStatus> {
  // P-06: EINE Transaktion statt sieben paralleler (je eigene Pool-Verbindung).
  return withTenantContext(ctx, async (tx) =>
    loadSetupStatusTx(tx, ctx.tenantId, await readDismissedTx(tx, ctx.tenantId)),
  );
}

/**
 * Für das Dashboard: null, wenn die Checkliste ausgeblendet ist. Dann genügt
 * eine Abfrage statt des ganzen Einrichtungsstands bei jedem Aufruf.
 */
export async function getVisibleSetupStatus(ctx: TenantContext): Promise<SetupStatus | null> {
  return withTenantContext(ctx, async (tx) =>
    (await readDismissedTx(tx, ctx.tenantId)) ? null : loadSetupStatusTx(tx, ctx.tenantId, false),
  );
}

async function loadSetupStatusTx(
  tx: TxClient,
  tenantId: string,
  dismissed: boolean,
): Promise<SetupStatus> {
  const settings = await loadTenantSettings(tx, tenantId, [
    SETTING_KEY_SELLER,
    TAX_REGION_SETTING_KEY,
    SMTP_SETTING_KEY,
    PRIVACY_NOTICE_SETTING_KEY,
    SETTING_KEY_LEGAL,
    SETTING_KEY_MODULES,
  ]);
  const seller = await readSellerInfoTx(tx, tenantId, settings);
  // Branding kommt aus dem kurzen Prozess-Cache (layout-settings.ts), sonst aus
  // derselben Transaktion.
  const branding = await readBrandingTx(tx, tenantId);
  const region = (await readTaxRegionSettingTx(settings, tenantId)).region;
  const smtp = await getSmtpStatusTx(settings, tenantId);
  const privacyConfig = await readPrivacyConfigTx(settings, tenantId);
  const legal = await readLegalTx(settings, tenantId);
  // Die Checkliste fragt nur, ob es einen gibt; einer genügt.
  const contactCount = await tx.clientContact.count({ where: { active: true }, take: 1 });
  const activeClientCount = await tx.client.count({ where: { allowActive: true }, take: 1 });
  // readModules liefert Defaults, wenn nie gespeichert wurde — für die
  // Checkliste zählt die BEWUSSTE Entscheidung, also die Setting-Zeile.
  const modules = await readTenantSettingValue(settings, tenantId, SETTING_KEY_MODULES);

  const items = buildSetupItems({
    brandingComplete: Boolean(branding.displayName) && Boolean(branding.logoDataUrl),
    regionSet: region !== null,
    // E-Mail + Telefon: Pflicht der XRechnung (BG-6); USt-ID ODER Steuernummer
    // bei Standardsatz (BR-S-02) — identisch zum Laufzeit-Check
    // (seller_incomplete, fail-closed), damit die Checkliste nicht „erledigt"
    // meldet, während die E-Rechnungs-Erzeugung noch verweigert.
    sellerComplete: isSellerSetupComplete(seller),
    smtpConfigured: smtp.configured,
    modulesConfigured: modules !== undefined,
    privacyComplete: isPrivacyConfigComplete(privacyConfig) && legal.privacyUrl !== '',
    activeClientCount,
    contactCount,
  });

  const doneCount = items.filter((i) => i.done).length;
  return {
    items,
    doneCount,
    totalCount: items.length,
    allDone: doneCount === items.length,
    dismissed,
  };
}
