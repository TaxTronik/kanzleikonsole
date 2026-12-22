// Fachkatalog: TAX-DEADLINE-AUTOREQUEST-001, TAX-DEADLINE-WORKDAY-001, ACCESS-TENANT-RLS-001
// Fachkatalog: CLIENT-MANDATE-LIFECYCLE-001 (nach dem Mandatsende nichts Neues)
// =============================================================================
// S-01 (Folgearbeit): tax-deadline-materialize über die App-Rolle.
//
// Der gemeinsame Kern (@taxtronik/tax) und der persistierte
// Benachrichtigungsfluss laufen im Worker jetzt im SYSTEM-Kontext des Tenants
// über taxtronik_app (RLS): Einzelabfragen über systemContextClient (je Aufruf
// eine kurze Transaktion, wie zuvor beim Owner-Client), atomare Blöcke über
// withSystemContext. Der Owner-Client ist in dieser Suite gesperrt, der
// Mailversand (@taxtronik/mail) ist eine Attrappe. Belegt: Termine aus dem
// Zeitplan, Auto-Anforderung mit Audit für jeden Termin im Versandfenster,
// Benachrichtigung nach Commit (PROVIDER_ACCEPTED), ein abgelaufener Termin wird
// OVERDUE, und der Zeitplan eines fremden Tenants bleibt unsichtbar und
// unverarbeitet. Beendete, gesperrte und anonymisierte Mandate erhalten keine
// neuen Termine, Vorwarnungen, Anforderungen und Benachrichtigungen; bestehende
// Einträge bleiben stehen.
//
// Nur mit ausdrücklichem Opt-in im db-Job (WORKER_DB_TEST=1). Die Tenants
// behalten ihre append-only Audit-Zeilen und GwG-Prüfungen in der
// Wegwerf-Datenbank.
// =============================================================================

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  assertAppRoleConnection,
  assertLoopbackDatabases,
  createActiveClientFixture,
  createStaffFixture,
  createTenantFixture,
  deleteTenantFixtures,
  ownerAccess,
  resetOwnerAccess,
  type Owner,
} from '../../__tests__/app-role-db';

// B-02: lokal per WORKER_DB_TEST=1, im db-CI-Job per DB_TESTS=1 (Glob über alle
// *-db.test.ts). In CI scheitert die Suite ohne Opt-in, statt still übersprungen zu werden.
const enabled = process.env['WORKER_DB_TEST'] === '1' || process.env['DB_TESTS'] === '1';
if (!enabled && process.env['CI'] === 'true') {
  throw new Error(
    'WORKER_DB_TEST=1 oder DB_TESTS=1 fehlt: in CI wird keine DB-Suite übersprungen.',
  );
}
if (enabled) assertLoopbackDatabases('WORKER_DB_TEST');

const mail = vi.hoisted(() => ({ calls: [] as Array<{ tenantId: string; requestId: string }> }));

vi.mock('bullmq', () => import('./mocks/bullmq'));
vi.mock('../../queues', () => ({ connection: {} }));
vi.mock('../../logger', () => ({
  log: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));
vi.mock('../../mail', () => ({
  notifyAutomaticTaxRequestOpened: async (input: { tenantId: string; requestId: string }) => {
    mail.calls.push({ tenantId: input.tenantId, requestId: input.requestId });
    return {
      ok: true,
      recipients: 1,
      attempted: 1,
      externalSideEffectOccurred: true,
      uncertainFailure: false,
    };
  },
}));
vi.mock('@taxtronik/db', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@taxtronik/db')>();
  const { guardOwnerClient } = await import('../../__tests__/app-role-db');
  return { ...actual, prismaOwner: guardOwnerClient(actual.prismaOwner, []) };
});

import { prisma, withSystemContext } from '@taxtronik/db';
import { processors } from './mocks/bullmq';
import '../tax-deadline-materialize';

const describeDb = enabled ? describe : describe.skip;
const DAY_MS = 24 * 60 * 60 * 1000;

describeDb('S-01 tax-deadline-materialize via the app role', () => {
  let owner: Owner;
  const a = { tenant: '', admin: '', client: '', config: '', past: '' };
  const b = { tenant: '', admin: '', client: '', config: '' };

  async function scheduledClient(fixture: typeof a | typeof b, label: string) {
    fixture.tenant = await createTenantFixture(owner, label);
    fixture.admin = await createStaffFixture(owner, fixture.tenant, {
      name: `${label}-admin`,
      role: 'ADMIN',
    });
    fixture.client = await createActiveClientFixture(owner, fixture.tenant, fixture.admin, label);
    // Versandfenster über einen Monat: jeder nächste Monatstermin löst die
    // Auto-Anforderung ohne Vorwarnung aus, unabhängig vom Testdatum.
    fixture.config = (
      await owner.taxScheduleConfig.create({
        data: {
          tenantId: fixture.tenant,
          clientId: fixture.client,
          kind: 'USTA_MONATLICH',
          active: true,
          hasDauerfrist: false,
          autoRequest: true,
          reminderDaysBefore: 45,
          staffLeadDays: 0,
          createdByStaff: fixture.admin,
        },
        select: { id: true },
      })
    ).id;
  }

  beforeAll(async () => {
    owner = (await vi.importActual<typeof import('@taxtronik/db')>('@taxtronik/db')).prismaOwner;
    expect(await assertAppRoleConnection(prisma)).toBe('taxtronik_app');
    await scheduledClient(a, 'tax-materialize-a');
    await scheduledClient(b, 'tax-materialize-b');
    // Ein längst fälliger, noch geplanter Termin wird OVERDUE.
    a.past = (
      await owner.taxDeadline.create({
        data: {
          tenantId: a.tenant,
          clientId: a.client,
          kind: 'EST_VZ',
          period: '2020-Q1',
          dueDate: new Date(Date.now() - 30 * DAY_MS),
        },
        select: { id: true },
      })
    ).id;
  });

  afterAll(async () => {
    if (owner) await deleteTenantFixtures(owner, [a.tenant, b.tenant]);
  });

  it('materialisiert, fordert an und benachrichtigt wie bisher, ohne den Owner-Client', async () => {
    resetOwnerAccess();
    await processors.get('tax-deadline-materialize')!({ data: { tenantId: a.tenant } });

    const deadlines = await owner.taxDeadline.findMany({
      where: { tenantId: a.tenant, configId: a.config },
      select: {
        id: true,
        status: true,
        requestId: true,
        autoRequestNotificationStatus: true,
        request: { select: { tenantId: true, clientId: true, createdByStaff: true } },
      },
    });
    // 90-Tage-Horizont: mindestens zwei Monatstermine.
    expect(deadlines.length).toBeGreaterThanOrEqual(2);
    const requested = deadlines.filter((deadline) => deadline.requestId !== null);
    expect(requested.length).toBeGreaterThanOrEqual(1);
    for (const deadline of requested) {
      expect(deadline.status).toBe('REMINDED');
      expect(deadline.autoRequestNotificationStatus).toBe('PROVIDER_ACCEPTED');
      expect(deadline.request).toEqual({
        tenantId: a.tenant,
        clientId: a.client,
        createdByStaff: a.admin,
      });
    }
    expect(mail.calls.map((call) => call.requestId).sort()).toEqual(
      requested.map((deadline) => deadline.requestId).sort(),
    );
    expect(new Set(mail.calls.map((call) => call.tenantId))).toEqual(new Set([a.tenant]));
    expect(
      await owner.auditLog.count({
        where: { tenantId: a.tenant, action: 'tax_deadline.auto_request' },
      }),
    ).toBe(requested.length);
    expect(
      await owner.taxDeadline.findUniqueOrThrow({
        where: { id: a.past },
        select: { status: true },
      }),
    ).toEqual({ status: 'OVERDUE' });
    expect(ownerAccess.denied).toEqual([]);
  });

  it('lässt den Zeitplan eines fremden Tenants unsichtbar und unverarbeitet', async () => {
    expect(await owner.taxDeadline.count({ where: { tenantId: b.tenant } })).toBe(0);
    expect(await owner.request.count({ where: { tenantId: b.tenant } })).toBe(0);
    expect(
      await withSystemContext(a.tenant, (tx) =>
        tx.taxScheduleConfig.findMany({ where: { id: b.config } }),
      ),
    ).toEqual([]);
  });

  describe('laufendes, beendetes, gesperrtes und anonymisiertes Mandat', () => {
    const c = { tenant: '', admin: '' };
    const faelle = ['laufend', 'beendet', 'gesperrt', 'anonymisiert'] as const;
    type Fall = (typeof faelle)[number];
    const mandanten = {} as Record<Fall, string>;
    const gestern = new Date(Date.now() - DAY_MS);
    const kalendertag = (tage: number) =>
      new Date(`${new Date(Date.now() + tage * DAY_MS).toISOString().slice(0, 10)}T00:00:00.000Z`);

    async function bestand(clientId: string) {
      const config = (kind: 'EST_VZ' | 'GEWST_VZ' | 'USTA_MONATLICH', staffLeadDays: number) =>
        owner.taxScheduleConfig.create({
          data: {
            tenantId: c.tenant,
            clientId,
            kind,
            active: true,
            autoRequest: true,
            reminderDaysBefore: 45,
            staffLeadDays,
            createdByStaff: c.admin,
          },
          select: { id: true },
        });
      const termin = (
        kind: 'EST_VZ' | 'GEWST_VZ',
        configId: string,
        period: string,
        tage: number,
      ) =>
        owner.taxDeadline.create({
          data: {
            tenantId: c.tenant,
            clientId,
            configId,
            kind,
            period,
            dueDate: kalendertag(tage),
          },
        });
      await config('USTA_MONATLICH', 0);
      // Vor dem Mandatsende angelegte Termine: im Versandfenster, im
      // Vorwarnfenster und bereits abgelaufen.
      const sofort = await config('EST_VZ', 0);
      await termin('EST_VZ', sofort.id, 'bestand-versand', 5);
      await termin('EST_VZ', sofort.id, 'bestand-abgelaufen', -3);
      const vorwarnen = await config('GEWST_VZ', 10);
      await termin('GEWST_VZ', vorwarnen.id, 'bestand-vorwarnung', 6);
    }

    beforeAll(async () => {
      c.tenant = await createTenantFixture(owner, 'tax-mandatsende');
      c.admin = await createStaffFixture(owner, c.tenant, { name: 'mandatsende', role: 'ADMIN' });
      for (const fall of faelle) {
        mandanten[fall] = await createActiveClientFixture(owner, c.tenant, c.admin, fall);
        await bestand(mandanten[fall]);
      }
      const setze = (fall: Fall, data: Parameters<typeof owner.client.update>[0]['data']) =>
        owner.client.update({ where: { id: mandanten[fall] }, data });
      await setze('beendet', { mandateEndedAt: gestern });
      await setze('gesperrt', { allowActive: false });
      await setze('anonymisiert', { anonymizedAt: gestern });
      mail.calls.length = 0;
      await processors.get('tax-deadline-materialize')!({ data: { tenantId: c.tenant } });
    });

    afterAll(async () => {
      if (c.tenant) await deleteTenantFixtures(owner, [c.tenant]);
    });

    const termine = (fall: Fall) =>
      owner.taxDeadline.findMany({
        where: { clientId: mandanten[fall], period: { startsWith: 'bestand-' } },
        orderBy: { period: 'asc' },
        select: { period: true, status: true, requestId: true, staffNotifiedAt: true },
      });

    it('laufendes Mandat: neue Termine, Vorwarnung, Anforderung und Benachrichtigung', async () => {
      expect(
        await owner.taxDeadline.count({
          where: { clientId: mandanten.laufend, kind: 'USTA_MONATLICH' },
        }),
      ).toBeGreaterThanOrEqual(2);
      expect(await termine('laufend')).toEqual([
        expect.objectContaining({ period: 'bestand-abgelaufen', status: 'OVERDUE' }),
        expect.objectContaining({
          period: 'bestand-versand',
          status: 'REMINDED',
          requestId: expect.any(String),
        }),
        expect.objectContaining({
          period: 'bestand-vorwarnung',
          status: 'PLANNED',
          staffNotifiedAt: expect.any(Date),
        }),
      ]);
      expect(mail.calls.length).toBeGreaterThanOrEqual(2);
    });

    it.each(faelle.filter((fall) => fall !== 'laufend'))(
      '%s: nichts Neues, bestehende Termine bleiben',
      async (fall) => {
        const clientId = mandanten[fall];
        // Nur die drei Bestandstermine; der abgelaufene wird regulär überfällig.
        expect(await owner.taxDeadline.count({ where: { clientId } })).toBe(3);
        expect(await termine(fall)).toEqual([
          {
            period: 'bestand-abgelaufen',
            status: 'OVERDUE',
            requestId: null,
            staffNotifiedAt: null,
          },
          { period: 'bestand-versand', status: 'PLANNED', requestId: null, staffNotifiedAt: null },
          {
            period: 'bestand-vorwarnung',
            status: 'PLANNED',
            requestId: null,
            staffNotifiedAt: null,
          },
        ]);
        expect(await owner.request.count({ where: { clientId } })).toBe(0);
      },
    );

    it('eine vor dem Mandatsende vorgemerkte Benachrichtigung geht nicht mehr hinaus', async () => {
      const clientId = mandanten.laufend;
      const offen = await owner.taxDeadline.findFirstOrThrow({
        where: { clientId, period: 'bestand-versand' },
        select: { id: true, requestId: true },
      });
      // Erster Versuch gescheitert, Wiederholung fällig, Mandat inzwischen beendet.
      await owner.taxDeadline.update({
        where: { id: offen.id },
        data: {
          autoRequestNotificationStatus: 'FAILED',
          autoRequestNotificationAcceptedAt: null,
          autoRequestNotificationLastError: 'Mailserver nicht erreichbar.',
          autoRequestNotificationNextAttemptAt: gestern,
        },
      });
      const lauf = async (mandateEndedAt: Date | null) => {
        await owner.client.update({ where: { id: clientId }, data: { mandateEndedAt } });
        mail.calls.length = 0;
        await processors.get('tax-deadline-materialize')!({ data: { tenantId: c.tenant } });
        const { autoRequestNotificationStatus } = await owner.taxDeadline.findUniqueOrThrow({
          where: { id: offen.id },
          select: { autoRequestNotificationStatus: true },
        });
        return autoRequestNotificationStatus;
      };

      expect(await lauf(gestern)).toBe('FAILED');
      expect(mail.calls).toEqual([]);
      // Mandat fortgeführt: dieselbe Vormerkung wird nachgeholt.
      expect(await lauf(null)).toBe('PROVIDER_ACCEPTED');
      expect(mail.calls).toEqual([{ tenantId: c.tenant, requestId: offen.requestId }]);
    });
  });
});
