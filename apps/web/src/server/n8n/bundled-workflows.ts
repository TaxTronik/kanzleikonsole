// Statische Imports sind beabsichtigt: Nexts Standalone-Image enthält keine
// frei gelesenen Repo-Dateien aus infra/. Durch resolveJsonModule werden die
// Vorlagen Teil des Server-Bundles und funktionieren auch im Docker-Release.
import connectionTest from '../../../../../infra/n8n/workflows/00-connection-test.json';
import requestReminder from '../../../../../infra/n8n/workflows/01-request-reminder.json';
import gwgExpiryCheck from '../../../../../infra/n8n/workflows/02-gwg-expiry-check.json';
import requestOpened from '../../../../../infra/n8n/workflows/03-request-opened.json';
import riskResearch from '../../../../../infra/n8n/workflows/04-risk-research.json';
import type { N8nCredentialBinding } from './client';

/**
 * Strukturierte Credential-Anforderung einer Vorlage. Wird im ACP pro
 * Template-Karte angezeigt, damit klar ist, WELCHES der ähnlich benannten
 * Secrets (Outbound-HMAC ≠ Rückkanal-Token ≠ API-Key ≠ N8N_ENCRYPTION_KEY)
 * wohin gehört und woher der Wert kommt.
 */
export interface BundledN8nCredential {
  /** Sprechender Name inkl. Richtung, z. B. "Outbound-Signatur (TaxTronik → n8n)". */
  name: string;
  /** Credential-Typ, der in n8n anzulegen ist. */
  n8nType: string;
  /** Wo der Admin den Wert herbekommt. */
  source: string;
}

export interface BundledN8nWorkflow {
  templateId: string;
  version: number;
  name: string;
  description: string;
  events: string[];
  callbackScopes: string[];
  /** In n8n manuell anzulegende/zuzuordnende Credentials. */
  credentials: BundledN8nCredential[];
  /** Verbleibende manuelle Schritte nach dem Import. */
  prerequisites: string[];
  workflow: Record<string, unknown>;
}

const HMAC_CREDENTIAL: BundledN8nCredential = {
  name: 'Outbound-Signatur (TaxTronik → n8n)',
  n8nType: 'Crypto-Credential (HMAC-SHA256)',
  source:
    'Legt TaxTronik beim Import an und ordnet es den Crypto-Nodes zu (API-Key mit credential:list, credential:create und credential:update). Sonst manuell: ACP Abschnitt 1, Feld „Outbound-Signatur-Secret“ — beim Generieren/Eingeben direkt kopieren, wird danach nicht erneut angezeigt.',
};

const CALLBACK_CREDENTIAL: BundledN8nCredential = {
  name: 'Rückkanal-Token (n8n → TaxTronik)',
  n8nType: 'Header-Auth-Credential (Authorization: Bearer …)',
  source:
    'ACP Abschnitt 2 „Callback-Token erzeugen“ — vollständiger Wert „Bearer <Key-ID>.<Callback-Token>“; die Key-ID allein ist kein Credential.',
};

const SMTP_CREDENTIAL: BundledN8nCredential = {
  name: 'Mailversand',
  n8nType: 'SMTP-Credential',
  source: 'Eigener Mailserver (kann identisch zu den TaxTronik-SMTP-Daten sein).',
};

export interface BundledN8nWorkflowValues {
  taxtronikApiUrl: string;
  callbackKeyId: string;
  smtpFrom: string;
  gwgOfficerEmail: string;
}

export const BUNDLED_N8N_PLACEHOLDERS = {
  taxtronikApiUrl: '__TAXTRONIK_API_URL__',
  callbackKeyId: '__TAXTRONIK_CALLBACK_KEY_ID__',
  smtpFrom: '__SMTP_FROM__',
  gwgOfficerEmail: '__GWG_OFFICER_EMAIL__',
} as const;

export const DEFAULT_GWG_OFFICER_EMAIL = 'gwg-verantwortlich-vor-aktivierung@example.invalid';

function workflow(value: unknown): Record<string, unknown> {
  return value as Record<string, unknown>;
}

export const BUNDLED_N8N_WORKFLOWS: readonly BundledN8nWorkflow[] = [
  {
    templateId: 'taxtronik.connection-test',
    version: 1,
    name: '00 — TaxTronik Verbindungstest',
    description: 'Nebenwirkungsfreier Webhook für Einrichtung und Zustelltest.',
    events: ['taxtronik.ping'],
    callbackScopes: [],
    credentials: [HMAC_CREDENTIAL],
    prerequisites: ['Workflow prüfen und veröffentlichen'],
    workflow: workflow(connectionTest),
  },
  {
    templateId: 'taxtronik.request-reminder',
    version: 1,
    name: '01 — Request Reminder (täglich)',
    description: 'Ruft fällige Mandantenanfragen ab und stößt eine Erinnerung an.',
    events: [],
    callbackScopes: ['requests:read'],
    credentials: [CALLBACK_CREDENTIAL, SMTP_CREDENTIAL],
    prerequisites: ['Workflow prüfen und veröffentlichen'],
    workflow: workflow(requestReminder),
  },
  {
    templateId: 'taxtronik.gwg-expiry-check',
    version: 1,
    name: '02 — GwG-Ablauf-Warnung (täglich)',
    description: 'Prüft tenantgebunden ablaufende GwG-Identifizierungen.',
    events: [],
    callbackScopes: ['gwg:read'],
    credentials: [CALLBACK_CREDENTIAL, SMTP_CREDENTIAL],
    prerequisites: ['Workflow prüfen und veröffentlichen'],
    workflow: workflow(gwgExpiryCheck),
  },
  {
    templateId: 'taxtronik.request-opened',
    version: 1,
    name: '03 — Request Opened (Webhook von App)',
    description: 'Beispiel für einen signierten TaxTronik-Event-Webhook.',
    events: ['request.opened'],
    callbackScopes: [],
    credentials: [HMAC_CREDENTIAL],
    prerequisites: ['Workflow prüfen und veröffentlichen'],
    workflow: workflow(requestOpened),
  },
  {
    templateId: 'taxtronik.risk-research',
    version: 1,
    name: '04 — Risk-Research (VORLAGE — nicht produktiv)',
    description: 'Bewusst inaktive Vorlage für eine individuell geprüfte Research-Anbindung.',
    events: ['risk.research_requested'],
    callbackScopes: ['research:write'],
    credentials: [HMAC_CREDENTIAL, CALLBACK_CREDENTIAL],
    prerequisites: [
      'Research-Anbieter und Datenschutzprüfung ergänzen',
      'Erst nach fachlicher Prüfung veröffentlichen',
    ],
    workflow: workflow(riskResearch),
  },
] as const;

export function bundledN8nWorkflowSummaries() {
  return BUNDLED_N8N_WORKFLOWS.map(({ workflow: _workflow, ...entry }) => entry);
}

function replaceWorkflowValues(
  value: unknown,
  replacements: Readonly<Record<string, string>>,
): unknown {
  if (typeof value === 'string') {
    let result = value;
    for (const [placeholder, replacement] of Object.entries(replacements)) {
      result = result.replaceAll(placeholder, replacement);
    }
    return result;
  }
  if (Array.isArray(value)) {
    return value.map((entry) => replaceWorkflowValues(entry, replacements));
  }
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value).map(([key, entry]) => [
        key,
        replaceWorkflowValues(entry, replacements),
      ]),
    );
  }
  return value;
}

export function unresolvedBundledN8nPlaceholders(workflow: Record<string, unknown>): string[] {
  return [...new Set(JSON.stringify(workflow).match(/__[A-Z][A-Z0-9_]+__/g) ?? [])];
}

/** Materialisiert ausschließlich nicht-geheime Installationswerte. */
export function materializeBundledN8nWorkflow(
  workflowTemplate: Record<string, unknown>,
  values: BundledN8nWorkflowValues,
): Record<string, unknown> {
  return replaceWorkflowValues(workflowTemplate, {
    [BUNDLED_N8N_PLACEHOLDERS.taxtronikApiUrl]: values.taxtronikApiUrl,
    [BUNDLED_N8N_PLACEHOLDERS.callbackKeyId]: values.callbackKeyId,
    [BUNDLED_N8N_PLACEHOLDERS.smtpFrom]: values.smtpFrom,
    [BUNDLED_N8N_PLACEHOLDERS.gwgOfficerEmail]: values.gwgOfficerEmail,
  }) as Record<string, unknown>;
}

/**
 * Bindet das automatisch angelegte Header-Auth-Credential ausschließlich an
 * passende HTTP-Request-Nodes. Andere Credentials (SMTP, HMAC, Anbieter) sind
 * fachlich getrennt und bleiben bewusst unberührt.
 */
export function bindN8nHeaderCredential(
  workflow: Record<string, unknown>,
  credential: N8nCredentialBinding | null,
): Record<string, unknown> {
  if (!credential) return workflow;
  const rawNodes = workflow['nodes'];
  if (!Array.isArray(rawNodes)) return workflow;
  return {
    ...workflow,
    nodes: rawNodes.map((rawNode) => {
      if (!rawNode || typeof rawNode !== 'object' || Array.isArray(rawNode)) return rawNode;
      const node = rawNode as Record<string, unknown>;
      const parameters = node['parameters'];
      if (!parameters || typeof parameters !== 'object' || Array.isArray(parameters)) return node;
      const params = parameters as Record<string, unknown>;
      if (
        params['authentication'] !== 'genericCredentialType' ||
        params['genericAuthType'] !== 'httpHeaderAuth'
      ) {
        return node;
      }
      const existing =
        node['credentials'] && typeof node['credentials'] === 'object'
          ? (node['credentials'] as Record<string, unknown>)
          : {};
      return {
        ...node,
        credentials: {
          ...existing,
          httpHeaderAuth: { id: credential.id, name: credential.name },
        },
      };
    }),
  };
}

/**
 * Bindet das von TaxTronik verwaltete Signatur-Credential an die Crypto-Nodes,
 * die die Outbound-Signatur per HMAC nachrechnen. Andere Crypto-Aktionen und
 * bereits anders gebundene Nodes bleiben unberührt.
 */
export function bindN8nSigningCredential(
  workflow: Record<string, unknown>,
  credential: N8nCredentialBinding | null,
): Record<string, unknown> {
  if (!credential) return workflow;
  const rawNodes = workflow['nodes'];
  if (!Array.isArray(rawNodes)) return workflow;
  return {
    ...workflow,
    nodes: rawNodes.map((rawNode) => {
      if (!rawNode || typeof rawNode !== 'object' || Array.isArray(rawNode)) return rawNode;
      const node = rawNode as Record<string, unknown>;
      const parameters = node['parameters'];
      if (node['type'] !== 'n8n-nodes-base.crypto') return node;
      if (!parameters || typeof parameters !== 'object' || Array.isArray(parameters)) return node;
      if ((parameters as Record<string, unknown>)['action'] !== 'hmac') return node;
      const existing =
        node['credentials'] && typeof node['credentials'] === 'object'
          ? (node['credentials'] as Record<string, unknown>)
          : {};
      if (existing['crypto']) return node;
      return {
        ...node,
        credentials: { ...existing, crypto: { id: credential.id, name: credential.name } },
      };
    }),
  };
}

/** Enthält die Vorlage Crypto-Nodes, die das Signatur-Credential brauchen? */
export function bundledWorkflowNeedsSigningCredential(template: BundledN8nWorkflow): boolean {
  return template.credentials.some((credential) => credential === HMAC_CREDENTIAL);
}

// ---------------------------------------------------------------------------
// Vorlagenstand: TaxTronik schreibt beim Import eine Kennung in die
// n8n-Workflow-Beschreibung und erkennt daran später veraltete Importe.
// ---------------------------------------------------------------------------

const TEMPLATE_MARKER = /TaxTronik-Vorlage ([a-z0-9][a-z0-9.-]{0,80}) Version (\d{1,6})/;

/** Sichtbare Kennung in der n8n-Beschreibung, z. B. „TaxTronik-Vorlage taxtronik.connection-test Version 1“. */
export function bundledTemplateMarker(
  template: Pick<BundledN8nWorkflow, 'templateId' | 'version'>,
) {
  return `TaxTronik-Vorlage ${template.templateId} Version ${template.version}`;
}

/** Beschreibung eines importierten Workflows: Vorlagentext plus Kennung. */
export function bundledWorkflowDescription(template: BundledN8nWorkflow): string {
  return `${template.description}\n\n${bundledTemplateMarker(template)}. Von TaxTronik importiert; die Kennung zeigt den Vorlagenstand.`;
}

export function parseBundledTemplateMarker(
  description: unknown,
): { templateId: string; version: number } | null {
  if (typeof description !== 'string') return null;
  const match = TEMPLATE_MARKER.exec(description);
  const [, templateId, version] = match ?? [];
  return templateId && version ? { templateId, version: Number(version) } : null;
}

export type BundledTemplateState = 'current' | 'outdated' | 'unknown';

export interface BundledTemplateStatus {
  templateId: string;
  templateName: string;
  importedVersion: number | null;
  currentVersion: number;
  state: BundledTemplateState;
}

/**
 * Ordnet einen n8n-Workflow einer mitgelieferten Vorlage zu: zuerst über die
 * Kennung, sonst über den Vorlagennamen (Importe vor Einführung der Kennung
 * oder entfernte Kennung → Stand unbekannt). `null` = eigener Workflow.
 */
export function bundledTemplateStatus(workflow: {
  name: string;
  description?: string | null;
}): BundledTemplateStatus | null {
  const marker = parseBundledTemplateMarker(workflow.description);
  const template =
    (marker && BUNDLED_N8N_WORKFLOWS.find((entry) => entry.templateId === marker.templateId)) ||
    BUNDLED_N8N_WORKFLOWS.find(
      (entry) =>
        (typeof entry.workflow['name'] === 'string' ? entry.workflow['name'] : entry.name) ===
        workflow.name,
    );
  if (!template) return null;
  const importedVersion = marker?.templateId === template.templateId ? marker.version : null;
  return {
    templateId: template.templateId,
    templateName: template.name,
    importedVersion,
    currentVersion: template.version,
    state:
      importedVersion === null
        ? 'unknown'
        : importedVersion < template.version
          ? 'outdated'
          : 'current',
  };
}
