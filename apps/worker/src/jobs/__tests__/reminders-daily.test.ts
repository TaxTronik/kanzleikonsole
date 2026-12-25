// Fachregeln: TAX-NOTICE-APPEAL-001, TAX-CONTROL-STATUS-001
// Fachkatalog: ACCESS-NOTIFICATION-RECIPIENT-001
// P-15: Abschnitte von höchstens 200 Mandanten mit eigener Transaktion und
// einem gebündelten Zugriffsfilter je Phase; reminders-daily-db.test.ts belegt
// dieselben Ergebnisse gegen PostgreSQL.

import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => {
  const prismaOwner = {
    tenant: { findMany: vi.fn() },
  };
  // S-01: Die Kandidaten liest je Tenant die erste Transaktion über die App-Rolle,
  // die folgenden Abschnittstransaktionen sperren, prüfen erneut und schreiben.
  const readTx = {
    notification: { findMany: vi.fn() },
    taxNotice: { findMany: vi.fn() },
    clientReminder: { findMany: vi.fn() },
    pendingBinder: { findMany: vi.fn() },
  };
  const tx = {
    $queryRaw: vi.fn(),
    notification: { findMany: vi.fn(), createMany: vi.fn() },
    taxNotice: { findMany: vi.fn() },
    clientReminder: { findMany: vi.fn() },
    pendingBinder: { findMany: vi.fn() },
    clientResponsibility: { findMany: vi.fn() },
    staffUser: { findMany: vi.fn() },
  };
  const withSystemContext = vi.fn();
  const readTenants = new Set<string>();
  const writeTransactions: string[] = [];
  return {
    prismaOwner,
    readTx,
    tx,
    withSystemContext,
    readTenants,
    writeTransactions,
    readWorkerTenantModules: vi.fn(),
    filterStaffAccessClientsTx: vi.fn(),
    // Zugriffsentscheidung je Mitarbeiter/Mandant für den gebündelten Filter.
    allow: { fn: (_staffId: string, _clientId: string): boolean => true },
  };
});

vi.mock('bullmq', () => import('./mocks/bullmq'));
vi.mock('../../queues', () => ({ connection: {} }));
vi.mock('../../logger', () => ({
  log: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));
vi.mock('../../prisma-owner', () => ({ prismaOwner: h.prismaOwner }));
vi.mock('@taxtronik/db', () => ({
  withSystemContext: h.withSystemContext,
}));
vi.mock('../../module-gate', () => ({
  readWorkerTenantModules: h.readWorkerTenantModules,
}));
vi.mock('@taxtronik/db/staff-client-access', () => ({
  filterStaffAccessClientsTx: h.filterStaffAccessClientsTx,
  NUR_PERSONAL: { accountKind: 'STAFF' },
}));

import { processors } from './mocks/bullmq';
import { chunkDailyNotificationsByClient } from '../reminders-daily';

const TENANT_ID = 'tenant-1';
const NOW = new Date('2026-07-16T10:00:00.000Z');
const DAY_MS = 24 * 60 * 60 * 1000;

interface ReminderResult {
  appeal: number;
  reminders: number;
  binders: number;
}

/**
 * Zeilensperren der Quelltabellen (Prisma.sql). notify() liest zusätzlich den
 * Actor-Kontext per Tagged Template — der zählt hier nicht mit (R-11).
 */
function lockQueries(): Array<{ sql: string; values: string[] }> {
  return h.tx.$queryRaw.mock.calls
    .map((call) => call[0] as { sql?: unknown; values?: unknown })
    .filter((query): query is { sql: string; values: string[] } => typeof query.sql === 'string');
}

function run(): Promise<ReminderResult> {
  return processors.get('reminders-daily')!({
    data: { tenantId: TENANT_ID },
  }) as Promise<ReminderResult>;
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  vi.resetAllMocks();
  h.prismaOwner.tenant.findMany.mockResolvedValue([{ id: TENANT_ID }]);
  h.readTx.notification.findMany.mockResolvedValue([]);
  h.readTx.taxNotice.findMany.mockResolvedValue([]);
  h.readTx.clientReminder.findMany.mockResolvedValue([]);
  h.readTx.pendingBinder.findMany.mockResolvedValue([]);
  h.readWorkerTenantModules.mockResolvedValue({
    taxNotices: true,
    reminders: true,
    binders: true,
  });
  h.tx.notification.findMany.mockResolvedValue([]);
  h.tx.$queryRaw.mockResolvedValue([]);
  h.tx.taxNotice.findMany.mockResolvedValue([]);
  h.tx.clientReminder.findMany.mockResolvedValue([]);
  h.tx.pendingBinder.findMany.mockResolvedValue([]);
  h.tx.clientResponsibility.findMany.mockResolvedValue([]);
  h.tx.staffUser.findMany.mockResolvedValue([]);
  h.tx.notification.createMany.mockImplementation(async ({ data }: { data: unknown[] }) => ({
    count: data.length,
  }));
  h.allow.fn = () => true;
  h.filterStaffAccessClientsTx.mockImplementation(
    async (_tx: unknown, _tenantId: string, byClient: ReadonlyMap<string, readonly string[]>) =>
      new Map(
        [...byClient].map(([clientId, ids]) => [
          clientId,
          new Set(ids.filter((id) => h.allow.fn(id, clientId))),
        ]),
      ),
  );
  h.readTenants.clear();
  h.writeTransactions.length = 0;
  h.withSystemContext.mockImplementation(
    async (tenantId: string, fn: (value: unknown) => Promise<unknown>) => {
      if (!h.readTenants.has(tenantId)) {
        h.readTenants.add(tenantId);
        return fn(h.readTx);
      }
      h.writeTransactions.push(tenantId);
      return fn(h.tx);
    },
  );
});

afterEach(() => {
  vi.useRealTimers();
});

describe('reminders-daily Query- und Bulk-Dedupe', () => {
  it('fragt bei deaktivierten Teilmodulen keine ihrer Tabellen ab', async () => {
    h.readWorkerTenantModules.mockResolvedValue({
      taxNotices: false,
      reminders: false,
      binders: false,
    });

    await expect(run()).resolves.toEqual({ appeal: 0, reminders: 0, binders: 0 });

    expect(h.readTx.taxNotice.findMany).not.toHaveBeenCalled();
    expect(h.readTx.clientReminder.findMany).not.toHaveBeenCalled();
    expect(h.readTx.pendingBinder.findMany).not.toHaveBeenCalled();
    expect(h.withSystemContext).not.toHaveBeenCalled();
  });

  it('fragt nur Einspruchs- und Klagefristen vom heutigen Tag bis 14 Tage voraus ab', async () => {
    await run();

    const today = new Date('2026-07-16T00:00:00.000Z');
    const deadlines = { gte: today, lte: new Date(today.getTime() + 14 * DAY_MS) };
    expect(h.readTx.taxNotice.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          tenantId: TENANT_ID,
          OR: [
            expect.objectContaining({
              appealDeadline: deadlines,
              deadlineCalculationStatus: 'CALCULATED',
              manualReviewRequired: false,
            }),
            expect.objectContaining({ klageDeadline: deadlines, klageFiledAt: null }),
            // TAX-CONTROL-STATUS-001: ungeklärte Fristlage, unabhängig vom Tag.
            expect.objectContaining({ appealDeadline: null, internalRiskDeadline: null }),
          ],
        }),
      }),
    );
    expect(h.writeTransactions).toEqual([]);
  });

  it('lädt heutige Dedupe-Keys einmal und schreibt sanitisiert per notify (createMany)', async () => {
    h.readTx.taxNotice.findMany.mockResolvedValue([
      {
        id: 'notice-existing',
        kind: 'EINKOMMENSTEUER',
        period: '2025',
        appealDeadline: new Date('2026-07-17T00:00:00.000Z'),
        reviewedBy: 'staff-existing',
        deadlineCalculationStatus: 'CALCULATED',
        manualReviewRequired: false,
        client: { id: 'client-1', name: 'Muster GmbH' },
      },
      {
        id: 'notice-new',
        kind: 'GEWST_MESSBESCHEID',
        period: '2025',
        appealDeadline: new Date('2026-07-23T00:00:00.000Z'),
        reviewedBy: 'staff-1',
        deadlineCalculationStatus: 'CALCULATED',
        manualReviewRequired: false,
        client: { id: 'client-1', name: 'Muster GmbH' },
      },
    ]);
    h.tx.taxNotice.findMany.mockResolvedValue([
      {
        id: 'notice-existing',
        clientId: 'client-1',
        reviewedBy: 'staff-existing',
        appealDeadline: new Date('2026-07-17T00:00:00.000Z'),
        deadlineCalculationStatus: 'CALCULATED',
        manualReviewRequired: false,
      },
      {
        id: 'notice-new',
        clientId: 'client-1',
        reviewedBy: 'staff-1',
        appealDeadline: new Date('2026-07-23T00:00:00.000Z'),
        deadlineCalculationStatus: 'CALCULATED',
        manualReviewRequired: false,
      },
    ]);
    h.readTx.clientReminder.findMany.mockResolvedValue([
      {
        id: 'reminder-1',
        dueDate: new Date('2026-07-16T00:00:00.000Z'),
        subject: '<script>',
        // Ohne Zuweisung erinnert sich die anlegende Person selbst.
        assignees: [],
        createdByStaff: 'staff-2',
        client: { id: 'client-1', name: 'Muster GmbH' },
      },
    ]);
    h.readTx.pendingBinder.findMany.mockResolvedValue([
      {
        id: 'binder-1',
        label: 'Juni',
        expectedReturnAt: new Date('2026-07-15T00:00:00.000Z'),
        createdByStaff: 'staff-3',
        client: { id: 'client-1', name: 'Muster GmbH' },
      },
    ]);
    h.tx.clientReminder.findMany.mockResolvedValue([
      {
        id: 'reminder-1',
        clientId: 'client-1',
        dueDate: new Date('2026-07-16T00:00:00.000Z'),
        createdByStaff: 'staff-2',
        assignees: [],
      },
    ]);
    h.tx.pendingBinder.findMany.mockResolvedValue([
      {
        id: 'binder-1',
        clientId: 'client-1',
        createdByStaff: 'staff-3',
        expectedReturnAt: new Date('2026-07-15T00:00:00.000Z'),
      },
    ]);
    h.tx.notification.findMany.mockImplementation(async ({ select }: { select: object }) =>
      // Nur die Tages-Dedupe kennt den Hinweis; die Vorlaufstufe ist noch offen.
      'title' in select
        ? []
        : [
            {
              staffId: 'staff-existing',
              kind: 'TAX_NOTICE_APPEAL_REMINDER',
              resourceId: 'notice-existing',
            },
          ],
    );

    const result = await run();

    expect(h.writeTransactions).toHaveLength(1);
    expect(lockQueries()).toHaveLength(3);
    const lockSql = lockQueries().map((query) => query.sql);
    expect(lockSql[0]).toContain('FROM public."tax_notice"');
    expect(lockSql[1]).toContain('FROM public."client_reminder"');
    expect(lockSql[2]).toContain('FROM public."pending_binder"');
    for (const sql of lockSql) {
      expect(sql).toContain('ORDER BY "id"');
      expect(sql).toContain('FOR UPDATE');
    }
    expect(h.tx.notification.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          tenantId: TENANT_ID,
          createdAt: {
            gte: new Date('2026-07-16T00:00:00.000Z'),
            lt: new Date('2026-07-17T00:00:00.000Z'),
          },
        }),
        select: { staffId: true, kind: true, resourceId: true },
      }),
    );
    expect(h.tx.notification.createMany).toHaveBeenCalledTimes(3);
    for (const call of h.tx.notification.createMany.mock.calls) {
      expect(call[0]).toMatchObject({ skipDuplicates: true });
    }

    const inserted = h.tx.notification.createMany.mock.calls.flatMap(
      (call) => (call[0] as { data: Array<Record<string, unknown>> }).data,
    );
    expect(inserted).not.toEqual(
      expect.arrayContaining([expect.objectContaining({ resourceId: 'notice-existing' })]),
    );
    expect(inserted).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          resourceId: 'reminder-1',
          title: 'Wiedervorlage fällig: ‹script>',
          body: expect.stringMatching(/ · 16\.7\.2026$/),
        }),
        expect.objectContaining({
          resourceId: 'notice-new',
          body: expect.stringMatching(/^GewSt-Messbescheid 2025 — Frist \d{1,2}\.\d{1,2}\.\d{4}$/),
        }),
      ]),
    );
    expect(result).toEqual({ appeal: 1, reminders: 1, binders: 1 });
  });

  it('TAX-NOTICE-APPEAL-001: NEU ohne Prüfer geht nur an aktive Hauptbearbeiter', async () => {
    h.readTx.taxNotice.findMany.mockResolvedValue([
      {
        id: 'notice-neu',
        kind: 'EINKOMMENSTEUER',
        period: '2025',
        appealDeadline: new Date('2026-07-17T00:00:00.000Z'),
        reviewedBy: null,
        deadlineCalculationStatus: 'CALCULATED',
        manualReviewRequired: false,
        client: { id: 'client-neu', name: 'Neu GmbH' },
      },
    ]);
    h.tx.taxNotice.findMany.mockResolvedValue([
      {
        id: 'notice-neu',
        clientId: 'client-neu',
        reviewedBy: null,
        appealDeadline: new Date('2026-07-17T00:00:00.000Z'),
        deadlineCalculationStatus: 'CALCULATED',
        manualReviewRequired: false,
      },
    ]);
    h.tx.clientResponsibility.findMany.mockResolvedValue([
      { clientId: 'client-neu', staffId: 'hb-aktiv' },
    ]);

    await expect(run()).resolves.toEqual({ appeal: 1, reminders: 0, binders: 0 });

    expect(h.tx.clientResponsibility.findMany).toHaveBeenCalledWith({
      where: {
        tenantId: TENANT_ID,
        clientId: { in: ['client-neu'] },
        role: 'HAUPTBEARBEITER',
        staff: { tenantId: TENANT_ID, active: true },
      },
      select: { clientId: true, staffId: true },
    });
    const inserted = h.tx.notification.createMany.mock.calls.flatMap(
      (call) => (call[0] as { data: Array<Record<string, unknown>> }).data,
    );
    expect(inserted).toEqual([
      expect.objectContaining({ resourceId: 'notice-neu', staffId: 'hb-aktiv' }),
    ]);
    expect(inserted).not.toEqual(
      expect.arrayContaining([expect.objectContaining({ staffId: null })]),
    );
    expect(h.tx.staffUser.findMany).not.toHaveBeenCalled();
  });

  it.each(['OPEN→RESTRICTED', 'nachtraeglich vertraulich'])(
    'TAX-CONTROL-STATUS-001: %s entzieht dem alten Prüfer den Reminder-Zugriff',
    async () => {
      h.readTx.taxNotice.findMany.mockResolvedValue([
        {
          id: 'notice-vertraulich',
          kind: 'UMSATZSTEUER',
          period: '2025',
          appealDeadline: new Date('2026-07-23T00:00:00.000Z'),
          reviewedBy: 'staff-alt',
          deadlineCalculationStatus: 'CALCULATED',
          manualReviewRequired: false,
          client: { id: 'client-vertraulich', name: 'Geheim GmbH' },
        },
      ]);
      h.tx.taxNotice.findMany.mockResolvedValue([
        {
          id: 'notice-vertraulich',
          clientId: 'client-vertraulich',
          reviewedBy: 'staff-alt',
          appealDeadline: new Date('2026-07-23T00:00:00.000Z'),
          deadlineCalculationStatus: 'CALCULATED',
          manualReviewRequired: false,
        },
      ]);
      h.tx.clientResponsibility.findMany.mockResolvedValue([
        { clientId: 'client-vertraulich', staffId: 'hb-aktuell' },
      ]);
      h.allow.fn = (id) => id === 'hb-aktuell';

      await expect(run()).resolves.toEqual({ appeal: 1, reminders: 0, binders: 0 });

      const inserted = h.tx.notification.createMany.mock.calls.flatMap(
        (call) => (call[0] as { data: Array<Record<string, unknown>> }).data,
      );
      expect(inserted).toEqual([
        expect.objectContaining({ resourceId: 'notice-vertraulich', staffId: 'hb-aktuell' }),
      ]);
      expect(inserted).not.toEqual(
        expect.arrayContaining([
          expect.objectContaining({ staffId: 'staff-alt' }),
          expect.objectContaining({ staffId: null }),
        ]),
      );
    },
  );

  it('nutzt ohne berechtigten Prüfer oder Hauptbearbeiter aktive ADMIN/PARTNER', async () => {
    h.readTx.taxNotice.findMany.mockResolvedValue([
      {
        id: 'notice-fallback',
        kind: 'EINKOMMENSTEUER',
        period: '2025',
        appealDeadline: new Date('2026-07-17T00:00:00.000Z'),
        reviewedBy: null,
        deadlineCalculationStatus: 'CALCULATED',
        manualReviewRequired: false,
        client: { id: 'client-fallback', name: 'Fallback GmbH' },
      },
    ]);
    h.tx.taxNotice.findMany.mockResolvedValue([
      {
        id: 'notice-fallback',
        clientId: 'client-fallback',
        reviewedBy: null,
        appealDeadline: new Date('2026-07-17T00:00:00.000Z'),
        deadlineCalculationStatus: 'CALCULATED',
        manualReviewRequired: false,
      },
    ]);
    h.tx.staffUser.findMany.mockResolvedValue([{ id: 'partner-aktiv' }]);

    await expect(run()).resolves.toEqual({ appeal: 1, reminders: 0, binders: 0 });

    expect(h.tx.staffUser.findMany).toHaveBeenCalledWith({
      where: {
        tenantId: TENANT_ID,
        active: true,
        roles: { some: { role: { in: ['ADMIN', 'PARTNER'] } } },
      },
      select: { id: true },
    });
    const inserted = h.tx.notification.createMany.mock.calls.flatMap(
      (call) => (call[0] as { data: Array<Record<string, unknown>> }).data,
    );
    expect(inserted).toEqual([
      expect.objectContaining({ resourceId: 'notice-fallback', staffId: 'partner-aktiv' }),
    ]);
  });

  it('TAX-NOTICE-APPEAL-001: §122a-Vorschlag mit manuellem Prüfbedarf erzeugt keinen Frist-Reminder', async () => {
    h.readTx.taxNotice.findMany.mockResolvedValue([
      {
        id: 'notice-122a-offen',
        kind: 'EINKOMMENSTEUER',
        period: '2025',
        appealDeadline: new Date('2026-07-17T00:00:00.000Z'),
        reviewedBy: 'staff-1',
        deadlineCalculationStatus: 'CALCULATED',
        manualReviewRequired: true,
        client: { id: 'client-1', name: 'Muster GmbH' },
      },
    ]);

    await expect(run()).resolves.toEqual({ appeal: 0, reminders: 0, binders: 0 });

    expect(h.writeTransactions).toEqual([]);
    expect(h.tx.notification.createMany).not.toHaveBeenCalled();
  });

  it('revalidiert die fachliche Fristqualifikation unmittelbar im Insert-Tx', async () => {
    h.readTx.taxNotice.findMany.mockResolvedValue([
      {
        id: 'notice-race',
        kind: 'EINKOMMENSTEUER',
        period: '2025',
        appealDeadline: new Date('2026-07-17T00:00:00.000Z'),
        reviewedBy: 'staff-1',
        deadlineCalculationStatus: 'CALCULATED',
        manualReviewRequired: false,
        client: { id: 'client-1', name: 'Muster GmbH' },
      },
    ]);
    // Zwischen Kandidaten-Read und Insert ist der Vorschlag wieder fachlich offen.
    h.tx.taxNotice.findMany.mockResolvedValue([
      {
        id: 'notice-race',
        clientId: 'client-1',
        reviewedBy: 'staff-1',
        appealDeadline: new Date('2026-07-17T00:00:00.000Z'),
        deadlineCalculationStatus: 'CALCULATED',
        manualReviewRequired: true,
      },
    ]);

    await expect(run()).resolves.toEqual({ appeal: 0, reminders: 0, binders: 0 });

    expect(h.tx.taxNotice.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          id: { in: ['notice-race'] },
          tenantId: TENANT_ID,
          OR: expect.arrayContaining([
            expect.objectContaining({
              appealDeadline: { in: [new Date('2026-07-17T00:00:00.000Z')] },
              deadlineCalculationStatus: 'CALCULATED',
              manualReviewRequired: false,
            }),
          ]),
        }),
      }),
    );
    expect(h.tx.notification.createMany).not.toHaveBeenCalled();
  });

  it.each(['OPEN→RESTRICTED ohne Verantwortung', 'nachtraeglich vertraulich ohne Verantwortung'])(
    '%s: alte Reminder-Zuweisung erzeugt keine Notification',
    async () => {
      h.readTx.clientReminder.findMany.mockResolvedValue([
        {
          id: 'reminder-stale',
          dueDate: new Date('2026-07-16T00:00:00.000Z'),
          subject: 'Nicht mehr sichtbarer Sachverhalt',
          assignees: [{ staffId: 'staff-alt' }],
          createdByStaff: 'staff-creator',
          client: { id: 'client-vertraulich', name: 'Geheim GmbH' },
        },
      ]);
      h.tx.clientReminder.findMany.mockResolvedValue([
        {
          id: 'reminder-stale',
          clientId: 'client-vertraulich',
          dueDate: new Date('2026-07-16T00:00:00.000Z'),
          createdByStaff: 'staff-creator',
          assignees: [{ staffId: 'staff-alt' }],
        },
      ]);
      h.allow.fn = () => false;

      await expect(run()).resolves.toEqual({ appeal: 0, reminders: 0, binders: 0 });

      expect(h.filterStaffAccessClientsTx).toHaveBeenCalledWith(
        h.tx,
        TENANT_ID,
        new Map([['client-vertraulich', ['staff-alt']]]),
      );
      expect(h.tx.notification.createMany).not.toHaveBeenCalled();
    },
  );

  it('verwendet bei einer zwischenzeitlich neu zugewiesenen Wiedervorlage nur aktuelle Empfänger', async () => {
    h.readTx.clientReminder.findMany.mockResolvedValue([
      {
        id: 'reminder-reassigned',
        dueDate: new Date('2026-07-16T00:00:00.000Z'),
        subject: 'Aktuelle Zuweisung',
        assignees: [{ staffId: 'staff-alt' }],
        createdByStaff: 'staff-creator',
        client: { id: 'client-1', name: 'Muster GmbH' },
      },
    ]);
    h.tx.clientReminder.findMany.mockResolvedValue([
      {
        id: 'reminder-reassigned',
        clientId: 'client-1',
        dueDate: new Date('2026-07-16T00:00:00.000Z'),
        createdByStaff: 'staff-creator',
        assignees: [{ staffId: 'staff-neu' }],
      },
    ]);

    await expect(run()).resolves.toEqual({ appeal: 0, reminders: 1, binders: 0 });

    const inserted = h.tx.notification.createMany.mock.calls.flatMap(
      (call) => (call[0] as { data: Array<Record<string, unknown>> }).data,
    );
    expect(inserted).toEqual([
      expect.objectContaining({ resourceId: 'reminder-reassigned', staffId: 'staff-neu' }),
    ]);
    expect(inserted).not.toEqual(
      expect.arrayContaining([expect.objectContaining({ staffId: 'staff-alt' })]),
    );
  });

  it('verwirft eine zwischen Kandidaten-Read und Insert erledigte Wiedervorlage', async () => {
    h.readTx.clientReminder.findMany.mockResolvedValue([
      {
        id: 'reminder-done',
        dueDate: new Date('2026-07-16T00:00:00.000Z'),
        subject: 'Inzwischen erledigt',
        assignees: [{ staffId: 'staff-1' }],
        createdByStaff: 'staff-creator',
        client: { id: 'client-1', name: 'Muster GmbH' },
      },
    ]);
    h.tx.clientReminder.findMany.mockResolvedValue([]);

    await expect(run()).resolves.toEqual({ appeal: 0, reminders: 0, binders: 0 });

    expect(h.tx.clientReminder.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          tenantId: TENANT_ID,
          doneAt: null,
          dueDate: { in: [new Date('2026-07-16T00:00:00.000Z')] },
        }),
      }),
    );
    expect(h.tx.notification.createMany).not.toHaveBeenCalled();
  });

  it('verwirft eine interne Wiedervorlage an einen inzwischen inaktiven Empfänger', async () => {
    h.readTx.clientReminder.findMany.mockResolvedValue([
      {
        id: 'reminder-internal',
        dueDate: new Date('2026-07-16T00:00:00.000Z'),
        subject: 'Interne Aufgabe',
        assignees: [{ staffId: 'staff-inaktiv' }],
        createdByStaff: 'staff-creator',
        client: null,
      },
    ]);
    h.tx.clientReminder.findMany.mockResolvedValue([
      {
        id: 'reminder-internal',
        clientId: null,
        dueDate: new Date('2026-07-16T00:00:00.000Z'),
        createdByStaff: 'staff-creator',
        assignees: [{ staffId: 'staff-inaktiv' }],
      },
    ]);
    h.tx.staffUser.findMany.mockResolvedValue([]);

    await expect(run()).resolves.toEqual({ appeal: 0, reminders: 0, binders: 0 });

    expect(h.tx.staffUser.findMany).toHaveBeenCalledWith({
      // F6: interne Aufgaben nie an Prüferkonten (NUR_PERSONAL).
      where: {
        id: { in: ['staff-inaktiv'] },
        tenantId: TENANT_ID,
        active: true,
        accountKind: 'STAFF',
      },
      select: { id: true },
    });
    expect(h.tx.notification.createMany).not.toHaveBeenCalled();
  });

  describe('F-10: mandantenbezogene Hinweise ohne berechtigten Empfänger gehen an ADMIN/PARTNER', () => {
    const insertedRecipients = () =>
      h.tx.notification.createMany.mock.calls
        .flatMap((call) => (call[0] as { data: Array<Record<string, unknown>> }).data)
        .map((entry) => [entry['resourceId'], entry['staffId']]);

    function dueClientReminder(assignees: string[]) {
      h.readTx.clientReminder.findMany.mockResolvedValue([
        {
          id: 'reminder-verwaist',
          dueDate: new Date('2026-07-16T00:00:00.000Z'),
          subject: 'Unterlagen nachfassen',
          assignees: assignees.map((staffId) => ({ staffId })),
          createdByStaff: 'staff-creator',
          client: { id: 'client-1', name: 'Muster GmbH' },
        },
      ]);
      h.tx.clientReminder.findMany.mockResolvedValue([
        {
          id: 'reminder-verwaist',
          clientId: 'client-1',
          dueDate: new Date('2026-07-16T00:00:00.000Z'),
          createdByStaff: 'staff-creator',
          assignees: assignees.map((staffId) => ({ staffId })),
        },
      ]);
    }

    it('Wiedervorlage eines deaktivierten Mitarbeiters erreicht die berechtigten ADMIN/PARTNER', async () => {
      dueClientReminder(['staff-ausgeschieden']);
      h.tx.staffUser.findMany.mockResolvedValue([
        { id: 'partner-aktiv' },
        { id: 'admin-ohne-zugriff' },
      ]);
      h.allow.fn = (id) => id === 'partner-aktiv';

      await expect(run()).resolves.toEqual({ appeal: 0, reminders: 1, binders: 0 });

      expect(h.tx.staffUser.findMany).toHaveBeenCalledWith({
        where: {
          tenantId: TENANT_ID,
          active: true,
          roles: { some: { role: { in: ['ADMIN', 'PARTNER'] } } },
        },
        select: { id: true },
      });
      // Auch der Rückfall läuft durch den aktuellen Mandantenzugriffsfilter.
      expect(h.filterStaffAccessClientsTx).toHaveBeenCalledWith(
        h.tx,
        TENANT_ID,
        new Map([['client-1', ['partner-aktiv', 'admin-ohne-zugriff']]]),
      );
      expect(insertedRecipients()).toEqual([['reminder-verwaist', 'partner-aktiv']]);
    });

    it('bleibt ein berechtigter Zuständiger, gibt es keinen Rückfall', async () => {
      dueClientReminder(['staff-ausgeschieden', 'staff-aktiv']);
      h.tx.staffUser.findMany.mockResolvedValue([{ id: 'partner-aktiv' }]);
      h.allow.fn = (id) => id !== 'staff-ausgeschieden';

      await expect(run()).resolves.toEqual({ appeal: 0, reminders: 1, binders: 0 });

      expect(h.tx.staffUser.findMany).not.toHaveBeenCalled();
      expect(insertedRecipients()).toEqual([['reminder-verwaist', 'staff-aktiv']]);
    });

    it('überfälliger Pendelordner eines deaktivierten Erstellers erreicht die berechtigten ADMIN/PARTNER', async () => {
      h.readTx.pendingBinder.findMany.mockResolvedValue([
        {
          id: 'binder-verwaist',
          label: 'Belege Juni',
          expectedReturnAt: new Date('2026-07-15T00:00:00.000Z'),
          createdByStaff: 'staff-ausgeschieden',
          client: { id: 'client-1', name: 'Muster GmbH' },
        },
      ]);
      h.tx.pendingBinder.findMany.mockResolvedValue([
        {
          id: 'binder-verwaist',
          clientId: 'client-1',
          createdByStaff: 'staff-ausgeschieden',
          expectedReturnAt: new Date('2026-07-15T00:00:00.000Z'),
        },
      ]);
      h.tx.staffUser.findMany.mockResolvedValue([{ id: 'admin-aktiv' }, { id: 'partner-aktiv' }]);
      h.allow.fn = (id) => id !== 'staff-ausgeschieden';

      await expect(run()).resolves.toEqual({ appeal: 0, reminders: 0, binders: 2 });

      expect(insertedRecipients()).toEqual([
        ['binder-verwaist', 'admin-aktiv'],
        ['binder-verwaist', 'partner-aktiv'],
      ]);
    });
  });

  it('ein Fehler in einem Tenant überspringt die folgenden nicht, der Lauf scheitert danach', async () => {
    h.prismaOwner.tenant.findMany.mockResolvedValue([
      { id: 'tenant-defekt' },
      { id: TENANT_ID },
      { id: 'tenant-3' },
    ]);
    h.readWorkerTenantModules.mockImplementation(async (tenantId: string) => {
      if (tenantId === 'tenant-defekt') throw new Error('connection terminated');
      return { taxNotices: true, reminders: true, binders: true };
    });
    h.withSystemContext.mockImplementation(
      async (tenantId: string, fn: (value: unknown) => Promise<unknown>) => {
        if (!h.readTenants.has(tenantId)) {
          h.readTenants.add(tenantId);
          return fn(h.readTx);
        }
        h.writeTransactions.push(tenantId);
        return fn(h.tx);
      },
    );
    h.readTx.clientReminder.findMany.mockResolvedValue([
      {
        id: 'reminder-1',
        dueDate: new Date('2026-07-16T00:00:00.000Z'),
        subject: 'Aufgabe',
        assignees: [{ staffId: 'staff-1' }],
        createdByStaff: 'staff-creator',
        client: { id: 'client-1', name: 'Muster GmbH' },
      },
    ]);
    h.tx.clientReminder.findMany.mockResolvedValue([
      {
        id: 'reminder-1',
        clientId: 'client-1',
        dueDate: new Date('2026-07-16T00:00:00.000Z'),
        createdByStaff: 'staff-creator',
        assignees: [{ staffId: 'staff-1' }],
      },
    ]);

    await expect(processors.get('reminders-daily')!({ data: {} })).rejects.toThrow(
      'reminders-daily: 1 von 3 Tenants fehlgeschlagen (tenant-defekt: connection terminated)',
    );

    expect(h.readWorkerTenantModules.mock.calls.map((call) => call[0])).toEqual([
      'tenant-defekt',
      TENANT_ID,
      'tenant-3',
    ]);
    expect(h.writeTransactions).toEqual([TENANT_ID, 'tenant-3']);
  });

  it.each(['entzogener Mandantenzugriff', 'deaktivierter Ersteller'])(
    'Pendelordner mit %s erzeugt keine vertrauliche Notification',
    async () => {
      h.readTx.pendingBinder.findMany.mockResolvedValue([
        {
          id: 'binder-sensitive',
          label: 'Vertrauliche Unterlagen',
          expectedReturnAt: new Date('2026-07-15T00:00:00.000Z'),
          createdByStaff: 'staff-alt',
          client: { id: 'client-vertraulich', name: 'Geheim GmbH' },
        },
      ]);
      h.tx.pendingBinder.findMany.mockResolvedValue([
        {
          id: 'binder-sensitive',
          clientId: 'client-vertraulich',
          createdByStaff: 'staff-alt',
          expectedReturnAt: new Date('2026-07-15T00:00:00.000Z'),
        },
      ]);
      h.allow.fn = () => false;

      await expect(run()).resolves.toEqual({ appeal: 0, reminders: 0, binders: 0 });

      expect(h.tx.pendingBinder.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            tenantId: TENANT_ID,
            status: 'WITH_CLIENT',
            expectedReturnAt: { in: [new Date('2026-07-15T00:00:00.000Z')] },
          }),
        }),
      );
      expect(h.filterStaffAccessClientsTx).toHaveBeenCalledWith(
        h.tx,
        TENANT_ID,
        new Map([['client-vertraulich', ['staff-alt']]]),
      );
      expect(h.tx.notification.createMany).not.toHaveBeenCalled();
    },
  );
});

describe('P-15: Abschnitte je 200 Mandanten mit eigener Transaktion', () => {
  function dueReminder(index: number) {
    const clientId = `client-${String(index).padStart(3, '0')}`;
    return {
      id: `reminder-${index}`,
      clientId,
      dueDate: new Date('2026-07-16T00:00:00.000Z'),
      subject: `Aufgabe ${index}`,
      assignees: [{ staffId: 'staff-1' }],
      createdByStaff: 'staff-creator',
      client: { id: clientId, name: `Mandant ${index}` },
    };
  }

  it('teilt Kandidaten stabil nach Mandanten auf, interne Wiedervorlagen zuerst', () => {
    const candidate = (clientId: string | null, resourceId: string) => ({
      staffId: 'staff-1',
      kind: 'CLIENT_REMINDER_DUE' as const,
      resourceType: 'client_reminder',
      resourceId,
      title: 't',
      body: 'b',
      href: '/',
      clientId,
    });
    const groups = [
      [candidate('client-b', 'n1'), candidate('client-a', 'n2')],
      [candidate(null, 'r1'), candidate('client-c', 'r2'), candidate('client-a', 'r3')],
    ];

    const chunks = chunkDailyNotificationsByClient(groups, 2);

    expect(chunks.map((chunk) => chunk.map((group) => group.map((c) => c.resourceId)))).toEqual([
      [['n2'], ['r1', 'r3']],
      [['n1'], ['r2']],
    ]);
  });

  it('schreibt 450 Mandanten in drei kurzen Transaktionen mit gebündeltem Zugriffsfilter', async () => {
    const reminders = Array.from({ length: 450 }, (_, index) => dueReminder(index));
    h.readTx.clientReminder.findMany.mockResolvedValue(reminders);
    h.tx.clientReminder.findMany.mockImplementation(
      async ({ where }: { where: { id: { in: string[] } } }) =>
        reminders
          .filter((reminder) => where.id.in.includes(reminder.id))
          .map(({ id, clientId, dueDate, createdByStaff, assignees }) => ({
            id,
            clientId,
            dueDate,
            createdByStaff,
            assignees,
          })),
    );

    await expect(run()).resolves.toEqual({ appeal: 0, reminders: 450, binders: 0 });

    expect(h.writeTransactions).toHaveLength(3);
    const lockedIds = lockQueries().map((query) => query.values.slice(1));
    expect(lockedIds.map((ids) => ids.length)).toEqual([200, 200, 50]);
    expect(new Set(lockedIds.flat()).size).toBe(450);
    // Ein Zugriffsfilter je Abschnitt statt drei bis vier Abfragen je Mandant.
    expect(h.filterStaffAccessClientsTx).toHaveBeenCalledTimes(3);
    expect(
      h.filterStaffAccessClientsTx.mock.calls.map(
        (call) => (call[2] as ReadonlyMap<string, unknown>).size,
      ),
    ).toEqual([200, 200, 50]);
    // Die Dedupe-Abfrage liest nur die Ressourcen des jeweiligen Abschnitts.
    for (const call of h.tx.notification.findMany.mock.calls) {
      expect(
        (call[0] as { where: { resourceId: { in: string[] } } }).where.resourceId.in.length,
      ).toBeLessThanOrEqual(200);
    }
  });
});
