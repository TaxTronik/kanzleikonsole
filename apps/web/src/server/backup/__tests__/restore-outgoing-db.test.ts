// Fachkatalog: MAIL-OUTBOX-001, TAX-DEADLINE-AUTOREQUEST-001, WORKFLOW-LIFECYCLE-001
//
// Nach dem Restore wartet nichts mehr auf einen automatischen Versand: Aufträge
// aus der Sicherung stehen als unklar bereit und gehen erst nach einer
// ausdrücklichen Freigabe hinaus. Gegen PostgreSQL, begrenzt auf eine eigene
// Kanzlei; den ganzen Restore eines Dumps prüft scripts/ci/restore-altstand.sh.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { dbSuite } from '@taxtronik/db/testing/db-suite';
import type { StaffSession } from '@/server/auth/staff';
import type { WorkflowDbFixture } from '@/server/workflows/__tests__/workflow-db-fixture';

const m = vi.hoisted(() => {
  // Außerhalb der Produktion plant der Kern sonst Zustellungen an die Test-URL.
  process.env.N8N_DELIVERY_MODE = 'production';
  return { session: null as StaffSession | null, add: vi.fn(async () => ({})) };
});
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('@/server/auth/staff', () => ({ staffAuth: async () => m.session }));
vi.mock('@/server/n8n/queue', () => ({ getN8nDeliverQueue: () => ({ add: m.add }) }));
vi.mock('@/server/container', async () => {
  const { EvidenceService, LocalTimestampAdapter } = await import('@taxtronik/evidence');
  return { evidenceService: new EvidenceService(new LocalTimestampAdapter()) };
});

import { prisma as app, withTenantContext } from '@taxtronik/db';
import { anwendungAbgewiesen } from '@taxtronik/db/testing/db-fehler';
import { executeItemAction } from '@/app/staff/(protected)/clients/[id]/workflows/actions';
import { resendMailOutboxTx } from '@/server/mail/resend';
import { workflowDbFixture } from '@/server/workflows/__tests__/workflow-db-fixture';
import { heldDispatchesReport, holdWaitingDispatches } from '../restore-outgoing';

const NICHTS = {
  ...{ mails: 0, loginLinks: 0, signingCodes: 0 },
  ...{ autoRequests: 0, n8nDeliveries: 0, n8nEvents: 0 },
};

dbSuite('beim Sichern wartender Versand', () => {
  let f!: WorkflowDbFixture;
  let endpointId: string;

  const hold = () => holdWaitingDispatches(f.owner, { tenantId: f.tenantId });
  const hinweise = (resourceId: string) =>
    f.owner.notification.findMany({
      where: { tenantId: f.tenantId, resourceId, readAt: null },
      select: { kind: true, resourceType: true, staffId: true, href: true },
    });
  const anforderung = (data: object = {}) =>
    f.owner.request.create({
      data: {
        tenantId: f.tenantId,
        clientId: f.clientId,
        title: 'Unterlagen',
        description: 'Bitte Unterlagen hochladen.',
        createdByStaff: f.staffId,
        ...data,
      },
      select: { id: true },
    });
  const mail = (resourceId: string, data: object = {}) =>
    f.owner.mailOutbox.create({
      data: {
        tenantId: f.tenantId,
        clientId: f.clientId,
        kind: 'CLIENT_CONTACTS',
        purpose: 'request-opened',
        resourceType: 'request',
        resourceId,
        staffHref: `/staff/requests/${resourceId}`,
        payload: { templateSlug: 'request-opened' },
        ...data,
      },
      select: { id: true },
    });
  const gelesen = (id: string) => f.owner.mailOutbox.findUniqueOrThrow({ where: { id } });

  beforeAll(async () => {
    f = await workflowDbFixture();
    m.session = f.session;
    const { id: connectionId } = await f.owner.n8nConnection.create({
      data: {
        tenantId: f.tenantId,
        name: 'n8n',
        kind: 'SELF_HOSTED',
        routingMode: 'EXPLICIT',
        enabled: true,
        signingSecretEncrypted: 'v3:synthetisch',
      },
    });
    ({ id: endpointId } = await f.owner.n8nWebhookEndpoint.create({
      data: {
        tenantId: f.tenantId,
        connectionId,
        name: 'Route',
        productionUrl: 'https://n8n.example.test/webhook/beispiel',
        enabled: true,
        subscriptions: { create: { event: 'workflow.step.beispiel' } },
      },
    }));
  });
  afterAll(async () => f?.close());

  it('hält wartende E-Mails an, meldet sie einmal und lässt sie bewusst erneut senden', async () => {
    const { id: requestId } = await anforderung();
    const wartend = await mail(requestId);
    const wiederholung = await mail(requestId, {
      status: 'RETRY_PENDING',
      attemptCount: 2,
      lastAttemptAt: new Date(),
      secretVarsEnc: 'v3:synthetisch',
    });
    const begonnen = await mail(requestId, {
      status: 'SENDING',
      attemptCount: 1,
      nextAttemptAt: null,
      lastAttemptAt: new Date(),
    });
    const angenommen = await mail(requestId, {
      status: 'PROVIDER_ACCEPTED',
      attemptCount: 1,
      nextAttemptAt: null,
      lastAttemptAt: new Date(),
      acceptedAt: new Date(),
      payload: {},
    });

    expect(await hold()).toEqual({ ...NICHTS, mails: 2 });
    for (const [id, attemptCount] of [
      [wartend.id, 0],
      [wiederholung.id, 2],
    ] as const) {
      expect(await gelesen(id)).toMatchObject({
        status: 'UNKNOWN',
        attemptCount,
        nextAttemptAt: null,
        escalatedAt: expect.any(Date),
        lastError: expect.stringContaining('wiederhergestellten Sicherung'),
        payload: { templateSlug: 'request-opened' },
      });
    }
    expect((await gelesen(wiederholung.id)).secretVarsEnc).toBe('v3:synthetisch');
    expect((await gelesen(begonnen.id)).status).toBe('SENDING');
    expect((await gelesen(angenommen.id)).status).toBe('PROVIDER_ACCEPTED');
    const gemeldet = [
      {
        kind: 'SYSTEM_MAIL_FAILED',
        resourceType: 'request',
        staffId: null,
        href: `/staff/requests/${requestId}`,
      },
    ];
    expect(await hinweise(requestId)).toEqual(gemeldet);

    // Ein zweiter Restore-Lauf findet nichts mehr und meldet nichts doppelt.
    expect(await hold()).toEqual(NICHTS);
    expect(await hinweise(requestId)).toEqual(gemeldet);

    const actor = { actorType: 'STAFF', actorId: f.staffId, tenantId: f.tenantId } as const;
    await withTenantContext(actor, (tx) =>
      resendMailOutboxTx(
        tx,
        { session: f.session, tenantId: f.tenantId, staffId: f.staffId, ctx: actor } as never,
        {
          purpose: 'request-opened',
          resourceType: 'request',
          resourceId: requestId,
          outboxIds: [wartend.id],
          confirmUncertain: true,
        },
        new Date(),
      ),
    );
    expect(await gelesen(wartend.id)).toMatchObject({ status: 'QUEUED', attemptCount: 0 });
    await f.owner.mailOutbox.deleteMany({ where: { id: wartend.id } });
  });

  it('entfernt Inhalt und Code einer wartenden Mitteilung des Tax-CMS', async () => {
    const { id } = await mail(randomUUID(), {
      kind: 'DIRECT',
      purpose: 'tcms-freigabe-code',
      resourceType: 'tcms_nachricht',
      staffHref: `/staff/clients/${f.clientId}`,
      secretVarsEnc: 'v3:synthetisch',
    });
    expect(await hold()).toEqual({ ...NICHTS, mails: 1 });
    expect(await gelesen(id)).toMatchObject({
      status: 'UNKNOWN',
      payload: {},
      secretVarsEnc: null,
    });
  });

  it('hält die Mail zu einer automatischen Anforderung an, eine beendete bleibt dem Worker', async () => {
    const termin = async (period: string, status: 'OPEN' | 'CLOSED') => {
      const deadline = await f.owner.taxDeadline.create({
        data: {
          tenantId: f.tenantId,
          clientId: f.clientId,
          kind: 'USTA_MONATLICH',
          period,
          dueDate: new Date('2026-10-12T00:00:00Z'),
        },
        select: { id: true },
      });
      await f.owner.$transaction(async (tx) => {
        const request = await tx.request.create({
          data: {
            tenantId: f.tenantId,
            clientId: f.clientId,
            title: 'Umsatzsteuer',
            description: 'Bitte Unterlagen hochladen.',
            createdByStaff: f.staffId,
            status,
            taxDeadlineId: deadline.id,
          },
        });
        await tx.taxDeadline.update({
          where: { id: deadline.id },
          data: {
            requestId: request.id,
            autoRequestNotificationStatus: 'QUEUED',
            autoRequestNotificationNextAttemptAt: new Date(),
          },
        });
      });
      return deadline.id;
    };
    const offen = await termin('2026-08', 'OPEN');
    const beendet = await termin('2026-09', 'CLOSED');

    expect(await hold()).toEqual({ ...NICHTS, autoRequests: 1 });
    const stand = (id: string) => f.owner.taxDeadline.findUniqueOrThrow({ where: { id } });
    expect(await stand(offen)).toMatchObject({
      autoRequestNotificationStatus: 'UNKNOWN',
      autoRequestNotificationAttemptCount: 0,
      autoRequestNotificationNextAttemptAt: null,
      autoRequestNotificationEscalatedAt: expect.any(Date),
    });
    expect((await stand(beendet)).autoRequestNotificationStatus).toBe('QUEUED');
    expect(await hinweise(offen)).toMatchObject([
      { kind: 'TAX_DEADLINE_NOTIFICATION_FAILED', resourceType: 'tax_deadline', staffId: null },
    ]);
    expect(await hold()).toEqual(NICHTS);
    // Der beendete Termin bliebe für die Läufe der Worker-Suiten fällig.
    await f.owner.taxDeadline.update({ where: { id: beendet }, data: { requestId: null } });
  });

  it('hält n8n-Zustellungen und nicht übergebene Ereignisse an', async () => {
    const ereignis = (deliveries: Array<'PENDING' | 'PROCESSING' | 'DELIVERED'>) =>
      f.owner.n8nOutbox.create({
        data: {
          tenantId: f.tenantId,
          event: 'request.created',
          payload: {},
          deliveries: {
            create: deliveries.map((status) => ({
              tenantId: f.tenantId,
              endpointNameSnapshot: 'Route',
              targetUrl: 'https://n8n.example.test/webhook/beispiel',
              status,
              ...(status === 'PROCESSING' ? { leaseToken: randomUUID() } : {}),
            })),
          },
        },
        select: { id: true },
      });
    const teilweise = await ereignis(['DELIVERED', 'PENDING', 'PROCESSING']);
    const ohneZustellung = await ereignis([]);
    const { id: itemId } = await f.schritt('N8N_TRIGGER', {}, { n8nEvent: 'beispiel' });
    const handoff = await f.owner.workflowN8nDispatch.create({
      data: {
        tenantId: f.tenantId,
        itemId,
        actorStaffId: f.staffId,
        event: 'workflow.step.beispiel',
        payload: { itemId },
      },
      select: { id: true },
    });
    // Ein E-Mail-Schritt vor seinem Abschluss löst noch kein Ereignis aus.
    const { id: mailItemId } = await f.schritt('CLIENT_EMAIL', {});
    await f.owner.workflowN8nDispatch.create({
      data: {
        tenantId: f.tenantId,
        itemId: mailItemId,
        actorStaffId: f.staffId,
        event: 'workflow.step.beispiel',
        payload: {},
      },
    });

    expect(await hold()).toEqual({ ...NICHTS, n8nDeliveries: 2, n8nEvents: 2 });
    const outbox = (id: string) =>
      f.owner.n8nOutbox.findUniqueOrThrow({
        where: { id },
        include: { deliveries: { orderBy: { status: 'asc' } } },
      });
    const nachher = await outbox(teilweise.id);
    expect(nachher.status).toBe('PARTIAL');
    expect(nachher.deliveries.map(({ status, leaseToken }) => [status, leaseToken])).toEqual(
      expect.arrayContaining([
        ['DELIVERED', null],
        ['FAILED', null],
        ['FAILED', null],
      ]),
    );
    expect(await outbox(ohneZustellung.id)).toMatchObject({ status: 'UNROUTED', deliveries: [] });
    const verbucht = () => f.owner.workflowN8nDispatch.findUniqueOrThrow({ where: { itemId } });
    const vorgemerkt = await verbucht();
    expect(vorgemerkt).toMatchObject({ enqueuedAt: null, settledStatus: 'UNROUTED' });
    expect(await outbox(vorgemerkt.outboxId!)).toMatchObject({
      status: 'UNROUTED',
      dedupeKey: `workflow-dispatch:${handoff.id}`,
      deliveries: [],
    });
    expect(
      (await f.owner.workflowN8nDispatch.findUniqueOrThrow({ where: { itemId: mailItemId } }))
        .settledAt,
    ).toBeNull();
    expect(await hold()).toEqual(NICHTS);

    // Bewusst erneut angestoßen entsteht genau eine Zustellung.
    expect(await executeItemAction({ id: itemId })).toMatchObject({ ok: true });
    expect(await outbox(vorgemerkt.outboxId!)).toMatchObject({
      status: 'PENDING',
      deliveries: [{ status: 'PENDING', endpointId }],
    });
  });

  it('Bestätigungscode: angefordert, aber nicht versendet, endet als fehlgeschlagen', async () => {
    const poa = await f.owner.powerOfAttorney.create({
      data: {
        ...{ tenantId: f.tenantId, clientId: f.clientId, createdByStaff: f.staffId },
        ...{ signerName: 'Kim Muster', signerEmail: 'muster-code@example.test' },
        ...{ subject: 'Probe', scope: 'Probe', validFrom: new Date('2026-01-01') },
      },
      select: { id: true },
    });
    const code = (data: object = {}) =>
      f.owner.poaSigningCode.create({
        data: {
          ...{ tenantId: f.tenantId, poaId: poa.id, tokenHash: 'a'.repeat(64) },
          ...{ requestedAt: new Date(), ...data },
        },
        select: { id: true },
      });
    const wartet = await code();
    const begonnen = await code({ status: 'SENDING', issuedAt: new Date() });

    expect(await hold()).toMatchObject({ signingCodes: 1 });
    const stand = ({ id }: { id: string }) =>
      f.owner.poaSigningCode.findUniqueOrThrow({ where: { id }, select: { status: true } });
    expect(await stand(wartet)).toEqual({ status: 'FAILED' });
    // Diesen Versuch wiederholt der Worker nie; die Unterschriftsseite nennt ihn ungewiss.
    expect(await stand(begonnen)).toEqual({ status: 'SENDING' });
    expect(await hold()).toMatchObject({ signingCodes: 0 });
  });

  it('verlangt eine Verbindung, die alle Kanzleien sieht', async () => {
    await anwendungAbgewiesen(holdWaitingDispatches(app), /Zeilensicherheit \(RLS\)/);
  });

  it('nennt in der Ausgabe des Restores nur, was angehalten wurde', () => {
    expect(heldDispatchesReport(NICHTS)).toBe('  Zum Sicherungszeitpunkt wartete kein Versand.\n');
    const report = heldDispatchesReport({ ...NICHTS, mails: 3, n8nEvents: 1 });
    expect(report).toContain('(Mandanten-E-Mails: 3, n8n-Ereignisse: 1)');
    expect(report).not.toContain('n8n-Zustellungen');
    expect(heldDispatchesReport({ ...NICHTS, loginLinks: 1, signingCodes: 2 })).toContain(
      '(Anmeldelinks: 1, Bestätigungscodes: 2)',
    );
  });
});
