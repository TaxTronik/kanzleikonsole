// Prüfung der n8n-Verbindungen über alle Tenants gegen PostgreSQL. Ein
// NUL-Zeichen in der Antwort eines Ziels wird nicht gespeichert (PostgreSQL
// lehnt es mit 22021 ab), und ein Fehler an einer Route hält die Ergebnisse der
// übrigen nicht auf. Echte Funktionen, nur die HTTP-Antwort ist ersetzt.
// Läuft nur mit WORKER_DB_TEST=1 bzw. DB_TESTS=1.

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  assertLoopbackDatabases,
  createTenantFixture,
  deleteTenantFixtures,
} from '../../__tests__/app-role-db';

const enabled = process.env['WORKER_DB_TEST'] === '1' || process.env['DB_TESTS'] === '1';
if (!enabled && process.env['CI'] === 'true') {
  throw new Error(
    'WORKER_DB_TEST=1 oder DB_TESTS=1 fehlt: in CI wird keine DB-Suite übersprungen.',
  );
}
if (enabled) assertLoopbackDatabases('WORKER_DB_TEST');

vi.mock('bullmq', () => import('./mocks/bullmq'));
vi.mock('../../queues', () => ({ connection: {} }));
vi.mock('../../logger', () => ({
  log: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

import type { Prisma } from '@prisma/client';
import { prismaOwner } from '@taxtronik/db';
import { anwendungAbgewiesen } from '@taxtronik/db/testing/db-fehler';
import { N8N_PING_CHALLENGE, N8N_PING_EVENT } from '@taxtronik/n8n-shared/probe';
import {
  findN8nProbeTargets,
  pingN8nRoute,
  recordN8nProbeResult,
  runN8nConnectionProbe,
  type N8nProbeDeps,
} from '../n8n-connection-probe';
import { checkN8nEndToEnd } from '../health-alert';

(enabled ? describe : describe.skip)('n8n-connection-probe gegen PostgreSQL', () => {
  const tenants: string[] = [];
  const endpoints: string[] = [];

  /** Antwort je Route; die übrigen bestätigen die Challenge. */
  function deps(replies: Map<string, () => Response>, patch: Partial<N8nProbeDeps> = {}) {
    return {
      findTargets: async () =>
        (await findN8nProbeTargets())
          .filter((target) => tenants.includes(target.tenantId))
          .sort((a, b) => endpoints.indexOf(a.endpointId) - endpoints.indexOf(b.endpointId)),
      resolveSecret: async () => 's'.repeat(40),
      ping: (target, secret) =>
        pingN8nRoute(
          target,
          secret,
          (async () =>
            replies.get(target.endpointId)?.() ??
            Response.json({ challenge: N8N_PING_CHALLENGE, event: N8N_PING_EVENT })) as never,
        ),
      record: recordN8nProbeResult,
      sleep: async () => undefined,
      ...patch,
    } satisfies N8nProbeDeps;
  }
  const route = (id: string) =>
    prismaOwner.n8nWebhookEndpoint.findUniqueOrThrow({
      where: { id },
      select: { verificationOk: true, verificationError: true },
    });

  beforeAll(async () => {
    for (const label of ['probe-a', 'probe-b']) {
      const tenantId = await createTenantFixture(prismaOwner, label);
      const connection = await prismaOwner.n8nConnection.create({
        data: { tenantId, name: label, routingMode: 'EXPLICIT' },
        select: { id: true },
      });
      const endpoint = await prismaOwner.n8nWebhookEndpoint.create({
        data: {
          tenantId,
          connectionId: connection.id,
          name: 'Verbindungstest',
          productionUrl: 'https://n8n.example.com/webhook/taxtronik.ping',
          subscriptions: {
            create: { event: N8N_PING_EVENT, tenant: { connect: { id: tenantId } } },
          },
        },
        select: { id: true },
      });
      tenants.push(tenantId);
      endpoints.push(endpoint.id);
    }
  });

  beforeEach(async () => {
    await prismaOwner.n8nWebhookEndpoint.updateMany({
      where: { id: { in: endpoints } },
      data: { verifiedAt: null, verificationOk: null, verificationError: null },
    });
  });

  afterAll(async () => {
    if (enabled) await deleteTenantFixtures(prismaOwner, tenants);
  });

  it('wählt nur aktive Routen selbst betriebener Verbindungen, ebenso der Betriebsalarm', async () => {
    const id = endpoints[0]!;
    const route = (data: Prisma.N8nWebhookEndpointUpdateInput) =>
      prismaOwner.n8nWebhookEndpoint.update({ where: { id }, data });
    const verbindung = (data: Prisma.N8nConnectionUpdateManyMutationInput) =>
      prismaOwner.n8nConnection.updateMany({ where: { endpoints: { some: { id } } }, data });
    const abo = (enabled: boolean) =>
      prismaOwner.n8nEventSubscription.updateMany({ where: { endpointId: id }, data: { enabled } });
    const lage = async () => ({
      geprueft: (await findN8nProbeTargets()).some((target) => target.endpointId === id),
      alarm: !(await checkN8nEndToEnd()),
    });

    await route({ verificationOk: false });
    expect(await lage()).toEqual({ geprueft: true, alarm: true });

    const schalter: Array<[() => Promise<unknown>, () => Promise<unknown>]> = [
      [() => route({ enabled: false }), () => route({ enabled: true })],
      [() => route({ testMode: true }), () => route({ testMode: false })],
      [() => abo(false), () => abo(true)],
      [() => verbindung({ enabled: false }), () => verbindung({ enabled: true })],
      [
        () => verbindung({ routingMode: 'DISABLED' }),
        () => verbindung({ routingMode: 'EXPLICIT' }),
      ],
    ];
    for (const [aus, ein] of schalter) {
      await aus();
      expect(await lage()).toEqual({ geprueft: false, alarm: false });
      await ein();
    }

    // n8n Cloud wird nicht automatisch geprüft; ein gescheiterter Test von Hand zählt.
    await verbindung({ kind: 'CLOUD' });
    expect(await lage()).toEqual({ geprueft: false, alarm: true });
    await verbindung({ kind: 'BUNDLED' });
    expect(await lage()).toEqual({ geprueft: true, alarm: true });
  });

  it('speichert eine Fehlerantwort mit NUL-Zeichen und prüft die folgende Route', async () => {
    const [first, second] = endpoints as [string, string];
    const replies = new Map([
      [first, () => new Response('Workflow\u0000 defekt', { status: 500 })],
    ]);

    await expect(runN8nConnectionProbe(deps(replies))).resolves.toEqual({
      probed: 2,
      ok: 1,
      failed: 1,
      stale: 0,
    });

    expect(await route(first)).toEqual({
      verificationOk: false,
      verificationError: 'HTTP 500: Workflow defekt',
    });
    expect(await route(second)).toEqual({ verificationOk: true, verificationError: null });
  });

  it('prüft nach einem Fehler beim Speichern die übrigen Routen und scheitert danach', async () => {
    const [first, second] = endpoints as [string, string];
    const record: N8nProbeDeps['record'] = (target, error) =>
      target.endpointId === first
        ? Promise.reject(new Error('connection terminated'))
        : recordN8nProbeResult(target, error);

    await anwendungAbgewiesen(
      runN8nConnectionProbe(deps(new Map(), { record })),
      `n8n-connection-probe: 1 Eintrag fehlgeschlagen (${tenants[0]}: connection terminated)`,
    );

    expect(await route(second)).toEqual({ verificationOk: true, verificationError: null });
  });
});
