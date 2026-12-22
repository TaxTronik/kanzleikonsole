// Fachkatalog: WORKFLOW-LIFECYCLE-001
//
// n8n-Ereignisse der Workflow-Schritte gegen PostgreSQL mit der App-Rolle, von
// der Action bis zur geplanten Zustellung: erneutes Anstoßen nach belegtem
// Nicht-Versand und Ereignisse von Aufgaben und Uploads, die nur abgehakt
// werden. Ersetzt sind Sitzung, Next-Cache und die BullMQ-Queue.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { StaffSession } from '@/server/auth/staff';
import type { WorkflowDbFixture } from './workflow-db-fixture';

const m = vi.hoisted(() => {
  // Außerhalb der Produktion plant der Kern sonst Zustellungen an die Test-URL.
  process.env.N8N_DELIVERY_MODE = 'production';
  return {
    session: null as StaffSession | null,
    add: vi.fn<
      (name: string, data: { deliveryId?: string }, opts: { jobId?: string }) => unknown
    >(),
  };
});
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('@/server/auth/staff', () => ({ staffAuth: async () => m.session }));
vi.mock('@/server/n8n/queue', () => ({ getN8nDeliverQueue: () => ({ add: m.add }) }));
vi.mock('@/server/container', async () => {
  const { EvidenceService, LocalTimestampAdapter } = await import('@taxtronik/evidence');
  return { evidenceService: new EvidenceService(new LocalTimestampAdapter()) };
});

import {
  completeItemWithoutExecutionAction,
  executeItemAction,
  toggleItemDoneAction,
} from '@/app/staff/(protected)/clients/[id]/workflows/actions';
import { emitN8nEvent } from '@/server/n8n/emit';
import { workflowDbFixture } from './workflow-db-fixture';

const enabled = process.env.DB_TESTS === '1';
if (!enabled && process.env.CI === 'true') {
  throw new Error('DB_TESTS=1 fehlt: in CI wird keine DB-Suite übersprungen.');
}

(enabled ? describe : describe.skip)('n8n-Ereignisse der Workflow-Schritte', () => {
  let f!: WorkflowDbFixture;
  let connectionId: string;

  beforeAll(async () => {
    f = await workflowDbFixture();
    ({ id: connectionId } = await f.owner.n8nConnection.create({
      data: {
        tenantId: f.tenantId,
        name: 'n8n',
        kind: 'SELF_HOSTED',
        routingMode: 'EXPLICIT',
        enabled: true,
        signingSecretEncrypted: 'v3:synthetisch',
      },
    }));
  });
  afterAll(async () => f?.close());
  beforeEach(() => {
    m.session = f.session;
    m.add.mockReset();
    m.add.mockResolvedValue({});
  });

  /** Eigenes Ereignis je Fall, damit keine Route eines anderen Falls greift. */
  const neuesEvent = () => `t${randomUUID().slice(0, 8)}`;
  const route = (event: string, aktiv = true) =>
    f.owner.n8nWebhookEndpoint.create({
      data: {
        tenantId: f.tenantId,
        connectionId,
        name: `Route ${event}`,
        productionUrl: `https://n8n.example.com/webhook/${event}`,
        enabled: aktiv,
        subscriptions: { create: { event: `workflow.step.${event}` } },
      },
    });
  const handoff = (itemId: string) => f.owner.workflowN8nDispatch.findUnique({ where: { itemId } });
  const ereignisse = async (itemId: string) => {
    const dispatch = await handoff(itemId);
    return f.owner.n8nOutbox.findMany({
      where: { dedupeKey: `workflow-dispatch:${dispatch?.id}` },
      include: { deliveries: { orderBy: { createdAt: 'asc' } } },
    });
  };
  /** Was der Worker eine Minute später verbucht. */
  const verbucht = (itemId: string, settledStatus: 'SKIPPED' | 'UNROUTED') =>
    f.owner.workflowN8nDispatch.update({
      where: { itemId },
      data: { settledStatus, settledAt: new Date(), claimedAt: null },
    });

  describe('erneutes Anstoßen eines n8n-Schritts', () => {
    it('ohne Route angestoßen, Route angelegt, erneut angestoßen: genau eine Zustellung', async () => {
      const event = neuesEvent();
      const { id } = await f.schritt('N8N_TRIGGER', {}, { n8nEvent: event });

      await expect(executeItemAction({ id })).resolves.toEqual({
        ok: false,
        error: expect.stringMatching(/nicht abonniert/),
      });
      expect(await f.item(id)).toMatchObject({ startedAt: null, doneAt: null });
      await verbucht(id, 'SKIPPED');

      const { id: endpointId } = await route(event);
      await expect(executeItemAction({ id })).resolves.toMatchObject({ ok: true });

      expect((await f.item(id)).doneAt).toBeInstanceOf(Date);
      const [ereignis, ...weitere] = await ereignisse(id);
      expect(weitere).toEqual([]);
      expect(ereignis).toMatchObject({
        status: 'PENDING',
        lastError: null,
        event: `workflow.step.${event}`,
        payload: { itemId: id, tenantId: f.tenantId },
        deliveries: [
          { status: 'PENDING', endpointId, targetUrl: `https://n8n.example.com/webhook/${event}` },
        ],
      });
      expect(m.add).toHaveBeenCalledOnce();
      expect(await handoff(id)).toMatchObject({
        enqueuedAt: expect.any(Date),
        outboxId: ereignis!.id,
        settledStatus: null,
        settledAt: null,
        lastError: null,
      });
    });

    it('inaktive Route: nach dem Einschalten lässt sich der Schritt erneut anstoßen', async () => {
      const event = neuesEvent();
      const { id: endpointId } = await route(event, false);
      const { id } = await f.schritt('N8N_TRIGGER', {}, { n8nEvent: event });
      await expect(executeItemAction({ id })).resolves.toEqual({
        ok: false,
        error: expect.stringMatching(/nicht aktiv/),
      });
      await verbucht(id, 'UNROUTED');

      await f.owner.n8nWebhookEndpoint.update({
        where: { id: endpointId },
        data: { enabled: true },
      });
      await expect(executeItemAction({ id })).resolves.toMatchObject({ ok: true });

      expect(await ereignisse(id)).toMatchObject([
        { status: 'PENDING', deliveries: [{ status: 'PENDING', endpointId }] },
      ]);
      expect(await handoff(id)).toMatchObject({
        enqueuedAt: expect.any(Date),
        settledStatus: null,
        settledAt: null,
      });
    });

    it('stößt eine andere Person den Schritt erneut an, steht sie im Abschluss und im Protokoll', async () => {
      const event = neuesEvent();
      const { id } = await f.schritt('N8N_TRIGGER', {}, { n8nEvent: event });
      await expect(executeItemAction({ id })).resolves.toMatchObject({ ok: false });
      expect(await handoff(id)).toMatchObject({ actorStaffId: f.staffId });
      await verbucht(id, 'SKIPPED');

      await route(event);
      m.session = { ...f.session, user: { ...f.session.user, staffId: f.kollegeId } };
      await expect(executeItemAction({ id })).resolves.toMatchObject({ ok: true });

      expect(await f.item(id)).toMatchObject({ doneByStaff: f.kollegeId });
      expect(await handoff(id)).toMatchObject({ actorStaffId: f.kollegeId });
      expect(
        await f.owner.auditLog.findMany({
          where: { tenantId: f.tenantId, resourceId: id },
          select: { action: true, actorId: true },
        }),
      ).toEqual([{ action: 'workflow.item.execute', actorId: f.kollegeId }]);
    });

    it('ausgeschaltete Integration: der übersprungene Versuch zählt nach dem Einschalten nicht mit', async () => {
      const event = neuesEvent();
      await route(event);
      const { id } = await f.schritt('N8N_TRIGGER', {}, { n8nEvent: event });
      const schalten = (aktiv: boolean) =>
        f.owner.n8nConnection.update({
          where: { id: connectionId },
          data: { enabled: aktiv, routingMode: aktiv ? 'EXPLICIT' : 'DISABLED' },
        });
      await schalten(false);
      try {
        await expect(executeItemAction({ id })).resolves.toMatchObject({ ok: false });
      } finally {
        await schalten(true);
      }
      expect(await ereignisse(id)).toMatchObject([
        { status: 'SKIPPED', deliveries: [{ status: 'SKIPPED', attempts: 0 }] },
      ]);

      await expect(executeItemAction({ id })).resolves.toMatchObject({ ok: true });
      expect(await ereignisse(id)).toMatchObject([
        { status: 'PENDING', deliveries: [{ status: 'PENDING' }] },
      ]);
    });

    it('zwei gleichzeitige Anstöße nach Anlage der Route ergeben eine Zustellung', async () => {
      const event = neuesEvent();
      const { id } = await f.schritt('N8N_TRIGGER', {}, { n8nEvent: event });
      await executeItemAction({ id });
      await route(event);

      const ergebnisse = await Promise.all([executeItemAction({ id }), executeItemAction({ id })]);

      expect(ergebnisse.map((e) => e.ok).sort()).toEqual([false, true]);
      expect(await ereignisse(id)).toMatchObject([{ deliveries: [{ status: 'PENDING' }] }]);
      expect(m.add).toHaveBeenCalledOnce();
    });

    it('plant ein schon versuchtes, quittiertes Ereignis nicht noch einmal', async () => {
      const event = neuesEvent();
      const { id } = await f.schritt('N8N_TRIGGER', {}, { n8nEvent: event });
      await executeItemAction({ id });
      const [ereignis] = await ereignisse(id);
      // Versuch ohne Antwort, danach administrativ quittiert: n8n kann das
      // Ereignis erhalten haben.
      await f.owner.n8nDelivery.create({
        data: {
          tenantId: f.tenantId,
          outboxId: ereignis!.id,
          endpointNameSnapshot: 'Route',
          status: 'SKIPPED',
          attempts: 1,
          firstAttemptAt: new Date(),
          lastError: 'Administrativ quittiert.',
        },
      });
      await route(event);

      await expect(executeItemAction({ id })).resolves.toMatchObject({ ok: false });

      expect(await ereignisse(id)).toMatchObject([
        { status: 'SKIPPED', deliveries: [{ status: 'SKIPPED', attempts: 1 }] },
      ]);
      expect(m.add).not.toHaveBeenCalled();
    });

    it('ein bloß wiederholter Emit ohne ausdrücklichen Anstoß plant nicht neu', async () => {
      const event = neuesEvent();
      const { id } = await f.schritt('N8N_TRIGGER', {}, { n8nEvent: event });
      await executeItemAction({ id });
      await route(event);
      const dispatch = await handoff(id);

      // So ruft der Worker-Abgleich den Kern auf.
      await expect(
        emitN8nEvent(
          `workflow.step.${event}`,
          {},
          { tenantId: f.tenantId, dedupeKey: `workflow-dispatch:${dispatch!.id}` },
        ),
      ).resolves.toMatchObject({ status: 'SKIPPED' });
      expect(await ereignisse(id)).toMatchObject([{ status: 'SKIPPED', deliveries: [] }]);
    });
  });

  describe('Ereignis von Aufgabe und Dokument beim Abhaken', () => {
    const dokument = (itemId: string) =>
      f.owner.document.create({
        data: {
          tenantId: f.tenantId,
          clientId: f.clientId,
          title: 'Beleg',
          classification: 'GENERAL',
          mimeType: 'application/pdf',
          workflowItemId: itemId,
        },
      });
    const abhaken = (id: string, done = true) => toggleItemDoneAction({ id, done });

    it.each(['TASK', 'DOCUMENT_UPLOAD'] as const)(
      '%s: Abhaken löst das Ereignis genau einmal aus, auch nach Zurücksetzen',
      async (kind) => {
        const event = neuesEvent();
        const { id: endpointId } = await route(event);
        const { id } = await f.schritt(kind, {}, { n8nEvent: event });
        if (kind === 'DOCUMENT_UPLOAD') await dokument(id);

        const gleichzeitig = await Promise.all([abhaken(id), abhaken(id)]);
        expect(gleichzeitig.every((ergebnis) => ergebnis.ok)).toBe(true);
        await expect(abhaken(id, false)).resolves.toMatchObject({ ok: true });
        await expect(abhaken(id)).resolves.toMatchObject({ ok: true });

        expect((await f.item(id)).doneAt).toBeInstanceOf(Date);
        const ereignis = await ereignisse(id);
        expect(ereignis).toMatchObject([
          {
            event: `workflow.step.${event}`,
            status: 'PENDING',
            payload: { itemId: id, clientId: f.clientId, tenantId: f.tenantId, kind },
            deliveries: [{ endpointId, status: 'PENDING' }],
          },
        ]);
        expect(m.add).toHaveBeenCalledOnce();
        expect(await handoff(id)).toMatchObject({
          actorStaffId: f.staffId,
          enqueuedAt: expect.any(Date),
          outboxId: ereignis[0]!.id,
        });
        expect((await f.audits(id)).map((a) => a.after)).toEqual([
          { kind, n8nEvent: event },
          { kind },
          { kind },
        ]);
      },
    );

    it('ohne Route bleibt die Aufgabe erledigt; erneutes Abhaken sendet nach', async () => {
      const event = neuesEvent();
      const { id } = await f.schritt('TASK', {}, { n8nEvent: event });
      await expect(abhaken(id)).resolves.toMatchObject({ ok: true });
      expect((await f.item(id)).doneAt).toBeInstanceOf(Date);
      expect(await handoff(id)).toMatchObject({
        enqueuedAt: null,
        lastError: expect.stringMatching(/nicht abonniert/),
      });
      await verbucht(id, 'SKIPPED');

      await route(event);
      await abhaken(id, false);
      await expect(abhaken(id)).resolves.toMatchObject({ ok: true });
      expect(await ereignisse(id)).toMatchObject([
        { status: 'PENDING', deliveries: [{ status: 'PENDING' }] },
      ]);
      expect(await handoff(id)).toMatchObject({ enqueuedAt: expect.any(Date), settledAt: null });
    });

    it('nicht abhakbar, ohne Ausführung erledigt oder ohne Ereignis: nichts geht hinaus', async () => {
      const event = neuesEvent();
      await route(event);
      const pausiert = await f.schritt('TASK', {}, { n8nEvent: event });
      await f.owner.workflowInstance.update({
        where: { id: pausiert.instanceId },
        data: { status: 'PAUSED' },
      });
      await expect(abhaken(pausiert.id)).resolves.toMatchObject({ ok: false });

      const ohneDokument = await f.schritt('DOCUMENT_UPLOAD', {}, { n8nEvent: event });
      await expect(abhaken(ohneDokument.id)).resolves.toMatchObject({ ok: false });
      await expect(
        completeItemWithoutExecutionAction({ id: ohneDokument.id, reason: 'Liegt schon vor.' }),
      ).resolves.toMatchObject({ ok: true });

      const ohneEreignis = await f.schritt('TASK', {});
      await expect(abhaken(ohneEreignis.id)).resolves.toMatchObject({ ok: true });

      for (const { id } of [pausiert, ohneDokument, ohneEreignis]) {
        expect(await handoff(id)).toBeNull();
      }
      expect(m.add).not.toHaveBeenCalled();
    });

    it('beim Anstoßen gesendete Schritte senden beim erneuten Abhaken nicht noch einmal', async () => {
      const event = neuesEvent();
      await route(event);
      const { id } = await f.schritt('N8N_TRIGGER', {}, { n8nEvent: event });
      await expect(executeItemAction({ id })).resolves.toMatchObject({ ok: true });
      await abhaken(id, false);
      await expect(abhaken(id)).resolves.toMatchObject({ ok: true });
      expect(m.add).toHaveBeenCalledOnce();
    });
  });

  it('ohne Ausführung erledigt, zurückgesetzt, angestoßen: der Schritt sendet doch noch', async () => {
    const event = neuesEvent();
    const { id } = await f.schritt('N8N_TRIGGER', {}, { n8nEvent: event });
    await executeItemAction({ id });
    await expect(
      completeItemWithoutExecutionAction({ id, reason: 'Automation entfällt.' }),
    ).resolves.toMatchObject({ ok: true });
    expect(await handoff(id)).toMatchObject({ settledStatus: 'SKIPPED', enqueuedAt: null });

    await route(event);
    await toggleItemDoneAction({ id, done: false });
    await expect(executeItemAction({ id })).resolves.toMatchObject({ ok: true });

    expect(await handoff(id)).toMatchObject({ settledStatus: null, enqueuedAt: expect.any(Date) });
    expect(await ereignisse(id)).toMatchObject([{ status: 'PENDING', deliveries: [{}] }]);
    expect(m.add).toHaveBeenCalledOnce();
  });
});
