// n8n-Admin-Actions: Routen speichern den angeforderten Aktivierungszustand,
// der Vorlagen-Import bricht an optionalen Werten nicht ab (statt
// Quelltextprüfung von n8n-actions.ts).

import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => {
  const tx = {
    $executeRaw: vi.fn(),
    n8nConnection: { findUnique: vi.fn(), update: vi.fn() },
    n8nWebhookEndpoint: { findFirst: vi.fn(), create: vi.fn(), updateMany: vi.fn() },
    n8nEventSubscription: { deleteMany: vi.fn(), createMany: vi.fn() },
  };
  return {
    tx,
    staffActionGuard: vi.fn(),
    evidenceRecord: vi.fn(),
    readN8nConfig: vi.fn(),
    prepareCallback: vi.fn(),
    listWorkflows: vi.fn(),
    createWorkflow: vi.fn(),
    materialize: vi.fn(),
    bindCredential: vi.fn(),
    needsSigning: vi.fn(),
    bindSigning: vi.fn(),
    ensureSigning: vi.fn(),
  };
});

vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('@taxtronik/config', () => ({
  env: { N8N_HMAC_SECRET: '', N8N_WEBHOOK_BASE_URL: '', SMTP_FROM: '' },
  n8nDeliveryMode: 'production',
}));
vi.mock('@taxtronik/db', () => ({
  withTenantContext: (_ctx: unknown, fn: (tx: typeof h.tx) => unknown) => fn(h.tx),
}));
vi.mock('@taxtronik/db/tenant-settings', () => ({ deleteTenantSettingValue: vi.fn() }));
vi.mock('@/server/actions/staff-action', async () => ({
  staffActionGuard: h.staffActionGuard,
  // K-02: echter mehrphasiger Ablauf über dem Gate-Mock.
  staffAction: (
    await vi.importActual<typeof import('@/server/actions/action-runner')>(
      '@/server/actions/action-runner',
    )
  ).createActionRunner(h.staffActionGuard),
}));
vi.mock('@/server/container', () => ({ evidenceService: { record: h.evidenceRecord } }));
vi.mock('@/server/http/ssrf-guard', () => ({ assertN8nUrl: vi.fn(), safeFetchN8n: vi.fn() }));
vi.mock('@/server/n8n/bundled-workflows', () => ({
  BUNDLED_N8N_WORKFLOWS: [
    {
      templateId: 'taxtronik.gwg-expiry-check',
      version: 1,
      name: 'GwG-Ablauf',
      description: 'Erinnert an ablaufende GwG-Prüfungen.',
      events: ['gwg.expired'],
      callbackScopes: ['gwg:read'],
      credentials: [],
      prerequisites: [],
      workflow: { name: 'TaxTronik GwG-Ablauf' },
    },
  ],
  bindN8nHeaderCredential: h.bindCredential,
  bindN8nSigningCredential: h.bindSigning,
  bundledTemplateStatus: () => null,
  bundledWorkflowDescription: () => 'Beschreibung mit Vorlagenkennung',
  bundledWorkflowNeedsSigningCredential: h.needsSigning,
  DEFAULT_GWG_OFFICER_EMAIL: 'gwg-beauftragte@example.invalid',
  materializeBundledN8nWorkflow: h.materialize,
  unresolvedBundledN8nPlaceholders: () => [],
}));
vi.mock('@/server/n8n/client', () => ({
  N8nApiClient: vi.fn(function N8nApiClient() {
    return { listWorkflows: h.listWorkflows, createWorkflow: h.createWorkflow };
  }),
  N8nApiError: class N8nApiError extends Error {
    constructor(
      message: string,
      readonly status: number | null = null,
    ) {
      super(message);
    }
  },
}));
vi.mock('@/server/n8n/signing-credential', () => ({
  ensureN8nSigningCredential: h.ensureSigning,
}));
vi.mock('@/server/n8n/callback-import-setup', () => ({
  prepareN8nCallbackImport: h.prepareCallback,
}));
vi.mock('@/server/n8n/queue', () => ({ getN8nDeliverQueue: vi.fn() }));
vi.mock('@/server/settings/n8n', () => ({
  defaultN8nCallbackBase: () => 'http://app:3000',
  N8N_CALLBACK_SCOPES: [],
  readN8nConfig: h.readN8nConfig,
  resolveN8nConfig: vi.fn(),
  resolveN8nConfigTx: vi.fn(async () => CONFIG),
  writeN8nConfigTx: vi.fn(),
}));
vi.mock('@/server/settings/smtp', () => ({
  readSmtpConfig: vi.fn(async () => ({ from: 'kanzlei@example.test' })),
}));
vi.mock('@/server/n8n/callback-credentials', () => ({ rotateN8nCallbackCredential: vi.fn() }));

import { N8nApiError } from '@/server/n8n/client';
import { importWorkflowsAction, saveN8nEndpointAction } from '../n8n-actions';

const TENANT = '00000000-0000-4000-8000-000000000001';
const CONFIG = {
  connectionId: 'connection-1',
  kind: 'SELF_HOSTED',
  apiBaseUrl: 'https://n8n.example.com/api/v1',
  apiKey: 'api-key',
  callbackBaseUrl: 'https://app.example.com',
  callbackKeyId: 'key-1',
  callbackConfigured: false,
  callbackScopes: [],
  hmacSecret: 'outbound-secret',
};

beforeEach(() => {
  vi.clearAllMocks();
  h.staffActionGuard.mockResolvedValue({ ok: true, tenantId: TENANT, staffId: 'staff-1' });
  h.readN8nConfig.mockResolvedValue({ ...CONFIG });
  h.listWorkflows.mockResolvedValue([]);
  h.createWorkflow.mockResolvedValue({ id: 'wf-1' });
  h.materialize.mockImplementation((workflow: object, values: object) => ({ ...workflow, values }));
  h.bindCredential.mockImplementation((workflow: object, binding: unknown) => ({
    ...workflow,
    binding,
  }));
  h.needsSigning.mockReturnValue(false);
  h.bindSigning.mockImplementation((workflow: object, signing: unknown) =>
    signing ? { ...workflow, signing } : workflow,
  );
});

describe('importWorkflowsAction — geführter Import', () => {
  it('importiert die Vorlage trotz gescheiterter Rückkanal-Vorbereitung mit Hinweis', async () => {
    h.prepareCallback.mockRejectedValue(new Error('n8n nicht erreichbar'));

    const result = await importWorkflowsAction({
      templateIds: ['taxtronik.gwg-expiry-check'],
      gwgOfficerEmail: 'gwg@kanzlei.example',
    });

    expect(result.ok).toBe(true);
    expect(h.createWorkflow).toHaveBeenCalledTimes(1);
    expect(result.message).toContain('1 importiert');
    expect(result.message).toContain('Der Rückkanal konnte nicht automatisch vorbereitet werden.');
  });

  it('setzt ohne GwG-Empfänger den Platzhalter ein und weist darauf hin', async () => {
    h.prepareCallback.mockResolvedValue({ binding: null, configured: false });

    const result = await importWorkflowsAction({ templateIds: ['taxtronik.gwg-expiry-check'] });

    expect(result.ok).toBe(true);
    expect(h.materialize).toHaveBeenCalledWith(
      { name: 'TaxTronik GwG-Ablauf' },
      expect.objectContaining({
        gwgOfficerEmail: 'gwg-beauftragte@example.invalid',
        smtpFrom: 'kanzlei@example.test',
        callbackKeyId: 'key-1',
      }),
    );
    expect(result.message).toContain(
      'Die GwG-Vorlage enthält vorerst gwg-beauftragte@example.invalid.',
    );
  });

  it('bindet ein vorbereitetes Header-Credential an den importierten Workflow', async () => {
    const credential = {
      keyId: 'key-1',
      token: 'token',
      baseUrl: 'https://app.example.com',
      scopes: ['gwg:read'],
    };
    h.prepareCallback.mockResolvedValue({
      binding: { id: 'cred-1', name: 'TaxTronik Rückkanal' },
      configured: true,
      credential,
    });

    const result = await importWorkflowsAction({
      templateIds: ['taxtronik.gwg-expiry-check'],
      gwgOfficerEmail: 'gwg@kanzlei.example',
    });

    expect(h.prepareCallback).toHaveBeenCalledWith(
      { tenantId: TENANT, actorId: 'staff-1', actorType: 'STAFF' },
      expect.objectContaining({ connectionId: 'connection-1' }),
      expect.anything(),
      ['gwg:read'],
    );
    expect(h.createWorkflow).toHaveBeenCalledWith(
      expect.objectContaining({ binding: { id: 'cred-1', name: 'TaxTronik Rückkanal' } }),
    );
    expect(result).toMatchObject({ ok: true, callbackConfigured: true, credential });
  });
});

describe('importWorkflowsAction — Signatur-Credential und Vorlagenkennung', () => {
  beforeEach(() => {
    h.prepareCallback.mockResolvedValue({ binding: null, configured: true });
  });

  it('legt das Signatur-Credential an, bindet es und schreibt die Vorlagenkennung', async () => {
    h.needsSigning.mockReturnValue(true);
    const signing = {
      id: 'sig-1',
      name: 'TaxTronik Outbound-Signatur connection-1',
      type: 'crypto',
    };
    h.ensureSigning.mockResolvedValue({ binding: signing, outcome: 'created' });

    const result = await importWorkflowsAction({
      templateIds: ['taxtronik.gwg-expiry-check'],
      gwgOfficerEmail: 'gwg@kanzlei.example',
    });

    expect(result.ok).toBe(true);
    expect(h.ensureSigning).toHaveBeenCalledWith(
      expect.anything(),
      'connection-1',
      'outbound-secret',
    );
    expect(h.createWorkflow).toHaveBeenCalledTimes(1);
    expect(h.createWorkflow).toHaveBeenCalledWith(
      expect.objectContaining({ signing, description: 'Beschreibung mit Vorlagenkennung' }),
    );
    expect(h.evidenceRecord).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        action: 'tenant.settings.n8n.workflows_import',
        after: expect.objectContaining({ signingCredential: 'created', templateMarkerMissing: [] }),
      }),
    );
  });

  it('fragt ohne Crypto-Node kein Signatur-Credential an', async () => {
    await importWorkflowsAction({
      templateIds: ['taxtronik.gwg-expiry-check'],
      gwgOfficerEmail: 'gwg@kanzlei.example',
    });
    expect(h.ensureSigning).not.toHaveBeenCalled();
  });

  it('meldet ein nicht anlegbares Signatur-Credential und importiert trotzdem', async () => {
    h.needsSigning.mockReturnValue(true);
    h.ensureSigning.mockResolvedValue({
      binding: null,
      outcome: 'failed',
      warning: 'Das Signatur-Credential konnte nicht automatisch angelegt werden.',
    });

    const result = await importWorkflowsAction({
      templateIds: ['taxtronik.gwg-expiry-check'],
      gwgOfficerEmail: 'gwg@kanzlei.example',
    });

    expect(result.ok).toBe(true);
    expect(h.createWorkflow).toHaveBeenCalledTimes(1);
    expect(result.message).toContain(
      'Das Signatur-Credential konnte nicht automatisch angelegt werden.',
    );
  });

  it('importiert bei einer n8n-Version ohne Beschreibungsfeld ohne Kennung und weist darauf hin', async () => {
    h.createWorkflow
      .mockRejectedValueOnce(
        new N8nApiError(
          'n8n POST /workflows → 400: request/body must NOT have additional properties (description)',
          400,
        ),
      )
      .mockResolvedValueOnce({ id: 'wf-1' });

    const result = await importWorkflowsAction({
      templateIds: ['taxtronik.gwg-expiry-check'],
      gwgOfficerEmail: 'gwg@kanzlei.example',
    });

    expect(result.ok).toBe(true);
    expect(h.createWorkflow).toHaveBeenCalledTimes(2);
    expect(h.createWorkflow.mock.calls[0]?.[0]).toHaveProperty('description');
    expect(h.createWorkflow.mock.calls[1]?.[0]).not.toHaveProperty('description');
    expect(result.message).toContain('nimmt keine Workflow-Beschreibung an');
  });

  it('wiederholt andere Fehler der n8n-API nicht ohne Beschreibung', async () => {
    h.createWorkflow.mockRejectedValueOnce(new N8nApiError('n8n POST /workflows → 401: nein', 401));

    const result = await importWorkflowsAction({
      templateIds: ['taxtronik.gwg-expiry-check'],
      gwgOfficerEmail: 'gwg@kanzlei.example',
    });

    expect(result.ok).toBe(false);
    expect(h.createWorkflow).toHaveBeenCalledTimes(1);
  });
});

describe('saveN8nEndpointAction — Aktivierung', () => {
  function endpointForm(enabled: boolean): FormData {
    const form = new FormData();
    form.set('name', 'Mandant angelegt');
    form.set('productionUrl', 'https://n8n.example.com/webhook/client-created');
    // Fach-Events verlangen eine getrennte Test-URL (nur taxtronik.ping nicht).
    form.set('testUrl', 'https://n8n.example.com/webhook-test/client-created');
    form.append('events', 'client.created');
    if (enabled) form.set('enabled', 'on');
    return form;
  }

  beforeEach(() => {
    h.tx.n8nConnection.findUnique.mockResolvedValue({
      id: 'connection-1',
      enabled: false,
      routingMode: 'DISABLED',
    });
    h.tx.n8nWebhookEndpoint.create.mockResolvedValue({ id: 'endpoint-1' });
  });

  it('speichert eine aktivierte Route aktiv und gibt die Integration explizit frei', async () => {
    const result = await saveN8nEndpointAction(null, endpointForm(true));

    expect(result).toEqual({
      ok: true,
      connectionActivated: true,
      connectionRevision: { from: expect.any(String), to: expect.any(String) },
      message: 'Workflow-Route gespeichert; n8n ist jetzt für explizite Routen aktiviert.',
    });
    expect(h.tx.n8nWebhookEndpoint.create).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ enabled: true }) }),
    );
    expect(h.tx.n8nConnection.update).toHaveBeenCalledWith({
      where: { id: 'connection-1' },
      data: { enabled: true, routingMode: 'EXPLICIT' },
    });
  });

  it('speichert eine nicht aktivierte Route inaktiv, ohne die Integration freizugeben', async () => {
    const result = await saveN8nEndpointAction(null, endpointForm(false));

    expect(result).toEqual({
      ok: true,
      connectionActivated: false,
      message: 'Workflow-Route gespeichert.',
    });
    expect(h.tx.n8nWebhookEndpoint.create).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ enabled: false }) }),
    );
    expect(h.tx.n8nConnection.update).not.toHaveBeenCalled();
  });
});
