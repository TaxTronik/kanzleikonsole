// Fachkatalog: MAIL-OUTBOX-001, WORKFLOW-LIFECYCLE-001, ACCESS-CLIENT-MODE-001
//
// Workflow-Schritte anstoßen gegen PostgreSQL mit der App-Rolle: je Schrittart
// die Zustände „offen“, „angestoßen“, „unklar“ und „erledigt“ samt Übergängen.
// Mails an Mandanten gehen höchstens einmal hinaus, solange niemand einen
// erneuten Versand ausdrücklich bestätigt. Ersetzt sind nur SMTP, Worker-Anstoß
// und n8n.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { dbSuite } from '@taxtronik/db/testing/db-suite';
import { anwendungAbgewiesen } from '@taxtronik/db/testing/db-fehler';
import type { AuditEventInput } from '@taxtronik/evidence';
import type { WorkflowDbFixture } from './workflow-db-fixture';

const m = vi.hoisted(() => ({
  sendMail: vi.fn<(mail: { to: string; subject: string; text: string; html: string }) => unknown>(),
  kick: vi.fn(),
  emit: vi.fn<
    (
      event: string,
      payload: unknown,
      opts: { dedupeKey?: string },
    ) => Promise<{ status: string; eventId?: string; error?: string }>
  >(),
  evidenceFehler: null as Error | null,
}));
vi.mock('@/server/mail/send', () => ({ sendMail: m.sendMail }));
vi.mock('@/server/n8n/emit', () => ({ emitN8nEvent: m.emit }));
vi.mock('@/server/mail/outbox', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/server/mail/outbox')>()),
  kickMailOutboxDelivery: m.kick,
}));
vi.mock('@/server/container', async () => {
  const { EvidenceService, LocalTimestampAdapter } = await import('@taxtronik/evidence');
  const evidence = new EvidenceService(new LocalTimestampAdapter());
  return {
    evidenceService: {
      record: async (tx: Parameters<typeof evidence.record>[0], event: AuditEventInput) => {
        if (m.evidenceFehler) throw m.evidenceFehler;
        return evidence.record(tx, event);
      },
    },
  };
});

import { workflowStepState, WORKFLOW_STEP_STATE_SELECT } from '@/lib/workflow-step-state';
import { executeWorkflowStep } from '../execute-step';
import { workflowDbFixture } from './workflow-db-fixture';

const abgelehnt = () =>
  Object.assign(new Error('Message failed: 550'), { code: 'EMESSAGE', responseCode: 550 });
/** Verbindung nach dem Aufbau abgebrochen: Der Mailserver kann die Mail schon haben. */
const abgebrochen = () => Object.assign(new Error('Connection closed'), { code: 'ECONNECTION' });

dbSuite('Workflow-Schritt anstoßen gegen PostgreSQL', () => {
  let f!: WorkflowDbFixture;

  const anstossen = (itemId: string, extra: { resendUncertain?: boolean } = {}) =>
    executeWorkflowStep({ tenantId: f.tenantId, staffId: f.staffId, itemId, ...extra });
  /** Was die Übergabe an n8n antwortet: Das Ereignis steht in der Outbox. */
  const uebergeben = async () => {
    const { id } = await f.owner.n8nOutbox.create({
      data: { tenantId: f.tenantId, event: 'test', payload: {} },
    });
    return { status: 'PENDING', eventId: id };
  };
  const auftraege = (resourceId: string) =>
    f.owner.mailOutbox.findMany({ where: { tenantId: f.tenantId, resourceId } });
  const alleAuftraege = () => f.owner.mailOutbox.count({ where: { tenantId: f.tenantId } });
  const anforderungen = (itemId: string) =>
    f.owner.request.findMany({ where: { workflowItemId: itemId } });
  const empfaenger = (itemId: string) =>
    f.owner.workflowEmailRecipient.findMany({
      where: { itemId },
      orderBy: { recipientEmail: 'asc' },
    });
  const gesendetAn = () => m.sendMail.mock.calls.map(([mail]) => mail.to).sort();

  const formularvorlage = (active = true) =>
    f.owner.formTemplate.create({
      data: {
        tenantId: f.tenantId,
        name: `Formular ${crypto.randomUUID().slice(0, 8)}`,
        active,
        createdByStaff: f.staffId,
        fields: { create: [{ key: 'wert', label: 'Angabe', type: 'TEXT', position: 0 }] },
      },
    });
  const anforderungsvorlage = (data: { active?: boolean; formTemplateId?: string } = {}) =>
    f.owner.requestTemplate.create({
      data: {
        tenantId: f.tenantId,
        name: `Anforderung ${crypto.randomUUID().slice(0, 8)}`,
        title: 'Belege',
        description: 'Bitte Belege hochladen.',
        createdByStaff: f.staffId,
        ...data,
      },
    });
  const mailvorlage = (data: { active?: boolean; bodyMd?: string } = {}) =>
    f.owner.emailTemplate.create({
      data: {
        tenantId: f.tenantId,
        name: `Mail ${crypto.randomUUID().slice(0, 8)}`,
        subject: 'Unterlagen für {{client.name}}',
        bodyMd: 'Guten Tag {{contact.fullName}}',
        createdByStaff: f.staffId,
        ...data,
      },
    });

  beforeAll(async () => {
    f = await workflowDbFixture();
  });
  afterAll(async () => f?.close());
  beforeEach(async () => {
    vi.clearAllMocks();
    m.evidenceFehler = null;
    m.sendMail.mockReset();
    m.sendMail.mockResolvedValue(undefined);
  });

  describe('Anforderung und Formular', () => {
    const arten = [
      ['CLIENT_REQUEST', async () => ({ requestTitle: 'Belege', requestDescription: 'Bitte.' })],
      ['CLIENT_FORM', async () => ({ formTemplateId: (await formularvorlage()).id })],
    ] as const;

    it.each(arten)(
      '%s: genau ein Versandauftrag im Commit der Anforderung',
      async (art, config) => {
        const { id } = await f.schritt(art, await config());

        const ergebnisse = await Promise.all([anstossen(id), anstossen(id)]);
        expect(ergebnisse.map((e) => e.ok).sort()).toEqual([false, true]);

        const [anforderung, ...weitere] = await anforderungen(id);
        expect(weitere).toEqual([]);
        expect(await auftraege(anforderung!.id)).toMatchObject([
          {
            purpose: 'request-opened',
            resourceType: 'request',
            staffHref: `/staff/requests/${anforderung!.id}`,
            status: 'QUEUED',
            payload: {
              slug: 'request-opened',
              n8nEvent: 'request.opened',
              vars: { request: { id: anforderung!.id, title: anforderung!.title } },
            },
          },
        ]);
        expect(m.kick).toHaveBeenCalledOnce();

        // angestoßen → erledigt (Abschluss) → zurückgesetzt: kein zweiter Auftrag.
        await f.owner.request.update({
          where: { id: anforderung!.id },
          data: { status: 'CLOSED', closedAt: new Date() },
        });
        expect((await f.item(id)).doneAt).toBeInstanceOf(Date);
        await expect(anstossen(id)).resolves.toMatchObject({
          ok: false,
          error: 'Schritt ist bereits erledigt.',
        });
        await f.owner.workflowItem.update({
          where: { id },
          data: { doneAt: null, doneByStaff: null },
        });
        await expect(anstossen(id)).resolves.toMatchObject({
          ok: false,
          error: 'Schritt wurde bereits angestoßen.',
        });
        expect(await auftraege(anforderung!.id)).toHaveLength(1);
        expect(await anforderungen(id)).toHaveLength(1);
      },
    );

    it.each(arten)('%s: ohne Commit weder Anforderung noch Mail', async (art, config) => {
      const { id } = await f.schritt(art, await config());
      const vorher = await alleAuftraege();
      m.evidenceFehler = new Error('Nachweis nicht verfügbar');

      await anwendungAbgewiesen(anstossen(id), /Nachweis nicht verfügbar/);

      expect(await anforderungen(id)).toEqual([]);
      expect(await alleAuftraege()).toBe(vorher);
      expect(m.kick).not.toHaveBeenCalled();
      expect((await f.item(id)).startedAt).toBeNull();
    });

    it('rechnet die Antwortfrist in Berliner Kalendertagen, auch über die Zeitumstellung', async () => {
      const { id } = await f.schritt('CLIENT_REQUEST', { requestTitle: 'Belege', dueAfterDays: 3 });
      // 25.10.2026, 00:30 Uhr Sommerzeit in Berlin; in UTC noch der 24.10.
      vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-10-24T22:30:00.000Z') });
      try {
        await expect(anstossen(id)).resolves.toMatchObject({ ok: true });
      } finally {
        vi.useRealTimers();
      }
      const [anforderung] = await anforderungen(id);
      // 28.10.2026, 00:30 Uhr Winterzeit wie in der Anforderungsmaske.
      expect(anforderung!.dueAt).toEqual(new Date('2026-10-27T23:30:00.000Z'));
    });

    it.each([
      [
        'gelöschte Anforderungsvorlage',
        'CLIENT_REQUEST',
        async () => {
          const { id } = await anforderungsvorlage();
          await f.owner.requestTemplate.delete({ where: { id } });
          return { requestTemplateId: id, requestTitle: '', requestDescription: '' };
        },
        /Anforderungsvorlage.*existiert nicht mehr/,
      ],
      [
        'deaktivierte Anforderungsvorlage',
        'CLIENT_REQUEST',
        async () => ({ requestTemplateId: (await anforderungsvorlage({ active: false })).id }),
        /Anforderungsvorlage „.*“ ist deaktiviert/,
      ],
      [
        'Anforderungsvorlage mit deaktiviertem Formular',
        'CLIENT_REQUEST',
        async () => ({
          requestTemplateId: (
            await anforderungsvorlage({ formTemplateId: (await formularvorlage(false)).id })
          ).id,
        }),
        /Formularvorlage „.*“ ist deaktiviert/,
      ],
      [
        'leeren Titel',
        'CLIENT_REQUEST',
        async () => ({ requestTitle: ' ', requestDescription: '' }),
        /keinen Titel\. Bitte den Schritt ohne Ausführung erledigen/,
      ],
      [
        'gelöschte Formularvorlage',
        'CLIENT_FORM',
        async () => ({ formTemplateId: crypto.randomUUID() }),
        /Formularvorlage.*existiert nicht mehr/,
      ],
      [
        'deaktivierte Formularvorlage',
        'CLIENT_FORM',
        async () => ({ formTemplateId: (await formularvorlage(false)).id }),
        /Formularvorlage „.*“ ist deaktiviert/,
      ],
    ] as const)('weist %s vor dem Anstoßen ab', async (_fall, art, config, meldung) => {
      const { id } = await f.schritt(art, await config());
      const vorher = await alleAuftraege();

      await expect(anstossen(id)).resolves.toEqual({
        ok: false,
        error: expect.stringMatching(meldung),
      });

      expect(await anforderungen(id)).toEqual([]);
      expect(await alleAuftraege()).toBe(vorher);
      expect((await f.item(id)).startedAt).toBeNull();
    });
  });

  describe('E-Mail an Mandant', () => {
    const mail = { subject: 'Unterlagen', bodyMd: 'Bitte einreichen.' };

    it.each([
      [
        'gelöschte Vorlage',
        async () => {
          const { id } = await mailvorlage();
          await f.owner.emailTemplate.delete({ where: { id } });
          return { emailTemplateId: id, subject: '', bodyMd: '' };
        },
        /E-Mail-Vorlage.*existiert nicht mehr/,
      ],
      [
        'deaktivierte Vorlage',
        async () => ({ emailTemplateId: (await mailvorlage({ active: false })).id }),
        /E-Mail-Vorlage „.*“ ist deaktiviert/,
      ],
      [
        'leeren Betreff',
        async () => ({ subject: '', bodyMd: 'Text' }),
        /Betreff und Text\. Bitte den Schritt ohne Ausführung erledigen/,
      ],
      ['leeren Text', async () => ({ subject: 'Betreff', bodyMd: ' ' }), /Betreff und Text/],
      [
        'Vorlage ohne Text',
        async () => ({ emailTemplateId: (await mailvorlage({ bodyMd: ' ' })).id }),
        /Betreff und Text\. Bitte die Vorlage prüfen/,
      ],
      [
        'nur aus leeren Variablen bestehenden Text',
        async () => ({ subject: 'Betreff', bodyMd: '{{unbekannt}}' }),
        /Betreff und Text/,
      ],
    ] as const)('weist %s vor dem Versand ab', async (_fall, config, meldung) => {
      const { id } = await f.schritt('CLIENT_EMAIL', await config());

      await expect(anstossen(id)).resolves.toEqual({
        ok: false,
        error: expect.stringMatching(meldung),
      });

      expect(m.sendMail).not.toHaveBeenCalled();
      expect(await empfaenger(id)).toEqual([]);
      expect(await f.item(id)).toMatchObject({ startedAt: null, doneAt: null });
    });

    it('speichert und sendet Fettdruck, Liste und Link wie der zentrale Versand', async () => {
      await f.owner.client.update({
        where: { id: f.clientId },
        data: { name: 'Max **Beispiel** GmbH' },
      });
      const vorlage = await mailvorlage({
        bodyMd:
          '{{client.name}}: bitte bis **15.01.2027** einreichen:\n\n- Belege\n- Kassenbuch\n\n[Portal](https://portal.example.test/x)',
      });
      const { id } = await f.schritt('CLIENT_EMAIL', { emailTemplateId: vorlage.id });

      await expect(anstossen(id)).resolves.toMatchObject({ ok: true });

      const [zeile] = await empfaenger(id);
      expect(zeile!.bodyHtml).toContain('<strong>15.01.2027</strong>');
      expect(zeile!.bodyHtml).toMatch(/<ul[^>]*>\s*<li[^>]*>Belege<\/li>/);
      expect(zeile!.bodyHtml).toMatch(/<a [^>]*href="https:\/\/portal\.example\.test\/x"/);
      // Eingesetzte Werte bleiben Text: der Mandantenname wird nicht fett.
      expect(zeile!.bodyHtml).toContain('Max **Beispiel** GmbH');
      expect(zeile!.bodyText).toContain('Max **Beispiel** GmbH: bitte bis');
      expect(zeile!.subject).toBe('Unterlagen für Max **Beispiel** GmbH');
      expect(m.sendMail).toHaveBeenCalledWith(
        expect.objectContaining({ html: zeile!.bodyHtml, text: zeile!.bodyText }),
      );
    });

    it('offen → angenommen → erledigt: eine Mail, auch bei gleichzeitigem Anstoßen', async () => {
      const { id } = await f.schritt('CLIENT_EMAIL', mail);
      const ergebnisse = await Promise.all([anstossen(id), anstossen(id)]);
      expect(ergebnisse.map((e) => e.ok).sort()).toEqual([false, true]);
      expect((await f.item(id)).doneAt).toBeInstanceOf(Date);
      await expect(anstossen(id)).resolves.toMatchObject({ ok: false });
      expect(m.sendMail).toHaveBeenCalledOnce();
    });

    it('offen → abgelehnt → offen → angenommen: die Wiederholung sendet nur dort', async () => {
      const { id } = await f.schritt('CLIENT_EMAIL', mail);
      m.sendMail.mockRejectedValueOnce(abgelehnt());

      await expect(anstossen(id)).resolves.toEqual({
        ok: false,
        error: expect.stringMatching(/nicht angenommen/),
      });
      expect(await f.item(id)).toMatchObject({ startedAt: null, doneAt: null });
      expect(await empfaenger(id)).toMatchObject([{ claimedAt: null, sentAt: null }]);

      await expect(anstossen(id)).resolves.toEqual({ ok: true, itemMarkedDone: true });
      expect(m.sendMail).toHaveBeenCalledTimes(2);
    });

    it('offen → unklar: kein zweiter Versand ohne ausdrückliche Bestätigung', async () => {
      const { id } = await f.schritt('CLIENT_EMAIL', mail);
      m.sendMail.mockRejectedValueOnce(abgebrochen());

      await expect(anstossen(id)).resolves.toEqual({
        ok: false,
        error: expect.stringMatching(/unklar.*möglicherweise/),
      });
      expect((await f.item(id)).doneAt).toBeNull();

      await expect(anstossen(id)).resolves.toEqual({
        ok: false,
        error: expect.stringMatching(/unklar/),
      });
      expect(m.sendMail).toHaveBeenCalledOnce();

      await expect(anstossen(id, { resendUncertain: true })).resolves.toEqual({
        ok: true,
        itemMarkedDone: true,
      });
      expect(m.sendMail).toHaveBeenCalledTimes(2);
      expect((await f.audits(id)).map((a) => a.action)).toEqual([
        'workflow.item.email_resend',
        'workflow.item.execute',
      ]);
      expect((await f.audits(id))[0]!.after).toMatchObject({ recipientCount: 1 });
    });

    it('trennt angenommene, abgelehnte und unklare Empfänger', async () => {
      await f.owner.clientContact.createMany({
        data: ['b-abgelehnt', 'c-unklar'].map((name) => ({
          tenantId: f.tenantId,
          clientId: f.clientId,
          fullName: name,
          email: `${name}-${f.clientId}@example.test`,
        })),
      });
      try {
        const { id } = await f.schritt('CLIENT_EMAIL', mail);
        let erster = true;
        m.sendMail.mockImplementation(async ({ to }) => {
          if (erster && to.startsWith('b-')) throw abgelehnt();
          if (erster && to.startsWith('c-')) throw abgebrochen();
        });
        await expect(anstossen(id)).resolves.toMatchObject({ ok: false });
        expect(gesendetAn()).toHaveLength(3);

        erster = false;
        m.sendMail.mockClear();
        await expect(anstossen(id)).resolves.toEqual({
          ok: false,
          error: expect.stringMatching(/unklar/),
        });
        expect(gesendetAn()).toEqual([expect.stringMatching(/^b-abgelehnt/)]);
        expect((await f.item(id)).doneAt).toBeNull();

        m.sendMail.mockClear();
        await expect(anstossen(id, { resendUncertain: true })).resolves.toMatchObject({ ok: true });
        expect(gesendetAn()).toEqual([expect.stringMatching(/^c-unklar/)]);
      } finally {
        await f.owner.clientContact.deleteMany({
          where: { clientId: f.clientId, email: { contains: `-${f.clientId}@` } },
        });
      }
    });

    it('nach einem Absturz: 30 Minuten gesperrt, danach unklar statt erneut gesendet', async () => {
      const { id } = await f.schritt('CLIENT_EMAIL', mail);
      const absturz = async (minuten: number) => {
        const startedAt = new Date(Date.now() - minuten * 60_000);
        await f.owner.workflowItem.update({ where: { id }, data: { startedAt } });
        await f.owner.workflowEmailRecipient.updateMany({
          where: { itemId: id },
          data: { claimedAt: startedAt },
        });
      };
      await f.owner.workflowEmailRecipient.create({
        data: {
          itemId: id,
          recipientEmail: 'absturz@example.test',
          recipientName: 'Erika Beispiel',
          subject: 'Unterlagen',
          bodyText: 'Bitte einreichen.',
          bodyHtml: '<p>Bitte einreichen.</p>',
          attemptCount: 1,
        },
      });

      await absturz(29);
      await expect(anstossen(id, { resendUncertain: true })).resolves.toMatchObject({
        ok: false,
        error: 'Schritt wurde bereits angestoßen.',
      });
      await absturz(31);
      await expect(anstossen(id)).resolves.toEqual({
        ok: false,
        error: expect.stringMatching(/unklar/),
      });
      expect(m.sendMail).not.toHaveBeenCalled();

      await expect(anstossen(id, { resendUncertain: true })).resolves.toMatchObject({ ok: true });
      expect(gesendetAn()).toEqual(['absturz@example.test']);
    });

    it('angenommen, Abschluss gescheitert: wird ohne zweite Mail erledigt', async () => {
      const { id } = await f.schritt('CLIENT_EMAIL', mail);
      m.sendMail.mockImplementationOnce(() => {
        m.evidenceFehler = new Error('Nachweis nicht verfügbar');
      });
      await anwendungAbgewiesen(anstossen(id), /Nachweis nicht verfügbar/);
      m.evidenceFehler = null;
      const item = await f.owner.workflowItem.findUniqueOrThrow({
        where: { id },
        select: { ...WORKFLOW_STEP_STATE_SELECT, doneAt: true },
      });
      expect(item.doneAt).toBeNull();
      // Lässt sich sofort abhaken; ein erneutes Anstoßen schließt nur noch ab.
      expect(workflowStepState(item)).toBe('EXECUTED');

      await f.owner.workflowItem.update({
        where: { id },
        data: { startedAt: new Date(Date.now() - 31 * 60_000) },
      });
      await expect(anstossen(id)).resolves.toEqual({ ok: true, itemMarkedDone: true });
      expect(m.sendMail).toHaveBeenCalledOnce();
    });

    it('sendet einen vor den Empfängerreihen angestoßenen Schritt nicht noch einmal', async () => {
      const { id } = await f.schritt('CLIENT_EMAIL', mail, {
        startedAt: new Date('2026-01-15T10:00:00Z'),
      });
      await expect(anstossen(id)).resolves.toEqual({
        ok: false,
        error: 'Schritt wurde bereits angestoßen.',
      });
      expect(m.sendMail).not.toHaveBeenCalled();
      expect(await empfaenger(id)).toEqual([]);
    });
  });

  // ACCESS-CLIENT-MODE-001: Über den Zugriff entscheidet das Anstoßen. Entfällt er, während
  // die Mail oder das Ereignis unterwegs ist, bleibt der Ausgang trotzdem richtig verbucht.
  describe('Zugriff entfällt während der Ausführung', () => {
    const alsKollege = (itemId: string) =>
      executeWorkflowStep({ tenantId: f.tenantId, staffId: f.kollegeId, itemId });
    const vertraulich = (wert: boolean) =>
      f.owner.client.update({ where: { id: f.clientId }, data: { vertraulich: wert } });
    const mail = { subject: 'Unterlagen', bodyMd: 'Bitte einreichen.' };
    afterEach(() => vertraulich(false));

    it('angenommen: die Mail gilt als versendet, der Schritt als erledigt', async () => {
      const { id } = await f.schritt('CLIENT_EMAIL', mail);
      m.sendMail.mockImplementationOnce(() => vertraulich(true));

      await expect(alsKollege(id)).resolves.toEqual({ ok: true, itemMarkedDone: true });

      expect(await empfaenger(id)).toMatchObject([{ claimedAt: null, sentAt: expect.any(Date) }]);
      expect(await f.item(id)).toMatchObject({
        doneAt: expect.any(Date),
        doneByStaff: f.kollegeId,
      });
      expect(
        await f.owner.auditLog.findMany({
          where: { tenantId: f.tenantId, resourceId: id },
          select: { action: true, actorType: true, actorId: true },
        }),
      ).toEqual([{ action: 'workflow.item.execute', actorType: 'STAFF', actorId: f.kollegeId }]);
      // Ein neuer Anstoß verlangt den Zugriff wieder.
      await expect(alsKollege(id)).resolves.toEqual({
        ok: false,
        error: 'Workflow-Schritt nicht gefunden.',
      });
    });

    it('abgelehnt: nicht als versendet gemeldet, der Schritt ist wieder frei', async () => {
      const { id } = await f.schritt('CLIENT_EMAIL', mail);
      m.sendMail.mockImplementationOnce(async () => {
        await vertraulich(true);
        throw abgelehnt();
      });

      await expect(alsKollege(id)).resolves.toEqual({
        ok: false,
        error: expect.stringMatching(/^E-Mail an 1 von 1 Adressen nicht angenommen\./),
      });

      expect(await empfaenger(id)).toMatchObject([
        { claimedAt: null, sentAt: null, lastError: expect.any(String) },
      ]);
      expect(await f.item(id)).toMatchObject({ startedAt: null, doneAt: null });
    });

    it('n8n: der Ausgang steht am Handoff, der Schritt ist erledigt oder wieder frei', async () => {
      const { id } = await f.schritt('N8N_TRIGGER', {}, { n8nEvent: 'test' });
      m.emit.mockImplementationOnce(async () => {
        await vertraulich(true);
        return { status: 'WRITE_FAILED', error: 'nicht erreichbar' };
      });
      await expect(alsKollege(id)).resolves.toEqual({ ok: false, error: 'nicht erreichbar' });
      const handoff = () => f.owner.workflowN8nDispatch.findUnique({ where: { itemId: id } });
      expect(await f.item(id)).toMatchObject({ startedAt: null, doneAt: null });
      expect(await handoff()).toMatchObject({ attemptCount: 1, lastError: 'nicht erreichbar' });

      await vertraulich(false);
      m.emit.mockImplementationOnce(async () => {
        await vertraulich(true);
        return uebergeben();
      });
      await expect(alsKollege(id)).resolves.toEqual({ ok: true, itemMarkedDone: true });
      expect(await f.item(id)).toMatchObject({
        doneAt: expect.any(Date),
        doneByStaff: f.kollegeId,
      });
      expect(await handoff()).toMatchObject({ enqueuedAt: expect.any(Date), lastError: null });
    });
  });

  describe('Aufgabe, Upload und n8n', () => {
    const handoff = (itemId: string) =>
      f.owner.workflowN8nDispatch.findUniqueOrThrow({ where: { itemId } });

    it('Aufgabe: offen → erledigt; danach kein zweites Anstoßen', async () => {
      const { id } = await f.schritt('TASK', {});
      await expect(anstossen(id)).resolves.toEqual({ ok: true, itemMarkedDone: true });
      await expect(anstossen(id)).resolves.toMatchObject({ ok: false });
      expect((await f.audits(id)).map((a) => a.action)).toEqual(['workflow.item.execute']);
    });

    it('Upload: offen → angestoßen; erledigt ihn erst der Upload', async () => {
      const { id } = await f.schritt('DOCUMENT_UPLOAD', { expectedClassification: 'GENERAL' });
      await expect(anstossen(id)).resolves.toEqual({ ok: true });
      await expect(anstossen(id)).resolves.toMatchObject({
        ok: false,
        error: 'Schritt wurde bereits angestoßen.',
      });
      expect(await f.item(id)).toMatchObject({ startedAt: expect.any(Date), doneAt: null });
    });

    it('n8n: offen → gescheitert → offen → übergeben, immer derselbe Handoff', async () => {
      const { id } = await f.schritt('N8N_TRIGGER', {}, { n8nEvent: 'test' });
      m.emit.mockResolvedValueOnce({ status: 'WRITE_FAILED', error: 'nicht erreichbar' });
      await expect(anstossen(id)).resolves.toMatchObject({ ok: false });
      expect(await f.item(id)).toMatchObject({ startedAt: null, doneAt: null });

      m.emit.mockImplementationOnce(uebergeben);
      await expect(anstossen(id)).resolves.toEqual({ ok: true, itemMarkedDone: true });
      const { id: dispatchId, enqueuedAt } = await handoff(id);
      expect(enqueuedAt).toBeInstanceOf(Date);
      expect(m.emit.mock.calls.map(([, , opts]) => opts.dedupeKey)).toEqual([
        `workflow-dispatch:${dispatchId}`,
        `workflow-dispatch:${dispatchId}`,
      ]);
      await expect(anstossen(id)).resolves.toMatchObject({ ok: false });
      expect(m.emit).toHaveBeenCalledTimes(2);
    });

    it('n8n: ohne Ausführung erledigt → zurückgesetzt → angestoßen öffnet den Handoff', async () => {
      const { id } = await f.schritt('N8N_TRIGGER', {}, { n8nEvent: 'test' });
      m.emit.mockResolvedValueOnce({ status: 'WRITE_FAILED' });
      await expect(anstossen(id)).resolves.toEqual({
        ok: false,
        error: 'Die Übergabe an n8n ist fehlgeschlagen. Der Schritt bleibt offen.',
      });
      await f.owner.workflowN8nDispatch.update({
        where: { itemId: id },
        data: { settledStatus: 'SKIPPED', settledAt: new Date() },
      });

      m.emit.mockImplementationOnce(uebergeben);
      await expect(anstossen(id)).resolves.toMatchObject({ ok: true });
      expect(await handoff(id)).toMatchObject({
        settledStatus: null,
        settledAt: null,
        enqueuedAt: expect.any(Date),
      });
    });
  });
});
