// Fachkatalog: TAX-DEADLINE-AUTOREQUEST-001, TAX-CONTROL-STATUS-001, TAX-DEADLINE-ANNUAL-001
// =============================================================================
// Umplanung offener Steuertermine beim Umschalten von Dauerfristverlängerung
// und „Beraten“ gegen PostgreSQL (App-Rolle, RLS, Trigger, Audit-Kette).
//
// Echte saveScheduleConfigAction samt Materialisierung mit gestellter Uhr.
// Ersetzt werden nur Session, Next-Cache und die Warteschlange des Workers.
// =============================================================================

import { randomUUID } from 'node:crypto';
import { afterEach, beforeAll, expect, it, vi } from 'vitest';
import { dbSuite } from '@taxtronik/db/testing/db-suite';
import type { TaxScheduleKind } from '@prisma/client';
import { createVerifiedLegalEntityGwgFixture } from '@taxtronik/db/testing/gwg-fixture';

const h = vi.hoisted(() => ({
  session: null as unknown,
  enqueue: vi.fn(async () => undefined),
}));

vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('@/server/auth/staff', () => ({ staffAuth: async () => h.session }));
vi.mock('@/server/logger', () => ({ log: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));
vi.mock('@/server/jobs/tax-deadline-materialize-queue', () => ({
  enqueueTaxDeadlineMaterialize: h.enqueue,
}));
vi.mock('@/server/container', async () => {
  const { EvidenceService, LocalTimestampAdapter } =
    await vi.importActual<typeof import('@taxtronik/evidence')>('@taxtronik/evidence');
  return { evidenceService: new EvidenceService(new LocalTimestampAdapter()) };
});

import { prismaOwner as owner } from '@taxtronik/db/owner-client';
import { formRevision } from '@/server/actions/form-revision';
import { taxScheduleState } from '@/server/actions/record-states';
import { saveScheduleConfigAction, type ActionResult } from '../actions';

const tag = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
const alsTag = (d: Date) => d.toISOString().slice(0, 10);

interface Plan {
  dauerfrist?: boolean;
  advised?: boolean;
  autoRequest?: boolean;
  aktiv?: boolean;
}

dbSuite('Umplanung offener Steuertermine', () => {
  let tenantId: string;
  let staffId: string;

  beforeAll(async () => {
    const suffix = randomUUID();
    tenantId = (
      await owner.tenant.create({ data: { slug: `umplanung-${suffix}`, name: 'Musterkanzlei' } })
    ).id;
    staffId = (
      await owner.staffUser.create({
        data: {
          tenantId,
          email: `umplanung-${suffix}@example.test`,
          fullName: 'Anna Muster',
          passwordHash: 'x',
          roles: { create: { role: 'ADMIN' } },
        },
      })
    ).id;
    h.session = {
      user: { tenantId, staffId, roles: ['ADMIN'], permissions: [], email: 'a@example.test' },
    };
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  async function mandant(): Promise<string> {
    vi.useRealTimers();
    const clientId = (
      await owner.client.create({
        data: { tenantId, kind: 'JURPERS', name: 'Max Beispiel GmbH' },
      })
    ).id;
    await createVerifiedLegalEntityGwgFixture(owner, {
      tenantId,
      clientId,
      verifiedBy: staffId,
      registerNumber: `HRB-${randomUUID()}`,
    });
    await owner.client.update({ where: { id: clientId }, data: { allowActive: true } });
    return clientId;
  }

  function stelleUhr(iso: string) {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(iso));
  }

  async function speichere(
    iso: string,
    clientId: string,
    kind: TaxScheduleKind,
    plan: Plan,
  ): Promise<ActionResult> {
    stelleUhr(iso);
    const formData = new FormData();
    formData.set('clientId', clientId);
    const configs = await owner.taxScheduleConfig.findMany({ where: { clientId } });
    formData.set('expectedRevision', formRevision(taxScheduleState(configs)));
    if (plan.aktiv ?? true) formData.set(`active.${kind}`, 'on');
    if (plan.dauerfrist) formData.set(`dauerfrist.${kind}`, 'on');
    if (plan.advised) formData.set(`advised.${kind}`, 'on');
    if (plan.autoRequest) formData.set(`autoRequest.${kind}`, 'on');
    formData.set(`reminder.${kind}`, '10');
    formData.set(`lead.${kind}`, '3');
    const result = await saveScheduleConfigAction(null, formData);
    expect(result).toMatchObject({ ok: true });
    return result;
  }

  const termine = async (clientId: string) =>
    (
      await owner.taxDeadline.findMany({
        where: { clientId },
        orderBy: [{ period: 'asc' }],
        select: { period: true, dueDate: true, status: true },
      })
    ).map((t) => `${t.period} ${alsTag(t.dueDate)} ${t.status}`);

  const termin = (clientId: string, period: string) =>
    owner.taxDeadline.findFirstOrThrow({ where: { clientId, period } });

  const letztesAudit = async (clientId: string, action: string) => {
    const config = await owner.taxScheduleConfig.findFirstOrThrow({ where: { clientId } });
    const entry = await owner.auditLog.findFirstOrThrow({
      where: { tenantId, resourceId: config.id, action },
      orderBy: { id: 'desc' },
    });
    return entry.after as Record<string, unknown>;
  };

  /** Monatliche Voranmeldung mit Dauerfrist, Stand 01.02.2027; 2026-12 ist erledigt. */
  async function monatlichMitDauerfrist(autoRequest = false): Promise<string> {
    const clientId = await mandant();
    await speichere('2027-02-01T09:00:00Z', clientId, 'USTA_MONATLICH', {
      dauerfrist: true,
      autoRequest,
    });
    expect(await termine(clientId)).toEqual([
      '2026-12 2027-02-10 PLANNED',
      '2027-01 2027-03-10 PLANNED',
      '2027-02 2027-04-12 PLANNED',
    ]);
    await owner.taxDeadline.updateMany({
      where: { clientId, period: '2026-12' },
      data: { status: 'DONE', completedAt: new Date(), completedByStaff: staffId },
    });
    return clientId;
  }

  it('Dauerfrist aus: die laufende Voranmeldung bleibt und ist überfällig', async () => {
    const clientId = await monatlichMitDauerfrist();

    const result = await speichere('2027-03-12T09:00:00Z', clientId, 'USTA_MONATLICH', {});

    expect(await termine(clientId)).toEqual([
      '2026-12 2027-02-10 DONE',
      // Schon vor der Umstellung versäumt: Frist und Signal bleiben unverändert.
      '2027-01 2027-03-10 OVERDUE',
      '2027-02 2027-03-10 OVERDUE',
      '2027-03 2027-04-12 PLANNED',
      '2027-04 2027-05-10 PLANNED',
      '2027-05 2027-06-10 PLANNED',
    ]);
    expect(result).toMatchObject({ umplanung: { umdatiert: 1, nachgetragen: 0, ueberfaellig: 1 } });
    expect(await letztesAudit(clientId, 'tax_schedule.update')).toMatchObject({
      hasDauerfrist: false,
      rescheduledDeadlines: 1,
      addedDeadlines: 0,
      overdueDeadlines: 1,
      rescheduled: [{ period: '2027-02', from: '2027-04-12', to: '2027-03-10', overdue: true }],
    });
  });

  it.each([['2026-12-21T09:00:00Z'], ['2026-12-22T09:00:00Z']])(
    'Beraten aus am %s: die offene Erklärung bleibt und ist überfällig',
    async (umstellung) => {
      const clientId = await mandant();
      await speichere('2026-12-10T09:00:00Z', clientId, 'EST_ERKLAERUNG', { advised: true });
      expect(await termine(clientId)).toEqual(['2025 2027-03-01 PLANNED']);

      await speichere(umstellung, clientId, 'EST_ERKLAERUNG', {});

      expect(await termine(clientId)).toEqual(['2025 2026-07-31 OVERDUE']);
      expect(await letztesAudit(clientId, 'tax_schedule.update')).toMatchObject({
        advised: false,
        rescheduledDeadlines: 1,
        overdueDeadlines: 1,
      });

      await speichere('2026-12-23T09:00:00Z', clientId, 'EST_ERKLAERUNG', { advised: true });
      expect(await termine(clientId)).toEqual(['2025 2027-03-01 PLANNED']);
    },
  );

  // UTC und Berlin zeigen verschiedene Kalendertage.
  it.each([
    ['2027-03-09T23:30:00Z', '2027-02 2027-03-10 PLANNED'],
    ['2027-03-10T22:30:00Z', '2027-02 2027-03-10 PLANNED'],
    ['2027-03-10T23:30:00Z', '2027-02 2027-03-10 OVERDUE'],
  ])('misst die neue Frist am Berliner Kalendertag (%s)', async (umstellung, erwartet) => {
    const clientId = await monatlichMitDauerfrist();
    await speichere(umstellung, clientId, 'USTA_MONATLICH', {});
    expect(await termine(clientId)).toContain(erwartet);
  });

  it.each([
    [
      // 28.03.2027, 22:30 UTC ist in Berlin bereits der 29.03. (Sommerzeit).
      '2027-02-01T09:00:00Z',
      '2027-03-28T22:30:00Z',
      [
        '2026-12 2027-02-10 OVERDUE',
        '2027-01 2027-03-10 OVERDUE',
        '2027-02 2027-03-10 OVERDUE',
        '2027-03 2027-04-12 PLANNED',
      ],
    ],
    [
      // 31.10.2027, 23:30 UTC ist in Berlin bereits der 01.11. (Winterzeit).
      '2027-09-01T09:00:00Z',
      '2027-10-31T23:30:00Z',
      [
        '2027-07 2027-09-10 OVERDUE',
        '2027-08 2027-10-11 OVERDUE',
        '2027-09 2027-10-11 OVERDUE',
        '2027-10 2027-11-10 PLANNED',
      ],
    ],
  ])('Umstellung am Tag der Zeitumstellung verliert keinen Termin', async (beginn, um, soll) => {
    const clientId = await mandant();
    await speichere(beginn, clientId, 'USTA_MONATLICH', { dauerfrist: true });
    await speichere(um, clientId, 'USTA_MONATLICH', {});
    expect((await termine(clientId)).slice(0, 4)).toEqual(soll);
  });

  it('versehentliches Umschalten lässt sich vollständig zurücknehmen', async () => {
    const clientId = await monatlichMitDauerfrist();
    await speichere('2027-03-12T09:00:00Z', clientId, 'USTA_MONATLICH', {});
    await speichere('2027-03-12T09:05:00Z', clientId, 'USTA_MONATLICH', { dauerfrist: true });

    expect((await termine(clientId)).slice(0, 4)).toEqual([
      '2026-12 2027-02-10 DONE',
      // Tatsächlich versäumt: bleibt auch beim Zurückschalten überfällig.
      '2027-01 2027-03-10 OVERDUE',
      '2027-02 2027-04-12 PLANNED',
      '2027-03 2027-05-10 PLANNED',
    ]);
  });

  it('die Rücknahme gelingt auch nach vielen Änderungen dazwischen', async () => {
    const clientId = await monatlichMitDauerfrist();
    await speichere('2027-03-12T09:00:00Z', clientId, 'USTA_MONATLICH', {});
    for (let i = 1; i <= 51; i++) {
      await speichere('2027-03-12T09:01:00Z', clientId, 'USTA_MONATLICH', {
        autoRequest: i % 2 === 1,
      });
    }
    await speichere('2027-03-12T09:05:00Z', clientId, 'USTA_MONATLICH', { dauerfrist: true });

    expect((await termine(clientId)).slice(2, 3)).toEqual(['2027-02 2027-04-12 PLANNED']);
  }, 30_000);

  it('hält eine versäumte Frist auch bei nachträglicher Dauerfrist überfällig', async () => {
    const clientId = await mandant();
    await speichere('2027-02-01T09:00:00Z', clientId, 'USTA_MONATLICH', {});
    await speichere('2027-03-12T09:00:00Z', clientId, 'USTA_MONATLICH', { dauerfrist: true });
    expect(await termine(clientId)).toEqual([
      '2027-01 2027-02-10 OVERDUE',
      '2027-02 2027-03-10 OVERDUE',
      '2027-03 2027-05-10 PLANNED',
      '2027-04 2027-06-10 PLANNED',
    ]);
  });

  it('führt die bestehende Mandantenanforderung mit der neuen Frist weiter', async () => {
    const clientId = await monatlichMitDauerfrist(true);
    const offen = await termin(clientId, '2027-02');
    const request = await owner.$transaction(async (tx) => {
      const angelegt = await tx.request.create({
        data: {
          tenantId,
          clientId,
          title: 'USt-Voranmeldung (monatlich) 2027-02 bis 12.4.2027',
          description:
            'Bitte stellen Sie die Unterlagen für USt-Voranmeldung (monatlich) 2027-02 bereit. Fälligkeit: 12.4.2027.',
          createdByStaff: staffId,
          dueAt: tag('2027-04-12'),
          taxDeadlineId: offen.id,
        },
      });
      await tx.taxDeadline.update({
        where: { id: offen.id },
        data: {
          requestId: angelegt.id,
          status: 'REMINDED',
          autoRequestNotificationStatus: 'QUEUED',
          autoRequestNotificationNextAttemptAt: new Date(),
        },
      });
      return angelegt;
    });

    await speichere('2027-03-12T09:00:00Z', clientId, 'USTA_MONATLICH', { autoRequest: true });

    expect(await owner.request.findMany({ where: { clientId } })).toEqual([
      expect.objectContaining({
        id: request.id,
        status: 'OPEN',
        dueAt: tag('2027-03-10'),
        title: 'USt-Voranmeldung (monatlich) 2027-02 bis 10.3.2027',
        description:
          'Bitte stellen Sie die Unterlagen für USt-Voranmeldung (monatlich) 2027-02 bereit. Fälligkeit: 10.3.2027.',
      }),
    ]);
    expect(await termin(clientId, '2027-02')).toMatchObject({
      id: offen.id,
      requestId: request.id,
      status: 'OVERDUE',
      autoRequestNotificationStatus: 'QUEUED',
    });

    // Von Hand geänderter Text bleibt stehen, nur die Fälligkeit folgt.
    await owner.request.update({ where: { id: request.id }, data: { title: 'Belege Februar' } });
    await speichere('2027-03-12T09:05:00Z', clientId, 'USTA_MONATLICH', {
      dauerfrist: true,
      autoRequest: true,
    });
    expect(await owner.request.findUniqueOrThrow({ where: { id: request.id } })).toMatchObject({
      title: 'Belege Februar',
      dueAt: tag('2027-04-12'),
      status: 'OPEN',
    });
    expect(await termin(clientId, '2027-02')).toMatchObject({
      id: offen.id,
      status: 'REMINDED',
      dueDate: tag('2027-04-12'),
    });
  });

  it('behält den manuellen Stopp und beginnt die Vorwarnung neu', async () => {
    const clientId = await monatlichMitDauerfrist(true);
    const gestoppt = await termin(clientId, '2027-02');
    const stopp = new Date('2027-02-02T08:00:00.000Z');
    await owner.taxDeadline.update({
      where: { id: gestoppt.id },
      data: { autoRequestSuppressedAt: stopp, autoRequestSuppressedByStaff: staffId },
    });
    const vorgewarnt = await termin(clientId, '2027-01');
    await owner.taxDeadline.update({
      where: { id: vorgewarnt.id },
      data: { staffNotifiedAt: new Date() },
    });
    const hinweis = await owner.notification.create({
      data: {
        tenantId,
        staffId,
        kind: 'TAX_DEADLINE_REQUEST_PENDING',
        title: 'Auto-Anforderung an Max Beispiel GmbH geht am 28.2.2027 raus',
        resourceType: 'tax_deadline',
        resourceId: vorgewarnt.id,
      },
    });

    // 05.02.2027: 2027-01 wird vom 10.03. auf den 10.02. vorgezogen, noch nicht fällig.
    await speichere('2027-02-05T09:00:00Z', clientId, 'USTA_MONATLICH', { autoRequest: true });

    expect(await termin(clientId, '2027-02')).toMatchObject({
      id: gestoppt.id,
      dueDate: tag('2027-03-10'),
      autoRequestSuppressedAt: stopp,
      autoRequestSuppressedByStaff: staffId,
    });
    expect(await termin(clientId, '2027-01')).toMatchObject({
      id: vorgewarnt.id,
      dueDate: tag('2027-02-10'),
      status: 'PLANNED',
      staffNotifiedAt: null,
    });
    // Aufgelöste Hinweise zählen als gelesen; die alte Ankündigung nennt ein falsches Datum.
    const { readAt } = await owner.notification.findUniqueOrThrow({
      where: { id: hinweis.id },
    });
    expect(readAt).toBeInstanceOf(Date);
  });

  it('trägt eine noch nicht angelegte Periode nach, deren neue Frist schon vorbei ist', async () => {
    const clientId = await mandant();
    // Mandat seit 01.06.2026; die beratene Frist 01.03.2027 liegt am 01.10.2026
    // noch außerhalb der 90 Tage, der Termin ist also noch nicht angelegt.
    await speichere('2026-06-01T09:00:00Z', clientId, 'EST_ERKLAERUNG', { advised: true });
    expect(await termine(clientId)).toEqual([]);

    const result = await speichere('2026-10-01T09:00:00Z', clientId, 'EST_ERKLAERUNG', {});

    expect(await termine(clientId)).toEqual(['2025 2026-07-31 OVERDUE']);
    expect(result).toMatchObject({ umplanung: { umdatiert: 0, nachgetragen: 1, ueberfaellig: 1 } });
    // Zurückgenommen: wieder die beratene Frist.
    await speichere('2026-10-01T09:05:00Z', clientId, 'EST_ERKLAERUNG', { advised: true });
    expect(await termine(clientId)).toEqual(['2025 2027-03-01 PLANNED']);
  });

  it('trägt keine Periode aus der Zeit vor der Konfiguration nach', async () => {
    const clientId = await mandant();
    await speichere('2026-09-01T09:00:00Z', clientId, 'EST_ERKLAERUNG', { advised: true });
    await speichere('2026-10-01T09:00:00Z', clientId, 'EST_ERKLAERUNG', {});
    expect(await termine(clientId)).toEqual([]);
  });

  it('Deaktivieren entfernt offene, nicht aber erledigte und von Hand gestoppte Termine', async () => {
    const clientId = await monatlichMitDauerfrist(true);
    await owner.taxDeadline.updateMany({
      where: { clientId, period: '2027-01' },
      data: { autoRequestSuppressedAt: new Date(), autoRequestSuppressedByStaff: staffId },
    });
    // Beantwortet, die Datei der Antwort ist abgewiesen.
    const offen = await termin(clientId, '2027-02');
    const request = await owner.$transaction(async (tx) => {
      const angelegt = await tx.request.create({
        data: {
          tenantId,
          clientId,
          title: 'Belege Februar',
          description: 'Bitte hochladen.',
          status: 'RESPONDED',
          createdByStaff: staffId,
          taxDeadlineId: offen.id,
        },
      });
      await tx.taxDeadline.update({
        where: { id: offen.id },
        data: {
          requestId: angelegt.id,
          status: 'REMINDED',
          autoRequestNotificationStatus: 'QUEUED',
          autoRequestNotificationNextAttemptAt: new Date(),
        },
      });
      return angelegt;
    });
    const hinweis = await owner.notification.create({
      data: {
        tenantId,
        staffId,
        kind: 'UPLOAD_REJECTED',
        title: 'Datei abgewiesen',
        resourceType: 'request',
        resourceId: request.id,
        href: `/staff/requests/${request.id}`,
      },
    });

    await speichere('2027-02-05T09:00:00Z', clientId, 'USTA_MONATLICH', { aktiv: false });

    expect(await owner.request.findUniqueOrThrow({ where: { id: request.id } })).toMatchObject({
      status: 'CANCELLED',
    });
    expect(await owner.notification.findUniqueOrThrow({ where: { id: hinweis.id } })).toMatchObject(
      { readAt: expect.any(Date) },
    );

    expect(await termine(clientId)).toEqual([
      '2026-12 2027-02-10 DONE',
      '2027-01 2027-03-10 PLANNED',
    ]);
    expect(await letztesAudit(clientId, 'tax_schedule.deactivate')).toEqual({
      active: false,
      removedDeadlines: 1,
      keptDeadlines: 1,
    });
  });
});
