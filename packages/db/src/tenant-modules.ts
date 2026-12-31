import { readTenantSettingValue } from './tenant-settings';

export const BOOLEAN_MODULE_KEYS = [
  'bwa',
  'knowledge',
  'timeTracking',
  'phoneNotes',
  'taxNotices',
  'workflows',
  'forms',
  'reminders',
  'binders',
  'handovers',
  'appointments',
  'rssReader',
  'inboundMail',
  'risk',
  'signalEngine',
  'knowledgeContext',
  'yearEndCampaigns',
  'noticeDecisions',
  'smartMailbox',
  'payrollIntake',
  'expenseAssistance',
  'clientProcedures',
  'feedbackSurveys',
  'mandateStructure',
  'workflowDependencies',
  'mandateOffboarding',
  'vdbPreparation',
  'sanctionsScreening',
  'feeCalculator',
  // TCMS Stufe 2: Tax-CMS; wirkt nur zusammen mit TCMS_DEPLOYMENT != disabled.
  'tcms',
  // F5 (ADR 0016): Finanzbuchführung fibu; wirkt nur zusammen mit
  // FIBU_DEPLOYMENT != disabled (istDienstAktiv in @taxtronik/http-utils/dienst-client).
  'fibu',
] as const;

export type BooleanTenantModuleKey = (typeof BOOLEAN_MODULE_KEYS)[number];
export type BooleanTenantModules = Record<BooleanTenantModuleKey, boolean>;

export const DEFAULT_BOOLEAN_TENANT_MODULES: BooleanTenantModules = {
  bwa: true,
  knowledge: true,
  timeTracking: true,
  phoneNotes: true,
  taxNotices: true,
  workflows: true,
  forms: true,
  reminders: true,
  binders: true,
  handovers: true,
  appointments: true,
  rssReader: true,
  inboundMail: false,
  risk: false,
  signalEngine: false,
  knowledgeContext: false,
  yearEndCampaigns: false,
  noticeDecisions: false,
  smartMailbox: false,
  payrollIntake: false,
  expenseAssistance: false,
  clientProcedures: false,
  feedbackSurveys: false,
  mandateStructure: false,
  workflowDependencies: false,
  mandateOffboarding: false,
  vdbPreparation: false,
  sanctionsScreening: false,
  feeCalculator: false,
  tcms: false,
  fibu: false,
};

export function parseBooleanTenantModules(value: unknown): BooleanTenantModules {
  const record =
    value && typeof value === 'object' && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : {};
  const modules = { ...DEFAULT_BOOLEAN_TENANT_MODULES };
  for (const key of BOOLEAN_MODULE_KEYS) {
    if (typeof record[key] === 'boolean') modules[key] = record[key];
  }
  return modules;
}

export interface TenantModuleSettingReader {
  tenantSetting: {
    findUnique(args: {
      where: { tenantId_key: { tenantId: string; key: string } };
      select: { value: true };
    }): Promise<{ value: unknown } | null>;
  };
}

/**
 * Module, die kein Schalter, sondern ein Betriebsmodus steuert. Abgeschaltet
 * sind sie nur mit dem Modus `OFF`; ohne Eintrag gilt die Vorgabe der Web-App
 * (apps/web/src/server/settings/modules.ts), die beide einschaltet.
 */
const MODE_MODULE_SETTING = { poa: 'poaMode', invoices: 'invoiceMode' } as const;

export type ModeTenantModuleKey = keyof typeof MODE_MODULE_SETTING;

/** Ist ein über seinen Modus geschaltetes Modul der Kanzlei eingeschaltet? */
export async function isModeTenantModuleEnabled(
  db: TenantModuleSettingReader,
  tenantId: string,
  module: ModeTenantModuleKey,
): Promise<boolean> {
  const value = await readTenantSettingValue(db, tenantId, 'modules');
  if (!value || typeof value !== 'object' || Array.isArray(value)) return true;
  return (value as Record<string, unknown>)[MODE_MODULE_SETTING[module]] !== 'OFF';
}

/** Gemeinsamer Read-Pfad für Web und Worker (tenant_setting.modules). */
export async function readBooleanTenantModules(
  db: TenantModuleSettingReader,
  tenantId: string,
): Promise<BooleanTenantModules> {
  const value = await readTenantSettingValue(db, tenantId, 'modules');
  return parseBooleanTenantModules(value);
}
