import { createHmac } from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => {
  class SsrfGuardError extends Error {
    constructor(
      message: string,
      readonly reason: string,
    ) {
      super(message);
    }
  }
  const tx = {
    n8nWebhookEndpoint: { updateMany: vi.fn() },
    n8nConnection: { updateMany: vi.fn() },
  };
  return {
    SsrfGuardError,
    tx,
    prismaOwner: {
      n8nWebhookEndpoint: { findMany: vi.fn() },
      $transaction: vi.fn(async (fn: (client: typeof tx) => unknown) => fn(tx)),
    },
    log: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
  };
});

vi.mock('bullmq', () => import('./mocks/bullmq'));
vi.mock('../../queues', () => ({ connection: {} }));
vi.mock('../../prisma-owner', () => ({ prismaOwner: h.prismaOwner }));
vi.mock('../../logger', () => ({ log: h.log }));
vi.mock('@taxtronik/config', () => ({
  env: { N8N_HMAC_SECRET: '', N8N_WEBHOOK_BASE_URL: '' },
  n8nDeliveryMode: 'production',
}));
vi.mock('@taxtronik/http-utils', () => ({ safeFetch: vi.fn(), SsrfGuardError: h.SsrfGuardError }));
// Nur die beiden Hilfen aus der Zustellung; deren Worker wird hier nicht gebraucht.
vi.mock('../n8n-deliver', () => ({
  readErrorPrefix: async (response: Response) => (await response.text()).slice(0, 200),
  readN8nSecretField: vi.fn(() => ''),
}));

import {
  findN8nProbeTargets,
  pingN8nRoute,
  PROBE_RETRY_DELAY_MS,
  recordN8nProbeResult,
  runN8nConnectionProbe,
  type N8nProbeDeps,
  type N8nProbeTarget,
} from '../n8n-connection-probe';

// Ohne Entropie, damit der Secret-Scan kein Literal meldet (wie validation.test.ts).
const SECRET = 's'.repeat(40);
const CHALLENGE = JSON.stringify({
  ok: true,
  challenge: 'taxtronik-connection-ok',
  event: 'taxtronik.ping',
});

function target(patch: Partial<N8nProbeTarget> = {}): N8nProbeTarget {
  return {
    tenantId: 'tenant-1',
    connectionId: 'connection-1',
    endpointId: 'endpoint-1',
    productionUrl: 'https://n8n.example.com/webhook/taxtronik.ping',
    updatedAt: new Date('2026-12-01T10:00:00.000Z'),
    ...patch,
  };
}

function deps(patch: Partial<N8nProbeDeps> = {}) {
  return {
    findTargets: vi.fn(async () => [target()]),
    resolveSecret: vi.fn(async () => SECRET),
    ping: vi.fn(async () => null as string | null),
    record: vi.fn(async () => true),
    sleep: vi.fn(async () => undefined),
    ...patch,
  };
}

beforeEach(() => vi.clearAllMocks());

describe('runN8nConnectionProbe', () => {
  it('hält einen bestandenen Test ohne Wiederholung fest', async () => {
    const d = deps();
    await expect(runN8nConnectionProbe(d)).resolves.toEqual({
      probed: 1,
      ok: 1,
      failed: 0,
      stale: 0,
    });
    expect(d.ping).toHaveBeenCalledTimes(1);
    expect(d.sleep).not.toHaveBeenCalled();
    expect(d.record).toHaveBeenCalledWith(target(), null);
  });

  it('wiederholt einen Fehlschlag einmal und wertet nur das zweite Ergebnis', async () => {
    const d = deps({
      ping: vi
        .fn<N8nProbeDeps['ping']>()
        .mockResolvedValueOnce('HTTP 502: weg')
        .mockResolvedValueOnce(null),
    });
    await expect(runN8nConnectionProbe(d)).resolves.toMatchObject({ ok: 1, failed: 0 });
    expect(d.sleep).toHaveBeenCalledWith(PROBE_RETRY_DELAY_MS);
    expect(d.record).toHaveBeenCalledWith(target(), null);
    expect(h.log.warn).not.toHaveBeenCalled();
  });

  it('meldet einen wiederholten Fehlschlag an Route, Verbindung und Log', async () => {
    const d = deps({ ping: vi.fn(async () => 'HTTP 500: {"message":"Error in workflow"}') });
    await expect(runN8nConnectionProbe(d)).resolves.toMatchObject({ ok: 0, failed: 1 });
    expect(d.ping).toHaveBeenCalledTimes(2);
    expect(d.record).toHaveBeenCalledWith(target(), 'HTTP 500: {"message":"Error in workflow"}');
    expect(h.log.warn).toHaveBeenCalledWith(
      expect.objectContaining({ tenantId: 'tenant-1', endpointId: 'endpoint-1' }),
      'n8n-connection-probe: Verbindungstest fehlgeschlagen',
    );
  });

  it('wiederholt ohne Secret nicht und entschlüsselt je Tenant nur einmal', async () => {
    const d = deps({
      findTargets: vi.fn(async () => [target(), target({ endpointId: 'endpoint-2' })]),
      resolveSecret: vi.fn(async () => ''),
      ping: vi.fn(async (_target: N8nProbeTarget, secret: string) => pingN8nRoute(_target, secret)),
    });
    await expect(runN8nConnectionProbe(d)).resolves.toMatchObject({ probed: 2, failed: 2 });
    expect(d.resolveSecret).toHaveBeenCalledTimes(1);
    expect(d.sleep).not.toHaveBeenCalled();
    expect(d.record).toHaveBeenCalledWith(
      target(),
      'Signatur-Secret fehlt oder ist nicht entschlüsselbar.',
    );
  });

  it('verwirft das Ergebnis einer zwischenzeitlich geänderten Route', async () => {
    const d = deps({ record: vi.fn(async () => false) });
    await expect(runN8nConnectionProbe(d)).resolves.toEqual({
      probed: 1,
      ok: 0,
      failed: 0,
      stale: 1,
    });
  });
});

describe('pingN8nRoute', () => {
  function respond(status: number, body: string) {
    return vi.fn(async () => new Response(body, { status }));
  }

  it('sendet einen signierten taxtronik.ping an die Production-URL', async () => {
    const fetchImpl = respond(200, CHALLENGE);
    await expect(pingN8nRoute(target(), SECRET, fetchImpl as never)).resolves.toBeNull();

    const [url, init, options] = fetchImpl.mock.calls[0] as unknown as [
      string,
      RequestInit & { headers: Record<string, string> },
      unknown,
    ];
    expect(url).toBe('https://n8n.example.com/webhook/taxtronik.ping');
    expect(options).toEqual({ mode: 'n8n', kind: 'webhook' });
    expect(init).toMatchObject({ method: 'POST', redirect: 'error' });
    const headers = init.headers;
    const body = String(init.body);
    expect(headers['x-taxtronik-event']).toBe('taxtronik.ping');
    const expected = createHmac('sha256', SECRET)
      .update(
        `taxtronik.ping\n${headers['x-taxtronik-timestamp']}\n${headers['x-taxtronik-nonce']}\n${body}`,
      )
      .digest('hex');
    expect(headers['x-taxtronik-signature']).toBe(`sha256=${expected}`);
    const payload = JSON.parse(body) as Record<string, unknown>;
    expect(payload).toMatchObject({ event: 'taxtronik.ping', tenantId: 'tenant-1' });
    expect(headers['x-taxtronik-delivery-id']).toBe(payload['deliveryId']);
    expect((payload['payload'] as Record<string, unknown>)['synthetic']).toBe(true);
  });

  it('meldet fehlende Challenge, HTTP-Fehler, SSRF-Sperre und Netzfehler', async () => {
    await expect(pingN8nRoute(target(), SECRET, respond(200, '{}') as never)).resolves.toBe(
      'Antwort enthält nicht die erwartete TaxTronik-Challenge.',
    );
    await expect(
      pingN8nRoute(target(), SECRET, respond(500, '{"message":"Error in workflow"}') as never),
    ).resolves.toBe('HTTP 500: {"message":"Error in workflow"}');
    const blocked = vi.fn(async () => {
      throw new h.SsrfGuardError('privates Netz', 'private-address');
    });
    await expect(pingN8nRoute(target(), SECRET, blocked as never)).resolves.toBe(
      'SSRF-Guard (private-address): privates Netz',
    );
    const offline = vi.fn(async () => {
      throw new Error('ECONNREFUSED');
    });
    await expect(pingN8nRoute(target(), SECRET, offline as never)).resolves.toBe(
      'n8n nicht erreichbar: ECONNREFUSED',
    );
    const hanging = vi.fn(async () => {
      throw new DOMException('The operation was aborted due to timeout', 'TimeoutError');
    });
    await expect(pingN8nRoute(target(), SECRET, hanging as never)).resolves.toBe(
      'Keine Antwort innerhalb von 10 s (n8n, Workflow oder Task-Runner hängt).',
    );
  });

  it('sendet ohne Secret nichts', async () => {
    const fetchImpl = respond(200, CHALLENGE);
    await expect(pingN8nRoute(target(), '', fetchImpl as never)).resolves.toContain(
      'Signatur-Secret',
    );
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});

describe('Zielauswahl und Ergebnis', () => {
  it('prüft nur aktive Verbindungstest-Routen außerhalb von n8n Cloud', async () => {
    const updatedAt = new Date('2026-12-01T10:00:00.000Z');
    h.prismaOwner.n8nWebhookEndpoint.findMany.mockResolvedValue([
      {
        id: 'endpoint-1',
        tenantId: 'tenant-1',
        connectionId: 'connection-1',
        productionUrl: 'https://n8n/webhook/p',
        updatedAt,
      },
    ]);

    await expect(findN8nProbeTargets()).resolves.toEqual([
      {
        tenantId: 'tenant-1',
        connectionId: 'connection-1',
        endpointId: 'endpoint-1',
        productionUrl: 'https://n8n/webhook/p',
        updatedAt,
      },
    ]);
    expect(h.prismaOwner.n8nWebhookEndpoint.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          enabled: true,
          testMode: false,
          subscriptions: { some: { event: 'taxtronik.ping', enabled: true } },
          connection: { enabled: true, routingMode: { not: 'DISABLED' }, kind: { not: 'CLOUD' } },
        },
      }),
    );
  });

  it('schreibt Route und Verbindung nur, solange die Route unverändert aktiv ist', async () => {
    h.tx.n8nWebhookEndpoint.updateMany.mockResolvedValueOnce({ count: 1 });
    await expect(recordN8nProbeResult(target(), 'x'.repeat(600))).resolves.toBe(true);
    expect(h.tx.n8nWebhookEndpoint.updateMany).toHaveBeenCalledWith({
      where: {
        id: 'endpoint-1',
        tenantId: 'tenant-1',
        updatedAt: target().updatedAt,
        enabled: true,
        testMode: false,
      },
      data: expect.objectContaining({ verificationOk: false, verificationError: 'x'.repeat(500) }),
    });
    expect(h.tx.n8nConnection.updateMany).toHaveBeenCalledWith({
      where: { id: 'connection-1', tenantId: 'tenant-1' },
      data: expect.objectContaining({ healthOk: false, healthError: 'x'.repeat(500) }),
    });

    vi.clearAllMocks();
    h.tx.n8nWebhookEndpoint.updateMany.mockResolvedValueOnce({ count: 0 });
    await expect(recordN8nProbeResult(target(), null)).resolves.toBe(false);
    expect(h.tx.n8nConnection.updateMany).not.toHaveBeenCalled();
  });
});
