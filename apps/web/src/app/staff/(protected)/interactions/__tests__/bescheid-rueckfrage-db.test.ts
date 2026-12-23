// Fachkatalog: TAX-NOTICE-DECISION-001, MAIL-OUTBOX-001, CLIENT-FEEDBACK-001
//
// Bescheid-Rückfrage gegen PostgreSQL als Rolle taxtronik_app: echte Server-Actions,
// ersetzt sind Sitzung, next/cache, das Log und der Anstoß des Workers.
//
// Belegt: Die Rückfrage benachrichtigt den Mandanten wie jede andere Anforderung,
// höchstens einmal und nur mit dem Commit; die Mail nennt weder Bescheiddaten noch
// die Erläuterung. Die Feedback-Einladung bleibt ohne Mail.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { WorkflowDbFixture } from '@/server/workflows/__tests__/workflow-db-fixture';

const m = vi.hoisted(() => ({ session: null as unknown, kick: vi.fn() }));

vi.mock('server-only', () => ({}));
vi.mock('@/server/logger', () => ({
  log: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));
vi.mock('@/server/auth/staff', () => ({ staffAuth: async () => m.session }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() }));
vi.mock('@/server/mail/outbox', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/server/mail/outbox')>()),
  kickMailOutboxDelivery: m.kick,
}));

import { workflowDbFixture } from '@/server/workflows/__tests__/workflow-db-fixture';
import {
  configureFeedbackAction,
  inviteNoticeDecisionAction,
  reviewInteractionAction,
} from '../actions';

const enabled = process.env['DB_TESTS'] === '1';
if (!enabled && process.env['CI'] === 'true') {
  throw new Error('DB_TESTS=1 fehlt: in CI wird keine DB-Suite übersprungen.');
}

const DAY_MS = 24 * 60 * 60 * 1000;
const tag = (tage: number) =>
  new Date(`${new Date(Date.now() + tage * DAY_MS).toISOString().slice(0, 10)}T00:00:00.000Z`);
const formular = (werte: Record<string, string>) => {
  const daten = new FormData();
  for (const [name, wert] of Object.entries(werte)) daten.set(name, wert);
  return daten;
};

(enabled ? describe : describe.skip)('Bescheid-Rückfrage gegen PostgreSQL', () => {
  let f!: WorkflowDbFixture;
  let contactId = '';

  const bescheid = async () => {
    const document = await f.owner.document.create({
      data: {
        tenantId: f.tenantId,
        clientId: f.clientId,
        title: 'Bescheid.pdf',
        classification: 'GOBD_TAX',
        mimeType: 'application/pdf',
        sharedWithClientAt: new Date(),
        sharedByStaff: f.staffId,
        versions: {
          create: {
            versionNo: 1,
            storageBucket: 'gobd',
            storageKey: `tenants/${f.tenantId}/${randomUUID()}.pdf`,
            sha256: Buffer.alloc(32, 7),
            sizeBytes: 8n,
            createdById: f.staffId,
            scanStatus: 'CLEAN',
            scanCompletedAt: new Date(),
          },
        },
      },
      select: { id: true },
    });
    const { id } = await f.owner.taxNotice.create({
      data: {
        tenantId: f.tenantId,
        clientId: f.clientId,
        kind: 'EST',
        period: '2025',
        noticeDate: tag(-20),
        dateBasis: 'DISPATCH_DATE',
        deliveryEvidenceStatus: 'SUBSTANTIATED',
        deliveryEvidenceNote: 'Ausgangsvorgang anhand der Akte geprüft.',
        legalRemedyInstructionStatus: 'WIRKSAM',
        legalRemedyInstructionNote: 'Pflichtangaben und Einzelfall geprüft.',
        recipientName: 'Max Beispiel GmbH',
        recipientCountryCode: 'DE',
        recipientRegion: 'DE-BE',
        recipientLocality: 'Berlin',
        recipientHolidayContextStatus: 'CONFIRMED_FOR_DATE_AND_LOCATION',
        authorityName: 'Finanzamt Berlin',
        authorityCountryCode: 'DE',
        authorityRegion: 'DE-BE',
        authorityLocality: 'Berlin',
        authorityHolidayContextStatus: 'CONFIRMED_FOR_DATE_AND_LOCATION',
        holidayContextNote: 'Örtliche Feiertage für Datum und beide Orte geprüft.',
        calculatedNotificationDate: tag(-16),
        appealDeadline: tag(15),
        deadlineCalculationStatus: 'CALCULATED',
        deadlineCalculationVersion: 'tax-legal-assessment/2026-08-23-v1',
        manualReviewRequired: false,
        assessedAmount: '1234.56',
        status: 'GEPRUEFT',
        reviewedAt: tag(-10),
        reviewedBy: f.staffId,
        documentId: document.id,
        createdByStaff: f.staffId,
      },
      select: { id: true },
    });
    return id;
  };
  const anfragen = (noticeId: string) =>
    inviteNoticeDecisionAction(
      formular({
        noticeId,
        contactId,
        explanation: 'Der Ansatz der Fahrtkosten weicht ab.',
        due: `${tag(10).toISOString().slice(0, 10)}T12:00`,
      }),
    );
  const rueckfragen = (sourceId: string) =>
    f.owner.clientInteraction.findMany({ where: { sourceId }, orderBy: { revision: 'asc' } });
  const auftraege = (requestId: string) =>
    f.owner.mailOutbox.findMany({ where: { tenantId: f.tenantId, resourceId: requestId } });

  beforeAll(async () => {
    f = await workflowDbFixture();
    m.session = f.session;
    await f.owner.tenantSetting.updateMany({
      where: { tenantId: f.tenantId, key: 'modules' },
      data: {
        value: { workflows: true, taxNotices: true, noticeDecisions: true, feedbackSurveys: true },
      },
    });
    contactId = (await f.owner.clientContact.findFirstOrThrow({ where: { clientId: f.clientId } }))
      .id;
  });
  afterAll(async () => f?.close());
  beforeEach(() => void m.kick.mockClear());

  it('stellt mit der Rückfrage genau eine Mail an den Mandanten in den Versand', async () => {
    const noticeId = await bescheid();

    // Doppelklick: Nur eine Rückfrage entsteht, die zweite weist die Action ab.
    const ergebnisse = await Promise.all([anfragen(noticeId), anfragen(noticeId)]);
    expect(ergebnisse.map((e) => e.ok).sort()).toEqual([false, true]);

    const [rueckfrage, ...weitere] = await rueckfragen(noticeId);
    expect(weitere).toEqual([]);
    expect(rueckfrage!.snapshot).toMatchObject({ title: 'Einkommensteuer 2025' });
    const auftrag = await auftraege(rueckfrage!.requestId);
    expect(auftrag).toMatchObject([
      {
        kind: 'CLIENT_CONTACTS',
        purpose: 'request-opened',
        resourceType: 'request',
        clientId: f.clientId,
        staffHref: `/staff/requests/${rueckfrage!.requestId}`,
        status: 'QUEUED',
        payload: {
          slug: 'request-opened',
          n8nEvent: 'request.opened',
          vars: {
            request: {
              id: rueckfrage!.requestId,
              title: 'Rückmeldung zu einem geprüften Bescheid',
            },
          },
        },
      },
    ]);
    const inhalt = JSON.stringify(auftrag[0]!.payload);
    expect(inhalt).not.toMatch(/Fahrtkosten|1234|2025|EST/);
    expect(m.kick).toHaveBeenCalledOnce();

    // Nach dem Zurückziehen entsteht eine neue Rückfrage mit eigener Mail.
    await expect(
      reviewInteractionAction(formular({ id: rueckfrage!.id, revoke: '1' })),
    ).resolves.toMatchObject({ ok: true });
    await expect(anfragen(noticeId)).resolves.toMatchObject({ ok: true });
    const [, zweite] = await rueckfragen(noticeId);
    expect(await auftraege(rueckfrage!.requestId)).toHaveLength(1);
    expect(await auftraege(zweite!.requestId)).toHaveLength(1);
    expect(m.kick).toHaveBeenCalledTimes(2);
  });

  it('versendet nichts, wenn die Rückfrage abgewiesen wird', async () => {
    const noticeId = await bescheid();
    await f.owner.taxNotice.update({
      where: { id: noticeId },
      data: { document: { update: { sharedWithClientAt: null } } },
    });
    const vorher = await f.owner.mailOutbox.count({ where: { tenantId: f.tenantId } });

    await expect(anfragen(noticeId)).resolves.toMatchObject({
      ok: false,
      error: 'Bescheiddokument zuerst ausdrücklich für das Portal freigeben.',
    });

    expect(await rueckfragen(noticeId)).toEqual([]);
    expect(await f.owner.mailOutbox.count({ where: { tenantId: f.tenantId } })).toBe(vorher);
    expect(m.kick).not.toHaveBeenCalled();
  });

  it('CLIENT-FEEDBACK-001: die Feedback-Einladung bleibt ohne Mail', async () => {
    const { id: instanceId } = await f.owner.workflowInstance.create({
      data: {
        tenantId: f.tenantId,
        clientId: f.clientId,
        name: 'Jahresabschluss',
        status: 'COMPLETED',
        completedAt: new Date(),
        startedByStaff: f.staffId,
      },
    });

    await expect(
      configureFeedbackAction(formular({ instanceId, contactId })),
    ).resolves.toMatchObject({ ok: true });

    const [einladung] = await rueckfragen(instanceId);
    expect(einladung).toMatchObject({ kind: 'FEEDBACK', status: 'OPEN' });
    expect(await auftraege(einladung!.requestId)).toEqual([]);
    expect(m.kick).not.toHaveBeenCalled();
  });
});
