// Fachkatalog: WORKFLOW-LIFECYCLE-001, MAIL-OUTBOX-001
//
// Abschluss, Rücksetzen und Fristen von Workflow-Schritten über die echten
// Actions gegen PostgreSQL mit der App-Rolle, je Schrittart. Ersetzt sind nur
// Sitzung, Next-Cache und die Ausführung (eigene Suite schritt-ausfuehrung-db).
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { dbSuite } from '@taxtronik/db/testing/db-suite';
import type { StaffSession } from '@/server/auth/staff';
import type { WorkflowStepKind } from '@/lib/workflow-step-kinds';
import type { WorkflowDbFixture } from '@/server/workflows/__tests__/workflow-db-fixture';

const m = vi.hoisted(() => ({ session: null as StaffSession | null }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('@/server/auth/staff', () => ({ staffAuth: async () => m.session }));
vi.mock('@/server/workflows/execute-step', () => ({ executeWorkflowStep: vi.fn() }));
vi.mock('@/server/container', async () => {
  const { EvidenceService, LocalTimestampAdapter } = await import('@taxtronik/evidence');
  return { evidenceService: new EvidenceService(new LocalTimestampAdapter()) };
});

import {
  addItemToInstanceAction,
  cancelInstanceAction,
  completeItemWithoutExecutionAction,
  pauseInstanceAction,
  restoreInstanceAction,
  setItemAssigneeAction,
  setItemDueDateAction,
  startInstanceAction,
  toggleItemDoneAction,
} from '../actions';
import { workflowDbFixture } from '@/server/workflows/__tests__/workflow-db-fixture';

const EXTERNE_ARTEN = [
  'DOCUMENT_UPLOAD',
  'CLIENT_REQUEST',
  'CLIENT_FORM',
  'CLIENT_EMAIL',
  'N8N_TRIGGER',
] as const satisfies readonly WorkflowStepKind[];

dbSuite('Workflow-Schritt abschließen gegen PostgreSQL', () => {
  let f!: WorkflowDbFixture;
  const GRUND = 'Unterlagen lagen bereits vor.';

  beforeAll(async () => {
    f = await workflowDbFixture();
  });
  afterAll(async () => f?.close());
  beforeEach(() => {
    m.session = f.session;
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  const empfaenger = (itemId: string, name: string, data: object = {}) =>
    f.owner.workflowEmailRecipient.create({
      data: {
        itemId,
        recipientEmail: `${name}@example.test`,
        recipientName: 'Erika Beispiel',
        subject: 'Unterlagen',
        bodyText: 'Text',
        bodyHtml: '<p>Text</p>',
        ...data,
      },
    });
  const handoff = (itemId: string, data: object = {}) =>
    f.owner.workflowN8nDispatch.create({
      data: {
        itemId,
        tenantId: f.tenantId,
        actorStaffId: f.staffId,
        event: 'workflow.step.test',
        payload: {},
        ...data,
      },
    });
  /** Versetzt einen Schritt in den Stand nach einer gelungenen Ausführung. */
  async function ausgefuehrt(kind: WorkflowStepKind): Promise<string> {
    const { id } = await f.schritt(kind, {}, { startedAt: new Date() });
    if (kind === 'CLIENT_EMAIL') await empfaenger(id, `ok-${id}`, { sentAt: new Date() });
    if (kind === 'N8N_TRIGGER') await handoff(id, { enqueuedAt: new Date() });
    if (kind === 'DOCUMENT_UPLOAD') {
      await f.owner.document.create({
        data: {
          tenantId: f.tenantId,
          clientId: f.clientId,
          title: 'Beleg',
          classification: 'GENERAL',
          mimeType: 'application/pdf',
          workflowItemId: id,
        },
      });
    }
    return id;
  }

  describe('Abhaken', () => {
    it.each(EXTERNE_ARTEN)('%s: nicht angestoßen lässt sich nicht abhaken', async (kind) => {
      const { id } = await f.schritt(kind, {});

      await expect(toggleItemDoneAction({ id, done: true })).resolves.toEqual({
        ok: false,
        error: expect.stringMatching(/noch nicht ausgeführt/),
      });

      expect(await f.item(id)).toMatchObject({ doneAt: null, doneByStaff: null });
      expect(await f.audits(id)).toEqual([]);
    });

    it.each(EXTERNE_ARTEN)('%s: angestoßen, nicht erledigt lässt sich abhaken', async (kind) => {
      const id = await ausgefuehrt(kind);

      await expect(toggleItemDoneAction({ id, done: true })).resolves.toMatchObject({ ok: true });
      expect((await f.item(id)).doneAt).toBeInstanceOf(Date);
      await expect(toggleItemDoneAction({ id, done: false })).resolves.toMatchObject({ ok: true });
      expect(await f.item(id)).toMatchObject({ doneAt: null, startedAt: expect.any(Date) });
      await expect(toggleItemDoneAction({ id, done: true })).resolves.toMatchObject({ ok: true });

      expect((await f.audits(id)).map((a) => a.action)).toEqual([
        'workflow.item.complete',
        'workflow.item.reopen',
        'workflow.item.complete',
      ]);
    });

    it('protokolliert Abhaken und Zurücksetzen einer Aufgabe je einmal', async () => {
      const { id } = await f.schritt('TASK', {});
      for (const done of [true, true, false, false]) {
        await expect(toggleItemDoneAction({ id, done })).resolves.toMatchObject({ ok: true });
      }
      expect(await f.audits(id)).toEqual([
        { action: 'workflow.item.complete', after: { kind: 'TASK' } },
        { action: 'workflow.item.reopen', after: { kind: 'TASK' } },
      ]);
    });

    it('lehnt laufenden und unklaren Versand mit eigenem Grund ab', async () => {
      const laufend = await f.schritt('CLIENT_EMAIL', {}, { startedAt: new Date() });
      await empfaenger(laufend.id, `lauf-${laufend.id}`, { claimedAt: new Date() });
      await expect(toggleItemDoneAction({ id: laufend.id, done: true })).resolves.toEqual({
        ok: false,
        error: expect.stringMatching(/wird gerade ausgeführt/),
      });

      const unklar = await f.schritt('CLIENT_EMAIL', {});
      await empfaenger(unklar.id, `unklar-${unklar.id}`, { claimedAt: new Date() });
      await expect(toggleItemDoneAction({ id: unklar.id, done: true })).resolves.toEqual({
        ok: false,
        error: expect.stringMatching(/unklar/),
      });
    });
  });

  describe('Ohne Ausführung erledigen', () => {
    it.each(EXTERNE_ARTEN)('%s: schließt mit Begründung, Verlauf und Audit ab', async (kind) => {
      const { id } = await f.schritt(kind, {});

      await expect(completeItemWithoutExecutionAction({ id, reason: ' ' })).resolves.toMatchObject({
        ok: false,
      });
      expect((await f.item(id)).doneAt).toBeNull();

      await expect(
        completeItemWithoutExecutionAction({ id, reason: ` ${GRUND} ` }),
      ).resolves.toMatchObject({ ok: true });

      expect(await f.item(id)).toMatchObject({
        doneAt: expect.any(Date),
        doneByStaff: f.staffId,
        startedAt: null,
      });
      expect(await f.audits(id)).toEqual([
        {
          action: 'workflow.item.complete_without_execution',
          after: { kind, state: 'NOT_EXECUTED', reason: GRUND },
        },
      ]);
      expect(
        await f.owner.workflowItemComment.findMany({
          where: { itemId: id },
          select: { body: true, authorName: true },
        }),
      ).toEqual([{ body: `Ohne Ausführung erledigt: ${GRUND}`, authorName: 'Anna Muster' }]);
    });

    it('lehnt Aufgaben, ausgeführte, erledigte und laufende Schritte ab', async () => {
      const aufgabe = await f.schritt('TASK', {});
      const ausgefuehrter = await ausgefuehrt('CLIENT_REQUEST');
      const erledigter = await f.schritt('CLIENT_REQUEST', {}, { doneAt: new Date() });
      const laufender = await f.schritt('N8N_TRIGGER', {}, { startedAt: new Date() });
      await handoff(laufender.id);
      for (const [id, meldung] of [
        [aufgabe.id, /direkt abhaken/],
        [ausgefuehrter, /direkt abhaken/],
        [erledigter.id, /bereits erledigt/],
        [laufender.id, /wird gerade ausgeführt/],
      ] as const) {
        await expect(completeItemWithoutExecutionAction({ id, reason: GRUND })).resolves.toEqual({
          ok: false,
          error: expect.stringMatching(meldung),
        });
        expect(await f.audits(id)).toEqual([]);
      }
    });

    it('verbucht einen offenen n8n-Handoff, damit der Worker ihn nicht nachholt', async () => {
      const { id } = await f.schritt('N8N_TRIGGER', {}, { n8nEvent: 'test' });
      await handoff(id, { lastError: 'WRITE_FAILED', nextAttemptAt: new Date() });

      await expect(
        completeItemWithoutExecutionAction({ id, reason: GRUND }),
      ).resolves.toMatchObject({ ok: true });

      expect(
        await f.owner.workflowN8nDispatch.findUniqueOrThrow({ where: { itemId: id } }),
      ).toMatchObject({
        settledStatus: 'SKIPPED',
        settledAt: expect.any(Date),
        nextAttemptAt: null,
        enqueuedAt: null,
      });
    });

    it('hält ein schon übergebenes Ereignis nicht für eine laufende Ausführung', async () => {
      // Angestoßen, aber ohne Dokument: Der Handoff ist durch, der Upload fehlt.
      const { id } = await f.schritt(
        'DOCUMENT_UPLOAD',
        {},
        { n8nEvent: 'test', startedAt: new Date() },
      );
      const { enqueuedAt } = await handoff(id, { enqueuedAt: new Date() });

      await expect(
        completeItemWithoutExecutionAction({ id, reason: GRUND }),
      ).resolves.toMatchObject({ ok: true });

      expect((await f.item(id)).doneAt).toBeInstanceOf(Date);
      expect(
        await f.owner.workflowN8nDispatch.findUniqueOrThrow({ where: { itemId: id } }),
      ).toMatchObject({ enqueuedAt, settledStatus: null });
    });

    it('nimmt nur Personen mit Mandantenzugriff an', async () => {
      const { id } = await f.schritt('CLIENT_EMAIL', {});
      await f.owner.client.update({ where: { id: f.clientId }, data: { vertraulich: true } });
      m.session = {
        user: { tenantId: f.tenantId, staffId: f.kollegeId, roles: ['EMPLOYEE'], permissions: [] },
      } as unknown as StaffSession;
      try {
        await expect(
          completeItemWithoutExecutionAction({ id, reason: GRUND }),
        ).resolves.toMatchObject({ ok: false });
        expect((await f.item(id)).doneAt).toBeNull();
      } finally {
        await f.owner.client.update({ where: { id: f.clientId }, data: { vertraulich: false } });
      }
    });
  });

  it('trägt an einem neuen Schritt ohne Auswahl die anlegende Person ein', async () => {
    const { instanceId } = await f.schritt('TASK', {});
    for (const [title, auswahl] of [
      ['ohne Auswahl', {}],
      ['Kollege', { assigneeStaffId: f.kollegeId }],
      ['niemand', { assigneeStaffId: null }],
    ] as const) {
      await expect(
        addItemToInstanceAction({ instanceId, title, ...auswahl }),
      ).resolves.toMatchObject({ ok: true });
    }
    const angelegt = await f.owner.workflowItem.findMany({
      where: { instanceId, position: { gt: 2 } },
      orderBy: { position: 'asc' },
      select: { title: true, assigneeStaffId: true },
    });
    expect(angelegt).toEqual([
      { title: 'ohne Auswahl', assigneeStaffId: f.staffId },
      { title: 'Kollege', assigneeStaffId: f.kollegeId },
      { title: 'niemand', assigneeStaffId: null },
    ]);
  });

  it('protokolliert Fälligkeit und Bearbeiter mit altem und neuem Wert', async () => {
    const { id } = await f.schritt('TASK', {}, { dueDate: new Date('2026-12-20T00:00:00Z') });
    await setItemDueDateAction({ id, dueDate: '2027-01-24' });
    await setItemAssigneeAction({ id, staffId: f.kollegeId });

    const eintraege = await f.owner.auditLog.findMany({
      where: { tenantId: f.tenantId, resourceId: id },
      orderBy: { id: 'asc' },
      select: { action: true, before: true, after: true },
    });
    expect(eintraege).toEqual([
      {
        action: 'workflow.item.due_date',
        before: { dueDate: '2026-12-20' },
        after: { dueDate: '2027-01-24' },
      },
      {
        action: 'workflow.item.assignee',
        before: { assigneeStaffId: null },
        after: { assigneeStaffId: f.kollegeId },
      },
    ]);
  });

  it('protokolliert beim Abbruch den tatsächlichen vorherigen Status', async () => {
    const { instanceId } = await f.schritt('TASK', {});
    await pauseInstanceAction({ instanceId, reason: 'Urlaub', until: null });
    await cancelInstanceAction({ instanceId, reason: 'Mandat beendet' });

    const abbruch = await f.owner.auditLog.findFirstOrThrow({
      where: {
        tenantId: f.tenantId,
        resourceId: instanceId,
        action: 'workflow.instance.cancel',
      },
    });
    expect(abbruch.before).toEqual({ status: 'PAUSED' });
  });

  describe('Fristen und Vermerke in Kanzleizeit', () => {
    /** 00:30 Uhr am 16. Juli in Berlin, in UTC noch der 15. Juli. */
    const NACHTS = new Date('2026-07-15T22:30:00.000Z');
    const uhr = (now: Date) => vi.useFakeTimers({ toFake: ['Date'], now });

    it('rechnet Vorlagenfristen ab dem Berliner Starttag', async () => {
      const template = await f.owner.workflowTemplate.create({
        data: {
          tenantId: f.tenantId,
          name: `Vorlage ${crypto.randomUUID()}`,
          createdByStaff: f.staffId,
          steps: {
            create: [
              { position: 1, title: 'Sofort', dueAfterDays: 0 },
              { position: 2, title: 'Später', dueAfterDays: 3 },
              { position: 3, title: 'Ohne Frist' },
            ],
          },
        },
      });
      uhr(NACHTS);
      await expect(
        startInstanceAction({ clientId: f.clientId, templateId: template.id }),
      ).resolves.toMatchObject({ ok: true });

      const items = await f.owner.workflowItem.findMany({
        where: { instance: { templateId: template.id } },
        orderBy: { position: 'asc' },
      });
      expect(items.map((item) => item.dueDate?.toISOString().slice(0, 10) ?? null)).toEqual([
        '2026-07-16',
        '2026-07-19',
        null,
      ]);
    });

    it('vermerkt Pause, Abbruch und Wiederherstellung mit Berliner Zeit und Namen', async () => {
      const { instanceId } = await f.schritt('TASK', {});
      uhr(NACHTS);
      await pauseInstanceAction({ instanceId, reason: 'Urlaub', until: '2026-08-01' });
      await cancelInstanceAction({ instanceId, reason: 'Mandat beendet' });
      await restoreInstanceAction({ instanceId });

      const { notes } = await f.owner.workflowInstance.findUniqueOrThrow({
        where: { id: instanceId },
      });
      expect(notes!.split('\n\n')).toEqual([
        '[Pausiert am 16.07.2026, 00:30 von Anna Muster bis 01.08.2026] Urlaub',
        '[Abgebrochen am 16.07.2026, 00:30 von Anna Muster] Mandat beendet',
        '[Wiederhergestellt am 16.07.2026, 00:30 von Anna Muster]',
      ]);
    });

    it.each(['0002-01-24', '0120-02-04', '1999-12-31', '2100-01-01'])(
      'nimmt %s nicht als Fälligkeit an',
      async (datum) => {
        const { id, instanceId } = await f.schritt(
          'TASK',
          {},
          { dueDate: new Date('2026-12-20T00:00:00Z') },
        );
        const abgelehnt = {
          ok: false,
          error: 'Bitte ein Datum zwischen dem 01.01.2000 und dem 31.12.2099 angeben.',
        };
        await expect(setItemDueDateAction({ id, dueDate: datum })).resolves.toEqual(abgelehnt);
        await expect(
          addItemToInstanceAction({ instanceId, title: 'Neu', dueDate: datum }),
        ).resolves.toEqual(abgelehnt);
        await expect(
          pauseInstanceAction({ instanceId, reason: '', until: datum }),
        ).resolves.toEqual(abgelehnt);
        expect((await f.item(id)).dueDate).toEqual(new Date('2026-12-20T00:00:00Z'));
      },
    );

    it('speichert Grenztage und eine geleerte Fälligkeit', async () => {
      const { id } = await f.schritt('TASK', {});
      for (const datum of ['2000-01-01', '2027-01-24', '2099-12-31', null]) {
        await expect(setItemDueDateAction({ id, dueDate: datum })).resolves.toMatchObject({
          ok: true,
        });
        expect((await f.item(id)).dueDate?.toISOString().slice(0, 10) ?? null).toBe(datum);
      }
    });
  });
});
