import { beforeEach, describe, expect, it, vi } from 'vitest';

const { safeFetchMock } = vi.hoisted(() => ({ safeFetchMock: vi.fn() }));
vi.mock('@/server/http/ssrf-guard', () => ({ safeFetchN8n: safeFetchMock }));

import { N8nApiClient, N8nApiError, sanitizeWorkflowForImport } from '../client';

function jsonResponse(body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });
}

beforeEach(() => vi.clearAllMocks());

describe('N8nApiClient credentials', () => {
  it('erstellt ein Header-Credential ausschließlich über die Public API', async () => {
    safeFetchMock.mockResolvedValue(
      jsonResponse({ id: 'cred-1', name: 'TaxTronik Rückkanal', type: 'httpHeaderAuth' }),
    );
    const client = new N8nApiClient('https://n8n.example.test/api/v1', 'api-key');

    await expect(
      client.createCredential({
        name: 'TaxTronik Rückkanal',
        type: 'httpHeaderAuth',
        data: { name: 'Authorization', value: 'Bearer key.token' },
      }),
    ).resolves.toEqual({ id: 'cred-1', name: 'TaxTronik Rückkanal', type: 'httpHeaderAuth' });

    expect(safeFetchMock).toHaveBeenCalledWith(
      'https://n8n.example.test/api/v1/credentials',
      'api',
      expect.objectContaining({
        method: 'POST',
        headers: {
          'X-N8N-API-KEY': 'api-key',
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          name: 'TaxTronik Rückkanal',
          type: 'httpHeaderAuth',
          data: { name: 'Authorization', value: 'Bearer key.token' },
        }),
      }),
    );
  });

  it('meldet eine Fehlerantwort ohne Steuerzeichen, damit sie speicherbar bleibt', async () => {
    const nul = String.fromCharCode(0);
    safeFetchMock.mockResolvedValue(new Response(`Kaputt${nul}e\nAntwort`, { status: 502 }));
    const error = await new N8nApiClient('https://n8n.example.test/api/v1', 'api-key').ping().then(
      () => null,
      (failure: unknown) => failure,
    );
    expect(error).toBeInstanceOf(N8nApiError);
    expect(error).toHaveProperty('status', 502);
    expect(error).toHaveProperty('message', expect.stringMatching(/502: Kaputte Antwort$/));
  });

  it('paginiert Credential-Metadaten ohne Secret-Daten anzufordern', async () => {
    safeFetchMock
      .mockResolvedValueOnce(
        jsonResponse({
          data: [{ id: 'cred-1', name: 'Erstes', type: 'httpHeaderAuth' }],
          nextCursor: 'next-page',
        }),
      )
      .mockResolvedValueOnce(
        jsonResponse({
          data: [{ id: 'cred-2', name: 'Zweites', type: 'smtp' }],
          nextCursor: null,
        }),
      );
    const client = new N8nApiClient('https://n8n.example.test/api/v1', 'api-key');

    await expect(client.listCredentials()).resolves.toHaveLength(2);
    expect(safeFetchMock.mock.calls[0]?.[0]).toBe(
      'https://n8n.example.test/api/v1/credentials?limit=250',
    );
    expect(safeFetchMock.mock.calls[1]?.[0]).toBe(
      'https://n8n.example.test/api/v1/credentials?limit=250&cursor=next-page',
    );
  });
});

describe('N8nApiClient credential update and import fields', () => {
  it('ersetzt die Credential-Daten vollständig über PATCH', async () => {
    safeFetchMock.mockResolvedValue(
      jsonResponse({ id: 'cred-9', name: 'TaxTronik Outbound-Signatur c1', type: 'crypto' }),
    );
    const client = new N8nApiClient('https://n8n.example.test/api/v1', 'api-key');

    await expect(
      client.updateCredential('cred-9', {
        name: 'TaxTronik Outbound-Signatur c1',
        type: 'crypto',
        data: { hmacSecret: 'neues-secret' },
      }),
    ).resolves.toEqual({ id: 'cred-9', name: 'TaxTronik Outbound-Signatur c1', type: 'crypto' });
    const [url, kind, init] = safeFetchMock.mock.calls[0] ?? [];
    expect(url).toBe('https://n8n.example.test/api/v1/credentials/cred-9');
    expect(kind).toBe('api');
    expect(init).toMatchObject({ method: 'PATCH' });
    expect(JSON.parse(String(init.body))).toEqual({
      name: 'TaxTronik Outbound-Signatur c1',
      type: 'crypto',
      data: { hmacSecret: 'neues-secret' },
      isPartialData: false,
    });
  });

  it('lehnt eine Antwort für ein anderes Credential ab', async () => {
    safeFetchMock.mockResolvedValue(jsonResponse({ id: 'anderes', name: 'X', type: 'crypto' }));
    const client = new N8nApiClient('https://n8n.example.test/api/v1', 'api-key');
    await expect(
      client.updateCredential('cred-9', { name: 'X', type: 'crypto', data: { hmacSecret: 's' } }),
    ).rejects.toThrow('keine gültige Credential-Referenz');
  });

  it('übernimmt die Beschreibung beim Import, aber keine schreibgeschützten Felder', () => {
    expect(
      sanitizeWorkflowForImport({
        id: 'alt',
        name: 'W',
        description: 'TaxTronik-Vorlage x Version 1',
        nodes: [],
        connections: {},
        active: true,
        versionId: 'v',
      }),
    ).toEqual({
      name: 'W',
      description: 'TaxTronik-Vorlage x Version 1',
      nodes: [],
      connections: {},
      settings: {},
    });
  });
});
