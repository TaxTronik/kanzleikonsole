// =============================================================================
// Unit-Tests: materializeTenantTaxDeadlines (gemeinsamer Kern Web/Worker).
// Fachkatalog: TAX-DEADLINE-AUTOREQUEST-001, CLIENT-MANDATE-LIFECYCLE-001
//
// DB + Evidence kommen per Dependency-Injection — die Tests injizieren einen
// Fake-Client (vi.fn pro Query) und einen separaten Fake-Tx für runAtomic,
// damit prüfbar ist, dass Request + Deadline-Update + Audit-Eintrag wirklich
// in DERSELBEN Transaktion laufen. Abgedeckt:
//   - Upsert: EIN createMany(skipDuplicates) über den Unique-Key (P-4 —
//     vorher findUnique+create pro Kandidat), Duplikate zählen nicht
//   - Mandant ohne allowActive (GwG), mit beendetem Mandat oder anonymisiert
//     wird übersprungen
//   - Zweistufige Auto-Anforderung: (3a) Vorwarnung genau einmal an
//     HAUPTBEARBEITER (Fallback ADMIN/PARTNER), (3b) Versand erst nach
//     mindestens einem vollen Tageslauf Stopp-Fenster; Stopp blockt
//     (SQL-Filter + Tx-Re-Check); kein Versand nach Fälligkeit (gte heute)
//   - Reminder-Fenster (reminderDaysBefore) noch nicht erreicht → kein Request
//   - OVERDUE erst NACH Ende des Fälligkeitstags (§ 108 (1) AO)
// =============================================================================

import { describe, it, expect, vi } from 'vitest';
import { materializeTenantTaxDeadlines, type MaterializeDeps } from '../index';

type Db = MaterializeDeps['db'];

const TENANT = 'tenant-1';
const STAFF = 'staff-system-1';
// Dienstag, kein Feiertag — Folgetag (10.06.2026, Mittwoch) ebenfalls Werktag.
const NOW = new Date('2026-06-09T10:00:00.000Z');
const TODAY = new Date(Date.UTC(2026, 5, 9));
// Nach dem Mandatsende entsteht nichts Neues; dieselben Tore in Read und Claims.
const MANDAT_LAEUFT = { allowActive: true, mandateEndedAt: null, anonymizedAt: null };
const laufendesMandat = () => ({ id: 'client-1', ...MANDAT_LAEUFT });

interface HarnessOptions {
  configs?: unknown[];
  upcoming?: unknown[];
  createdCount?: number;
  overdueCount?: number;
  hauptbearbeiter?: Array<{ clientId: string; staffId: string; active?: boolean }>;
  adminPartners?: Array<{ id: string }>;
  /** Simuliert den inzwischen veralteten Empfängerstand außerhalb des Claim-Tx. */
  outerHauptbearbeiter?: Array<{ clientId: string; staffId: string }>;
  outerAdminPartners?: Array<{ id: string }>;
}

function makeHarness(opts: HarnessOptions = {}) {
  const db = {
    tenantSetting: { findUnique: vi.fn().mockResolvedValue(null) },
    taxScheduleConfig: { findMany: vi.fn().mockResolvedValue(opts.configs ?? []) },
    taxDeadline: {
      createMany: vi.fn().mockResolvedValue({ count: opts.createdCount ?? 0 }),
      findMany: vi.fn().mockResolvedValue(opts.upcoming ?? []),
      updateMany: vi.fn().mockResolvedValue({ count: opts.overdueCount ?? 0 }),
    },
    clientResponsibility: {
      findMany: vi.fn().mockResolvedValue(opts.outerHauptbearbeiter ?? []),
    },
    staffUser: {
      findMany: vi.fn().mockResolvedValue(opts.outerAdminPartners ?? [{ id: 'outer-admin' }]),
    },
  };
  // Separater Tx-Fake: so ist nachweisbar, dass der atomare Block NICHT auf
  // dem äußeren db-Client läuft, sondern auf dem von runAtomic gereichten Tx.
  const tx = {
    $executeRaw: vi.fn().mockResolvedValue(1),
    tenantSetting: db.tenantSetting,
    taxScheduleConfig: db.taxScheduleConfig,
    taxDeadline: {
      createMany: db.taxDeadline.createMany,
      findUnique: vi.fn().mockResolvedValue({
        status: 'PLANNED',
        requestId: null,
        staffNotifiedAt: null,
        autoRequestSuppressedAt: null,
      }),
      update: vi.fn().mockResolvedValue({}),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
    clientResponsibility: {
      findMany: vi.fn().mockImplementation(async (args?: unknown) => {
        const rows = opts.hauptbearbeiter ?? [];
        const onlyActive =
          (args as { where?: { staff?: { active?: boolean } } } | undefined)?.where?.staff
            ?.active === true;
        return rows
          .filter((row) => !onlyActive || row.active !== false)
          .map(({ staffId }) => ({ staffId }));
      }),
    },
    staffUser: {
      findMany: vi.fn().mockResolvedValue(opts.adminPartners ?? [{ id: 'admin-1' }]),
    },
    request: { create: vi.fn().mockResolvedValue({ id: 'req-1' }) },
  };
  const recordEvidence = vi.fn().mockResolvedValue(undefined);
  const upsertStaffNotification = vi.fn().mockResolvedValue(undefined);
  const resolveStaffNotifications = vi.fn().mockResolvedValue(undefined);
  const runAtomic = vi.fn(async (fn: (t: Db) => Promise<unknown>) => fn(tx as unknown as Db));
  const deps: MaterializeDeps = {
    db: db as unknown as Db,
    runAtomic: runAtomic as MaterializeDeps['runAtomic'],
    recordEvidence,
    upsertStaffNotification,
    resolveStaffNotifications,
  };
  return {
    db,
    tx,
    deps,
    recordEvidence,
    runAtomic,
    upsertStaffNotification,
    resolveStaffNotifications,
  };
}

function ustaMonthlyConfig(overrides: Record<string, unknown> = {}) {
  return {
    id: 'cfg-1',
    clientId: 'client-1',
    kind: 'USTA_MONATLICH',
    hasDauerfrist: false,
    advised: false,
    autoRequest: true,
    reminderDaysBefore: 10,
    staffLeadDays: 3,
    client: laufendesMandat(),
    ...overrides,
  };
}

const upcomingDeadline = (
  reminderDaysBefore: number,
  opts: { staffLeadDays?: number; staffNotifiedAt?: Date | null } = {},
) => ({
  id: 'dl-1',
  clientId: 'client-1',
  dueDate: new Date(Date.UTC(2026, 5, 20)),
  kind: 'USTA_MONATLICH',
  period: '2026-05',
  staffNotifiedAt: opts.staffNotifiedAt ?? null,
  autoRequestSuppressedAt: null,
  config: { reminderDaysBefore, staffLeadDays: opts.staffLeadDays ?? 0 },
  client: { name: 'Muster GmbH' },
});

describe('Upsert — Termine aus aktiven Configs', () => {
  it('legt einen neuen Termin im Horizont an (USt-VA Mai → fällig 10.06.)', async () => {
    const { db, tx, deps } = makeHarness({ configs: [ustaMonthlyConfig()], createdCount: 1 });
    const stats = await materializeTenantTaxDeadlines(deps, {
      tenantId: TENANT,
      systemStaffId: STAFF,
      horizonDays: 10,
      now: NOW,
    });

    // Bundesland-Lookup für die Werktagsverschiebung
    expect(db.tenantSetting.findUnique).toHaveBeenCalledWith({
      where: { tenantId_key: { tenantId: TENANT, key: 'tax_region' } },
      select: { value: true },
    });
    // P-4: EIN createMany über alle Kandidaten — Idempotenz via skipDuplicates
    // (ON CONFLICT DO NOTHING auf dem Unique-Key tenant+client+kind+period).
    expect(db.taxDeadline.createMany).toHaveBeenCalledTimes(1);
    expect(db.taxDeadline.createMany).toHaveBeenCalledWith({
      data: [
        {
          tenantId: TENANT,
          clientId: 'client-1',
          configId: 'cfg-1',
          kind: 'USTA_MONATLICH',
          period: '2026-05',
          dueDate: new Date(Date.UTC(2026, 5, 10)),
        },
      ],
      skipDuplicates: true,
    });
    expect(stats.configsScanned).toBe(1);
    expect(stats.deadlinesCreated).toBe(1);
    expect(tx.$executeRaw).toHaveBeenCalledBefore(db.taxScheduleConfig.findMany);
    expect(db.taxScheduleConfig.findMany).toHaveBeenCalledBefore(db.taxDeadline.createMany);
  });

  it('ist idempotent: vorhandener Termin (Unique-Key) zählt nicht als neu angelegt', async () => {
    // skipDuplicates → DB meldet count: 0, wenn alle Kandidaten schon existieren
    const { db, deps } = makeHarness({ configs: [ustaMonthlyConfig()], createdCount: 0 });

    const stats = await materializeTenantTaxDeadlines(deps, {
      tenantId: TENANT,
      systemStaffId: STAFF,
      horizonDays: 10,
      now: NOW,
    });

    expect(db.taxDeadline.createMany).toHaveBeenCalledWith(
      expect.objectContaining({ skipDuplicates: true }),
    );
    expect(stats.deadlinesCreated).toBe(0);
  });

  it.each([
    ['ohne allowActive (GwG-Sperre)', { allowActive: false }],
    ['nach dem Mandatsende', { mandateEndedAt: new Date('2026-05-31T00:00:00.000Z') }],
    ['nach der Anonymisierung', { anonymizedAt: new Date('2026-05-31T00:00:00.000Z') }],
  ])('überspringt Mandanten %s', async (_fall, client) => {
    const cfg = ustaMonthlyConfig({ client: { ...laufendesMandat(), ...client } });
    const { db, deps } = makeHarness({ configs: [cfg] });

    const stats = await materializeTenantTaxDeadlines(deps, {
      tenantId: TENANT,
      systemStaffId: STAFF,
      horizonDays: 10,
      now: NOW,
    });

    expect(db.taxDeadline.createMany).not.toHaveBeenCalled();
    expect(stats.configsScanned).toBe(1);
    expect(stats.deadlinesCreated).toBe(0);
  });
});

describe('P-14: mandantenbezogener Lauf (Speichern eines Zeitplans)', () => {
  it('materialisiert nur die Configs dieses Mandanten und markiert nur dessen Termine', async () => {
    const { db, tx, deps } = makeHarness({ configs: [ustaMonthlyConfig()], createdCount: 1 });

    const stats = await materializeTenantTaxDeadlines(deps, {
      tenantId: TENANT,
      clientId: 'client-1',
      systemStaffId: STAFF,
      horizonDays: 10,
      now: NOW,
    });

    expect(tx.$executeRaw).toHaveBeenCalledBefore(db.taxScheduleConfig.findMany);
    expect(db.taxScheduleConfig.findMany).toHaveBeenCalledWith({
      where: { tenantId: TENANT, active: true, clientId: 'client-1' },
      include: {
        client: {
          select: { id: true, allowActive: true, mandateEndedAt: true, anonymizedAt: true },
        },
      },
    });
    expect(db.taxDeadline.createMany).toHaveBeenCalledWith({
      data: [
        {
          tenantId: TENANT,
          clientId: 'client-1',
          configId: 'cfg-1',
          kind: 'USTA_MONATLICH',
          period: '2026-05',
          dueDate: new Date(Date.UTC(2026, 5, 10)),
        },
      ],
      skipDuplicates: true,
    });
    expect(db.taxDeadline.updateMany).toHaveBeenCalledWith({
      where: {
        tenantId: TENANT,
        clientId: 'client-1',
        status: { in: ['PLANNED', 'REMINDED', 'IN_PROGRESS'] },
        dueDate: { lt: TODAY },
      },
      data: { status: 'OVERDUE' },
    });
    expect(stats).toMatchObject({ configsScanned: 1, deadlinesCreated: 1 });
  });

  it('legt weder Vorwarnung noch Anforderung an; das bleibt dem Worker-Lauf', async () => {
    const { db, tx, deps, runAtomic, recordEvidence, upsertStaffNotification } = makeHarness({
      // Ohne clientId würde dieser Termin sofort angefordert (sendFrom ≤ heute, lead 0).
      configs: [ustaMonthlyConfig({ staffLeadDays: 0 })],
      upcoming: [upcomingDeadline(14)],
    });

    const stats = await materializeTenantTaxDeadlines(deps, {
      tenantId: TENANT,
      clientId: 'client-1',
      systemStaffId: STAFF,
      now: NOW,
    });

    expect(runAtomic).toHaveBeenCalledTimes(1);
    expect(db.taxDeadline.findMany).not.toHaveBeenCalled();
    expect(tx.taxDeadline.updateMany).not.toHaveBeenCalled();
    expect(tx.request.create).not.toHaveBeenCalled();
    expect(recordEvidence).not.toHaveBeenCalled();
    expect(upsertStaffNotification).not.toHaveBeenCalled();
    expect(stats).toMatchObject({ requestsCreated: 0, staffWarned: 0 });
  });
});

describe('Auto-Anforderung (3b) — Versand atomar', () => {
  it('erzeugt Request + REMINDED + Audit-Eintrag in EINER runAtomic-Transaktion', async () => {
    const { db, tx, deps, recordEvidence, runAtomic, resolveStaffNotifications } = makeHarness({
      upcoming: [upcomingDeadline(14)], // sendFrom = 06.06. ≤ heute (09.06.), lead 0
    });

    const stats = await materializeTenantTaxDeadlines(deps, {
      tenantId: TENANT,
      systemStaffId: STAFF,
      now: NOW,
    });

    // Kandidaten-Query: nur PLANNED ohne Request, Auto-Anforderung an, nicht
    // gestoppt. P-4: SQL-Vorfilter dueDate ∈ [heute, heute + max(Versand- +
    // Vorwarn-Tage)] — ohne geladene Configs ist das Fenster 0 Tage. Die
    // gte-Untergrenze härtet: nach Fälligkeit wird nie mehr versendet.
    expect(db.taxDeadline.findMany).toHaveBeenCalledWith({
      where: {
        tenantId: TENANT,
        status: 'PLANNED',
        requestId: null,
        autoRequestSuppressedAt: null,
        config: { active: true, autoRequest: true },
        client: MANDAT_LAEUFT,
        dueDate: { gte: TODAY, lte: TODAY },
      },
      include: {
        config: { select: { reminderDaysBefore: true, staffLeadDays: true } },
        client: { select: { name: true } },
      },
    });

    expect(runAtomic).toHaveBeenCalledTimes(2);
    expect(tx.request.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        tenantId: TENANT,
        clientId: 'client-1',
        priority: 'NORMAL',
        createdByStaff: STAFF,
        dueAt: new Date(Date.UTC(2026, 5, 20)),
        taxDeadlineId: 'dl-1',
        title: expect.stringContaining('2026-05'),
      }),
    });
    expect(tx.taxDeadline.update).toHaveBeenCalledWith({
      where: { id: 'dl-1' },
      data: {
        requestId: 'req-1',
        status: 'REMINDED',
        autoRequestClaimedAt: null,
        autoRequestNotificationStatus: 'QUEUED',
        autoRequestNotificationAttemptCount: 0,
        autoRequestNotificationLastAttemptAt: null,
        autoRequestNotificationNextAttemptAt: NOW,
        autoRequestNotificationAcceptedAt: null,
        autoRequestNotificationLastError: null,
        autoRequestNotificationEscalatedAt: null,
      },
    });
    expect(tx.taxDeadline.updateMany).toHaveBeenCalledWith({
      where: {
        id: 'dl-1',
        tenantId: TENANT,
        status: 'PLANNED',
        dueDate: new Date(Date.UTC(2026, 5, 20)),
        requestId: null,
        autoRequestSuppressedAt: null,
        autoRequestClaimedAt: null,
        config: {
          active: true,
          autoRequest: true,
          reminderDaysBefore: 14,
          staffLeadDays: 0,
        },
        client: MANDAT_LAEUFT,
      },
      data: { autoRequestClaimedAt: expect.any(Date) },
    });
    expect(resolveStaffNotifications).toHaveBeenCalledWith(tx, {
      tenantId: TENANT,
      resourceType: 'tax_deadline',
      resourceId: 'dl-1',
    });
    expect(recordEvidence).toHaveBeenCalledTimes(1);
    // Audit-Eintrag läuft auf DEMSELBEN Tx wie Request + Update
    expect(recordEvidence.mock.calls[0]![0]).toBe(tx);
    expect(recordEvidence.mock.calls[0]![1]).toEqual({
      tenantId: TENANT,
      actorType: 'SYSTEM',
      actorId: STAFF,
      action: 'tax_deadline.auto_request',
      resourceType: 'tax_deadline',
      resourceId: 'dl-1',
      after: { requestId: 'req-1', kind: 'USTA_MONATLICH', period: '2026-05' },
    });
    expect(stats.requestsCreated).toBe(1);
    // QUEUED ist die persistierte Wahrheit; der Zähler stößt nur den
    // nachgelagerten Worker an und dupliziert keine Request-Nutzlast.
  });

  it('SQL-Vorfilter: Fenster = heute + max(reminderDaysBefore + staffLeadDays)', async () => {
    // Config trägt zum Fenster bei, auch wenn der Mandant (GwG) keine neuen
    // Kandidaten bekommt. 14 + 3 = 17 Tage → lte 26.06.
    const cfg = ustaMonthlyConfig({
      reminderDaysBefore: 14,
      staffLeadDays: 3,
      client: { ...laufendesMandat(), allowActive: false },
    });
    const { db, deps } = makeHarness({ configs: [cfg] });

    await materializeTenantTaxDeadlines(deps, {
      tenantId: TENANT,
      systemStaffId: STAFF,
      now: NOW,
    });

    const arg = db.taxDeadline.findMany.mock.calls[0]![0] as {
      where: { dueDate: { gte: Date; lte: Date } };
    };
    expect(arg.where.dueDate.gte).toEqual(TODAY);
    expect(arg.where.dueDate.lte).toEqual(new Date(Date.UTC(2026, 5, 26)));
  });

  it('Configs mit autoRequest = false vergrößern das Fenster nicht', async () => {
    const cfg = ustaMonthlyConfig({ autoRequest: false, reminderDaysBefore: 50 });
    const { db, deps } = makeHarness({ configs: [cfg] });

    await materializeTenantTaxDeadlines(deps, {
      tenantId: TENANT,
      systemStaffId: STAFF,
      horizonDays: 10,
      now: NOW,
    });

    const arg = db.taxDeadline.findMany.mock.calls[0]![0] as {
      where: { dueDate: { lte: Date } };
    };
    expect(arg.where.dueDate.lte).toEqual(TODAY);
  });

  it('Versand-Fenster noch nicht erreicht → kein Request', async () => {
    // sendFrom = 15.06. > heute (09.06.)
    const { tx, deps, runAtomic } = makeHarness({ upcoming: [upcomingDeadline(5)] });

    const stats = await materializeTenantTaxDeadlines(deps, {
      tenantId: TENANT,
      systemStaffId: STAFF,
      now: NOW,
    });

    expect(runAtomic).toHaveBeenCalledTimes(1); // candidate transaction only
    expect(tx.request.create).not.toHaveBeenCalled();
    expect(stats.requestsCreated).toBe(0);
  });

  it('Re-Check-Race: paralleler Lauf hat den Termin bereits versorgt → No-Op', async () => {
    const { tx, deps, recordEvidence } = makeHarness({ upcoming: [upcomingDeadline(14)] });
    tx.taxDeadline.updateMany.mockResolvedValue({ count: 0 });

    const stats = await materializeTenantTaxDeadlines(deps, {
      tenantId: TENANT,
      systemStaffId: STAFF,
      now: NOW,
    });

    expect(tx.request.create).not.toHaveBeenCalled();
    expect(tx.taxDeadline.update).not.toHaveBeenCalled();
    expect(recordEvidence).not.toHaveBeenCalled();
    expect(stats.requestsCreated).toBe(0);
  });

  it('Re-Check: Mitarbeiter hat inzwischen gestoppt → No-Op (Race Stopp vs. Lauf)', async () => {
    const { tx, deps } = makeHarness({ upcoming: [upcomingDeadline(14)] });
    tx.taxDeadline.updateMany.mockResolvedValue({ count: 0 });

    const stats = await materializeTenantTaxDeadlines(deps, {
      tenantId: TENANT,
      systemStaffId: STAFF,
      now: NOW,
    });

    expect(tx.request.create).not.toHaveBeenCalled();
    expect(stats.requestsCreated).toBe(0);
  });

  it('Re-Check: Termin inzwischen gelöscht → No-Op', async () => {
    const { tx, deps } = makeHarness({ upcoming: [upcomingDeadline(14)] });
    tx.taxDeadline.updateMany.mockResolvedValue({ count: 0 });

    const stats = await materializeTenantTaxDeadlines(deps, {
      tenantId: TENANT,
      systemStaffId: STAFF,
      now: NOW,
    });

    expect(tx.request.create).not.toHaveBeenCalled();
    expect(stats.requestsCreated).toBe(0);
  });

  it.each([
    {
      fall: 'verringerter Versandabstand',
      current: { reminderDaysBefore: 5, staffLeadDays: 0 },
    },
    {
      fall: 'nachträglich aktivierte Vorwarnung',
      current: { reminderDaysBefore: 14, staffLeadDays: 3 },
    },
  ])('Config-Race ($fall): veralteter Zeitplan erzeugt keinen Request', async ({ current }) => {
    // Der vorgelagerte Read sah 14/0 und würde deshalb heute direkt senden.
    // Im CAS simuliert `current` den inzwischen gespeicherten Stand. Nur ein
    // vollständig identischer Relations-Snapshot darf den Claim erhalten.
    const { tx, deps, recordEvidence } = makeHarness({
      upcoming: [upcomingDeadline(14, { staffLeadDays: 0 })],
    });
    tx.taxDeadline.updateMany.mockImplementation(async (args: unknown) => {
      const config = (args as { where: { config: Record<string, unknown> } }).where.config;
      const matchesCurrent =
        config.active === true &&
        config.autoRequest === true &&
        config.reminderDaysBefore === current.reminderDaysBefore &&
        config.staffLeadDays === current.staffLeadDays;
      return { count: matchesCurrent ? 1 : 0 };
    });

    const stats = await materializeTenantTaxDeadlines(deps, {
      tenantId: TENANT,
      systemStaffId: STAFF,
      now: NOW,
    });

    expect(tx.taxDeadline.updateMany).toHaveBeenCalledWith({
      where: expect.objectContaining({
        config: {
          active: true,
          autoRequest: true,
          reminderDaysBefore: 14,
          staffLeadDays: 0,
        },
      }),
      data: { autoRequestClaimedAt: expect.any(Date) },
    });
    expect(tx.request.create).not.toHaveBeenCalled();
    expect(recordEvidence).not.toHaveBeenCalled();
    expect(stats.requestsCreated).toBe(0);
  });

  it('erzeugt auch bei zwei echten parallelen Aufrufen dank CAS nur eine Anforderung', async () => {
    const { tx, deps, recordEvidence } = makeHarness({
      upcoming: [upcomingDeadline(14)],
    });
    tx.taxDeadline.updateMany.mockResolvedValueOnce({ count: 1 }).mockResolvedValue({ count: 0 });

    const [first, second] = await Promise.all([
      materializeTenantTaxDeadlines(deps, {
        tenantId: TENANT,
        systemStaffId: STAFF,
        now: NOW,
      }),
      materializeTenantTaxDeadlines(deps, {
        tenantId: TENANT,
        systemStaffId: STAFF,
        now: NOW,
      }),
    ]);

    expect(tx.taxDeadline.updateMany).toHaveBeenCalledTimes(2);
    expect(tx.request.create).toHaveBeenCalledOnce();
    expect(tx.taxDeadline.update).toHaveBeenCalledOnce();
    expect(recordEvidence).toHaveBeenCalledOnce();
    expect(first.requestsCreated + second.requestsCreated).toBe(1);
  });
});

describe('Fehler eines Termins hält die übrigen nicht auf (Worker)', () => {
  function zweiTermine() {
    const harness = makeHarness({
      upcoming: [
        { ...upcomingDeadline(14), id: 'dl-defekt' },
        { ...upcomingDeadline(14), id: 'dl-gesund' },
      ],
      overdueCount: 2,
    });
    harness.tx.request.create
      .mockRejectedValueOnce(new Error('connection terminated'))
      .mockResolvedValueOnce({ id: 'req-gesund' });
    return harness;
  }

  it('meldet den Fehler, fordert den gesunden Termin an und markiert Überfälliges', async () => {
    const { db, deps, recordEvidence } = zweiTermine();
    const reportDeadlineFailure = vi.fn();

    const stats = await materializeTenantTaxDeadlines(
      { ...deps, reportDeadlineFailure },
      { tenantId: TENANT, systemStaffId: STAFF, now: NOW },
    );

    expect(reportDeadlineFailure).toHaveBeenCalledExactlyOnceWith({
      tenantId: TENANT,
      deadlineId: 'dl-defekt',
      error: expect.objectContaining({ message: 'connection terminated' }),
    });
    expect(recordEvidence).toHaveBeenCalledExactlyOnceWith(
      expect.anything(),
      expect.objectContaining({ resourceId: 'dl-gesund' }),
    );
    expect(db.taxDeadline.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ data: { status: 'OVERDUE' } }),
    );
    expect(stats).toMatchObject({ requestsCreated: 1, markedOverdue: 2 });
  });

  it('ohne Meldeweg (eine gemeinsame Transaktion im Web) bricht der Lauf ab', async () => {
    const { db, deps } = zweiTermine();

    await expect(
      materializeTenantTaxDeadlines(deps, { tenantId: TENANT, systemStaffId: STAFF, now: NOW }),
    ).rejects.toThrow('connection terminated');

    expect(db.taxDeadline.updateMany).not.toHaveBeenCalledWith(
      expect.objectContaining({ data: { status: 'OVERDUE' } }),
    );
  });
});

describe('Vorwarnung (3a) — interne Benachrichtigung vor dem Versand', () => {
  it('warnt genau einmal, setzt staffNotifiedAt und versendet NICHT im selben Lauf', async () => {
    // sendFrom = 10.06. (> heute), warnFrom = 07.06. (≤ heute) → nur warnen.
    const { tx, deps, runAtomic, upsertStaffNotification } = makeHarness({
      upcoming: [upcomingDeadline(10, { staffLeadDays: 3 })],
    });

    const stats = await materializeTenantTaxDeadlines(deps, {
      tenantId: TENANT,
      systemStaffId: STAFF,
      now: NOW,
    });

    expect(runAtomic).toHaveBeenCalledTimes(2);
    expect(tx.taxDeadline.updateMany).toHaveBeenCalledWith({
      where: {
        id: 'dl-1',
        tenantId: TENANT,
        status: 'PLANNED',
        dueDate: new Date(Date.UTC(2026, 5, 20)),
        requestId: null,
        staffNotifiedAt: null,
        autoRequestSuppressedAt: null,
        config: {
          active: true,
          autoRequest: true,
          reminderDaysBefore: 10,
          staffLeadDays: 3,
        },
        client: MANDAT_LAEUFT,
      },
      data: { staffNotifiedAt: NOW },
    });
    // Fallback-Empfänger (kein HAUPTBEARBEITER hinterlegt) — auf dem Tx.
    expect(upsertStaffNotification).toHaveBeenCalledTimes(1);
    expect(upsertStaffNotification.mock.calls[0]![0]).toBe(tx);
    expect(upsertStaffNotification.mock.calls[0]![1]).toEqual({
      tenantId: TENANT,
      staffId: 'admin-1',
      kind: 'TAX_DEADLINE_REQUEST_PENDING',
      title: 'Auto-Anforderung an Muster GmbH geht am 10.6.2026 raus',
      body: 'USt-Voranmeldung (monatlich) 2026-05, fällig 20.6.2026. Stoppen, falls die Unterlagen bereits vorliegen.',
      href: '/staff/tax-deadlines/group?kind=USTA_MONATLICH&period=2026-05&q=Muster%20GmbH',
      resourceType: 'tax_deadline',
      resourceId: 'dl-1',
    });
    expect(tx.request.create).not.toHaveBeenCalled();
    expect(stats.staffWarned).toBe(1);
    expect(stats.requestsCreated).toBe(0);
  });

  it('adressiert HAUPTBEARBEITER statt des ADMIN/PARTNER-Fallbacks', async () => {
    const { deps, upsertStaffNotification } = makeHarness({
      upcoming: [upcomingDeadline(10, { staffLeadDays: 3 })],
      hauptbearbeiter: [
        { clientId: 'client-1', staffId: 'hb-1' },
        { clientId: 'client-1', staffId: 'hb-2' },
      ],
    });

    await materializeTenantTaxDeadlines(deps, {
      tenantId: TENANT,
      systemStaffId: STAFF,
      now: NOW,
    });

    const staffIds = upsertStaffNotification.mock.calls.map(
      (c) => (c[1] as { staffId: string }).staffId,
    );
    expect(staffIds).toEqual(['hb-1', 'hb-2']);
  });

  it('ignoriert inaktive HAUPTBEARBEITER und nutzt den aktiven ADMIN/PARTNER-Fallback', async () => {
    const { tx, deps, upsertStaffNotification } = makeHarness({
      upcoming: [upcomingDeadline(10, { staffLeadDays: 3 })],
      hauptbearbeiter: [{ clientId: 'client-1', staffId: 'hb-inaktiv', active: false }],
      adminPartners: [{ id: 'admin-aktiv' }],
    });

    await materializeTenantTaxDeadlines(deps, {
      tenantId: TENANT,
      systemStaffId: STAFF,
      now: NOW,
    });

    expect(tx.clientResponsibility.findMany).toHaveBeenCalledWith({
      where: {
        tenantId: TENANT,
        clientId: 'client-1',
        role: 'HAUPTBEARBEITER',
        staff: { tenantId: TENANT, active: true },
      },
      select: { staffId: true },
    });
    expect(upsertStaffNotification).toHaveBeenCalledOnce();
    expect(upsertStaffNotification.mock.calls[0]![1]).toEqual(
      expect.objectContaining({ staffId: 'admin-aktiv' }),
    );
  });

  it('revalidiert Empfänger im Claim-Tx und ignoriert eine zwischenzeitlich entzogene Zuständigkeit', async () => {
    const { db, tx, deps, upsertStaffNotification } = makeHarness({
      upcoming: [upcomingDeadline(10, { staffLeadDays: 3 })],
      // Dieser Stand wäre vor dem Claim veraltet und vertraulichkeitskritisch.
      outerHauptbearbeiter: [{ clientId: 'client-1', staffId: 'hb-entzogen' }],
      // Im Claim-Tx ist die Zuordnung bereits entzogen; der aktive Fallback
      // wird dort neu ermittelt.
      hauptbearbeiter: [],
      adminPartners: [{ id: 'admin-aktuell' }],
    });

    const stats = await materializeTenantTaxDeadlines(deps, {
      tenantId: TENANT,
      systemStaffId: STAFF,
      now: NOW,
    });

    expect(db.clientResponsibility.findMany).not.toHaveBeenCalled();
    expect(tx.clientResponsibility.findMany).toHaveBeenCalledOnce();
    expect(tx.staffUser.findMany).toHaveBeenCalledWith({
      where: {
        tenantId: TENANT,
        active: true,
        roles: { some: { role: { in: ['ADMIN', 'PARTNER'] } } },
      },
      select: { id: true },
    });
    expect(upsertStaffNotification).toHaveBeenCalledOnce();
    expect(upsertStaffNotification.mock.calls[0]![1]).toEqual(
      expect.objectContaining({ staffId: 'admin-aktuell' }),
    );
    expect(upsertStaffNotification).not.toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ staffId: 'hb-entzogen' }),
    );
    expect(tx.taxDeadline.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ data: { staffNotifiedAt: NOW } }),
    );
    expect(stats.staffWarned).toBe(1);
  });

  it('setzt ohne aktuell berechtigten Empfänger im Claim-Tx kein staffNotifiedAt', async () => {
    const { tx, deps, upsertStaffNotification } = makeHarness({
      upcoming: [upcomingDeadline(10, { staffLeadDays: 3 })],
      outerHauptbearbeiter: [{ clientId: 'client-1', staffId: 'hb-deaktiviert' }],
      hauptbearbeiter: [],
      adminPartners: [],
    });

    const stats = await materializeTenantTaxDeadlines(deps, {
      tenantId: TENANT,
      systemStaffId: STAFF,
      now: NOW,
    });

    expect(tx.taxDeadline.updateMany).not.toHaveBeenCalled();
    expect(upsertStaffNotification).not.toHaveBeenCalled();
    expect(stats.staffWarned).toBe(0);
  });

  it('keine Vorwarnung bei staffLeadDays = 0 — Versand direkt im Fenster', async () => {
    const { tx, deps, upsertStaffNotification } = makeHarness({
      upcoming: [upcomingDeadline(14, { staffLeadDays: 0 })],
    });

    const stats = await materializeTenantTaxDeadlines(deps, {
      tenantId: TENANT,
      systemStaffId: STAFF,
      now: NOW,
    });

    expect(upsertStaffNotification).not.toHaveBeenCalled();
    expect(tx.request.create).toHaveBeenCalledTimes(1);
    expect(stats.staffWarned).toBe(0);
    expect(stats.requestsCreated).toBe(1);
  });

  it('spät angelegte Config im Versandfenster: erst warnen, Versand frühestens am Folgelauf', async () => {
    // sendFrom = 06.06. UND warnFrom = 03.06. liegen beide vor heute — der
    // Lauf darf trotzdem nur warnen (Stopp-Fenster von einem Tageslauf).
    const { tx, deps, upsertStaffNotification } = makeHarness({
      upcoming: [upcomingDeadline(14, { staffLeadDays: 3 })],
    });

    const stats = await materializeTenantTaxDeadlines(deps, {
      tenantId: TENANT,
      systemStaffId: STAFF,
      now: NOW,
    });

    expect(upsertStaffNotification).toHaveBeenCalledTimes(1);
    // Angekündigt wird der frühestmögliche Versand: morgen (10.06.).
    expect((upsertStaffNotification.mock.calls[0]![1] as { title: string }).title).toContain(
      '10.6.2026',
    );
    expect(tx.request.create).not.toHaveBeenCalled();
    expect(stats.staffWarned).toBe(1);
    expect(stats.requestsCreated).toBe(0);
  });

  it('Versand-Gate: Vorwarnung von HEUTE reicht nicht — erst der Folgelauf versendet', async () => {
    const warnedToday = upcomingDeadline(14, {
      staffLeadDays: 3,
      staffNotifiedAt: new Date('2026-06-09T07:35:00.000Z'),
    });
    const { tx, deps, runAtomic } = makeHarness({ upcoming: [warnedToday] });

    const stats = await materializeTenantTaxDeadlines(deps, {
      tenantId: TENANT,
      systemStaffId: STAFF,
      now: NOW,
    });

    expect(runAtomic).toHaveBeenCalledTimes(1); // candidate transaction only
    expect(tx.request.create).not.toHaveBeenCalled();
    expect(stats.requestsCreated).toBe(0);
  });

  it('Versand-Gate: Vorwarnung von GESTERN → Versand läuft', async () => {
    const warnedYesterday = upcomingDeadline(14, {
      staffLeadDays: 3,
      staffNotifiedAt: new Date('2026-06-08T07:35:00.000Z'),
    });
    const { tx, deps } = makeHarness({ upcoming: [warnedYesterday] });

    const stats = await materializeTenantTaxDeadlines(deps, {
      tenantId: TENANT,
      systemStaffId: STAFF,
      now: NOW,
    });

    expect(tx.request.create).toHaveBeenCalledTimes(1);
    expect(stats.requestsCreated).toBe(1);
    expect(stats.staffWarned).toBe(0);
  });

  it('Tx-Re-Check der Vorwarnung: parallel bereits gewarnt → keine Doppel-Notification', async () => {
    const { tx, deps, upsertStaffNotification } = makeHarness({
      upcoming: [upcomingDeadline(10, { staffLeadDays: 3 })],
    });
    tx.taxDeadline.updateMany.mockResolvedValue({ count: 0 });

    const stats = await materializeTenantTaxDeadlines(deps, {
      tenantId: TENANT,
      systemStaffId: STAFF,
      now: NOW,
    });

    expect(upsertStaffNotification).not.toHaveBeenCalled();
    expect(stats.staffWarned).toBe(0);
  });
});

describe('OVERDUE — § 108 (1) AO Tagesgrenze', () => {
  it('markiert nur Termine vor dem heutigen Berlin-Kalendertag', async () => {
    const { db, deps } = makeHarness({ overdueCount: 3 });
    // Stichtag 10.06. spätabends: ein am 10.06. fälliger Termin hat bis
    // Tagesende Zeit und darf NICHT überfällig werden.
    const lateEvening = new Date('2026-06-10T21:59:59.000Z');

    const stats = await materializeTenantTaxDeadlines(deps, {
      tenantId: TENANT,
      systemStaffId: STAFF,
      now: lateEvening,
    });

    expect(db.taxDeadline.updateMany).toHaveBeenCalledWith({
      where: {
        tenantId: TENANT,
        status: { in: ['PLANNED', 'REMINDED', 'IN_PROGRESS'] },
        // Grenze = UTC-Kodierung des Berlin-Kalendertags, nicht `now`.
        dueDate: { lt: new Date(Date.UTC(2026, 5, 10)) },
      },
      data: { status: 'OVERDUE' },
    });
    expect(stats.markedOverdue).toBe(3);
  });

  it('wechselt in der Sommerzeit exakt um 00:00 Europe/Berlin auf den Folgetag', async () => {
    const { db, deps } = makeHarness();

    await materializeTenantTaxDeadlines(deps, {
      tenantId: TENANT,
      systemStaffId: STAFF,
      now: new Date('2026-06-10T22:00:00.000Z'),
    });

    const arg = db.taxDeadline.updateMany.mock.calls[0]![0] as {
      where: { dueDate: { lt: Date } };
    };
    expect(arg.where.dueDate.lt).toEqual(new Date(Date.UTC(2026, 5, 11)));
  });

  it('am Folgetag (nach Tagesende) wandert der Termin in die OVERDUE-Menge', async () => {
    const { db, deps } = makeHarness({ overdueCount: 1 });
    const nextMorning = new Date('2026-06-11T00:30:00.000Z');

    await materializeTenantTaxDeadlines(deps, {
      tenantId: TENANT,
      systemStaffId: STAFF,
      now: nextMorning,
    });

    const arg = db.taxDeadline.updateMany.mock.calls[0]![0] as {
      where: { dueDate: { lt: Date } };
    };
    // Jetzt liegt die Grenze HINTER dem 10.06. — dueDate 10.06. < 11.06. ✓
    expect(arg.where.dueDate.lt).toEqual(new Date(Date.UTC(2026, 5, 11)));
    expect(arg.where.dueDate.lt.getTime()).toBeGreaterThan(Date.UTC(2026, 5, 10));
  });

  it.each([
    // Winterzeit, 23:30 UTC: in Berlin bereits der Folgetag.
    ['2027-03-10T22:59:59.000Z', '2027-03-10'],
    ['2027-03-10T23:30:00.000Z', '2027-03-11'],
    // Beginn der Sommerzeit am 28.03.2027: Der Tag endet schon um 22:00 UTC.
    ['2027-03-27T23:30:00.000Z', '2027-03-28'],
    ['2027-03-28T21:59:59.000Z', '2027-03-28'],
    ['2027-03-28T22:00:00.000Z', '2027-03-29'],
    // Ende der Sommerzeit am 31.10.2027: Der Tag endet erst um 23:00 UTC.
    ['2027-10-30T22:00:00.000Z', '2027-10-31'],
    ['2027-10-31T22:59:59.000Z', '2027-10-31'],
    ['2027-10-31T23:30:00.000Z', '2027-11-01'],
  ])('Tagesgrenze an der Uhr %s ist der Berliner Tag %s', async (uhr, tag) => {
    const { db, deps } = makeHarness({ configs: [ustaMonthlyConfig()] });
    await materializeTenantTaxDeadlines(deps, {
      tenantId: TENANT,
      systemStaffId: STAFF,
      now: new Date(uhr),
    });
    const heute = new Date(`${tag}T00:00:00.000Z`);
    expect(db.taxDeadline.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: expect.objectContaining({ dueDate: { lt: heute } }) }),
    );
    // Ein heute fälliger Termin wird noch angefordert, ein gestriger nicht mehr.
    expect(db.taxDeadline.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ dueDate: expect.objectContaining({ gte: heute }) }),
      }),
    );
  });
});
