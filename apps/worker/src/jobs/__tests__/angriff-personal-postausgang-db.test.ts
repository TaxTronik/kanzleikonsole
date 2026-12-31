// Fachkatalog: MAIL-OUTBOX-001, ACCESS-CLIENT-MODE-001, DOC-UPLOAD-JOURNAL-001
//
// Versandaufträge legt Personal für jeden Mandanten an, den es öffnen darf. Der Versand
// lädt den Anhang als Owner. Ein Auftrag beim eigenen Mandanten darf deshalb kein
// Dokument eines gesperrten Mandanten verschicken und keines, das die Virenprüfung nicht
// freigegeben hat. Gegen PostgreSQL, Versand und Objektspeicher als Attrappe; nur mit
// DB_TESTS=1.

import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { withTenantContext } from '@taxtronik/db';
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

dbSuite('ACCESS-CLIENT-MODE-001: Anhang eines Versandauftrags', () => {
  let tenantId = '';
  let staffId = '';
  let eigenerId = '';
  const fassung: Record<'eigene' | 'gesperrte', string> = { eigene: '', gesperrte: '' };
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
        storageKey: `tenants/${tenantId}/none/${randomUUID()}`,
        sha256: Buffer.alloc(32, 1),
        sizeBytes: 1n,
        ...pruefung,
        createdById: staffId,
      },
    });
    return id;
  };

  /** Auftrag beim eigenen Mandanten, als App-Rolle im Kontext der Person; Zahl der Anhänge. */
  const versandt = async (documentVersionId: string) => {
    sendTemplateMail.mockClear();
    await withTenantContext({ tenantId, actorId: staffId, actorType: 'STAFF' }, async (tx) => {
      expect(await tx.document.count({ where: { title: 'gesperrt' } })).toBe(0);
      await tx.mailOutbox.create({
        data: {
          tenantId,
          clientId: eigenerId,
          kind: 'DIRECT',
          purpose: 'probe',
          resourceType: 'client',
          resourceId: eigenerId,
          staffHref: `/staff/clients/${eigenerId}`,
          payload: {
            v: 1,
            slug: 'handover-ready',
            to: 'extern@example.test',
            vars: {},
            fallback: { subject: 'Probe', bodyMd: 'Probe' },
            attachments: [{ documentVersionId, filename: 'anhang.pdf' }],
          },
        },
      });
    }).catch(() => undefined);
    await processMailOutbox({ ...mailOutboxDeliveryDeps(), sendTemplateMail }, { tenantId }).catch(
      () => undefined,
    );
    return sendTemplateMail.mock.calls.flatMap(([mail]) => mail.attachments ?? []).length;
  };

  beforeAll(async () => {
    tenantId = await createTenantFixture(prismaOwner, 'angriff-postausgang');
    staffId = await createStaffFixture(prismaOwner, tenantId, { name: 'fremd' });
    eigenerId = await createActiveClientFixture(prismaOwner, tenantId, staffId, 'eigener');
    const gesperrterId = await createActiveClientFixture(
      prismaOwner,
      tenantId,
      staffId,
      'gesperrter',
    );
    await prismaOwner.client.update({ where: { id: gesperrterId }, data: { vertraulich: true } });
    fassung.eigene = await dokument(eigenerId, 'eigen');
    fassung.gesperrte = await dokument(gesperrterId, 'gesperrt');
  });

  afterAll(() => deleteTenantFixtures(prismaOwner, [tenantId]));

  it('versendet ein Dokument des eigenen Mandanten', async () => {
    expect(await versandt(fassung.eigene)).toBe(1);
  });

  it('versendet kein Dokument eines gesperrten Mandanten', async () => {
    expect(await versandt(fassung.gesperrte)).toBe(0);
  });

  it('versendet keine Lohnunterlage des eigenen Mandanten', async () => {
    const lohn = await dokument(eigenerId, 'lohn');
    await prismaOwner.document.updateMany({
      where: { versions: { some: { id: lohn } } },
      data: { requiresPayrollAccess: true },
    });
    expect(await versandt(lohn)).toBe(0);
  });

  const auftrag = () =>
    prismaOwner.mailOutbox.findFirstOrThrow({
      where: { tenantId },
      orderBy: { createdAt: 'desc' },
      select: { id: true, status: true, nextAttemptAt: true, lastError: true, payload: true },
    });
  const fehlhinweise = () =>
    prismaOwner.notification.findMany({
      where: { tenantId, kind: 'SYSTEM_MAIL_FAILED' },
      select: { clientId: true, body: true },
    });
  beforeEach(() => prismaOwner.notification.deleteMany({ where: { tenantId } }));

  it.each([
    ['ausstehend', { scanStatus: 'PENDING', scanCompletedAt: null }],
    ['ohne Abschluss', { scanStatus: 'CLEAN', scanCompletedAt: null }],
  ])('stellt eine Mail mit Virenprüfung %s zurück und sendet sie danach', async (name, stand) => {
    const fassungId = await dokument(eigenerId, name, stand);
    expect(await versandt(fassungId)).toBe(0);
    expect(sendTemplateMail).not.toHaveBeenCalled();
    const zurueckgestellt = await auftrag();
    expect(zurueckgestellt).toMatchObject({
      status: 'RETRY_PENDING',
      nextAttemptAt: expect.any(Date),
      lastError: expect.stringContaining('Virenprüfung des Anhangs'),
    });
    expect(await fehlhinweise()).toEqual([]);

    await prismaOwner.documentVersion.update({
      where: { id: fassungId },
      data: { scanStatus: 'CLEAN', scanCompletedAt: new Date() },
    });
    await processMailOutbox(
      { ...mailOutboxDeliveryDeps(), sendTemplateMail },
      { tenantId, now: zurueckgestellt.nextAttemptAt! },
    );
    expect(sendTemplateMail).toHaveBeenCalledOnce();
    await expect(auftrag()).resolves.toMatchObject({ status: 'PROVIDER_ACCEPTED' });
  });

  it.each(['INFECTED', 'FAILED', 'unbekannt'])(
    'versendet einen Anhang mit Prüfergebnis %s nicht und meldet das der Kanzlei',
    async (scanStatus) => {
      const fassungId = await dokument(eigenerId, scanStatus, {
        scanStatus,
        scanCompletedAt: new Date(),
      });
      expect(await versandt(fassungId)).toBe(0);
      expect(sendTemplateMail).not.toHaveBeenCalled();
      await expect(auftrag()).resolves.toMatchObject({
        status: 'FAILED',
        lastError: expect.stringContaining('Virenprüfung'),
      });
      expect(await fehlhinweise()).toEqual([
        { clientId: eigenerId, body: expect.stringContaining('nicht freigegeben') },
      ]);
    },
  );
});
