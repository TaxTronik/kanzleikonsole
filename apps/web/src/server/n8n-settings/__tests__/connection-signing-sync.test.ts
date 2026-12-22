import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => {
  const tx = { $executeRaw: vi.fn(), n8nWebhookEndpoint: { updateMany: vi.fn() } };
  return {
    tx,
    resolveConfig: vi.fn(),
    writeConfigTx: vi.fn(),
    evidenceRecord: vi.fn(),
    sync: vi.fn(),
    clientArgs: vi.fn(),
  };
});

vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('@taxtronik/config', () => ({
  env: { N8N_HMAC_SECRET: '', N8N_WEBHOOK_BASE_URL: '', SMTP_FROM: '' },
  n8nDeliveryMode: 'production',
}));
vi.mock('@taxtronik/db', () => ({
  withTenantContext: vi.fn(async (_ctx: unknown, fn: (tx: unknown) => unknown) => fn(h.tx)),
}));
vi.mock('@taxtronik/db/tenant-settings', () => ({ deleteTenantSettingValue: vi.fn() }));
vi.mock('@/server/container', () => ({ evidenceService: { record: h.evidenceRecord } }));
vi.mock('@/server/http/ssrf-guard', () => ({ assertN8nUrl: vi.fn(), safeFetchN8n: vi.fn() }));
vi.mock('@/server/n8n/deliveries', () => ({
  cancelPendingN8nDeliveries: vi.fn(async () => ({ deliveryCount: 0, outboxIds: [] })),
}));
vi.mock('@/server/n8n/callback-credentials', () => ({ rotateN8nCallbackCredential: vi.fn() }));
vi.mock('@/server/n8n/client', () => ({
  N8nApiClient: vi.fn(function N8nApiClient(baseUrl: string, apiKey: string) {
    h.clientArgs(baseUrl, apiKey);
    return {};
  }),
}));
vi.mock('@/server/n8n/signing-credential', () => ({ syncN8nSigningCredential: h.sync }));
vi.mock('@/server/settings/n8n', () => ({
  defaultN8nCallbackBase: () => 'http://app:3000',
  resolveN8nConfig: h.resolveConfig,
  resolveN8nConfigTx: h.resolveConfig,
  writeN8nConfigTx: h.writeConfigTx,
}));

import type { N8nConfig } from '@/server/settings/n8n';
import { formRevision } from '@/server/actions/form-revision';
import { saveN8nConnection } from '../connection';
import { connectionFormValues, type N8nConnectionInput } from '../validation';

const CTX = {
  tenantId: '00000000-0000-4000-8000-000000000001',
  actorId: 'staff-1',
  actorType: 'STAFF' as const,
};
const OLD_SECRET = 'a'.repeat(40);
const NEW_SECRET = 'b'.repeat(40);

function stored(patch: Partial<N8nConfig> = {}): N8nConfig {
  return {
    connectionId: 'connection-1',
    name: 'TaxTronik n8n',
    kind: 'SELF_HOSTED',
    routingMode: 'EXPLICIT',
    enabled: true,
    uiBaseUrl: '',
    callbackBaseUrl: '',
    webhookBaseUrl: '',
    hmacSecret: OLD_SECRET,
    apiBaseUrl: 'https://n8n.example.com/api/v1',
    apiKey: 'stored-api-key',
    callbackKeyId: 'key-1',
    callbackConfigured: false,
    callbackScopes: [],
    healthCheckedAt: null,
    healthOk: null,
    healthError: null,
    source: 'CONNECTION',
    ...patch,
  } as N8nConfig;
}

function input(patch: Partial<N8nConnectionInput> = {}): N8nConnectionInput {
  return {
    name: 'TaxTronik n8n',
    kind: 'SELF_HOSTED',
    routingMode: 'EXPLICIT',
    enabled: true,
    uiBaseUrl: '',
    callbackBaseUrl: '',
    webhookBaseUrl: '',
    hmacSecret: NEW_SECRET,
    apiBaseUrl: 'https://n8n.example.com/api/v1',
    apiKey: '',
    keepHmac: false,
    keepApiKey: true,
    expectedRevision: formRevision(connectionFormValues(stored())),
    ...patch,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  h.resolveConfig.mockResolvedValue(stored());
  h.writeConfigTx.mockResolvedValue('connection-1');
  h.tx.n8nWebhookEndpoint.updateMany.mockResolvedValue({ count: 1 });
});

describe('saveN8nConnection — Signatur-Credential nach Secret-Wechsel', () => {
  it('zieht das verwaltete Credential mit dem neuen Secret nach und protokolliert es', async () => {
    h.sync.mockResolvedValue('updated');

    const result = await saveN8nConnection(CTX, input());

    expect(result.ok).toBe(true);
    expect(result.message).toContain('Das Signatur-Credential in n8n wurde aktualisiert.');
    expect(h.clientArgs).toHaveBeenCalledWith('https://n8n.example.com/api/v1', 'stored-api-key');
    expect(h.sync).toHaveBeenCalledWith(expect.anything(), 'connection-1', NEW_SECRET);
    expect(h.evidenceRecord).toHaveBeenCalledWith(
      h.tx,
      expect.objectContaining({
        action: 'tenant.settings.n8n.signing_credential.sync',
        resourceId: 'connection-1',
        after: { outcome: 'updated' },
      }),
    );
    // Das Secret selbst landet nie im Audit.
    expect(JSON.stringify(h.evidenceRecord.mock.calls)).not.toContain(NEW_SECRET);
  });

  it('weist auf den Handgriff hin, wenn kein verwaltetes Credential existiert', async () => {
    h.sync.mockResolvedValue('absent');
    const result = await saveN8nConnection(CTX, input());
    expect(result.message).toContain('kein von TaxTronik angelegtes Signatur-Credential');
  });

  it('lässt n8n unberührt, solange das Secret gleich bleibt', async () => {
    const result = await saveN8nConnection(CTX, input({ hmacSecret: '', keepHmac: true }));
    expect(result).toMatchObject({ ok: true, message: 'Verbindung gespeichert.' });
    expect(h.sync).not.toHaveBeenCalled();
  });

  it('versucht bei einer Erstanlage keinen Abgleich', async () => {
    const leer = stored({ connectionId: null, hmacSecret: '', apiKey: '' });
    h.resolveConfig.mockResolvedValue(leer);
    const result = await saveN8nConnection(
      CTX,
      input({
        apiKey: 'neuer-key',
        keepApiKey: false,
        expectedRevision: formRevision(connectionFormValues(leer)),
      }),
    );
    expect(result.ok).toBe(true);
    expect(h.sync).not.toHaveBeenCalled();
  });
});
