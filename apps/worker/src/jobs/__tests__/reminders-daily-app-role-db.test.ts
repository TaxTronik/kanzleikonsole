// Fachkatalog: TAX-NOTICE-APPEAL-001, TAX-CONTROL-STATUS-001, ACCESS-NOTIFICATION-RECIPIENT-001, ACCESS-TENANT-RLS-001
// =============================================================================
// S-01 (Folgearbeit): reminders-daily über die App-Rolle.
//
// Kandidatensuche (Einspruchsfristen, Wiedervorlagen, Pendelordner) und die
// Abschnittstransaktionen (Sperren, Revalidierung, Zugriffsfilter, Insert)
// laufen im SYSTEM-Kontext des Tenants über taxtronik_app (RLS). Der
// Owner-Client ist in dieser Suite gesperrt. Belegt: dieselben Hinweise wie
// zuvor aus allen drei Quellen (Frist in 7 Tagen an den Prüfer, fällige und
// interne Wiedervorlage, überfälliger Pendelordner), keine Wiederholung am
// selben Tag, und fällige Vorgänge eines fremden Tenants bleiben unsichtbar.
// Die Mengen- und Abschnittslogik belegt weiterhin reminders-daily-db.test.ts.
//
// Nur mit ausdrücklichem Opt-in im db-Job (WORKER_DB_TEST=1); eigene Tenants,
// die am Ende samt Kaskade gelöscht werden.
// =============================================================================

import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  assertAppRoleConnection,
  assertLoopbackDatabases,
  createClientFixture,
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

vi.mock('bullmq', () => import('./mocks/bullmq'));
vi.mock('../../queues', () => ({ connection: {}, queues: {} }));
vi.mock('../../logger', () => ({
  log: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));
vi.mock('@taxtronik/db', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@taxtronik/db')>();
  const { guardOwnerClient } = await import('../../__tests__/app-role-db');
  return { ...actual, prismaOwner: guardOwnerClient(actual.prismaOwner, []) };
});

import { prisma, withSystemContext } from '@taxtronik/db';
import { processors } from './mocks/bullmq';
import { berlinTodayUtcMidnight, formatBerlinDate } from '../../date-util';
import '../reminders-daily';

const describeDb = enabled ? describe : describe.skip;
const DAY_MS = 24 * 60 * 60 * 1000;

const BESCHEIDANGABEN = {
  recipientName: 'Empfangsbevollmächtigte Kanzlei',
  recipientCountryCode: 'DE',
  recipientRegion: 'DE-BE',
  recipientLocality: 'Berlin',
  recipientHolidayContextStatus: 'CONFIRMED_FOR_DATE_AND_LOCATION' as const,
  authorityName: 'Finanzamt Berlin',
  authorityCountryCode: 'DE',
  authorityRegion: 'DE-BE',
  authorityLocality: 'Berlin',
  authorityHolidayContextStatus: 'CONFIRMED_FOR_DATE_AND_LOCATION' as const,
  holidayContextNote: 'Örtliche Feiertage für Datum und beide Orte geprüft.',
  deliveryEvidenceNote: 'Ausgangsvorgang anhand der Akte geprüft.',
  legalRemedyInstructionNote: 'Pflichtangaben und Einzelfall geprüft.',
};

describeDb('S-01 reminders-daily via the app role', () => {
  let owner: Owner;
  const today = berlinTodayUtcMidnight(new Date());
  const a = { tenant: '', hb: '', admin: '', client: '', notice: '', reminder: '', internal: '' };
  const binder = { a: '' };
  const b = { tenant: '', staff: '', client: '', reminder: '' };

  beforeAll(async () => {
    owner = (await vi.importActual<typeof import('@taxtronik/db')>('@taxtronik/db')).prismaOwner;
    expect(await assertAppRoleConnection(prisma)).toBe('taxtronik_app');
    a.tenant = await createTenantFixture(owner, 'reminders-daily-a');
    a.hb = await createStaffFixture(owner, a.tenant, { name: 'reminders-daily-a-hb' });
    a.admin = await createStaffFixture(owner, a.tenant, {
      name: 'reminders-daily-a-admin',
      role: 'ADMIN',
    });
    a.client = await createClientFixture(owner, a.tenant, 'reminders-daily-a');
    // Wie bescheid-vorab-db.test.ts: geprüfter Bescheid mit berechneter Frist.
    const appealDeadline = new Date(today.getTime() + 7 * DAY_MS);
    const noticeDate = new Date(appealDeadline.getTime() - 40 * DAY_MS);
    a.notice = (
      await owner.taxNotice.create({
        data: {
          tenantId: a.tenant,
          clientId: a.client,
          kind: 'EST',
          period: '2025',
          createdByStaff: a.hb,
          ...BESCHEIDANGABEN,
          noticeDate,
          status: 'GEPRUEFT',
          reviewedAt: noticeDate,
          reviewedBy: a.hb,
          dateBasis: 'DISPATCH_DATE',
          deliveryEvidenceStatus: 'SUBSTANTIATED',
          legalRemedyInstructionStatus: 'WIRKSAM',
          calculatedNotificationDate: new Date(noticeDate.getTime() + 4 * DAY_MS),
          appealDeadline,
          deadlineCalculationStatus: 'CALCULATED',
          deadlineCalculationVersion: 'tax-legal-assessment/2026-08-23-v1',
          manualReviewRequired: false,
        },
        select: { id: true },
      })
    ).id;
    a.reminder = (
      await owner.clientReminder.create({
        data: {
          tenantId: a.tenant,
          clientId: a.client,
          dueDate: today,
          subject: 'Unterlagen anfordern',
          createdByStaff: a.hb,
        },
        select: { id: true },
      })
    ).id;
    a.internal = (
      await owner.clientReminder.create({
        data: {
          tenantId: a.tenant,
          clientId: null,
          dueDate: new Date(today.getTime() - DAY_MS),
          subject: 'Intern',
          createdByStaff: a.admin,
        },
        select: { id: true },
      })
    ).id;
    binder.a = (
      await owner.pendingBinder.create({
        data: {
          tenantId: a.tenant,
          clientId: a.client,
          label: 'Ordner 2025',
          status: 'WITH_CLIENT',
          sentAt: new Date(today.getTime() - 10 * DAY_MS),
          expectedReturnAt: new Date(today.getTime() - 2 * DAY_MS),
          createdByStaff: a.hb,
        },
        select: { id: true },
      })
    ).id;

    b.tenant = await createTenantFixture(owner, 'reminders-daily-b');
    b.staff = await createStaffFixture(owner, b.tenant, { name: 'reminders-daily-b' });
    b.client = await createClientFixture(owner, b.tenant, 'reminders-daily-b');
    b.reminder = (
      await owner.clientReminder.create({
        data: {
          tenantId: b.tenant,
          clientId: b.client,
          dueDate: today,
          subject: 'Fremd',
          createdByStaff: b.staff,
        },
        select: { id: true },
      })
    ).id;
  });

  afterAll(async () => {
    if (owner) await deleteTenantFixtures(owner, [a.tenant, b.tenant]);
  });

  const run = () => processors.get('reminders-daily')!({ data: { tenantId: a.tenant } });

  it('schreibt dieselben Tageshinweise wie bisher, ohne den Owner-Client', async () => {
    resetOwnerAccess();
    expect(await run()).toEqual({ appeal: 1, reminders: 2, binders: 1 });

    const notes = await owner.notification.findMany({
      where: { tenantId: a.tenant },
      select: { staffId: true, kind: true, resourceId: true },
    });
    expect(notes.map((note) => `${note.kind}|${note.staffId}|${note.resourceId}`).sort()).toEqual(
      [
        `CLIENT_REMINDER_DUE|${a.admin}|${a.internal}`,
        `CLIENT_REMINDER_DUE|${a.hb}|${a.reminder}`,
        `PENDING_BINDER_OVERDUE|${a.hb}|${binder.a}`,
        `TAX_NOTICE_APPEAL_REMINDER|${a.hb}|${a.notice}`,
      ].sort(),
    );
    // Derselbe Tag: nichts Neues.
    expect(await run()).toEqual({ appeal: 0, reminders: 0, binders: 0 });
    expect(await owner.notification.count({ where: { tenantId: a.tenant } })).toBe(4);
    expect(ownerAccess.denied).toEqual([]);
  });

  // Vollprüfung 2026-12-21 (M10, M13): Fristlage ohne Fristdatum und Klagefrist.
  describe('weitere Bescheidfristen', () => {
    const tag = (tage: number) => new Date(today.getTime() + tage * DAY_MS);
    let periode = 0;
    const bescheid = async (
      data: Partial<Parameters<typeof owner.taxNotice.create>[0]['data']>,
    ): Promise<string> =>
      (
        await owner.taxNotice.create({
          data: {
            tenantId: a.tenant,
            clientId: a.client,
            kind: 'EST',
            period: `F-${++periode}`,
            createdByStaff: a.hb,
            noticeDate: tag(-60),
            ...BESCHEIDANGABEN,
            ...data,
          } as Parameters<typeof owner.taxNotice.create>[0]['data'],
          select: { id: true },
        })
      ).id;
    const entschieden = (status: 'TEILEINSPRUCHSENTSCHEIDUNG' | 'ZURUECKGEWIESEN' | 'KLAGE') => ({
      status,
      appealFiledAt: tag(-50),
      appealFiledBy: a.hb,
      appealDecisionReceivedAt: tag(-10),
      appealDecisionLegalRemedyInstructionValid: true,
      ...(status === 'ZURUECKGEWIESEN' ? { appealResolvedAt: tag(-10) } : {}),
    });
    const hinweise = async (ids: string[]) =>
      (
        await owner.notification.findMany({
          where: { tenantId: a.tenant, resourceId: { in: ids } },
          select: { staffId: true, kind: true, title: true, body: true, resourceId: true },
        })
      )
        .map((n) => ({ ...n, resourceId: ids.indexOf(n.resourceId ?? '') }))
        .sort((x, y) => x.resourceId - y.resourceId);

    it('erinnert 14, 7 und 1 Tag vor der Klagefrist, bis die Klage nachgewiesen ist', async () => {
      const ids = [
        await bescheid({ ...entschieden('ZURUECKGEWIESEN'), klageDeadline: tag(7) }),
        await bescheid({
          ...entschieden('TEILEINSPRUCHSENTSCHEIDUNG'),
          appealDeadline: tag(-20),
          klageDeadline: tag(1),
        }),
        await bescheid({ ...entschieden('ZURUECKGEWIESEN'), klageDeadline: tag(15) }),
        await bescheid({
          ...entschieden('KLAGE'),
          klageDeadline: tag(14),
          klageFiledAt: today,
          klageFiledBy: a.hb,
        }),
      ];
      expect(await run()).toMatchObject({ appeal: 2 });
      const datum = (tage: number) => formatBerlinDate(tag(tage));
      expect(await hinweise(ids)).toEqual([
        expect.objectContaining({
          resourceId: 0,
          staffId: a.admin,
          kind: 'TAX_NOTICE_APPEAL_REMINDER',
          title: expect.stringMatching(/^Klagefrist in 7 Tagen: /),
          body: expect.stringContaining(`Frist ${datum(7)}`),
        }),
        expect.objectContaining({
          resourceId: 1,
          staffId: a.admin,
          title: expect.stringMatching(/^Klagefrist morgen: /),
          body: expect.stringContaining(`Frist ${datum(1)}`),
        }),
      ]);
      expect(await run()).toMatchObject({ appeal: 0 });
      expect(ownerAccess.denied).toEqual([]);
    });

    it('erinnert täglich an einen offenen Bescheid ohne Fristdatum', async () => {
      const manuell = {
        dateBasis: 'DISPATCH_DATE' as const,
        deadlineCalculationStatus: 'MANUAL_REVIEW' as const,
        deadlineCalculationVersion: 'tax-legal-assessment/2026-08-23-v1',
        manualReviewReason: 'Der Postaufgabetag ist nur angegeben.',
      };
      const ids = [
        await bescheid(manuell),
        // Mit internem Prüftermin steht der Bescheid schon im Kontrollbuch.
        await bescheid({
          dateBasis: 'DOCUMENT_DATE_RISK_ONLY',
          deadlineCalculationStatus: 'RISK_ONLY',
          deadlineCalculationVersion: 'tax-legal-assessment/2026-08-23-v1',
          manualReviewReason: 'Nur das Bescheiddatum ist bekannt.',
          internalRiskDeadline: tag(3),
        }),
        await bescheid({
          ...manuell,
          status: 'EINSPRUCH',
          appealFiledAt: tag(-1),
          appealFiledBy: a.hb,
        }),
      ];
      expect(await run()).toMatchObject({ appeal: 1 });
      expect(await hinweise(ids)).toEqual([
        expect.objectContaining({
          resourceId: 0,
          staffId: a.admin,
          kind: 'TAX_NOTICE_APPEAL_REMINDER',
          title: expect.stringMatching(/^Fristlage ungeklärt: /),
          body: expect.stringContaining('Fristlage ungeklärt, bitte prüfen'),
        }),
      ]);
      expect(await run()).toMatchObject({ appeal: 0 });
      // Am nächsten Tag wieder, solange die Fristlage ungeklärt ist.
      await owner.notification.updateMany({
        where: { tenantId: a.tenant, resourceId: ids[0] },
        data: { createdAt: new Date(Date.now() - DAY_MS) },
      });
      expect(await run()).toMatchObject({ appeal: 1 });
      expect(await hinweise(ids)).toHaveLength(2);
    });

    // Code-Sweep 2026-12-01: Fiel der Lauf genau 14, 7 oder 1 Tag vorher aus, entfiel die Erinnerung.
    describe('ausgefallener Lauf', () => {
      afterEach(() => void vi.useRealTimers());

      /** Lauf am Berliner Tag `tage` nach heute; ohne Uhrzeit zur üblichen Zeit am Morgen. */
      const laufAm = async (tage: number, stundenNachUtcMitternacht = 7) => {
        vi.useFakeTimers({ toFake: ['Date'] });
        vi.setSystemTime(tag(tage).getTime() + stundenNachUtcMitternacht * 60 * 60 * 1000);
        try {
          await run();
        } finally {
          vi.useRealTimers();
        }
      };
      const titel = async (id: string) =>
        (
          await owner.notification.findMany({
            where: { tenantId: a.tenant, resourceId: id },
            orderBy: { createdAt: 'asc' },
            select: { title: true },
          })
        ).map((n) => n.title.split(':')[0]);
      const mitFrist = (tage: number) =>
        bescheid({
          status: 'GEPRUEFT',
          reviewedAt: today,
          reviewedBy: a.hb,
          dateBasis: 'DISPATCH_DATE',
          deliveryEvidenceStatus: 'SUBSTANTIATED',
          legalRemedyInstructionStatus: 'WIRKSAM',
          calculatedNotificationDate: tag(-20),
          appealDeadline: tag(tage),
          deadlineCalculationStatus: 'CALCULATED',
          deadlineCalculationVersion: 'tax-legal-assessment/2026-08-23-v1',
          manualReviewRequired: false,
        });

      it('holt jede Vorlaufstufe beim nächsten Lauf genau einmal nach, nach Fristablauf keine', async () => {
        const id = await mitFrist(120);
        await laufAm(105); // 15 Tage vorher: noch keine Stufe erreicht
        expect(await titel(id)).toEqual([]);
        await laufAm(107); // der Lauf 14 Tage vorher fiel aus
        await laufAm(108);
        await laufAm(112);
        expect(await titel(id)).toEqual(['Einspruchsfrist in 13 Tagen']);
        await laufAm(113); // 7 Tage vorher, planmäßig
        await laufAm(114);
        await laufAm(120); // der Lauf am Vortag fiel aus, die Frist läuft noch bis Tagesende
        await laufAm(120, 12);
        await laufAm(121);
        await laufAm(122);
        expect(await titel(id)).toEqual([
          'Einspruchsfrist in 13 Tagen',
          'Einspruchsfrist in 7 Tagen',
          'Einspruchsfrist heute',
        ]);
      });

      it('erkennt eine Erinnerung mit der früheren Datumsschreibweise wieder', async () => {
        const id = await mitFrist(150);
        await laufAm(136);
        expect(await titel(id)).toEqual(['Einspruchsfrist in 14 Tagen']);
        const frist = tag(150).toISOString().slice(0, 10);
        await owner.notification.updateMany({
          where: { tenantId: a.tenant, resourceId: id },
          data: { body: `ESt-Bescheid 2025 — Frist ${frist}` },
        });
        await laufAm(137);
        expect(await titel(id)).toEqual(['Einspruchsfrist in 14 Tagen']);
      });

      it('erinnert nach mehreren verpassten Stufen nur an die jüngste', async () => {
        const id = await mitFrist(220);
        await laufAm(215);
        await laufAm(216);
        expect(await titel(id)).toEqual(['Einspruchsfrist in 5 Tagen']);
        const abgelaufen = await mitFrist(230);
        await laufAm(231);
        expect(await titel(abgelaufen)).toEqual([]);
      });

      it('ordnet einen Lauf kurz nach Mitternacht dem Berliner Tag zu', async () => {
        const id = await mitFrist(320);
        // 23:30 Uhr UTC des Vortags ist in Berlin schon der Tag 14 Tage vor Fristende.
        await laufAm(306, -0.5);
        await laufAm(306);
        await laufAm(307);
        expect(await titel(id)).toEqual(['Einspruchsfrist in 14 Tagen']);
        // Umgekehrt zählt 22:30 bzw. 21:30 Uhr UTC noch zum Vortag der nächsten Stufe.
        const spaet = await mitFrist(420);
        await laufAm(412, 21.5);
        await laufAm(413);
        expect(await titel(spaet)).toEqual([
          'Einspruchsfrist in 8 Tagen',
          'Einspruchsfrist in 7 Tagen',
        ]);
      });

      it('zählt nur Erinnerungen an dieselbe Frist desselben Bescheids', async () => {
        const id = await bescheid({
          dateBasis: 'DISPATCH_DATE',
          deadlineCalculationStatus: 'MANUAL_REVIEW',
          deadlineCalculationVersion: 'tax-legal-assessment/2026-08-23-v1',
          manualReviewReason: 'Der Postaufgabetag ist nur angegeben.',
        });
        await laufAm(509);
        expect(await titel(id)).toEqual(['Fristlage ungeklärt']);
        await owner.taxNotice.delete({ where: { id } });
        const klage = await bescheid({
          ...entschieden('ZURUECKGEWIESEN'),
          id,
          klageDeadline: tag(520),
        });
        await laufAm(510);
        await laufAm(511);
        expect(await titel(klage)).toEqual(['Fristlage ungeklärt', 'Klagefrist in 10 Tagen']);
        // Berichtigtes Fristende: die Stufe beginnt für die neue Frist von vorn.
        await owner.taxNotice.update({ where: { id }, data: { klageDeadline: tag(523) } });
        await laufAm(512);
        await laufAm(513);
        expect(await titel(klage)).toEqual([
          'Fristlage ungeklärt',
          'Klagefrist in 10 Tagen',
          'Klagefrist in 11 Tagen',
        ]);
      });
    });
  });

  it('lässt die fällige Wiedervorlage eines fremden Tenants unsichtbar und ohne Hinweis', async () => {
    expect(await owner.notification.count({ where: { tenantId: b.tenant } })).toBe(0);
    expect(
      await withSystemContext(a.tenant, (tx) =>
        tx.clientReminder.findMany({ where: { id: b.reminder } }),
      ),
    ).toEqual([]);
  });
});
