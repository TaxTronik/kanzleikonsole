// Fachkatalog: MAIL-OUTBOX-001
//
// Ein einzelner defekter Versandauftrag hält die Zustellung nicht auf. Verweist
// ein hängender Auftrag auf einen gelöschten Vorgang, lehnt der
// Notification-Trigger den Kanzlei-Hinweis ab; der Hinweis hängt dann am
// Mandanten. Jeder andere Fehler wird je Auftrag protokolliert, die übrigen
// gehen hinaus, und der Lauf endet als Fehler. Gegen PostgreSQL, Versand als
// Attrappe; nur mit WORKER_DB_TEST=1 bzw. DB_TESTS=1.

import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { enqueueDirectMailTx } from '@taxtronik/mail/outbox';
import {
  assertLoopbackDatabases,
  createStaffFixture,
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

vi.mock('../../logger', () => ({
  log: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

import { prismaOwner } from '../../prisma-owner';
import { withWorkerTenantContext } from '../../tenant-context';
import { notify } from '../../notify';
import { TenantRun } from '../../tenant-run';
import { anwendungAbgewiesen } from '@taxtronik/db/testing/db-fehler';
import {
  MAIL_OUTBOX_IN_FLIGHT_TIMEOUT_MS,
  MAIL_OUTBOX_MAX_ATTEMPTS,
  processMailOutbox,
  type MailOutboxDeliveryDeps,
} from '../mail-outbox';

(enabled ? describe : describe.skip)('mail-outbox: defekter Auftrag neben gesunden', () => {
  let tenantId = '';
  let clientId = '';
  let handoverId = '';
  const sendTemplateMail = vi.fn();
  const runAtomic = vi.fn<MailOutboxDeliveryDeps['runAtomic']>();
  const deps: MailOutboxDeliveryDeps = {
    db: prismaOwner,
    runAtomic: runAtomic as MailOutboxDeliveryDeps['runAtomic'],
    sendTemplateMail,
    notifyClientContacts: vi.fn(),
    loadAttachment: vi.fn(),
    notifyStaff: (tx, input) => notify(tx, input),
    log: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
  };

  async function enqueue(resource?: { type: 'request'; id: string }): Promise<string> {
    return withWorkerTenantContext(tenantId, (tx) =>
      enqueueDirectMailTx(
        tx,
        {
          tenantId,
          clientId,
          purpose: 'handover-ready',
          resource: resource ?? { type: 'client_handover', id: handoverId },
          staffHref: resource ? `/staff/requests/${resource.id}` : `/staff/clients/${clientId}`,
        },
        {
          slug: 'handover-ready',
          to: 'max@example.test',
          vars: { label: 'Belege' },
          fallback: { subject: 'Abholbereit', bodyMd: '{{label}}' },
        },
      ),
    );
  }

  /** Auftrag, dessen Versandversuch seit über 30 Minuten nicht abgeschlossen ist. */
  async function strand(id: string): Promise<void> {
    await prismaOwner.mailOutbox.update({
      where: { id },
      data: {
        status: 'SENDING',
        attemptCount: 1,
        nextAttemptAt: null,
        lastAttemptAt: new Date(Date.now() - MAIL_OUTBOX_IN_FLIGHT_TIMEOUT_MS - 60_000),
      },
    });
  }

  const run = () => processMailOutbox(deps, { tenantId });
  const status = async (id: string) =>
    (await prismaOwner.mailOutbox.findUniqueOrThrow({ where: { id }, select: { status: true } }))
      .status;
  const hints = () =>
    prismaOwner.notification.findMany({
      where: { tenantId },
      select: { kind: true, resourceType: true, resourceId: true, href: true },
    });

  beforeAll(async () => {
    tenantId = await createTenantFixture(prismaOwner, 'outbox-isolation');
    const staffId = await createStaffFixture(prismaOwner, tenantId, {
      name: 'outbox-isolation',
      role: 'ADMIN',
    });
    clientId = (
      await prismaOwner.client.create({
        data: { tenantId, name: 'Max Beispiel GmbH', kind: 'JURPERS' },
      })
    ).id;
    handoverId = (
      await prismaOwner.clientHandover.create({
        data: { tenantId, clientId, label: 'Belege', createdByStaff: staffId, status: 'READY' },
      })
    ).id;
  });

  beforeEach(async () => {
    vi.clearAllMocks();
    runAtomic.mockImplementation((tenant, fn) => withWorkerTenantContext(tenant, fn));
    sendTemplateMail.mockResolvedValue({ ok: true, sentViaTemplate: true });
    await prismaOwner.mailOutbox.deleteMany({ where: { tenantId } });
    await prismaOwner.notification.deleteMany({ where: { tenantId } });
  });

  afterAll(async () => {
    if (enabled) await deleteTenantFixtures(prismaOwner, [tenantId]);
  });

  it('eskaliert einen hängenden Auftrag ohne Vorgang am Mandanten und versendet den nächsten', async () => {
    const stranded = await enqueue({ type: 'request', id: randomUUID() });
    await strand(stranded);
    const healthy = await enqueue();

    await expect(run()).resolves.toMatchObject({ escalated: 1, processed: 1, providerAccepted: 1 });

    expect(await status(stranded)).toBe('UNKNOWN');
    expect(await status(healthy)).toBe('PROVIDER_ACCEPTED');
    expect(await hints()).toEqual([
      {
        kind: 'SYSTEM_MAIL_FAILED',
        resourceType: 'client',
        resourceId: clientId,
        href: `/staff/clients/${clientId}`,
      },
    ]);
  });

  it('beendet auch den letzten gescheiterten Versuch ohne Vorgang mit Hinweis am Mandanten', async () => {
    const id = await enqueue({ type: 'request', id: randomUUID() });
    await prismaOwner.mailOutbox.update({
      where: { id },
      data: { attemptCount: MAIL_OUTBOX_MAX_ATTEMPTS - 1 },
    });
    sendTemplateMail.mockResolvedValue({ ok: false, sentViaTemplate: true });

    await expect(run()).resolves.toMatchObject({ processed: 1, escalated: 1 });

    expect(await status(id)).toBe('FAILED');
    expect(await hints()).toEqual([
      expect.objectContaining({ resourceType: 'client', resourceId: clientId }),
    ]);
  });

  it('versendet trotz gescheiterter Eskalation und beendet den Lauf danach als Fehler', async () => {
    const stranded = await enqueue();
    await strand(stranded);
    const healthy = await enqueue();
    runAtomic.mockRejectedValueOnce(new Error('connection terminated'));

    await anwendungAbgewiesen(
      run(),
      `mail-outbox-deliver: 1 Eintrag fehlgeschlagen (${tenantId}: connection terminated)`,
    );

    expect(await status(stranded)).toBe('SENDING');
    expect(await status(healthy)).toBe('PROVIDER_ACCEPTED');
    expect(sendTemplateMail).toHaveBeenCalledTimes(1);
    expect(await hints()).toEqual([]);
  });

  it('versendet nach einem Auftrag, der sich nicht beanspruchen lässt, den nächsten genau einmal', async () => {
    const broken = await enqueue();
    await prismaOwner.mailOutbox.update({
      where: { id: broken },
      data: { nextAttemptAt: new Date(Date.now() - 60_000) },
    });
    const healthy = await enqueue();
    runAtomic.mockRejectedValueOnce(new Error('connection terminated'));

    await anwendungAbgewiesen(run(), 'mail-outbox-deliver: 1 Eintrag fehlgeschlagen');

    expect(await status(broken)).toBe('QUEUED');
    expect(await status(healthy)).toBe('PROVIDER_ACCEPTED');
    expect(sendTemplateMail).toHaveBeenCalledTimes(1);

    // Der nächste Lauf holt den Auftrag nach, der versendete bleibt unberührt.
    await expect(run()).resolves.toMatchObject({ providerAccepted: 1 });
    expect(await status(broken)).toBe('PROVIDER_ACCEPTED');
    expect(sendTemplateMail).toHaveBeenCalledTimes(2);
  });

  it('eskaliert hinter einem ganzen Batch nicht eskalierbarer Versuche die übrigen', async () => {
    const broken = [await enqueue(), await enqueue()];
    const stranded = await enqueue();
    for (const id of [...broken, stranded]) await strand(id);
    await prismaOwner.mailOutbox.updateMany({
      where: { id: { in: broken } },
      data: { lastAttemptAt: new Date(Date.now() - 2 * MAIL_OUTBOX_IN_FLIGHT_TIMEOUT_MS) },
    });
    const failure = new Error('connection terminated');
    runAtomic.mockRejectedValueOnce(failure).mockRejectedValueOnce(failure);

    const tenantRun = new TenantRun('mail-outbox-deliver');
    const failedIds = new Set<string>();
    const batch = () =>
      processMailOutbox(deps, { tenantId, batchSize: 2, run: tenantRun, failedIds });
    await expect(batch()).resolves.toMatchObject({ escalated: 0 });
    expect([...failedIds].sort()).toEqual([...broken].sort());
    await expect(batch()).resolves.toMatchObject({ escalated: 1 });

    expect(await status(stranded)).toBe('UNKNOWN');
    expect(await Promise.all(broken.map(status))).toEqual(['SENDING', 'SENDING']);
    expect(sendTemplateMail).not.toHaveBeenCalled();
  });

  it('erreicht hinter einem ganzen Batch nicht beanspruchbarer Aufträge die gesunden', async () => {
    const broken = [await enqueue(), await enqueue()];
    await prismaOwner.mailOutbox.updateMany({
      where: { id: { in: broken } },
      data: { nextAttemptAt: new Date(Date.now() - 60_000) },
    });
    const healthy = await enqueue();
    const failure = new Error('connection terminated');
    runAtomic.mockRejectedValueOnce(failure).mockRejectedValueOnce(failure);

    const tenantRun = new TenantRun('mail-outbox-deliver');
    const failedIds = new Set<string>();
    const batch = () =>
      processMailOutbox(deps, { tenantId, batchSize: 2, run: tenantRun, failedIds });
    await expect(batch()).resolves.toMatchObject({ processed: 0 });
    await expect(batch()).resolves.toMatchObject({ providerAccepted: 1 });

    expect([...failedIds].sort()).toEqual([...broken].sort());
    expect(tenantRun.failed).toBe(2);
    expect(await status(healthy)).toBe('PROVIDER_ACCEPTED');
    expect(await Promise.all(broken.map(status))).toEqual(['QUEUED', 'QUEUED']);
  });
});
