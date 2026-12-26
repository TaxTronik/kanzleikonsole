// Fachkatalog: REQ-LIFECYCLE-001
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Prisma } from '@taxtronik/db/prisma-client';
import { ForbiddenError } from '@/server/actions/action-error';

const mocks = vi.hoisted(() => ({
  staffActionGuard: vi.fn(),
  withTenantContext: vi.fn(),
  assertClientAccessTx: vi.fn(),
  accessibleClientsWhereFor: vi.fn(),
  evidenceRecord: vi.fn(),
  resolveNotificationsTx: vi.fn(),
  enqueueClientContactsMailTx: vi.fn(),
  kickMailOutboxDelivery: vi.fn(),
  emitN8nEvent: vi.fn(),
  revalidatePath: vi.fn(),
  redirect: vi.fn(),
}));

vi.mock('next/navigation', () => ({ redirect: mocks.redirect }));
vi.mock('next/cache', () => ({ revalidatePath: mocks.revalidatePath }));
vi.mock('@taxtronik/db', () => ({ withTenantContext: mocks.withTenantContext }));
vi.mock('@taxtronik/db/notification', () => ({
  resolveNotificationsTx: mocks.resolveNotificationsTx,
}));
vi.mock('@taxtronik/config', () => ({ portalBaseUrl: 'https://portal.example.test' }));
vi.mock('@/server/logger', () => ({
  log: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() },
}));
vi.mock('@/server/container', () => ({ evidenceService: { record: mocks.evidenceRecord } }));
vi.mock('@/server/n8n/emit', () => ({ emitN8nEvent: mocks.emitN8nEvent }));
// F-08: echter Optionsbau der Mail „Anforderung eröffnet" (identisch zum
// Worker-Pfad), der Versandauftrag selbst ist eine Attrappe.
vi.mock('@/server/mail/dispatch', async () => ({
  requestOpenedMail: (await import('@taxtronik/mail')).requestOpenedMail,
}));
vi.mock('@/server/mail/outbox', () => ({
  enqueueClientContactsMailTx: mocks.enqueueClientContactsMailTx,
  kickMailOutboxDelivery: mocks.kickMailOutboxDelivery,
}));
vi.mock('@/server/auth/rbac', async () => ({
  // F-03: echtes Fehler-Mapping statt Nachbau (toActionError, Fehlerklassen).
  ...(await import('@/server/actions/to-action-error')),
  assertClientAccessTx: mocks.assertClientAccessTx,
  accessibleClientsWhereFor: mocks.accessibleClientsWhereFor,
}));
vi.mock('@/server/actions/staff-action', async () => ({
  ActionError: (await import('@/server/actions/action-error')).ActionError,
  staffActionGuard: mocks.staffActionGuard,
  // K-02: echter mehrphasiger Ablauf über dem Gate-Mock.
  staffAction: (
    await vi.importActual<typeof import('@/server/actions/action-runner')>(
      '@/server/actions/action-runner',
    )
  ).createActionRunner(mocks.staffActionGuard),
  parseFormData: (
    schema: {
      safeParse: (
        value: unknown,
      ) => { success: true; data: unknown } | { success: false; error: unknown };
    },
    formData: FormData,
  ) => {
    const parsed = schema.safeParse(Object.fromEntries(formData.entries()));
    if (parsed.success) return { ok: true, data: parsed.data };
    const fieldErrors: Record<string, string[]> = {};
    for (const issue of (
      parsed.error as { issues: Array<{ path: PropertyKey[]; message: string }> }
    ).issues) {
      const key = issue.path.join('.') || '_form';
      (fieldErrors[key] ??= []).push(issue.message);
    }
    return {
      ok: false,
      error: 'Bitte prüfen Sie die markierten Angaben.',
      errorCode: 'VALIDATION_ERROR',
      fieldErrors,
    };
  },
}));

import {
  addRequestInternalCommentAction,
  addStaffResponseAction,
  closeRequestAction,
  createQuickRequestAction,
  createRequestAction,
  reopenRequestAction,
} from '../actions';

const CLIENT_ID = '11111111-1111-4111-8111-111111111111';
const REQUEST_ID = '22222222-2222-4222-8222-222222222222';
const FORM_TEMPLATE_ID = '33333333-3333-4333-8333-333333333333';

function requestData(overrides: Record<string, string> = {}): FormData {
  const data = new FormData();
  data.set('requestId', REQUEST_ID);
  data.set('clientId', CLIENT_ID);
  data.set('title', 'Belege Juli');
  data.set('description', 'Bitte die Belege für Juli bereitstellen.');
  data.set('priority', 'HIGH');
  // Zeitzonenloser datetime-local-Stempel (Berlin-Wanduhr) — wie das native
  // <input type="datetime-local"> ihn seit dem Picker-Umbau liefert.
  data.set('dueAt', '2026-07-31T10:00');
  for (const [key, value] of Object.entries(overrides)) data.set(key, value);
  return data;
}

function makeTx() {
  return {
    $executeRaw: vi.fn(),
    requestTemplate: { findFirst: vi.fn() },
    formTemplate: { findFirst: vi.fn() },
    formSubmission: { create: vi.fn(), update: vi.fn() },
    auditLog: { findFirst: vi.fn() },
    client: { findMany: vi.fn() },
    request: {
      findFirst: vi.fn(),
      findUnique: vi.fn(),
      updateMany: vi.fn(),
      create: vi.fn().mockResolvedValue({ id: REQUEST_ID }),
    },
    requestResponse: { create: vi.fn() },
    requestInternalComment: { create: vi.fn() },
    staffUser: { findFirst: vi.fn() },
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.staffActionGuard.mockResolvedValue({
    ok: true,
    tenantId: 'tenant-1',
    staffId: 'staff-1',
    ctx: { tenantId: 'tenant-1', actorId: 'staff-1', actorType: 'STAFF' },
    session: { user: { tenantId: 'tenant-1', staffId: 'staff-1' } },
  });
  mocks.evidenceRecord.mockResolvedValue({});
  mocks.enqueueClientContactsMailTx.mockResolvedValue('outbox-1');
  mocks.accessibleClientsWhereFor.mockResolvedValue({});
  mocks.resolveNotificationsTx.mockResolvedValue(undefined);
});

describe('sichtbare Antworten und interne Kanzlei-Kommentare', () => {
  function commentData(message = 'Interne Rückfrage an das Team'): FormData {
    const data = new FormData();
    data.set('requestId', REQUEST_ID);
    data.set('message', message);
    data.set('body', message);
    return data;
  }

  it.each(['RESPONDED', 'CLOSED'])(
    'erlaubt interne Notizen auch bei Status %s ohne Mandantenmail',
    async (status) => {
      const tx = makeTx();
      tx.request.findUnique.mockResolvedValue({ clientId: CLIENT_ID, status });
      tx.staffUser.findFirst.mockResolvedValue({ fullName: 'Steffi Steuer' });
      tx.requestInternalComment.create.mockResolvedValue({ id: 'comment-1' });
      mocks.withTenantContext.mockImplementation(
        async (_ctx: unknown, fn: (transaction: ReturnType<typeof makeTx>) => unknown) => fn(tx),
      );

      await expect(addRequestInternalCommentAction(commentData())).resolves.toEqual({ ok: true });

      expect(tx.requestInternalComment.create).toHaveBeenCalledWith({
        data: {
          requestId: REQUEST_ID,
          authorStaffId: 'staff-1',
          authorName: 'Steffi Steuer',
          body: 'Interne Rückfrage an das Team',
        },
      });
      expect(mocks.evidenceRecord).toHaveBeenCalledWith(
        tx,
        expect.objectContaining({ action: 'request.internal_comment.create' }),
      );
      expect(mocks.enqueueClientContactsMailTx).not.toHaveBeenCalled();
      expect(mocks.kickMailOutboxDelivery).not.toHaveBeenCalled();
    },
  );

  it.each(['RESPONDED', 'CLOSED'])(
    'blockiert mandantensichtbare Staff-Antworten bei Status %s',
    async (status) => {
      const tx = makeTx();
      tx.request.findUnique.mockResolvedValue({ clientId: CLIENT_ID, status });
      mocks.withTenantContext.mockImplementation(
        async (_ctx: unknown, fn: (transaction: ReturnType<typeof makeTx>) => unknown) => fn(tx),
      );

      const result = await addStaffResponseAction(commentData('Sichtbare Antwort'));

      expect(result).toEqual({
        ok: false,
        error: 'Der Portal-Vorgang ist abgeschlossen. Bitte eine interne Kanzlei-Notiz verwenden.',
      });
      expect(tx.requestResponse.create).not.toHaveBeenCalled();
      expect(mocks.enqueueClientContactsMailTx).not.toHaveBeenCalled();
      expect(mocks.kickMailOutboxDelivery).not.toHaveBeenCalled();
    },
  );

  it('verhindert per Status-CAS eine Antwort bei parallel abgeschlossenem Vorgang', async () => {
    const tx = makeTx();
    tx.request.findUnique.mockResolvedValue({ clientId: CLIENT_ID, status: 'OPEN' });
    tx.request.updateMany.mockResolvedValue({ count: 0 });
    mocks.withTenantContext.mockImplementation(
      async (_ctx: unknown, fn: (transaction: ReturnType<typeof makeTx>) => unknown) => fn(tx),
    );

    const result = await addStaffResponseAction(commentData('Sichtbare Antwort'));

    expect(result.ok).toBe(false);
    expect(result.error).toContain('zwischenzeitlich abgeschlossen');
    expect(tx.requestResponse.create).not.toHaveBeenCalled();
    expect(mocks.enqueueClientContactsMailTx).not.toHaveBeenCalled();
  });

  it('legt die Antwort-Mail im Antwort-Commit als Versandauftrag an (F-08)', async () => {
    const tx = makeTx();
    tx.request.findUnique
      .mockResolvedValueOnce({ clientId: CLIENT_ID, status: 'OPEN' })
      .mockResolvedValueOnce({ clientId: CLIENT_ID, title: 'Belege Juli' });
    tx.request.updateMany.mockResolvedValue({ count: 1 });
    tx.requestResponse.create.mockResolvedValue({ id: 'response-1' });
    mocks.withTenantContext.mockImplementation(
      async (_ctx: unknown, fn: (transaction: ReturnType<typeof makeTx>) => unknown) => fn(tx),
    );

    await expect(addStaffResponseAction(commentData('Sichtbare Antwort'))).resolves.toEqual({
      ok: true,
    });

    expect(mocks.enqueueClientContactsMailTx).toHaveBeenCalledWith(
      tx,
      {
        tenantId: 'tenant-1',
        clientId: CLIENT_ID,
        purpose: 'request-staff-replied',
        resource: { type: 'request', id: REQUEST_ID },
        staffHref: `/staff/requests/${REQUEST_ID}`,
      },
      expect.objectContaining({
        slug: 'request-staff-replied',
        vars: {
          request: { id: REQUEST_ID, title: 'Belege Juli' },
          portalUrl: `https://portal.example.test/portal/requests/${REQUEST_ID}`,
        },
        n8nEvent: 'request.responded',
        n8nPayload: { tenantId: 'tenant-1', requestId: REQUEST_ID, by: 'STAFF' },
      }),
    );
    expect(mocks.kickMailOutboxDelivery).toHaveBeenCalledOnce();
  });
});

describe('Anforderungsabschluss und Wiedereröffnung', () => {
  function lifecycleData(): FormData {
    const data = new FormData();
    data.set('requestId', REQUEST_ID);
    return data;
  }

  it('schließt per CAS und emittiert request.closed nur beim tatsächlichen Übergang', async () => {
    const tx = makeTx();
    tx.request.findUnique.mockResolvedValue({
      id: REQUEST_ID,
      clientId: CLIENT_ID,
      status: 'OPEN',
    });
    tx.request.updateMany.mockResolvedValue({ count: 1 });
    mocks.withTenantContext.mockImplementation(
      async (_ctx: unknown, fn: (transaction: ReturnType<typeof makeTx>) => unknown) => fn(tx),
    );

    await expect(closeRequestAction(null, lifecycleData())).resolves.toEqual({ ok: true });

    expect(tx.request.updateMany).toHaveBeenCalledWith({
      where: { id: REQUEST_ID, status: 'OPEN' },
      data: {
        status: 'CLOSED',
        closedAt: expect.any(Date),
        closedByStaff: 'staff-1',
      },
    });
    expect(mocks.emitN8nEvent).toHaveBeenCalledWith(
      'request.closed',
      { tenantId: 'tenant-1', requestId: REQUEST_ID },
      { tenantId: 'tenant-1' },
    );
  });

  it('schreibt nach verlorenem exakten Status-CAS weder stale Audit noch Close-Event', async () => {
    const tx = makeTx();
    tx.request.findUnique.mockResolvedValue({
      id: REQUEST_ID,
      clientId: CLIENT_ID,
      status: 'OPEN',
      formSubmissionId: FORM_TEMPLATE_ID,
    });
    // Zwischen Read und CAS hat ein paralleler Mandantenpfad OPEN ->
    // RESPONDED gewonnen; status=OPEN trifft danach keine Zeile mehr.
    tx.request.updateMany.mockResolvedValue({ count: 0 });
    mocks.withTenantContext.mockImplementation(
      async (_ctx: unknown, fn: (transaction: ReturnType<typeof makeTx>) => unknown) => fn(tx),
    );

    await closeRequestAction(null, lifecycleData());

    expect(tx.request.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: REQUEST_ID, status: 'OPEN' } }),
    );
    expect(mocks.evidenceRecord).not.toHaveBeenCalled();
    expect(mocks.resolveNotificationsTx).not.toHaveBeenCalled();
    expect(mocks.emitN8nEvent).not.toHaveBeenCalled();
  });

  it.each(['CLOSED', 'RESPONDED'] as const)(
    'öffnet %s auditierbar als OPEN und räumt Abschlussstempel auf',
    async (status) => {
      const tx = makeTx();
      const closedAt = status === 'CLOSED' ? new Date('2026-08-23T12:00:00.000Z') : null;
      tx.request.findUnique.mockResolvedValue({
        clientId: CLIENT_ID,
        status,
        closedAt,
      });
      tx.request.updateMany.mockResolvedValue({ count: 1 });
      mocks.withTenantContext.mockImplementation(
        async (_ctx: unknown, fn: (transaction: ReturnType<typeof makeTx>) => unknown) => fn(tx),
      );

      await reopenRequestAction(null, lifecycleData());

      expect(tx.request.updateMany).toHaveBeenCalledWith({
        where: { id: REQUEST_ID, status },
        data: { status: 'OPEN', closedAt: null, closedByStaff: null },
      });
      expect(mocks.evidenceRecord).toHaveBeenCalledWith(
        tx,
        expect.objectContaining({
          action: 'request.reopen',
          before: { status, closedAt },
          after: { status: 'OPEN', closedAt: null },
        }),
      );
      expect(mocks.emitN8nEvent).not.toHaveBeenCalled();
    },
  );

  it('macht ein noch nicht abgesendetes Formular nach RESPONDED wieder im Portal erreichbar', async () => {
    const tx = makeTx();
    tx.request.findUnique.mockResolvedValue({
      clientId: CLIENT_ID,
      status: 'RESPONDED',
      closedAt: null,
      formSubmissionId: FORM_TEMPLATE_ID,
    });
    tx.request.updateMany.mockResolvedValue({ count: 1 });
    mocks.withTenantContext.mockImplementation(
      async (_ctx: unknown, fn: (transaction: ReturnType<typeof makeTx>) => unknown) => fn(tx),
    );

    await reopenRequestAction(null, lifecycleData());

    expect(tx.request.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: REQUEST_ID, status: 'RESPONDED' } }),
    );
    expect(mocks.revalidatePath).toHaveBeenCalledWith('/portal/forms');
    expect(mocks.revalidatePath).toHaveBeenCalledWith(`/portal/forms/${FORM_TEMPLATE_ID}`);
  });

  it('lässt CANCELLED terminal und schreibt kein Wiedereröffnungs-Audit', async () => {
    const tx = makeTx();
    tx.request.findUnique.mockResolvedValue({
      clientId: CLIENT_ID,
      status: 'CANCELLED',
      closedAt: null,
      linkedGwgIdDocument: { documentSetId: '44444444-4444-4444-8444-444444444444' },
    });
    mocks.withTenantContext.mockImplementation(
      async (_ctx: unknown, fn: (transaction: ReturnType<typeof makeTx>) => unknown) => fn(tx),
    );

    await reopenRequestAction(null, lifecycleData());

    expect(tx.request.findFirst).not.toHaveBeenCalled();
    expect(tx.request.updateMany).not.toHaveBeenCalled();
    expect(mocks.evidenceRecord).not.toHaveBeenCalled();
  });

  it('meldet eine unbekannte Anforderung, statt still zu verpuffen (Review-Befund F-01)', async () => {
    const tx = makeTx();
    tx.request.findUnique.mockResolvedValue(null);
    mocks.withTenantContext.mockImplementation(
      async (_ctx: unknown, fn: (transaction: ReturnType<typeof makeTx>) => unknown) => fn(tx),
    );

    await expect(closeRequestAction(null, lifecycleData())).resolves.toEqual({
      ok: false,
      error: 'Anforderung nicht gefunden.',
    });
    await expect(reopenRequestAction(null, lifecycleData())).resolves.toEqual({
      ok: false,
      error: 'Anforderung nicht gefunden.',
    });
    expect(tx.request.updateMany).not.toHaveBeenCalled();
    expect(mocks.emitN8nEvent).not.toHaveBeenCalled();
  });

  it('meldet einen verweigerten Mandantenzugriff beim Schließen ohne Statuswechsel', async () => {
    const tx = makeTx();
    tx.request.findUnique.mockResolvedValue({
      id: REQUEST_ID,
      clientId: CLIENT_ID,
      status: 'OPEN',
    });
    mocks.withTenantContext.mockImplementation(
      async (_ctx: unknown, fn: (transaction: ReturnType<typeof makeTx>) => unknown) => fn(tx),
    );
    mocks.assertClientAccessTx.mockRejectedValueOnce(
      new ForbiddenError('Kein Zugriff auf diesen Mandanten.'),
    );

    await expect(closeRequestAction(null, lifecycleData())).resolves.toEqual({
      ok: false,
      error: 'Kein Zugriff auf diesen Mandanten.',
    });
    expect(tx.request.updateMany).not.toHaveBeenCalled();
    expect(mocks.revalidatePath).not.toHaveBeenCalled();
  });

  it('lehnt das Wiederöffnen ab, wenn bereits eine aktive GwG-Folgeanforderung besteht', async () => {
    const tx = makeTx();
    tx.request.findUnique.mockResolvedValue({
      clientId: CLIENT_ID,
      status: 'CLOSED',
      closedAt: new Date('2026-08-23T12:00:00.000Z'),
      linkedGwgIdDocument: { documentSetId: '44444444-4444-4444-8444-444444444444' },
    });
    tx.request.findFirst.mockResolvedValue({ id: '55555555-5555-4555-8555-555555555555' });
    mocks.withTenantContext.mockImplementation(
      async (_ctx: unknown, fn: (transaction: ReturnType<typeof makeTx>) => unknown) => fn(tx),
    );

    await reopenRequestAction(null, lifecycleData());

    // GWG-IDENTIFICATION-EVIDENCE-001: gesucht wird je Ausweissatz, nicht je Datei.
    expect(tx.request.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          linkedGwgIdDocument: { documentSetId: '44444444-4444-4444-8444-444444444444' },
        }),
      }),
    );
    expect(tx.request.updateMany).not.toHaveBeenCalled();
    expect(mocks.evidenceRecord).not.toHaveBeenCalled();
    expect(mocks.redirect).toHaveBeenCalledWith(`/staff/requests/${REQUEST_ID}?reopenConflict=1`);
  });

  it('behandelt den parallelen Partial-Unique-Konflikt wie eine bestehende Folgeanforderung', async () => {
    const tx = makeTx();
    tx.request.findUnique.mockResolvedValue({
      clientId: CLIENT_ID,
      status: 'CLOSED',
      closedAt: new Date('2026-08-23T12:00:00.000Z'),
      linkedGwgIdDocument: { documentSetId: '44444444-4444-4444-8444-444444444444' },
    });
    tx.request.findFirst.mockResolvedValue(null);
    tx.request.updateMany.mockRejectedValue(
      new Prisma.PrismaClientKnownRequestError('Unique constraint failed', {
        code: 'P2002',
        clientVersion: 'test',
        meta: {
          driverAdapterError: {
            name: 'DriverAdapterError',
            cause: {
              originalCode: '23505',
              kind: 'UniqueConstraintViolation',
              constraint: { fields: ['linked_gwg_id_document_id'] },
            },
          },
        },
      }),
    );
    mocks.withTenantContext.mockImplementation(
      async (_ctx: unknown, fn: (transaction: ReturnType<typeof makeTx>) => unknown) => fn(tx),
    );

    await reopenRequestAction(null, lifecycleData());

    expect(mocks.evidenceRecord).not.toHaveBeenCalled();
    expect(mocks.redirect).toHaveBeenCalledWith(`/staff/requests/${REQUEST_ID}?reopenConflict=1`);
  });
});

describe('Quick-Anforderung', () => {
  it('REQ-LIFECYCLE-001: lehnt einen Zieltermin in der fehlenden Berliner Stunde vor dem Schreiben ab', async () => {
    const result = await createQuickRequestAction(null, requestData({ dueAt: '2026-03-29T02:30' }));
    expect(result).toMatchObject({ ok: false, fieldErrors: { dueAt: expect.any(Array) } });
    expect(mocks.withTenantContext).not.toHaveBeenCalled();
  });

  it('verwendet Access-Gate, Transaktion, Audit und denselben Benachrichtigungspfad', async () => {
    const tx = makeTx();
    mocks.withTenantContext.mockImplementation(
      async (_ctx: unknown, fn: (transaction: ReturnType<typeof makeTx>) => unknown) => fn(tx),
    );

    const result = await createQuickRequestAction(null, requestData());

    expect(result).toMatchObject({ ok: true, requestId: REQUEST_ID, clientId: CLIENT_ID });
    expect(result.nextRequestId).toMatch(/^[0-9a-f-]{36}$/);
    expect(result.nextRequestId).not.toBe(REQUEST_ID);
    expect(mocks.assertClientAccessTx).toHaveBeenCalledWith(tx, expect.anything(), CLIENT_ID);
    expect(tx.request.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        id: REQUEST_ID,
        clientId: CLIENT_ID,
        title: 'Belege Juli',
        description: 'Bitte die Belege für Juli bereitstellen.',
        priority: 'HIGH',
        // 10:00 Berlin-Sommerzeit = 08:00 UTC (berlinWallClockToUtc)
        dueAt: new Date('2026-07-31T08:00:00.000Z'),
      }),
    });
    expect(mocks.evidenceRecord).toHaveBeenCalledWith(
      tx,
      expect.objectContaining({ action: 'request.create', resourceId: REQUEST_ID }),
    );
    // F-08: Versandauftrag im Anlage-Commit mit genau den Optionen der
    // bisherigen notifyRequestOpened-Mail.
    expect(mocks.enqueueClientContactsMailTx).toHaveBeenCalledWith(
      tx,
      {
        tenantId: 'tenant-1',
        clientId: CLIENT_ID,
        purpose: 'request-opened',
        resource: { type: 'request', id: REQUEST_ID },
        staffHref: `/staff/requests/${REQUEST_ID}`,
      },
      expect.objectContaining({
        slug: 'request-opened',
        vars: {
          request: {
            id: REQUEST_ID,
            title: 'Belege Juli',
            description: 'Bitte die Belege für Juli bereitstellen.',
            priority: 'HIGH',
          },
          portalUrl: `https://portal.example.test/portal/requests/${REQUEST_ID}`,
        },
        n8nEvent: 'request.opened',
        n8nPayload: expect.objectContaining({
          requestId: REQUEST_ID,
          // 10:00 Berlin-Sommerzeit = 08:00 UTC (berlinWallClockToUtc)
          dueAt: '2026-07-31T08:00:00.000Z',
        }),
      }),
    );
    expect(mocks.kickMailOutboxDelivery).toHaveBeenCalledOnce();
    expect(mocks.redirect).not.toHaveBeenCalled();
  });

  it('liefert einen bereits erstellten Request idempotent ohne doppelte Seiteneffekte zurück', async () => {
    const tx = makeTx();
    tx.request.findFirst.mockResolvedValue({
      id: REQUEST_ID,
      tenantId: 'tenant-1',
      clientId: CLIENT_ID,
      createdByStaff: 'staff-1',
      title: 'Belege Juli',
      description: 'Bitte die Belege für Juli bereitstellen.',
      priority: 'HIGH',
      dueAt: new Date('2026-07-31T08:00:00.000Z'),
      formSubmission: null,
    });
    tx.auditLog.findFirst.mockResolvedValue({ after: { templateId: null } });
    mocks.withTenantContext.mockImplementation(
      async (_ctx: unknown, fn: (transaction: ReturnType<typeof makeTx>) => unknown) => fn(tx),
    );

    const result = await createQuickRequestAction(null, requestData());

    expect(result).toMatchObject({ ok: true, requestId: REQUEST_ID, clientId: CLIENT_ID });
    expect(result.nextRequestId).toMatch(/^[0-9a-f-]{36}$/);
    expect(tx.$executeRaw).toHaveBeenCalledOnce();
    expect(tx.request.create).not.toHaveBeenCalled();
    expect(tx.formSubmission.create).not.toHaveBeenCalled();
    expect(mocks.evidenceRecord).not.toHaveBeenCalled();
    expect(mocks.enqueueClientContactsMailTx).not.toHaveBeenCalled();
  });

  it('weist eine Wiederholung derselben ID mit abweichender Payload als Konflikt ab', async () => {
    const tx = makeTx();
    tx.request.findFirst.mockResolvedValue({
      id: REQUEST_ID,
      tenantId: 'tenant-1',
      clientId: CLIENT_ID,
      createdByStaff: 'staff-1',
      title: 'Belege Juli',
      description: 'Bitte die Belege für Juli bereitstellen.',
      priority: 'HIGH',
      dueAt: new Date('2026-07-31T08:00:00.000Z'),
      formSubmission: null,
    });
    tx.auditLog.findFirst.mockResolvedValue({ after: { templateId: null } });
    mocks.withTenantContext.mockImplementation(
      async (_ctx: unknown, fn: (transaction: ReturnType<typeof makeTx>) => unknown) => fn(tx),
    );

    const result = await createQuickRequestAction(
      null,
      requestData({ title: 'Andere Anforderung' }),
    );

    expect(result).toEqual({
      ok: false,
      error:
        'Diese Erstellungs-ID wurde bereits mit anderen Angaben verwendet. Bitte Formular neu laden.',
    });
    expect(tx.request.create).not.toHaveBeenCalled();
    expect(mocks.evidenceRecord).not.toHaveBeenCalled();
    expect(mocks.enqueueClientContactsMailTx).not.toHaveBeenCalled();
  });

  it('weist ein inzwischen deaktiviertes Formular klar und ohne Teilanlage ab', async () => {
    const tx = makeTx();
    tx.formTemplate.findFirst.mockResolvedValue({
      id: FORM_TEMPLATE_ID,
      name: 'Unterlagen',
      active: false,
    });
    mocks.withTenantContext.mockImplementation(
      async (_ctx: unknown, fn: (transaction: ReturnType<typeof makeTx>) => unknown) => fn(tx),
    );

    const result = await createQuickRequestAction(
      null,
      requestData({ formTemplateId: FORM_TEMPLATE_ID }),
    );

    expect(result).toEqual({
      ok: false,
      error: 'Das ausgewählte Formular ist nicht mehr aktiv. Bitte Auswahl aktualisieren.',
    });
    expect(tx.request.create).not.toHaveBeenCalled();
    expect(tx.formSubmission.create).not.toHaveBeenCalled();
    expect(mocks.evidenceRecord).not.toHaveBeenCalled();
  });

  it('weist eine inzwischen deaktivierte Anforderungsvorlage ohne Teilanlage ab', async () => {
    const tx = makeTx();
    tx.requestTemplate.findFirst.mockResolvedValue(null);
    mocks.withTenantContext.mockImplementation(
      async (_ctx: unknown, fn: (transaction: ReturnType<typeof makeTx>) => unknown) => fn(tx),
    );

    const result = await createQuickRequestAction(
      null,
      requestData({ templateId: FORM_TEMPLATE_ID }),
    );

    expect(result).toEqual({
      ok: false,
      error:
        'Die ausgewählte Anforderungsvorlage ist nicht mehr aktiv. Bitte Auswahl aktualisieren.',
    });
    expect(tx.request.create).not.toHaveBeenCalled();
    expect(mocks.evidenceRecord).not.toHaveBeenCalled();
  });

  it('liefert das bestehende GwG-Gate als Dialogfehler zurück und benachrichtigt niemanden', async () => {
    // F-03: echte Trigger-Fehlerform (SQLSTATE check_violation + Migrationsmarker).
    mocks.withTenantContext.mockRejectedValue(
      new Prisma.PrismaClientKnownRequestError('Database error. Code: `23514`.', {
        code: 'P2039',
        clientVersion: 'test',
        meta: {
          driverAdapterError: {
            name: 'DriverAdapterError',
            cause: {
              originalCode: '23514',
              originalMessage: 'Mandant 1 ist nicht aktiv (GwG-Schranke). Anforderung abgewiesen.',
              kind: 'postgres',
            },
          },
        },
      }),
    );

    const result = await createQuickRequestAction(null, requestData());

    expect(result).toEqual({
      ok: false,
      error: 'Mandant ist nicht aktiv (GwG-Prüfung ausstehend).',
    });
    expect(mocks.enqueueClientContactsMailTx).not.toHaveBeenCalled();
    expect(mocks.revalidatePath).not.toHaveBeenCalled();
  });

  it('führt bei ungültigen Pflichtfeldern keine Transaktion aus', async () => {
    const result = await createQuickRequestAction(null, requestData({ title: '' }));

    expect(result.ok).toBe(false);
    expect(result.fieldErrors?.['title']).toBeDefined();
    expect(mocks.withTenantContext).not.toHaveBeenCalled();
  });

  it('nutzt auf der Vollseite denselben Kern und redirectet erst nach Erfolg', async () => {
    const tx = makeTx();
    mocks.withTenantContext.mockImplementation(
      async (_ctx: unknown, fn: (transaction: ReturnType<typeof makeTx>) => unknown) => fn(tx),
    );
    mocks.redirect.mockImplementation(() => {
      throw new Error('NEXT_REDIRECT');
    });

    await expect(createRequestAction(null, requestData())).rejects.toThrow('NEXT_REDIRECT');

    expect(tx.request.create).toHaveBeenCalledOnce();
    expect(mocks.redirect).toHaveBeenCalledWith(`/staff/clients/${CLIENT_ID}`);
  });
});
