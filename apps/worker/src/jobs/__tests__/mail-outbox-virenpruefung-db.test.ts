// Fachkatalog: MAIL-OUTBOX-001, DOC-UPLOAD-JOURNAL-001
//
// Aufträge mit Anhang über mehrere Versuche und mit mehreren Anhängen.

import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { withTenantContext } from '@taxtronik/db';
import { enqueueDirectMailTx } from '@taxtronik/mail/outbox';
import { dbSuite } from '@taxtronik/db/testing/db-suite';
import {
  createActiveClientFixture,
  createStaffFixture,
  createTenantFixture,
  deleteTenantFixtures,
} from '../../__tests__/app-role-db';

vi.mock('../../logger', () => ({
  log: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));
vi.mock('../../worker-factory', () => ({ createWorker: vi.fn(() => ({})) }));
vi.mock('../../queues', () => ({ connection: {} }));
vi.mock('@taxtronik/storage', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@taxtronik/storage')>()),
  fetchVerifiedObjectBytes: vi.fn(async (ort: { key: string }) => Buffer.from(ort.key)),
}));

import { prismaOwner } from '../../prisma-owner';
import { processMailOutbox } from '../mail-outbox';
import { mailOutboxDeliveryDeps } from '../mail-outbox-deliver';

dbSuite('MAIL-OUTBOX-001: Virenprüfung über mehrere Versuche', () => {
  let tenantId = '';
  let staffId = '';
  let clientId = '';
  let handoverId = '';
  const sendTemplateMail = vi.fn(async (_mail: { attachments?: unknown[] }) => ({
    ok: true,
    sentViaTemplate: true,
    uncertainFailure: false,
  }));

  const dokument = async (
    clientId: string,
    name: string,
    pruefung: { scanStatus: string; scanCompletedAt: Date | null } = {
      scanStatus: 'CLEAN',
      scanCompletedAt: new Date(),
    },
  ) => {
    const { id: documentId } = await prismaOwner.document.create({
      data: {
        tenantId,
        clientId,
        title: name,
        classification: 'GENERAL',
        mimeType: 'application/pdf',
      },
    });
    const { id } = await prismaOwner.documentVersion.create({
      data: {
        documentId,
        versionNo: 1,
        storageBucket: 'general',
        storageKey: `tenants/${tenantId}/none/${name}`,
        sha256: Buffer.alloc(32, 1),
        sizeBytes: 1n,
        ...pruefung,
        createdById: staffId,
      },
    });
    return id;
  };

  /** Legt den Auftrag wie die Anwendung an: App-Rolle, echte Einreihung. */
  const einreihen = (fassungen: string[]) =>
    withTenantContext({ tenantId, actorId: staffId, actorType: 'STAFF' }, (tx) =>
      enqueueDirectMailTx(
        tx,
        {
          tenantId,
          clientId,
          purpose: 'handover-ready',
          resource: { type: 'client_handover', id: handoverId },
          staffHref: `/staff/clients/${clientId}`,
        },
        {
          slug: 'handover-ready',
          to: 'extern@example.test',
          vars: {},
          fallback: { subject: 'Probe', bodyMd: 'Probe' },
          attachments: fassungen.map((documentVersionId, i) => ({
            documentVersionId,
            filename: `anhang-${i}.pdf`,
          })),
        },
      ),
    );
  const auftrag = () =>
    prismaOwner.mailOutbox.findFirstOrThrow({
      where: { tenantId },
      orderBy: { createdAt: 'desc' },
      select: {
        id: true,
        status: true,
        nextAttemptAt: true,
        attemptCount: true,
        scanWaitMinutes: true,
      },
    });
  const hinweise = () =>
    prismaOwner.notification.count({ where: { tenantId, kind: 'SYSTEM_MAIL_FAILED' } });
  const senden = (now?: Date) =>
    processMailOutbox({ ...mailOutboxDeliveryDeps(), sendTemplateMail }, { tenantId, now });
  const LAEUFT = { scanStatus: 'PENDING', scanCompletedAt: null };

  beforeAll(async () => {
    tenantId = await createTenantFixture(prismaOwner, 'mail-virenpruefung');
    staffId = await createStaffFixture(prismaOwner, tenantId, { name: 'zustaendig' });
    clientId = await createActiveClientFixture(prismaOwner, tenantId, staffId, 'eigener');
    ({ id: handoverId } = await prismaOwner.clientHandover.create({
      data: { tenantId, clientId, label: 'Belege', status: 'READY', createdByStaff: staffId },
    }));
  });
  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() });
    sendTemplateMail.mockClear();
    await prismaOwner.mailOutbox.deleteMany({ where: { tenantId } });
    await prismaOwner.notification.deleteMany({ where: { tenantId } });
  });
  afterEach(() => {
    vi.useRealTimers();
  });
  afterAll(() => deleteTenantFixtures(prismaOwner, [tenantId]));

  it('wird der Anhang erst beim zweiten Versuch als infiziert gemeldet, geht nichts hinaus', async () => {
    const id = await dokument(clientId, 'spaeter-infiziert', LAEUFT);
    await einreihen([id]);
    await senden();
    const erster = await auftrag();
    expect(erster.status).toBe('RETRY_PENDING');
    await prismaOwner.documentVersion.update({
      where: { id },
      data: { scanStatus: 'INFECTED', scanCompletedAt: new Date() },
    });
    await senden(erster.nextAttemptAt!);
    expect(sendTemplateMail).not.toHaveBeenCalled();
    expect((await auftrag()).status).toBe('FAILED');
    expect(await hinweise()).toBe(1);
  });

  it.each([
    ['ausstehend', LAEUFT, 'RETRY_PENDING', 0],
    ['infiziert', { scanStatus: 'INFECTED', scanCompletedAt: new Date() }, 'FAILED', 1],
  ])('ein zweiter Anhang %s hält auch den sauberen zurück', async (name, stand, status, zahl) => {
    const sauber = await dokument(clientId, `sauber-${name}`);
    await einreihen([sauber, await dokument(clientId, name, stand)]);
    await senden();
    expect(sendTemplateMail).not.toHaveBeenCalled();
    expect((await auftrag()).status).toBe(status);
    expect(await hinweise()).toBe(zahl);
  });

  /** Lässt den Worker laufen, sobald der Auftrag wieder fällig ist, höchstens bis `ende`. */
  const warten = async (ende: number) => {
    for (;;) {
      const { status, nextAttemptAt } = await auftrag();
      if (status !== 'RETRY_PENDING' || nextAttemptAt!.getTime() > ende) return;
      vi.setSystemTime(nextAttemptAt!);
      await senden(nextAttemptAt!);
    }
  };
  const STUNDE = 60 * 60_000;
  const sauber = (id: string) =>
    prismaOwner.documentVersion.update({
      where: { id },
      data: { scanStatus: 'CLEAN', scanCompletedAt: new Date() },
    });

  it('fällt der Scanner drei Stunden aus, geht die Mail danach hinaus', async () => {
    const id = await dokument(clientId, 'spaeter-sauber', LAEUFT);
    await einreihen([id]);
    const beginn = Date.now();
    await senden();
    await warten(beginn + 3 * STUNDE);
    expect(await auftrag()).toMatchObject({ status: 'RETRY_PENDING', attemptCount: 0 });
    expect(await hinweise()).toBe(0);
    await sauber(id);
    await warten(beginn + 4 * STUNDE);
    expect(sendTemplateMail).toHaveBeenCalledTimes(1);
    expect(await auftrag()).toMatchObject({ status: 'PROVIDER_ACCEPTED', attemptCount: 1 });
  });

  it('endet die Prüfung nie, endet der Auftrag nach 24 Stunden mit genau einem Hinweis', async () => {
    await einreihen([await dokument(clientId, 'nie-fertig', LAEUFT)]);
    const beginn = Date.now();
    await senden();
    await warten(beginn + 23.5 * STUNDE);
    expect(await auftrag()).toMatchObject({ status: 'RETRY_PENDING', attemptCount: 0 });
    await warten(beginn + 48 * STUNDE);
    const dauer = Date.now() - beginn;
    expect((await auftrag()).status).toBe('FAILED');
    expect(dauer).toBeGreaterThanOrEqual(24 * STUNDE);
    expect(dauer).toBeLessThanOrEqual(24.5 * STUNDE);
    expect(await hinweise()).toBe(1);
    expect(sendTemplateMail).not.toHaveBeenCalled();
  });

  it('wird der Anhang in der letzten Stunde sauber, geht die Mail hinaus', async () => {
    const id = await dokument(clientId, 'spaet', LAEUFT);
    await einreihen([id]);
    const beginn = Date.now();
    await senden();
    await warten(beginn + 23.9 * STUNDE);
    await sauber(id);
    await warten(beginn + 26 * STUNDE);
    expect(await auftrag()).toMatchObject({ status: 'PROVIDER_ACCEPTED' });
    expect(sendTemplateMail).toHaveBeenCalledTimes(1);
  });

  it('stand der Server 30 Stunden, wartet die Mail danach auf die nachgeholte Prüfung', async () => {
    const id = await dokument(clientId, 'server-aus', LAEUFT);
    await einreihen([id]);
    // Worker und Virenprüfung laufen erst jetzt wieder an: Der erste Versuch trifft auf die offene Prüfung.
    vi.setSystemTime(Date.now() + 30 * STUNDE);
    await senden(new Date());
    expect(await auftrag()).toMatchObject({ status: 'RETRY_PENDING', attemptCount: 0 });
    await sauber(id);
    vi.setSystemTime(Date.now() + STUNDE);
    await senden(new Date());
    expect(sendTemplateMail).toHaveBeenCalledTimes(1);
  });

  it('steht der Server während des Wartens, bleibt der Rest der 24 Stunden', async () => {
    await einreihen([await dokument(clientId, 'unterbrochen', LAEUFT)]);
    await senden();
    await warten(Date.now() + 10 * STUNDE);
    vi.setSystemTime(Date.now() + 30 * STUNDE);
    const wiederDa = Date.now();
    await senden(new Date());
    await warten(wiederDa + 13 * STUNDE);
    expect(await auftrag()).toMatchObject({ status: 'RETRY_PENDING', attemptCount: 0 });
    await warten(wiederDa + 15 * STUNDE);
    expect((await auftrag()).status).toBe('FAILED');
  });

  it('steht der Server jede Nacht, geht die Mail nach fünf Tagen noch hinaus', async () => {
    const id = await dokument(clientId, 'nachts-aus', LAEUFT);
    await einreihen([id]);
    await senden();
    for (let tag = 0; tag < 5; tag += 1) {
      await warten(Date.now() + 4 * STUNDE);
      expect(await auftrag()).toMatchObject({ status: 'RETRY_PENDING' });
      vi.setSystemTime(Date.now() + 20 * STUNDE);
      if (tag === 4) await sauber(id);
      await senden(new Date());
    }
    expect(await auftrag()).toMatchObject({ status: 'PROVIDER_ACCEPTED' });
  });

  it('gescheiterte Zustellungen vor dem Warten bleiben gezählt', async () => {
    const id = await dokument(clientId, 'gemischt', LAEUFT);
    await einreihen([id]);
    const { id: outboxId } = await auftrag();
    await prismaOwner.mailOutbox.update({ where: { id: outboxId }, data: { attemptCount: 5 } });
    const beginn = Date.now();
    await senden();
    await warten(beginn + 3 * STUNDE);
    expect(await auftrag()).toMatchObject({ status: 'RETRY_PENDING', attemptCount: 5 });
    await sauber(id);
    sendTemplateMail.mockResolvedValueOnce({
      ok: false,
      sentViaTemplate: true,
      uncertainFailure: false,
      smtpUnreachable: true,
    } as never);
    await warten(beginn + 4 * STUNDE);
    expect(await auftrag()).toMatchObject({ status: 'FAILED' });
  });

  it('ein vor dem Update wartender Auftrag wartet weiter', async () => {
    await einreihen([await dokument(clientId, 'altbestand', LAEUFT)]);
    const { id: outboxId } = await auftrag();
    await prismaOwner.mailOutbox.update({
      where: { id: outboxId },
      data: { status: 'RETRY_PENDING', createdAt: new Date(Date.now() - 40 * STUNDE) },
    });
    await senden(new Date(Date.now() + 1000));
    expect(await auftrag()).toMatchObject({ status: 'RETRY_PENDING', scanWaitMinutes: 1 });
  });

  it('nach Ablauf geht „Erneut senden“ hinaus, sobald der Anhang sauber ist', async () => {
    const id = await dokument(clientId, 'nachgeholt', LAEUFT);
    await einreihen([id]);
    await senden();
    await warten(Date.now() + 25 * STUNDE);
    expect((await auftrag()).status).toBe('FAILED');
    const erneut = async () => {
      const { id: outboxId } = await auftrag();
      await withTenantContext(
        { tenantId, actorId: staffId, actorType: 'STAFF' },
        (tx) =>
          tx.$queryRaw`SELECT app.mail_outbox_resend(${outboxId}::uuid, 'FAILED'::public.mail_outbox_status, NULL)`,
      );
    };
    await erneut();
    await senden(new Date(Date.now() + 1000));
    expect((await auftrag()).status, 'Prüfung weiter offen').toBe('FAILED');
    await sauber(id);
    await erneut();
    vi.setSystemTime(Date.now() + 5000);
    await senden(new Date());
    expect(await auftrag()).toMatchObject({ status: 'PROVIDER_ACCEPTED' });
    expect(sendTemplateMail).toHaveBeenCalledTimes(1);
  });
});
