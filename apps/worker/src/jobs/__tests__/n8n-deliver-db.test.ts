// Worker gegen PostgreSQL: Eine Route ändert sich zwischen Planung und Versand.
// Die Zustellung geht nicht mehr hinaus, das Ereignis bleibt aber sichtbar und
// lässt sich neu zuordnen; nur eine abgeschaltete Integration beendet es bewusst.
// Läuft nur mit DB_TESTS=1.

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { dbSuite } from '@taxtronik/db/testing/db-suite';
import { createTenantFixture, deleteTenantFixtures } from '../../__tests__/app-role-db';

const h = vi.hoisted(() => {
  // Außerhalb der Produktion erwartet der Worker die Test-URL als Ziel.
  process.env['N8N_DELIVERY_MODE'] = 'production';
  return {
    fetch: vi.fn(),
    queue: { getJobs: vi.fn(), getJob: vi.fn(), add: vi.fn() },
  };
});
vi.mock('bullmq', () => import('./mocks/bullmq'));
vi.mock('../../queues', () => ({ connection: {}, queues: { n8nDeliver: h.queue } }));
vi.mock('../../logger', () => ({
  log: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));
vi.mock('@taxtronik/http-utils', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@taxtronik/http-utils')>()),
  safeFetch: h.fetch,
}));

import { prismaOwner } from '@taxtronik/db/owner-client';
import { encryptSecret, SECRET_SLOTS, secretSlotContext } from '@taxtronik/crypto';
import { processors } from './mocks/bullmq';
import '../n8n-deliver';

const EVENT = 'client.created';
const URL = 'https://n8n.example.com/webhook/ziel';

dbSuite('n8n-deliver nach geänderter Route (PostgreSQL)', () => {
  let tenantId: string;
  let connectionId: string;

  beforeAll(async () => {
    tenantId = await createTenantFixture(prismaOwner, 'n8n-deliver');
    ({ id: connectionId } = await prismaOwner.n8nConnection.create({
      data: {
        tenantId,
        name: 'n8n',
        routingMode: 'EXPLICIT',
        signingSecretEncrypted: encryptSecret(
          's'.repeat(40),
          secretSlotContext(SECRET_SLOTS.n8nSigningSecret, { tenantId }),
        ),
      },
    }));
  });
  beforeEach(async () => {
    h.fetch.mockReset();
    h.fetch.mockImplementation(async () => new Response('{}'));
    await prismaOwner.n8nConnection.update({
      where: { id: connectionId },
      data: { enabled: true, routingMode: 'EXPLICIT' },
    });
  });
  afterAll(async () => {
    await deleteTenantFixtures(prismaOwner, [tenantId]);
  });

  const route = async (name: string) =>
    (
      await prismaOwner.n8nWebhookEndpoint.create({
        data: {
          tenantId,
          connectionId,
          name: `${name}-${Math.random()}`,
          productionUrl: URL,
          subscriptions: { create: { event: EVENT } },
        },
      })
    ).id;
  /** Ereignis mit einer geplanten Zustellung je Route. */
  async function geplant(...endpointIds: string[]) {
    const outbox = await prismaOwner.n8nOutbox.create({
      data: { tenantId, event: EVENT, payload: {}, status: 'PENDING' },
    });
    const deliveryIds: string[] = [];
    for (const endpointId of endpointIds) {
      const { id } = await prismaOwner.n8nDelivery.create({
        data: {
          tenantId,
          outboxId: outbox.id,
          endpointId,
          connectionIdSnapshot: connectionId,
          endpointNameSnapshot: 'Route',
          targetUrl: URL,
        },
      });
      deliveryIds.push(id);
    }
    return { outboxId: outbox.id, deliveryIds };
  }
  const zustellen = (deliveryId: string) =>
    processors.get('n8n-deliver')!({
      data: { deliveryId },
      attemptsMade: 0,
      opts: { attempts: 6 },
    });
  const stand = async (outboxId: string) => {
    const { status, deliveries } = await prismaOwner.n8nOutbox.findUniqueOrThrow({
      where: { id: outboxId },
      include: { deliveries: { orderBy: { createdAt: 'asc' } } },
    });
    return { status, deliveries: deliveries.map((delivery) => delivery.status) };
  };

  describe('Ereignis ohne Zustellungen (Portal)', () => {
    const planen = (outboxId: string) =>
      processors.get('n8n-deliver')!({
        data: { outboxId },
        attemptsMade: 0,
        opts: { attempts: 6 },
      });
    const eingereiht = () =>
      h.queue.add.mock.calls.map(([, data]) => (data as { deliveryId: string }).deliveryId).sort();
    const zustellungen = async (outboxId: string) =>
      (await prismaOwner.n8nDelivery.findMany({ where: { outboxId }, select: { id: true } })).map(
        ({ id }) => id,
      );
    beforeEach(async () => {
      h.queue.add.mockReset();
      await prismaOwner.n8nWebhookEndpoint.deleteMany({ where: { tenantId } });
    });

    it('plant je abonnierter Route eine Zustellung, auch bei wiederholtem und gleichzeitigem Job einmal', async () => {
      const routen = [await route('a'), await route('b')];
      const { outboxId } = await geplant();
      await Promise.all([planen(outboxId), planen(outboxId)]);
      const ids = await zustellungen(outboxId);
      expect(ids).toHaveLength(routen.length);
      expect(new Set(eingereiht())).toEqual(new Set(ids));
      h.queue.add.mockReset();
      // Wiederholung nach einem Abbruch vor dem Einreihen: dieselben Zustellungen, keine neuen.
      await planen(outboxId);
      expect(eingereiht()).toEqual([...ids].sort());
      expect(await zustellungen(outboxId)).toHaveLength(routen.length);
      await zustellen(ids[0]!);
      expect(h.fetch).toHaveBeenCalledTimes(1);
      expect(await stand(outboxId)).toMatchObject({ status: 'PENDING' });
    });

    it('endet ohne Abonnement und bei abgeschalteter Integration als SKIPPED', async () => {
      const ohne = await geplant();
      await planen(ohne.outboxId);
      expect(await stand(ohne.outboxId)).toEqual({ status: 'SKIPPED', deliveries: [] });

      await route('a');
      await prismaOwner.n8nConnection.update({
        where: { id: connectionId },
        data: { enabled: false },
      });
      const aus = await geplant();
      await planen(aus.outboxId);
      expect(await stand(aus.outboxId)).toEqual({ status: 'SKIPPED', deliveries: ['SKIPPED'] });
      expect(h.queue.add).not.toHaveBeenCalled();
    });

    it('plant nichts, was auf eine Person wartet oder keine bekannte Art ist', async () => {
      await route('a');
      const wartend = await geplant();
      await prismaOwner.n8nOutbox.update({
        where: { id: wartend.outboxId },
        data: { status: 'UNROUTED' },
      });
      await planen(wartend.outboxId);
      expect(await stand(wartend.outboxId)).toEqual({ status: 'UNROUTED', deliveries: [] });
      const fremd = await geplant();
      await prismaOwner.n8nOutbox.update({
        where: { id: fremd.outboxId },
        data: { event: 'unbekannt.ereignis' },
      });
      await planen(fremd.outboxId);
      expect(await stand(fremd.outboxId)).toEqual({ status: 'FAILED', deliveries: [] });
      expect(h.queue.add).not.toHaveBeenCalled();
    });
  });

  it.each([
    ['deaktiviert', { enabled: false }],
    ['mit neuem Ziel', { productionUrl: `${URL}-neu` }],
  ])('Route %s: nicht gesendet, aber zuordenbar', async (_fall, data) => {
    const id = await route('a');
    const { outboxId, deliveryIds } = await geplant(id);
    await prismaOwner.n8nWebhookEndpoint.update({ where: { id }, data });
    await zustellen(deliveryIds[0]!);
    expect(h.fetch).not.toHaveBeenCalled();
    expect(await stand(outboxId)).toEqual({ status: 'UNROUTED', deliveries: ['SKIPPED'] });
  });

  it('gelöschte Route: nicht gesendet, aber zuordenbar', async () => {
    const id = await route('a');
    const { outboxId, deliveryIds } = await geplant(id);
    await prismaOwner.n8nWebhookEndpoint.delete({ where: { id } });
    await zustellen(deliveryIds[0]!);
    expect(await stand(outboxId)).toEqual({ status: 'UNROUTED', deliveries: ['SKIPPED'] });
  });

  it('ein beliefertes zweites Ziel lässt das Ereignis teilweise zugestellt', async () => {
    const [a, b] = [await route('a'), await route('b')];
    const { outboxId, deliveryIds } = await geplant(a, b);
    await prismaOwner.n8nWebhookEndpoint.update({ where: { id: a }, data: { enabled: false } });
    await zustellen(deliveryIds[1]!);
    await zustellen(deliveryIds[0]!);
    expect(h.fetch).toHaveBeenCalledOnce();
    expect(await stand(outboxId)).toEqual({
      status: 'PARTIAL',
      deliveries: ['SKIPPED', 'DELIVERED'],
    });
  });

  it('abgeschaltete Integration: bewusst beendet', async () => {
    const { outboxId, deliveryIds } = await geplant(await route('a'));
    await prismaOwner.n8nConnection.update({
      where: { id: connectionId },
      data: { enabled: false, routingMode: 'DISABLED' },
    });
    await zustellen(deliveryIds[0]!);
    expect(await stand(outboxId)).toEqual({ status: 'SKIPPED', deliveries: ['SKIPPED'] });
  });

  it('der Nachlauf erreicht jede verlorene Zustellung hinter mehr als 500 wartenden', async () => {
    const createdAt = (i: number) => new Date(Date.now() - 60 * 60_000 + i * 1_000);
    const { id: outboxId } = await prismaOwner.n8nOutbox.create({
      data: { tenantId, event: EVENT, payload: {}, status: 'PENDING' },
    });
    // Je 501 ältere warten schon in der Queue, je 501 jüngere verloren ihren Job:
    // Zustellungen und Alt-Ereignisse ohne Zustellung.
    const zustellungen = await prismaOwner.n8nDelivery.createManyAndReturn({
      data: Array.from({ length: 1_002 }, (_, i) => ({
        tenantId,
        outboxId,
        endpointNameSnapshot: 'Route',
        targetUrl: URL,
        createdAt: createdAt(i),
      })),
      select: { id: true },
    });
    const alt = await prismaOwner.n8nOutbox.createManyAndReturn({
      data: Array.from({ length: 1_002 }, (_, i) => ({
        tenantId,
        event: EVENT,
        payload: {},
        createdAt: createdAt(i),
      })),
      select: { id: true },
    });
    h.queue.getJobs.mockResolvedValue([
      ...zustellungen.slice(0, 501).map(({ id }) => ({ data: { deliveryId: id } })),
      ...alt.slice(0, 501).map(({ id }) => ({ data: { outboxId: id } })),
    ]);

    await processors.get('n8n-outbox-reconcile')!({ data: {} });

    // Der Nachlauf arbeitet kanzleiübergreifend; geprüft werden die eigenen, älteste zuerst.
    const eigene = new Set([...zustellungen, ...alt].map(({ id }) => id));
    const eingereiht = h.queue.add.mock.calls
      .map(([, data]) => data as { deliveryId?: string; outboxId?: string })
      .map((data) => data.deliveryId ?? data.outboxId!)
      .filter((id) => eigene.has(id));
    expect(eingereiht).toEqual([...zustellungen.slice(501), ...alt.slice(501)].map(({ id }) => id));
  });
});
