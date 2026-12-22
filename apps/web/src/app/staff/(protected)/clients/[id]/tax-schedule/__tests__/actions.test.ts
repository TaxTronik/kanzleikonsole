// Fachkatalog: TAX-DEADLINE-AUTOREQUEST-001

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  staffActionGuard: vi.fn(),
  withTenantContext: vi.fn(),
  resolveNotificationsTx: vi.fn(),
  evidenceRecord: vi.fn(),
  materializeClientTaxDeadlines: vi.fn(),
  enqueueTaxDeadlineMaterialize: vi.fn(),
  fireAndForget: vi.fn(),
  assertClientAccessTx: vi.fn(),
  assertClientInTenant: vi.fn(),
  revalidatePath: vi.fn(),
}));

vi.mock('next/cache', () => ({ revalidatePath: h.revalidatePath }));
vi.mock('@taxtronik/db', () => ({ withTenantContext: h.withTenantContext }));
vi.mock('@taxtronik/db/notification', () => ({
  resolveNotificationsTx: h.resolveNotificationsTx,
}));
vi.mock('@/server/container', () => ({ evidenceService: { record: h.evidenceRecord } }));
vi.mock('@/server/tax-deadlines/materialize', () => ({
  materializeClientTaxDeadlines: h.materializeClientTaxDeadlines,
}));
vi.mock('@/server/jobs/tax-deadline-materialize-queue', () => ({
  enqueueTaxDeadlineMaterialize: h.enqueueTaxDeadlineMaterialize,
}));
vi.mock('@/server/util/fire-and-forget', () => ({ fireAndForget: h.fireAndForget }));
vi.mock('@/server/db/assert-tenant', () => ({ assertClientInTenant: h.assertClientInTenant }));
vi.mock('@/server/auth/rbac', () => ({ assertClientAccessTx: h.assertClientAccessTx }));
vi.mock('@/server/actions/staff-action', async () => ({
  staffActionGuard: h.staffActionGuard,
  // K-02: echter mehrphasiger Ablauf über dem Gate-Mock.
  staffAction: (
    await vi.importActual<typeof import('@/server/actions/action-runner')>(
      '@/server/actions/action-runner',
    )
  ).createActionRunner(h.staffActionGuard),
}));

import { formRevision } from '@/server/actions/form-revision';
import { taxScheduleState } from '@/server/actions/record-states';
import { saveScheduleConfigAction } from '../actions';

const CLIENT_ID = '11111111-1111-4111-8111-111111111111';

/** Formular einer Seite, die diese Konfiguration geladen hat. */
function formular(configs: Parameters<typeof taxScheduleState>[0]): FormData {
  const formData = new FormData();
  formData.set('clientId', CLIENT_ID);
  formData.set('expectedRevision', formRevision(taxScheduleState(configs)));
  return formData;
}

describe('Steuertermin-Neuplanung', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    h.staffActionGuard.mockResolvedValue({
      ok: true,
      tenantId: 'tenant-1',
      staffId: 'staff-1',
      session: {},
      ctx: { tenantId: 'tenant-1', actorId: 'staff-1', actorType: 'STAFF' },
    });
    h.materializeClientTaxDeadlines.mockResolvedValue({ requestsCreated: 0 });
    h.enqueueTaxDeadlineMaterialize.mockResolvedValue(undefined);
    h.resolveNotificationsTx.mockResolvedValue(2);
    h.evidenceRecord.mockResolvedValue(undefined);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('schließt Hinweise für gelöschte Termine und deren stornierte Anforderung', async () => {
    const tx = {
      $executeRaw: vi.fn().mockResolvedValue(1),
      $queryRaw: vi.fn().mockResolvedValue([]),
      taxScheduleConfig: {
        findMany: vi.fn().mockResolvedValue([
          {
            id: 'config-1',
            kind: 'EST_VZ',
            active: true,
            hasDauerfrist: false,
            advised: false,
            autoRequest: true,
            reminderDaysBefore: 10,
            staffLeadDays: 3,
          },
        ]),
        update: vi.fn().mockResolvedValue(undefined),
      },
      taxDeadline: {
        findMany: vi
          .fn()
          .mockResolvedValue([
            { id: 'deadline-1', requestId: 'request-1', autoRequestSuppressedAt: null },
          ]),
        deleteMany: vi.fn().mockResolvedValue({ count: 1 }),
      },
      request: { updateMany: vi.fn().mockResolvedValue({ count: 1 }) },
    };
    h.withTenantContext.mockImplementation(
      async (_ctx: unknown, run: (client: typeof tx) => unknown) => run(tx),
    );
    const formData = formular(await tx.taxScheduleConfig.findMany());
    tx.taxScheduleConfig.findMany.mockClear();

    const result = await saveScheduleConfigAction(null, formData);

    expect(result.ok).toBe(true);
    expect(tx.$executeRaw).toHaveBeenCalledBefore(tx.taxScheduleConfig.findMany);
    expect(tx.$executeRaw).toHaveBeenCalledBefore(tx.taxDeadline.deleteMany);
    // Termine und Anforderungen sind vor dem ersten Audit-Eintrag gesperrt.
    expect(tx.$queryRaw).toHaveBeenCalledTimes(2);
    expect(tx.$queryRaw).toHaveBeenCalledBefore(h.evidenceRecord);
    expect(h.resolveNotificationsTx).toHaveBeenCalledWith(tx, {
      tenantId: 'tenant-1',
      resources: [
        { resourceType: 'tax_deadline', resourceId: 'deadline-1' },
        { resourceType: 'request', resourceId: 'request-1' },
      ],
    });
    expect(tx.taxDeadline.deleteMany).toHaveBeenCalledAfter(h.resolveNotificationsTx);
  });

  it('verwendet an der UTC-/Berlin-Tagesgrenze den Berliner Kalendertag', async () => {
    vi.useFakeTimers();
    // In Berlin ist bereits der 10. Juni (00:30 MESZ), UTC noch der 9. Juni.
    vi.setSystemTime(new Date('2026-06-09T22:30:00.000Z'));
    const tx = {
      $executeRaw: vi.fn().mockResolvedValue(1),
      $queryRaw: vi.fn().mockResolvedValue([]),
      taxScheduleConfig: {
        findMany: vi.fn().mockResolvedValue([
          {
            id: 'config-1',
            kind: 'EST_VZ',
            active: true,
            hasDauerfrist: false,
            advised: false,
            autoRequest: false,
            reminderDaysBefore: 10,
            staffLeadDays: 3,
          },
        ]),
        update: vi.fn().mockResolvedValue(undefined),
      },
      taxDeadline: {
        findMany: vi.fn().mockResolvedValue([]),
        deleteMany: vi.fn(),
      },
      request: { updateMany: vi.fn() },
    };
    h.withTenantContext.mockImplementation(
      async (_ctx: unknown, run: (client: typeof tx) => unknown) => run(tx),
    );
    const formData = formular(await tx.taxScheduleConfig.findMany());

    await expect(saveScheduleConfigAction(null, formData)).resolves.toMatchObject({ ok: true });

    expect(tx.taxDeadline.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          dueDate: { gte: new Date('2026-06-10T00:00:00.000Z') },
        }),
      }),
    );
  });

  // P-14: Speichern materialisiert nur diesen Mandanten; Vorwarnung und
  // Anforderung übernimmt der Worker, dessen Lauf bei aktiver Automatik sofort
  // angestoßen wird.
  function emptyTx() {
    return {
      $executeRaw: vi.fn().mockResolvedValue(1),
      $queryRaw: vi.fn().mockResolvedValue([]),
      taxScheduleConfig: {
        findMany: vi.fn().mockResolvedValue([]),
        create: vi.fn().mockResolvedValue({ id: 'config-new' }),
      },
      taxDeadline: { findMany: vi.fn().mockResolvedValue([]), deleteMany: vi.fn() },
      request: { updateMany: vi.fn() },
    };
  }

  it('materialisiert nur den gespeicherten Mandanten und stößt bei Automatik den Worker an', async () => {
    const tx = emptyTx();
    h.withTenantContext.mockImplementation(
      async (_ctx: unknown, run: (client: typeof tx) => unknown) => run(tx),
    );
    const formData = formular(await tx.taxScheduleConfig.findMany());
    formData.set('active.EST_VZ', 'on');
    formData.set('autoRequest.EST_VZ', 'on');

    await expect(saveScheduleConfigAction(null, formData)).resolves.toMatchObject({ ok: true });

    expect(h.materializeClientTaxDeadlines).toHaveBeenCalledWith(
      { tenantId: 'tenant-1', actorId: 'staff-1', actorType: 'STAFF' },
      { clientId: CLIENT_ID, systemStaffId: 'staff-1' },
    );
    expect(h.enqueueTaxDeadlineMaterialize).toHaveBeenCalledWith('tenant-1');
    expect(h.fireAndForget).toHaveBeenCalledWith(
      'tax-deadline materialize worker (tax-schedule save)',
      expect.any(Promise),
    );
  });

  it('stößt ohne aktive Automatik keinen Worker-Lauf an', async () => {
    const tx = emptyTx();
    h.withTenantContext.mockImplementation(
      async (_ctx: unknown, run: (client: typeof tx) => unknown) => run(tx),
    );
    const formData = formular(await tx.taxScheduleConfig.findMany());
    formData.set('active.EST_VZ', 'on');

    await expect(saveScheduleConfigAction(null, formData)).resolves.toMatchObject({ ok: true });

    expect(h.materializeClientTaxDeadlines).toHaveBeenCalledOnce();
    expect(h.enqueueTaxDeadlineMaterialize).not.toHaveBeenCalled();
    expect(h.fireAndForget).not.toHaveBeenCalled();
  });

  // Ein gesperrtes Tagefeld fehlt im FormData, ein geleertes ist ''. Beides ist
  // keine Angabe und darf nicht zu 0 (und damit zum Minimum) werden.
  describe('Tage ohne Angabe', () => {
    const gespeichert = async (felder: Record<string, string>, autoRequest: boolean) => {
      const tx = emptyTx();
      h.withTenantContext.mockImplementation(
        async (_ctx: unknown, run: (client: typeof tx) => unknown) => run(tx),
      );
      const formData = formular(await tx.taxScheduleConfig.findMany());
      formData.set('active.EST_VZ', 'on');
      if (autoRequest) formData.set('autoRequest.EST_VZ', 'on');
      for (const [name, wert] of Object.entries(felder)) formData.set(name, wert);
      await expect(saveScheduleConfigAction(null, formData)).resolves.toMatchObject({ ok: true });
      const { autoRequest: an, ...data } = tx.taxScheduleConfig.create.mock.calls[0]![0].data;
      expect(an).toBe(autoRequest);
      return [data.reminderDaysBefore, data.staffLeadDays];
    };

    it('neue Terminart mit ausgeschalteter Auto-Anforderung: 10 und 3', async () => {
      expect(await gespeichert({}, false)).toEqual([10, 3]);
    });

    it.each([
      ['reminder fehlt', { 'lead.EST_VZ': '5' }, [10, 5]],
      ['reminder leer', { 'reminder.EST_VZ': '', 'lead.EST_VZ': '5' }, [10, 5]],
      ['lead fehlt', { 'reminder.EST_VZ': '14' }, [14, 3]],
      ['lead leer', { 'reminder.EST_VZ': '14', 'lead.EST_VZ': ' ' }, [14, 3]],
      ['beide leer', { 'reminder.EST_VZ': '', 'lead.EST_VZ': '' }, [10, 3]],
      ['ausdrückliche 0 Tage Vorwarnung', { 'reminder.EST_VZ': '1', 'lead.EST_VZ': '0' }, [1, 0]],
      ['Grenzen', { 'reminder.EST_VZ': '400', 'lead.EST_VZ': '-2' }, [90, 0]],
      ['keine Zahl', { 'reminder.EST_VZ': 'x', 'lead.EST_VZ': 'y' }, [10, 3]],
    ])('%s', async (_fall, felder, erwartet) => {
      expect(await gespeichert(felder, true)).toEqual(erwartet);
    });
  });
});
