// =============================================================================
// Unit-Tests: dsgvo-retention-Worker (Fristenlöschung mit Audit-Nachweis).
// Fachkatalog: TAX-DEADLINE-AUTOREQUEST-001
// Fachkatalog: DSGVO-OPERATIONAL-RETENTION-001
//
// bullmq via mocks/bullmq.ts, Prisma/Tenant-Context/Evidence per vi.mock.
// Abgedeckt:
//   - Löschungen laufen PRO TENANT (tenantId in jeder where-Klausel)
//   - Cutoffs leap-year-korrekt über setFullYear (1/3/2 Jahre); Request-Klassen
//     (6/8/10 Jahre) mit Jahresende-Anker, das Jahr des Ankers zählt in
//     Europe/Berlin (docs/reviews/2026-11-20-vollpruefung.md)
//   - Pseudonyme Steuertermin-Versandhistorie maximal 1 Jahr ab archivedAt
//   - Audit-Nachweis: EIN 'dsgvo.retention.run'-Event pro Lauf+Tenant in der
//     withWorkerTenantContext-Tx (Zähler je Datenklasse + Cutoffs)
//   - Idempotenz: Lauf ohne Treffer schreibt KEIN Event (kein Chain-Rauschen)
//   - Abbruch: bis dahin angefallene Zähler werden trotzdem auditiert; ein
//     fehlgeschlagener Tenant hält die übrigen nicht auf, der Lauf scheitert danach
//   - Request-Purge nullt lose Rückverweise (tax_deadline/form_submission)
//     vor dem deleteMany in derselben Batch-Tx und revalidiert unter Row-Lock
//   - S-01: die Deadline-Neutralisierung läuft tenantgebunden über
//     app.purge_tax_deadline_request_links (Tabellen-Owner), nicht mehr über
//     set_config + updateMany der Worker-Verbindung
// =============================================================================

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const h = vi.hoisted(() => {
  const tenant = { findMany: vi.fn() };
  const notification = { deleteMany: vi.fn() };
  const taxDeadlineNotificationHistory = { deleteMany: vi.fn() };
  const phoneNote = { deleteMany: vi.fn() };
  const clientContact = { updateMany: vi.fn() };
  const request = { findMany: vi.fn(), deleteMany: vi.fn() };
  const taxDeadline = { updateMany: vi.fn(), findMany: vi.fn() };
  const formSubmission = { updateMany: vi.fn() };
  const retentionTx = {
    $queryRaw: vi.fn(),
    request,
    taxDeadline,
    formSubmission,
  };
  const transaction = vi.fn(async (arg: unknown) => {
    if (typeof arg === 'function') {
      return (arg as (tx: typeof retentionTx) => Promise<unknown>)(retentionTx);
    }
    return Promise.all(arg as Promise<unknown>[]);
  });
  const prismaOwner = {
    tenant,
    notification,
    taxDeadlineNotificationHistory,
    phoneNote,
    clientContact,
    request,
    taxDeadline,
    formSubmission,
    $transaction: transaction,
  };
  const tx = {};
  const withWorkerTenantContext = vi.fn(
    async (_tenantId: string, fn: (t: unknown) => Promise<unknown>) => fn(tx),
  );
  const record = vi.fn();
  return { prismaOwner, retentionTx, tx, withWorkerTenantContext, record };
});

vi.mock('bullmq', () => import('./mocks/bullmq'));
vi.mock('../../queues', () => ({ connection: {} }));
vi.mock('../../prisma-owner', () => ({ prismaOwner: h.prismaOwner }));
vi.mock('../../logger', () => ({
  log: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));
vi.mock('../../tenant-context', () => ({ withWorkerTenantContext: h.withWorkerTenantContext }));
vi.mock('@taxtronik/evidence', () => ({
  EvidenceService: class {
    record = h.record;
  },
  LocalTimestampAdapter: class {},
}));

import { processors } from './mocks/bullmq';
import '../dsgvo-retention';

const FIXED_NOW = new Date('2026-06-09T10:00:00.000Z');
const TENANT = 'tenant-1';

function cutoff(years: number): Date {
  const d = new Date(FIXED_NOW);
  d.setFullYear(d.getFullYear() - years);
  return d;
}

/**
 * Jahresende-Anker für aufbewahrungspflichtige Requests (§ 147 Abs. 4 AO):
 * gelöscht wird erst ab dem 1.1. des Jahres (aktuelles Jahr − years), NICHT
 * rollierend ab Erstellungsdatum. Das Jahr des Ankers zählt in Europe/Berlin:
 * exklusive Obergrenze ist Mitternacht Berliner Zeit am 1. Januar, also
 * 23:00 UTC am 31. Dezember davor. FIXED_NOW 2026 → reqCutoff(10) =
 * 2015-12-31T23:00:00Z.
 */
function reqCutoff(years: number): Date {
  return new Date(Date.UTC(FIXED_NOW.getUTCFullYear() - years - 1, 11, 31, 23));
}

const PURGE_FUNCTION = 'app.purge_tax_deadline_request_links';
type RawQuery = { sql: string; values: unknown[] };

/** $queryRaw-Attrappe der Batch-Tx: nur der Purge-Aufruf liefert einen Zähler. */
function purgeNeutralizes(count: number | ((values: unknown[]) => number)): void {
  h.retentionTx.$queryRaw.mockImplementation(async (query: RawQuery) =>
    query.sql.includes(PURGE_FUNCTION)
      ? [{ count: typeof count === 'function' ? count(query.values) : count }]
      : [],
  );
}

function rawQueries(): RawQuery[] {
  return h.retentionTx.$queryRaw.mock.calls.map(([query]) => query as RawQuery);
}

function run(data: { tenantId?: string } = { tenantId: TENANT }): Promise<unknown> {
  return processors.get('dsgvo-retention')!({ data });
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(FIXED_NOW);
  vi.resetAllMocks();
  h.withWorkerTenantContext.mockImplementation(
    async (_tenantId: string, fn: (t: unknown) => Promise<unknown>) => fn(h.tx),
  );
  h.prismaOwner.tenant.findMany.mockResolvedValue([{ id: TENANT }]);
  h.prismaOwner.notification.deleteMany.mockResolvedValue({ count: 0 });
  h.prismaOwner.taxDeadlineNotificationHistory.deleteMany.mockResolvedValue({ count: 0 });
  h.prismaOwner.phoneNote.deleteMany.mockResolvedValue({ count: 0 });
  h.prismaOwner.clientContact.updateMany.mockResolvedValue({ count: 0 });
  h.prismaOwner.request.findMany.mockResolvedValue([]);
  h.prismaOwner.request.deleteMany.mockResolvedValue({ count: 0 });
  h.retentionTx.$queryRaw.mockResolvedValue([]);
  h.prismaOwner.taxDeadline.updateMany.mockResolvedValue({ count: 0 });
  h.prismaOwner.taxDeadline.findMany.mockResolvedValue([]);
  h.prismaOwner.formSubmission.updateMany.mockResolvedValue({ count: 0 });
  h.prismaOwner.$transaction.mockImplementation(async (arg: unknown) => {
    if (typeof arg === 'function') {
      return (arg as (tx: typeof h.retentionTx) => Promise<unknown>)(h.retentionTx);
    }
    return Promise.all(arg as Promise<unknown>[]);
  });
  h.record.mockResolvedValue({});
});

it('excludes campaign and personal interaction evidence from generic request purges', async () => {
  await run();
  for (const [query] of h.prismaOwner.request.findMany.mock.calls) {
    expect(query.where.AND[0]).toMatchObject({
      clientInteraction: { is: null },
      yearEndCampaignEntry: { is: null },
    });
  }
});

afterEach(() => {
  vi.useRealTimers();
});

describe('Löschungen pro Tenant + Cutoffs', () => {
  it('filtert jede Datenklasse auf tenantId + leap-year-korrekten Cutoff', async () => {
    await run();

    expect(h.prismaOwner.notification.deleteMany).toHaveBeenCalledWith({
      where: { tenantId: TENANT, createdAt: { lt: cutoff(1) } },
    });
    expect(h.prismaOwner.taxDeadlineNotificationHistory.deleteMany).toHaveBeenCalledWith({
      where: { tenantId: TENANT, archivedAt: { lt: cutoff(1) } },
    });
    expect(h.prismaOwner.phoneNote.deleteMany).toHaveBeenCalledWith({
      where: { tenantId: TENANT, createdAt: { lt: cutoff(3) } },
    });
    expect(h.prismaOwner.clientContact.updateMany).toHaveBeenCalledWith({
      where: { tenantId: TENANT, lastLoginAt: { lt: cutoff(2) } },
      data: { lastLoginAt: null },
    });
    // Request-Purge: Grund-/GoBD-Klassen 6, 8 und 10 Jahre — alle tenant-scoped.
    const requestWheres = h.prismaOwner.request.findMany.mock.calls.map(
      (c) => (c[0] as { where: Record<string, unknown> }).where,
    );
    expect(requestWheres).toHaveLength(3);
    // Jahresende-Anker (§ 147 Abs. 4 AO), nicht rollierend ab createdAt.
    expect(requestWheres[0]).toMatchObject({
      tenantId: TENANT,
      AND: [
        {
          status: { in: ['CLOSED', 'CANCELLED'] },
          OR: [
            { closedAt: { lt: reqCutoff(6) } },
            { closedAt: null, updatedAt: { lt: reqCutoff(6) } },
          ],
          responses: { none: { createdAt: { gte: reqCutoff(6) } } },
        },
        { NOT: expect.anything() },
      ],
    });
    expect(requestWheres[1]).toMatchObject({
      tenantId: TENANT,
      AND: [
        {
          status: { in: ['CLOSED', 'CANCELLED'] },
          OR: [
            { closedAt: { lt: reqCutoff(8) } },
            { closedAt: null, updatedAt: { lt: reqCutoff(8) } },
          ],
          responses: { none: { createdAt: { gte: reqCutoff(8) } } },
        },
        {
          responses: {
            some: {
              document: {
                OR: [
                  { documentType: { tier: 'GOBD', retentionYears: 8 } },
                  { documentTypeId: null, classification: 'GOBD_INVOICE' },
                ],
              },
            },
          },
          NOT: expect.anything(),
        },
      ],
    });
    expect(requestWheres[2]).toMatchObject({
      tenantId: TENANT,
      AND: [
        {
          status: { in: ['CLOSED', 'CANCELLED'] },
          OR: [
            { closedAt: { lt: reqCutoff(10) } },
            { closedAt: null, updatedAt: { lt: reqCutoff(10) } },
          ],
          responses: { none: { createdAt: { gte: reqCutoff(10) } } },
        },
        {
          responses: {
            some: {
              document: {
                OR: expect.arrayContaining([
                  { documentTypeId: null, classification: { in: ['GOBD_CONTRACT', 'GOBD_TAX'] } },
                ]),
              },
            },
          },
        },
      ],
    });
  });

  it('Request-Cutoff ist auf den 1. Januar verankert und verlangt terminalen Abschluss', async () => {
    await run();
    const requestWheres = h.prismaOwner.request.findMany.mock.calls.map(
      (c) =>
        (
          c[0] as {
            where: { AND: Array<{ status?: unknown; OR?: Array<{ closedAt?: { lt: Date } }> }> };
          }
        ).where,
    );
    // Der GoBD-Cutoff (10 J.) muss der 1.1. sein — ein GoBD-Request vom
    // 15.03.2016 wäre bis 31.12.2026 aufzubewahren und darf 2026 NICHT gelöscht
    // werden. Rollierend (2016-06-09) hätte er ihn erfasst.
    const tenYearWindow = requestWheres[2]!.AND[0]!;
    expect(tenYearWindow.status).toEqual({ in: ['CLOSED', 'CANCELLED'] });
    const gobdCutoff = tenYearWindow.OR![0]!.closedAt!.lt;
    // 1. Januar 2016, 00:00 Uhr in Berlin.
    expect(gobdCutoff).toEqual(new Date('2016-01-01T00:00:00+01:00'));
    expect(new Date(Date.UTC(2016, 2, 15)).getTime()).toBeGreaterThanOrEqual(gobdCutoff.getTime());
  });

  it('ohne job.data.tenantId läuft jeder Tenant einzeln', async () => {
    h.prismaOwner.tenant.findMany.mockResolvedValue([{ id: 't-a' }, { id: 't-b' }]);

    await run({});

    const tenants = h.prismaOwner.notification.deleteMany.mock.calls.map(
      (c) => (c[0] as { where: { tenantId: string } }).where.tenantId,
    );
    expect(tenants).toEqual(['t-a', 't-b']);
    const historyTenants = h.prismaOwner.taxDeadlineNotificationHistory.deleteMany.mock.calls.map(
      (c) => (c[0] as { where: { tenantId: string } }).where.tenantId,
    );
    expect(historyTenants).toEqual(['t-a', 't-b']);
  });
});

describe('Jahresende in Europe/Berlin (DSGVO-OPERATIONAL-RETENTION-001)', () => {
  // Sechsjahresklasse. In Berlin beginnt das neue Jahr um 23:00 UTC am 31.12.
  const BERLIN_2020 = new Date('2020-12-31T22:59:59.999Z'); // löschbar ab 1.1.2027
  const BERLIN_2021 = new Date('2020-12-31T23:00:00.000Z'); // löschbar ab 1.1.2028

  async function sixYearWindow(now: string) {
    vi.setSystemTime(new Date(now));
    await run();
    const where = h.prismaOwner.request.findMany.mock.calls[0]![0].where as {
      AND: [
        {
          OR: [{ closedAt: { lt: Date } }, { closedAt: null; updatedAt: { lt: Date } }];
          responses: { none: { createdAt: { gte: Date } } };
        },
        unknown,
      ];
    };
    return where.AND[0];
  }

  it.each([
    // UTC noch 31.12.2026, Berlin schon 1.1.2027: Freigabe erst um 00:00 UTC.
    ['2026-12-31T23:30:00.000Z', false, false],
    ['2027-01-01T00:00:00.000Z', true, false],
    ['2027-06-09T10:00:00.000Z', true, false],
    // UTC noch 31.12.2027, Berlin schon 1.1.2028.
    ['2027-12-31T23:30:00.000Z', true, false],
    ['2028-01-01T00:00:00.000Z', true, true],
  ])(
    'Lauf um %s: Abschluss im Berliner Jahr 2020 fällig=%s, 2021 fällig=%s',
    async (now, due2020, due2021) => {
      const window = await sixYearWindow(now);
      const cutoff = window.OR[0].closedAt.lt;

      expect(BERLIN_2020.getTime() < cutoff.getTime()).toBe(due2020);
      expect(BERLIN_2021.getTime() < cutoff.getTime()).toBe(due2021);
      // Derselbe Stichtag für closedAt, updatedAt und die jüngste Antwort.
      expect(window.OR[1].updatedAt.lt).toEqual(cutoff);
      expect(window.responses.none.createdAt.gte).toEqual(cutoff);
    },
  );

  it('eine Antwort im Berliner Folgejahr hält die Anforderung ein weiteres Jahr', async () => {
    const window = await sixYearWindow('2027-01-01T00:00:00.000Z');

    // responses.none.createdAt.gte: 23:00 UTC am 31.12.2020 blockiert den Treffer.
    expect(BERLIN_2021.getTime() >= window.responses.none.createdAt.gte.getTime()).toBe(true);
    expect(BERLIN_2020.getTime() >= window.responses.none.createdAt.gte.getTime()).toBe(false);
  });
});

describe('Audit-Nachweis dsgvo.retention.run', () => {
  it('schreibt EIN zusammenfassendes Event (Zähler + Cutoffs) in der Tenant-Tx', async () => {
    h.prismaOwner.notification.deleteMany.mockResolvedValue({ count: 3 });
    h.prismaOwner.phoneNote.deleteMany.mockResolvedValue({ count: 2 });
    h.prismaOwner.clientContact.updateMany.mockResolvedValue({ count: 1 });

    await run();

    expect(h.withWorkerTenantContext).toHaveBeenCalledTimes(1);
    expect(h.withWorkerTenantContext.mock.calls[0]![0]).toBe(TENANT);
    expect(h.record).toHaveBeenCalledTimes(1);
    // Record läuft auf DEMSELBEN Tx-Client wie der Tenant-Context
    expect(h.record.mock.calls[0]![0]).toBe(h.tx);
    expect(h.record.mock.calls[0]![1]).toEqual({
      tenantId: TENANT,
      actorType: 'SYSTEM',
      actorId: null,
      action: 'dsgvo.retention.run',
      resourceType: 'tenant',
      resourceId: TENANT,
      after: {
        notificationsDeleted: 3,
        taxDeadlineNotificationHistoryDeleted: 0,
        phoneNotesDeleted: 2,
        lastLoginCleared: 1,
        requestsDeletedSixYear: 0,
        requestsDeletedEightYear: 0,
        requestsDeletedTenYear: 0,
        notifCutoff: cutoff(1).toISOString(),
        taxDeadlineNotificationHistoryCutoff: cutoff(1).toISOString(),
        phoneCutoff: cutoff(3).toISOString(),
        loginCutoff: cutoff(2).toISOString(),
        requestCutoff: reqCutoff(6).toISOString(),
        requestGobdInvoiceCutoff: reqCutoff(8).toISOString(),
        requestGobdLongCutoff: reqCutoff(10).toISOString(),
      },
    });
  });

  it('löscht einjährige Steuertermin-Versandhistorie tenantgebunden und auditiert den Zähler', async () => {
    h.prismaOwner.taxDeadlineNotificationHistory.deleteMany.mockResolvedValue({ count: 2 });

    await run();

    expect(h.prismaOwner.taxDeadlineNotificationHistory.deleteMany).toHaveBeenCalledWith({
      where: { tenantId: TENANT, archivedAt: { lt: cutoff(1) } },
    });
    expect(h.record).toHaveBeenCalledOnce();
    expect(h.record.mock.calls[0]![1]).toMatchObject({
      action: 'dsgvo.retention.run',
      after: {
        taxDeadlineNotificationHistoryDeleted: 2,
        taxDeadlineNotificationHistoryCutoff: cutoff(1).toISOString(),
      },
    });
  });

  it('idempotent: Lauf ohne Treffer schreibt KEIN Event', async () => {
    await run();

    expect(h.withWorkerTenantContext).not.toHaveBeenCalled();
    expect(h.record).not.toHaveBeenCalled();
  });

  it('Abbruch im Request-Purge: bereits vollzogene Löschungen werden trotzdem auditiert', async () => {
    h.prismaOwner.notification.deleteMany.mockResolvedValue({ count: 3 });
    h.prismaOwner.clientContact.updateMany.mockResolvedValue({ count: 1 });
    const firstBatch = Array.from({ length: 500 }, (_, index) => ({ id: `req-${index}` }));
    h.prismaOwner.request.findMany
      .mockResolvedValueOnce(firstBatch)
      .mockResolvedValueOnce(firstBatch.map((request) => ({ ...request, taxDeadlineId: null })))
      .mockResolvedValueOnce([{ id: 'req-late' }])
      .mockResolvedValueOnce([{ id: 'req-late', taxDeadlineId: null }]);
    // Erster Batch committed; im zweiten ändert sich ein Dokumenttyp unter dem Lock.
    h.prismaOwner.request.deleteMany
      .mockResolvedValueOnce({ count: 500 })
      .mockResolvedValueOnce({ count: 0 });

    await expect(run()).rejects.toThrow('RETENTION_RECHECK_CHANGED');

    expect(h.withWorkerTenantContext).toHaveBeenCalledTimes(1);
    expect(h.withWorkerTenantContext.mock.calls[0]![0]).toBe(TENANT);
    expect(h.record).toHaveBeenCalledTimes(1);
    expect(h.record.mock.calls[0]![1]).toMatchObject({
      tenantId: TENANT,
      action: 'dsgvo.retention.run',
      after: {
        notificationsDeleted: 3,
        lastLoginCleared: 1,
        requestsDeletedSixYear: 500,
        requestsDeletedEightYear: 0,
        requestsDeletedTenYear: 0,
        aborted: true,
        requestCutoff: reqCutoff(6).toISOString(),
      },
    });
  });

  it('ein vollständiger Lauf trägt keinen Abbruchvermerk', async () => {
    h.prismaOwner.notification.deleteMany.mockResolvedValue({ count: 1 });

    await run();

    expect(h.record.mock.calls[0]![1].after).not.toHaveProperty('aborted');
  });

  it('ein fehlgeschlagener Tenant hält die folgenden nicht auf, der Lauf scheitert danach', async () => {
    h.prismaOwner.tenant.findMany.mockResolvedValue([{ id: 't-a' }, { id: 't-b' }, { id: 't-c' }]);
    h.prismaOwner.notification.deleteMany.mockResolvedValue({ count: 2 });
    h.prismaOwner.phoneNote.deleteMany.mockImplementation(
      async ({ where }: { where: { tenantId: string } }) => {
        if (where.tenantId === 't-a') throw new Error('connection terminated');
        return { count: 0 };
      },
    );

    await expect(run({})).rejects.toThrow(
      'dsgvo-retention: 1 von 3 Tenants fehlgeschlagen (t-a: connection terminated)',
    );

    expect(
      h.prismaOwner.phoneNote.deleteMany.mock.calls.map(
        (c) => (c[0] as { where: { tenantId: string } }).where.tenantId,
      ),
    ).toEqual(['t-a', 't-b', 't-c']);
    // Jeder Tenant erhält seinen Vermerk, der abgebrochene mit Kennzeichen.
    expect(
      h.record.mock.calls.map((c) => {
        const event = c[1] as { tenantId: string; after: Record<string, unknown> };
        return [event.tenantId, event.after['notificationsDeleted'], event.after['aborted']];
      }),
    ).toEqual([
      ['t-a', 2, true],
      ['t-b', 2, undefined],
      ['t-c', 2, undefined],
    ]);
  });

  it('scheitert der Vermerk eines Tenants, laufen die übrigen weiter und der Lauf scheitert', async () => {
    h.prismaOwner.tenant.findMany.mockResolvedValue([{ id: 't-a' }, { id: 't-b' }]);
    h.prismaOwner.notification.deleteMany.mockResolvedValue({ count: 1 });
    h.record.mockRejectedValueOnce(new Error('audit chain locked'));

    await expect(run({})).rejects.toThrow('t-a: audit chain locked');

    expect(h.record).toHaveBeenCalledTimes(2);
    expect(h.record.mock.calls[1]![1]).toMatchObject({ tenantId: 't-b' });
  });
});

describe('Request-Purge', () => {
  it('nullt Deadline-Verweise, setzt Formular-Tombstones und löscht im selben Batch', async () => {
    h.prismaOwner.request.findMany
      .mockResolvedValueOnce([{ id: 'req-1' }, { id: 'req-2' }])
      .mockResolvedValueOnce([
        { id: 'req-1', taxDeadlineId: 'deadline-1' },
        { id: 'req-2', taxDeadlineId: null },
      ])
      .mockResolvedValue([]);
    h.prismaOwner.request.deleteMany.mockResolvedValue({ count: 2 });
    purgeNeutralizes(1);
    h.prismaOwner.taxDeadline.findMany.mockResolvedValue([
      {
        id: 'deadline-1',
        requestId: null,
        autoRequestNotificationStatus: 'NOT_REQUIRED',
        autoRequestNotificationAttemptCount: 0,
        autoRequestNotificationLastAttemptAt: null,
        autoRequestNotificationNextAttemptAt: null,
        autoRequestNotificationAcceptedAt: null,
        autoRequestNotificationLastError: null,
        autoRequestNotificationEscalatedAt: null,
      },
    ]);

    await run();

    expect(h.prismaOwner.$transaction).toHaveBeenCalledTimes(1);
    expect(h.retentionTx.$queryRaw).toHaveBeenCalledTimes(5);
    // Pointer- und ORPHANED-Ursprungszeilen werden tenantgebunden in der
    // SECURITY-DEFINER-Funktion neutralisiert (Zielzustand: migration.sql).
    expect(h.prismaOwner.taxDeadline.updateMany).not.toHaveBeenCalled();
    expect(h.prismaOwner.formSubmission.updateMany).not.toHaveBeenCalled();
    const submissionLockSql = h.retentionTx.$queryRaw.mock.calls[0]?.[0] as { sql: string };
    expect(submissionLockSql.sql).toContain('ORDER BY submission."id"');
    expect(submissionLockSql.sql).toContain('FOR UPDATE');
    const deadlineLockSql = h.retentionTx.$queryRaw.mock.calls[2]?.[0] as {
      sql: string;
      values: unknown[];
    };
    expect(deadlineLockSql.sql).toContain('FROM "tax_deadline" AS deadline');
    expect(deadlineLockSql.sql).toContain('ORDER BY deadline."id"');
    expect(deadlineLockSql.sql).toContain('FOR UPDATE');
    expect(deadlineLockSql.values).toContain('deadline-1');
    const purgeSql = rawQueries()[3]!;
    expect(purgeSql.sql).toContain(`SELECT ${PURGE_FUNCTION}(`);
    expect(purgeSql.sql).not.toContain('set_config');
    expect(purgeSql.values).toEqual([TENANT, ['req-1', 'req-2'], ['deadline-1']]);
    const tombstoneSql = h.retentionTx.$queryRaw.mock.calls[4]?.[0] as { sql: string };
    expect(tombstoneSql.sql).toContain('purged_form_links');
    expect(tombstoneSql.sql).toContain('submission."request_id" IS NULL');
    expect(h.prismaOwner.request.deleteMany).toHaveBeenCalledWith({
      where: {
        AND: [expect.anything(), { id: { in: ['req-1', 'req-2'] } }],
      },
    });
    // 2 gelöschte Requests → Audit-Event mit dem Zähler
    expect(h.record).toHaveBeenCalledTimes(1);
    expect(h.record.mock.calls[0]![1]).toMatchObject({
      action: 'dsgvo.retention.run',
      after: expect.objectContaining({ requestsDeletedSixYear: 2 }),
    });
  });

  it('neutralisiert terminal ORPHANED gewordene Auto-Requests vor dem Retention-Delete', async () => {
    h.prismaOwner.request.findMany
      .mockResolvedValueOnce([{ id: 'req-orphaned' }])
      .mockResolvedValueOnce([{ id: 'req-orphaned', taxDeadlineId: 'deadline-orphaned' }])
      .mockResolvedValue([]);
    h.prismaOwner.request.deleteMany.mockResolvedValue({ count: 1 });

    const persistedDeadline = {
      id: 'deadline-orphaned',
      requestId: null as string | null,
      autoRequestNotificationStatus: 'ORPHANED',
      autoRequestNotificationAttemptCount: 1,
      autoRequestNotificationLastAttemptAt: new Date('2020-01-01T10:00:00.000Z'),
      autoRequestNotificationNextAttemptAt: null as Date | null,
      autoRequestNotificationAcceptedAt: null as Date | null,
      autoRequestNotificationLastError: 'Request terminal; Versandhistorie erhalten.',
      autoRequestNotificationEscalatedAt: null as Date | null,
    };
    // Funktion wie migration.sql: ORPHANED-Ursprung ohne Pointer wird über
    // die mitgegebene stabile Herkunft vollständig neutralisiert.
    purgeNeutralizes((values) => {
      const [, , originIds] = values as [string, string[], string[]];
      if (
        !originIds.includes(persistedDeadline.id) ||
        persistedDeadline.requestId !== null ||
        persistedDeadline.autoRequestNotificationStatus !== 'ORPHANED'
      ) {
        return 0;
      }
      Object.assign(persistedDeadline, {
        autoRequestNotificationStatus: 'NOT_REQUIRED',
        autoRequestNotificationAttemptCount: 0,
        autoRequestNotificationLastAttemptAt: null,
        autoRequestNotificationNextAttemptAt: null,
        autoRequestNotificationAcceptedAt: null,
        autoRequestNotificationLastError: null,
        autoRequestNotificationEscalatedAt: null,
      });
      return 1;
    });
    h.prismaOwner.taxDeadline.findMany.mockImplementation(async () => [persistedDeadline]);

    await run();

    expect(rawQueries().find((query) => query.sql.includes(PURGE_FUNCTION))?.values).toEqual([
      TENANT,
      ['req-orphaned'],
      ['deadline-orphaned'],
    ]);
    expect(h.prismaOwner.taxDeadline.updateMany).not.toHaveBeenCalled();
    expect(persistedDeadline).toMatchObject({
      requestId: null,
      autoRequestNotificationStatus: 'NOT_REQUIRED',
      autoRequestNotificationAttemptCount: 0,
      autoRequestNotificationLastAttemptAt: null,
      autoRequestNotificationNextAttemptAt: null,
      autoRequestNotificationAcceptedAt: null,
      autoRequestNotificationLastError: null,
      autoRequestNotificationEscalatedAt: null,
    });
    expect(h.prismaOwner.request.deleteMany).toHaveBeenCalledWith({
      where: {
        AND: [expect.anything(), { id: { in: ['req-orphaned'] } }],
      },
    });
  });

  it('rollt zurück, wenn gleicher Update-Count einen verfehlten stabilen Origin verdeckt', async () => {
    h.prismaOwner.request.findMany
      .mockResolvedValueOnce([{ id: 'req-origin' }, { id: 'req-pointer' }])
      .mockResolvedValueOnce([
        { id: 'req-origin', taxDeadlineId: 'deadline-origin' },
        { id: 'req-pointer', taxDeadlineId: null },
      ]);
    // Nur die andere Pointer-Zeile wurde aktualisiert. Der Count entspricht
    // trotzdem der Anzahl stabiler Origins und hätte den alten Mengencheck
    // allein passiert.
    purgeNeutralizes(1);
    h.prismaOwner.taxDeadline.findMany.mockResolvedValue([
      {
        id: 'deadline-origin',
        requestId: null,
        autoRequestNotificationStatus: 'ORPHANED',
        autoRequestNotificationAttemptCount: 1,
        autoRequestNotificationLastAttemptAt: new Date('2020-01-01T10:00:00.000Z'),
        autoRequestNotificationNextAttemptAt: null,
        autoRequestNotificationAcceptedAt: null,
        autoRequestNotificationLastError: 'Origin wurde nicht neutralisiert.',
        autoRequestNotificationEscalatedAt: null,
      },
    ]);

    await expect(run()).rejects.toThrow('RETENTION_TAX_DEADLINE_NEUTRALIZATION_CHANGED');

    expect(h.prismaOwner.taxDeadline.findMany).toHaveBeenCalledWith({
      where: { id: { in: ['deadline-origin'] } },
      select: {
        id: true,
        requestId: true,
        autoRequestNotificationStatus: true,
        autoRequestNotificationAttemptCount: true,
        autoRequestNotificationLastAttemptAt: true,
        autoRequestNotificationNextAttemptAt: true,
        autoRequestNotificationAcceptedAt: true,
        autoRequestNotificationLastError: true,
        autoRequestNotificationEscalatedAt: true,
      },
    });
    expect(h.prismaOwner.request.deleteMany).not.toHaveBeenCalled();
    expect(h.record).not.toHaveBeenCalled();
  });

  it('löscht fail-closed nichts, wenn der Row-Lock-Recheck den Request ausschließt', async () => {
    h.prismaOwner.request.findMany
      .mockResolvedValueOnce([{ id: 'req-1' }])
      // Recheck innerhalb der gelockten Transaktion: z. B. inzwischen neue
      // Antwort oder Status wieder IN_PROGRESS.
      .mockResolvedValueOnce([])
      .mockResolvedValue([]);

    await run();

    expect(h.retentionTx.$queryRaw).toHaveBeenCalledTimes(2);
    expect(h.prismaOwner.taxDeadline.updateMany).not.toHaveBeenCalled();
    expect(h.prismaOwner.formSubmission.updateMany).not.toHaveBeenCalled();
    expect(h.prismaOwner.request.deleteMany).not.toHaveBeenCalled();
    expect(h.record).not.toHaveBeenCalled();
  });
});
