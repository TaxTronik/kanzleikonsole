// =============================================================================
// Tenant-spezifischer Katalog freiwilliger Einwilligungen.
//
// Definitionen liegen migrationsfrei in tenant_setting. Alle vom Browser
// eingehenden Auswahlen werden hier erneut gegen den aktuellen Tenant-Katalog
// aufgeloest. Labels und Dienstleister-Snapshots stammen dadurch niemals aus
// ungeprueften Client-Daten.
// =============================================================================

import type { TxClient } from '@taxtronik/db';
import { readTenantSettingValue } from '@taxtronik/db/tenant-settings';
import { ActionError } from '@/server/actions/action-error';
import {
  ConsentSelectionsSchema,
  defaultConsentOptionsCatalog,
  isBuiltinConsentOptionId,
  normalizeConsentOptionsCatalog,
  selectedBuiltinConsentOptionIds,
  type ConsentOptionDefinition,
  type ConsentOptionSelectionSnapshot,
  type ConsentOptionsCatalog,
  type ConsentSelections,
  type ConsentServiceProviderSnapshot,
  type ResolvedConsentOption,
} from './consent';
import {
  CONSENT_DISPLAY_CHANGED_MESSAGE,
  consentDisplayRevision,
  visibleConsentOptions,
  type ConsentDisplayNotice,
} from './consent-display';

export const CONSENT_OPTIONS_SETTING_KEY = 'privacy.consent_options';

// Fachfehler mit UI-tauglicher Meldung (F-03): toActionError reicht sie durch.
export class RequiredConsentOptionsError extends ActionError {
  readonly labels: string[];

  constructor(labels: string[]) {
    super(`Bitte bestätigen Sie die folgenden Pflichtoptionen: ${labels.join(', ')}.`);
    this.name = 'RequiredConsentOptionsError';
    this.labels = labels;
  }
}

export class ConsentDisplayChangedError extends ActionError {
  constructor() {
    super(CONSENT_DISPLAY_CHANGED_MESSAGE);
    this.name = 'ConsentDisplayChangedError';
  }
}

/** Gespeicherter Katalog nicht lesbar — Erfassung stoppt fail-closed (UI-taugliche Meldung). */
export class ConsentCatalogInvalidError extends ActionError {
  constructor() {
    super(
      'Der Einwilligungskatalog der Kanzlei ist ungültig. Bitte durch ADMIN/PARTNER prüfen lassen.',
    );
    this.name = 'ConsentCatalogInvalidError';
  }
}

export interface ConsentResolutionPolicy {
  /** Durchsetzung der Kanzlei-Abschlussvorgaben für das öffentliche Onboarding. */
  enforceRequired?: boolean;
  /** Nur im Portal: bindet die Auswahl an exakt die zuvor gerenderte Anzeige. */
  expectedDisplay?: {
    revision: string;
    notice: ConsentDisplayNotice;
  };
}

export async function readConsentOptionsCatalogTx(
  tx: TxClient,
  tenantId: string,
): Promise<ConsentOptionsCatalog> {
  return toConsentOptionsCatalog(
    await readTenantSettingValue(tx, tenantId, CONSENT_OPTIONS_SETTING_KEY),
  );
}

/** Katalog aus dem gespeicherten Wert; ohne einen gilt der Standard. */
function toConsentOptionsCatalog(value: unknown): ConsentOptionsCatalog {
  if (value === undefined) return defaultConsentOptionsCatalog();
  try {
    return normalizeConsentOptionsCatalog(value);
  } catch {
    // Ein korrupter Katalog darf nicht stillschweigend Defaults reaktivieren
    // (z. B. ein bewusst deaktiviertes Fax). Der Erfassungsflow stoppt daher.
    throw new ConsentCatalogInvalidError();
  }
}

function toProviderSnapshot(provider: {
  id: string;
  name: string;
  category: string;
  hasDataAccess: boolean;
  contractFromDate: Date | null;
  contractToDate: Date | null;
}): ConsentServiceProviderSnapshot {
  return {
    id: provider.id,
    name: provider.name,
    category: provider.category,
    hasDataAccess: provider.hasDataAccess,
    contractFromDate: provider.contractFromDate?.toISOString().slice(0, 10) ?? null,
    contractToDate: provider.contractToDate?.toISOString().slice(0, 10) ?? null,
  };
}

async function providersByIdTx(
  tx: TxClient,
  tenantId: string,
  options: readonly ConsentOptionDefinition[],
): Promise<Map<string, ConsentServiceProviderSnapshot>> {
  const ids = [
    ...new Set(
      options.map((option) => option.serviceProviderId).filter((id): id is string => id !== null),
    ),
  ];
  if (ids.length === 0) return new Map();
  const providers = await tx.serviceProvider.findMany({
    where: { tenantId, id: { in: ids } },
    select: {
      id: true,
      name: true,
      category: true,
      hasDataAccess: true,
      contractFromDate: true,
      contractToDate: true,
    },
  });
  return new Map(providers.map((provider) => [provider.id, toProviderSnapshot(provider)]));
}

export async function readResolvedConsentOptionsTx(
  tx: TxClient,
  tenantId: string,
): Promise<ResolvedConsentOption[]> {
  const catalog = await readConsentOptionsCatalogTx(tx, tenantId);
  return withProviders(catalog, await providersByIdTx(tx, tenantId, catalog.options));
}

/** Löst einen bereits gelesenen Katalog mit seinen Dienstleistern auf. */
export function resolveConsentOptions(
  catalogValue: unknown,
  providers: readonly ConsentServiceProviderSnapshot[],
): ResolvedConsentOption[] {
  return withProviders(
    toConsentOptionsCatalog(catalogValue),
    new Map(providers.map((provider) => [provider.id, provider])),
  );
}

function withProviders(
  catalog: ConsentOptionsCatalog,
  providers: ReadonlyMap<string, ConsentServiceProviderSnapshot>,
): ResolvedConsentOption[] {
  return catalog.options.map((option) => {
    const serviceProvider = option.serviceProviderId
      ? (providers.get(option.serviceProviderId) ?? null)
      : null;
    return {
      ...option,
      serviceProvider,
      providerMissing: option.serviceProviderId !== null && serviceProvider === null,
    };
  });
}

/** Prueft alle im Katalog hinterlegten Provider-IDs gegen denselben Tenant. */
export async function assertConsentCatalogProviderLinksTx(
  tx: TxClient,
  tenantId: string,
  catalog: ConsentOptionsCatalog,
): Promise<void> {
  const providers = await providersByIdTx(tx, tenantId, catalog.options);
  const missing = catalog.options.find(
    (option) => option.serviceProviderId !== null && !providers.has(option.serviceProviderId),
  );
  if (missing) {
    throw new ActionError(
      `Dienstleister der Einwilligungsoption „${missing.label}“ ist nicht verfügbar.`,
    );
  }
}

function selectedOptionIds(input: ConsentSelections): string[] {
  const ids = new Set<string>(selectedBuiltinConsentOptionIds(input));
  for (const selection of input.optionSelections) {
    if (!isBuiltinConsentOptionId(selection.optionId)) ids.add(selection.optionId);
  }
  return [...ids];
}

/**
 * Canonicalisiert eine Staff-/Public-Auswahl. Fremde, unbekannte oder inaktive
 * IDs sowie verschwundene Provider blockieren den Snapshot fail-closed.
 */
export async function resolveConsentSelectionsTx(
  tx: TxClient,
  tenantId: string,
  value: unknown,
  policy: ConsentResolutionPolicy = {},
): Promise<ConsentSelections> {
  return resolveConsentSelections(await readResolvedConsentOptionsTx(tx, tenantId), value, policy);
}

/** Dieselbe Prüfung gegen einen bereits aufgelösten Katalog. */
export function resolveConsentSelections(
  options: readonly ResolvedConsentOption[],
  value: unknown,
  policy: ConsentResolutionPolicy = {},
): ConsentSelections {
  const input = ConsentSelectionsSchema.parse(value);
  // Ein ausgeblendeter, inkonsistenter aktiver Eintrag darf weder seine
  // Abschlussvorgabe verlieren noch einen unvollständigen Katalog bestätigen.
  const unavailable = options.find((option) => option.active && option.providerMissing);
  if (unavailable) {
    throw new ActionError(
      `Der Dienstleister der Einwilligungsoption „${unavailable.label}“ ist nicht mehr verfügbar.`,
    );
  }
  const visibleOptions = visibleConsentOptions(options);
  if (
    policy.expectedDisplay &&
    consentDisplayRevision(policy.expectedDisplay.notice, visibleOptions) !==
      policy.expectedDisplay.revision
  ) {
    throw new ConsentDisplayChangedError();
  }
  const byId = new Map(options.map((option) => [option.id, option]));
  const canonicalSelections: ConsentOptionSelectionSnapshot[] = [];
  const selectedIds = new Set(selectedOptionIds(input));

  if (policy.enforceRequired) {
    const missing = visibleOptions.filter(
      (option) => option.active && option.required && !selectedIds.has(option.id),
    );
    if (missing.length > 0) {
      throw new RequiredConsentOptionsError(missing.map((option) => option.label));
    }
  }

  for (const optionId of selectedIds) {
    const option = byId.get(optionId);
    if (!option) {
      throw new ActionError('Eine ausgewählte Einwilligungsoption gehört nicht zu dieser Kanzlei.');
    }
    if (!option.active) {
      throw new ActionError(`Die Einwilligungsoption „${option.label}“ ist nicht mehr aktiv.`);
    }
    canonicalSelections.push({
      optionId: option.id,
      labelSnapshot: option.label,
      descriptionSnapshot: option.description,
      section: option.section,
      requiredSnapshot: option.required,
      recommendedSnapshot: option.recommended,
      serviceProviderSnapshot: option.serviceProvider,
    });
  }

  return {
    ...input,
    optionSelections: canonicalSelections,
  };
}
