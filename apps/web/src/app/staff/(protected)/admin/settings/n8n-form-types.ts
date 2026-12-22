export interface N8nBrowserConfig {
  connectionId: string | null;
  name: string;
  kind: 'BUNDLED' | 'SELF_HOSTED' | 'CLOUD';
  routingMode: 'DISABLED' | 'LEGACY' | 'EXPLICIT';
  enabled: boolean;
  uiBaseUrl: string;
  callbackBaseUrl: string;
  webhookBaseUrl: string;
  apiBaseUrl: string;
  /** Gespeichert, auch wenn gerade nicht entschlüsselbar. */
  hasSigningSecret: boolean;
  signingSecretUnreadable?: boolean;
  hasApiKey: boolean;
  apiKeyUnreadable?: boolean;
  callbackKeyId: string;
  callbackConfigured: boolean;
  callbackScopes: string[];
  healthCheckedAt: string | null;
  healthOk: boolean | null;
  healthError: string | null;
  source: 'CONNECTION' | 'LEGACY_SETTING' | 'ENV';
  /** Stand der Angaben im Verbindungsformular; das Speichern weist einen älteren ab. */
  revision: string;
}

export interface BundledWorkflowSummary {
  templateId: string;
  version: number;
  name: string;
  description: string;
  events: string[];
  callbackScopes: string[];
  credentials: Array<{ name: string; n8nType: string; source: string }>;
  prerequisites: string[];
}

export interface SetupStep {
  label: string;
  done: boolean;
}

/** Formularmodell des Routen-Editors (Speichern über saveN8nEndpointAction). */
export interface RouteDraft {
  id: string;
  name: string;
  productionUrl: string;
  testUrl: string;
  workflowId: string;
  workflowName: string;
  workflowNodeId: string;
  source: 'MANAGED' | 'DISCOVERED' | 'CUSTOM';
  enabled: boolean;
  testMode: boolean;
  events: string[];
  /** Stand der geladenen Route; leer bei einer neuen. */
  expectedRevision: string;
}
