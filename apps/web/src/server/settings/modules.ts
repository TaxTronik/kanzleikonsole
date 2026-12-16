// =============================================================================
// Modul-Konfiguration pro Tenant
//
// Welche Bereiche der App eine Kanzlei nutzt — alles andere wird ausgeblendet.
// Liegt in `tenant_setting.modules` als JSON.
//
// Verwendung:
//   - Sidebar filtert Items basierend auf `enabled.*` (UI-Sichtbarkeit).
//   - Direkte Seiten werden zusätzlich im jeweiligen Surface-Layout über die
//     zentrale Pfadzuordnung gesperrt; Actions/API-Endpunkte verwenden diesen
//     Gate-Baustein bzw. die module-Option der zentralen Action-Guards.
//   - Rechnungen, POA, Risk und Signal-Engine behalten ihre strengeren
//     Spezial-Gates zusätzlich zu den tenantweiten Schaltern.
//   - PoaMode steuert das Vollmachten-Subsystem.
// =============================================================================

import type { TxClient } from '@taxtronik/db';
import { withTenantContext, type TenantContext } from '@taxtronik/db/tenant-context';
import type { BooleanTenantModules, BooleanTenantModuleKey } from '@taxtronik/db/tenant-modules';
import {
  DEFAULT_BOOLEAN_TENANT_MODULES,
  parseBooleanTenantModules,
} from '@taxtronik/db/tenant-modules';
import { readTenantSettingValue, writeTenantSettingValue } from '@taxtronik/db/tenant-settings';
import { readLayoutSettingsSource, SETTING_KEY_MODULES } from './layout-settings';
import { ActionError } from '@/server/actions/action-error';

export type PoaMode = 'OFF' | 'MARKDOWN_OTP' | 'PDF_TEMPLATE';
export type InvoiceMode = 'OFF' | 'IN_APP' | 'EXTERNAL';
export type ModeModuleKey = 'poa' | 'invoices';

export interface ModuleConfig extends BooleanTenantModules {
  // Kernfeatures (Default an)
  bwa: boolean; // BWA-Auswertungen
  knowledge: boolean; // Wissensdatenbank
  timeTracking: boolean; // Zeiterfassung
  phoneNotes: boolean; // Telefonzettel
  taxNotices: boolean; // Bescheide + Steuertermine (= Kanzleikalender)
  workflows: boolean; // Workflow-Vorlagen + Instanzen
  forms: boolean; // Formular-Builder
  reminders: boolean; // Wiedervorlagen (Block am Mandanten + Widget)
  binders: boolean; // Pendelordner (Kanzlei → Mandant)
  handovers: boolean; // Anlieferungen (Mandant → Kanzlei)
  appointments: boolean; // Kanzleikalender-Termine + Portal-Anfragen
  rssReader: boolean; // RSS-Reader-Widget
  inboundMail: boolean; // E-Mail-Antworten von Mandanten → Anforderungs-Antwort (via n8n)
  risk: boolean; // Subsumtions-Workspace / TCMS (braucht zusätzlich die Risk-Engine)
  signalEngine: boolean; // Signal-Engine-Integration (externe Signale; braucht zusätzlich signalEngineConfig)
  tcms: boolean; // Tax-CMS (braucht zusätzlich TCMS_DEPLOYMENT managed/external; Gate: server/tcms/dienst.ts)
  fibu: boolean; // Finanzbuchführung fibu (braucht zusätzlich FIBU_DEPLOYMENT managed/external; Gate: server/fibu/dienst.ts)

  // Bedienvorgabe für den Subsumtions-Editor. Die feste Formatierleiste bleibt
  // unabhängig davon sichtbar; diese Option steuert nur die zusätzliche Leiste
  // direkt an einer Textauswahl.
  subsumtionFloatingToolbarDefault: boolean;

  // Vollmachten-Modus
  poaMode: PoaMode;
  poaPdfTemplate: {
    subject: string;
    bodyMd: string; // Markdown
  } | null;

  // Rechnungs-Modus — analog zu poaMode:
  //   - OFF       → Modul komplett aus (z. B. Partnerschaft mit zentraler DATEV-Abrechnung)
  //   - IN_APP    → Vollständige App-Rechnungserstellung mit XRechnung/ZUGFeRD
  //   - EXTERNAL  → Nur PDF-Anhang an Mandant senden, Erstellung extern (DATEV)
  invoiceMode: InvoiceMode;
  invoicePdfTemplate: {
    subject: string;
    bodyMd: string;
  } | null;
}

export const DEFAULT_MODULES: ModuleConfig = {
  ...DEFAULT_BOOLEAN_TENANT_MODULES,
  subsumtionFloatingToolbarDefault: false,
  // Default: PDF_TEMPLATE (extern) — Vollmachten werden als PDF aus einer
  // externen Vorlage angebunden, nicht im Inline-Markdown-Editor verfasst.
  poaMode: 'PDF_TEMPLATE',
  poaPdfTemplate: null,
  // Default: EXTERNAL (PDF-Upload aus zentraler Rechnungssoftware) — der
  // typische Use Case in mittleren bis großen Kanzleien. In-App-Erstellung
  // gibt es weiterhin als IN_APP-Modus.
  invoiceMode: 'EXTERNAL',
  invoicePdfTemplate: null,
};

const KEY_MODULES = SETTING_KEY_MODULES;

/** Auswertung des gespeicherten Werts; ohne Eintrag gelten die Defaults. */
export function moduleConfigFromSetting(stored: unknown): ModuleConfig {
  if (stored === undefined) return { ...DEFAULT_MODULES };
  const value = stored as Partial<ModuleConfig>;
  return { ...DEFAULT_MODULES, ...value, ...parseBooleanTenantModules(value) };
}

// Layout UND Page laden readModules pro Request (Sidebar + Modul-Gate). Beide
// teilen die request-scoped Layout-Einstellungen (layout-settings.ts): eine
// Transaktion je Anfrage und Akteur, kein prozessweiter Cache (Freigaben müssen
// sofort wirken).
export async function readModules(ctx: TenantContext): Promise<ModuleConfig> {
  return moduleConfigFromSetting((await readLayoutSettingsSource(ctx)).modules);
}

/**
 * Modul-Konfiguration in einer bereits geöffneten Tenant-Transaktion. Innerhalb
 * einer Transaktion IMMER diese Variante nutzen: `readModules(ctx)` öffnete dort
 * eine zweite Transaktion und belegte eine zweite Pool-Verbindung.
 */
export async function readModulesTx(tx: TxClient, tenantId: string): Promise<ModuleConfig> {
  return moduleConfigFromSetting(await readTenantSettingValue(tx, tenantId, KEY_MODULES));
}

/** Spezialmodule werden nicht mit einem Boolean, sondern mit einem Betriebsmodus geschaltet. */
export function isModeModuleEnabled(cfg: ModuleConfig, module: ModeModuleKey): boolean {
  return module === 'poa' ? cfg.poaMode !== 'OFF' : cfg.invoiceMode !== 'OFF';
}

export async function writeModules(ctx: TenantContext, cfg: ModuleConfig): Promise<void> {
  await withTenantContext(ctx, (tx) => writeModulesTx(tx, ctx, cfg));
}

/** AUDIT-HASH-CHAIN-001: use the caller transaction to commit setting and audit together. */
export async function writeModulesTx(
  tx: TxClient,
  ctx: TenantContext,
  cfg: ModuleConfig,
): Promise<void> {
  await writeTenantSettingValue(tx, {
    tenantId: ctx.tenantId,
    key: KEY_MODULES,
    value: cfg as object,
    updatedBy: ctx.actorId,
  });
}

/**
 * Wirft, wenn das Modul deaktiviert ist. Server-Actions sollten am Anfang
 * `assertModuleEnabled(ctx, 'bwa')` aufrufen.
 */
export type BooleanModuleKey = BooleanTenantModuleKey;

// Fachfehler mit UI-tauglicher Meldung (F-03): toActionError reicht sie durch.
export class ModuleDisabledError extends ActionError {
  constructor(public readonly module: BooleanModuleKey) {
    super(`Modul ${module} ist deaktiviert.`);
    this.name = 'ModuleDisabledError';
  }
}

/** Generischer serverseitiger Modul-Gate (wirft bei deaktiviertem Modul). */
export async function assertModuleEnabled(
  ctx: TenantContext,
  module: BooleanModuleKey,
): Promise<void> {
  const cfg = await readModules(ctx);
  if (!cfg[module]) {
    throw new ModuleDisabledError(module);
  }
}

/** Modul-Gate innerhalb einer laufenden Tenant-Transaktion (gleiche Verbindung). */
export async function assertModuleEnabledTx(
  tx: TxClient,
  tenantId: string,
  module: BooleanModuleKey,
): Promise<void> {
  const cfg = await readModulesTx(tx, tenantId);
  if (!cfg[module]) {
    throw new ModuleDisabledError(module);
  }
}
