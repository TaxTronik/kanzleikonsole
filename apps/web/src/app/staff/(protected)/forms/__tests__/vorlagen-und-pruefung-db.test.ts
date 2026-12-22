// Fachkatalog: WORKFLOW-LIFECYCLE-001, YEAR-END-CAMPAIGN-001, FORM-SCHEMA-SNAPSHOT-001
//
// Gegen PostgreSQL mit der App-Rolle: Eine Vorlage, die noch gebraucht wird,
// lässt sich nicht löschen; geprüft wird nur ein eingereichtes Formular.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { FormSubmissionStatus } from '@prisma/client';
import type { WorkflowDbFixture } from '@/server/workflows/__tests__/workflow-db-fixture';

const m = vi.hoisted(() => ({ session: null as unknown }));
vi.mock('server-only', () => ({}));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('@/server/auth/staff', () => ({ staffAuth: async () => m.session }));
vi.mock('@/server/mail/outbox', () => ({
  enqueueClientContactsMailTx: vi.fn(),
  kickMailOutboxDelivery: vi.fn(),
}));

import { workflowDbFixture } from '@/server/workflows/__tests__/workflow-db-fixture';
import { deleteEmailTemplateAction } from '../../admin/email-templates/actions';
import { deleteRequestTemplateAction } from '../../admin/request-templates/actions';
import { deleteFormTemplateAction, reviewSubmissionAction } from '../actions';

const enabled = process.env.DB_TESTS === '1';
if (!enabled && process.env.CI === 'true') {
  throw new Error('DB_TESTS=1 fehlt: in CI wird keine DB-Suite übersprungen.');
}

(enabled ? describe : describe.skip)('Formular- und Mailvorlagen gegen PostgreSQL', () => {
  let f!: WorkflowDbFixture;

  beforeAll(async () => {
    f = await workflowDbFixture();
    m.session = f.session;
  });
  afterAll(async () => f?.close());

  const formular = async () =>
    (
      await f.owner.formTemplate.create({
        data: { tenantId: f.tenantId, name: `Formular ${randomUUID()}`, createdByStaff: f.staffId },
      })
    ).id;
  const mailvorlage = async () =>
    (
      await f.owner.emailTemplate.create({
        data: {
          tenantId: f.tenantId,
          name: `Mail ${randomUUID()}`,
          subject: 'Unterlagen',
          bodyMd: 'Bitte senden.',
        },
      })
    ).id;
  const anforderungsvorlage = async (formTemplateId: string | null = null) =>
    (
      await f.owner.requestTemplate.create({
        data: {
          tenantId: f.tenantId,
          name: `Anforderung ${randomUUID()}`,
          title: 'Belege',
          description: 'Bitte einreichen.',
          formTemplateId,
        },
      })
    ).id;
  const workflowvorlage = (config: object) =>
    f.owner.workflowTemplate.create({
      data: {
        tenantId: f.tenantId,
        name: `Ablauf ${randomUUID()}`,
        createdByStaff: f.staffId,
        // Zwei Schritte derselben Vorlage zählen als eine Verwendung.
        steps: {
          create: [1, 2].map((position) => ({
            position,
            title: 'Schritt',
            kind: 'CLIENT_EMAIL' as const,
            config,
          })),
        },
      },
    });

  describe.each([
    {
      art: 'E-Mail-Vorlage',
      key: 'emailTemplateId',
      kind: 'CLIENT_EMAIL',
      anlegen: mailvorlage,
      loeschen: deleteEmailTemplateAction,
      vorhanden: async (id: string) => f.owner.emailTemplate.count({ where: { id } }),
    },
    {
      art: 'Anforderungsvorlage',
      key: 'requestTemplateId',
      kind: 'CLIENT_REQUEST',
      anlegen: anforderungsvorlage,
      loeschen: deleteRequestTemplateAction,
      vorhanden: async (id: string) => f.owner.requestTemplate.count({ where: { id } }),
    },
    {
      art: 'Formularvorlage',
      key: 'formTemplateId',
      kind: 'CLIENT_FORM',
      anlegen: formular,
      loeschen: deleteFormTemplateAction,
      vorhanden: async (id: string) => f.owner.formTemplate.count({ where: { id } }),
    },
  ] as const)('$art löschen', ({ key, kind, anlegen, loeschen, vorhanden }) => {
    it('lehnt ab, solange Workflows sie verwenden, und nennt die Verwendung', async () => {
      const id = await anlegen();
      await workflowvorlage({ [key]: id });
      const offen = await f.schritt(kind, { [key]: id });
      expect(await loeschen({ id })).toEqual({
        ok: false,
        error:
          'Die Vorlage wird noch verwendet: 1 Workflow-Vorlage, 1 offener Workflow-Schritt. Bitte deaktivieren statt löschen.',
      });
      expect(await vorhanden(id)).toBe(1);

      // Ein pausierter Vorgang wird fortgesetzt und braucht sie weiter.
      await f.owner.workflowInstance.update({
        where: { id: offen.instanceId },
        data: { status: 'PAUSED' },
      });
      expect(await loeschen({ id })).toMatchObject({ ok: false });
    });

    it('löscht eine Vorlage, die nur erledigte Schritte verwendet haben', async () => {
      const id = await anlegen();
      await f.schritt(kind, { [key]: id }, { doneAt: new Date(), doneByStaff: f.staffId });
      await f.schritt(kind, { [key]: await anlegen() });
      expect(await loeschen({ id })).toEqual({ ok: true });
      expect(await vorhanden(id)).toBe(0);
    });
  });

  it('nennt eine Kampagne ohne Einreichungen als Hindernis', async () => {
    const id = await formular();
    await f.owner.yearEndCampaign.create({
      data: {
        tenantId: f.tenantId,
        name: 'Jahresabschluss',
        year: 2026,
        templateId: id,
        schemaSnapshot: { version: 1, fields: [] },
        dueAt: new Date('2027-03-31T21:59:00.000Z'),
        createdByStaff: f.staffId,
      },
    });
    expect(await deleteFormTemplateAction({ id })).toEqual({
      ok: false,
      error:
        'Die Vorlage wird noch verwendet: 1 Jahresabschluss-Kampagne. Bitte deaktivieren statt löschen.',
    });
  });

  it('löst ein Formular nicht still aus einer Anforderungsvorlage', async () => {
    const id = await formular();
    const anforderung = await anforderungsvorlage(id);
    expect(await deleteFormTemplateAction({ id })).toEqual({
      ok: false,
      error:
        'Die Vorlage wird noch verwendet: 1 Anforderungsvorlage. Bitte deaktivieren statt löschen.',
    });
    expect(
      await f.owner.requestTemplate.findUniqueOrThrow({ where: { id: anforderung } }),
    ).toMatchObject({ formTemplateId: id });
  });

  describe('Formular prüfen', () => {
    const einreichung = async (status: FormSubmissionStatus) =>
      (
        await f.owner.formSubmission.create({
          data: {
            tenantId: f.tenantId,
            templateId: await formular(),
            clientId: f.clientId,
            name: 'Stammdaten',
            status,
            createdByStaff: f.staffId,
            ...(status === 'REVIEWED' && {
              reviewedAt: new Date('2026-12-01T09:00:00.000Z'),
              reviewedByStaff: f.kollegeId,
              reviewNotes: 'Erste Prüfung',
            }),
          },
        })
      ).id;
    const stand = (id: string) =>
      f.owner.formSubmission.findUniqueOrThrow({
        where: { id },
        select: { status: true, reviewedByStaff: true, reviewNotes: true },
      });
    /** Stand der Seite, auf der die prüfende Person steht. */
    const gesehen = async (id: string) =>
      (await f.owner.formSubmission.findUniqueOrThrow({ where: { id } })).updatedAt.toISOString();
    const GEAENDERT = {
      ok: false,
      error:
        'Das Formular wurde zwischenzeitlich geändert oder bereits geprüft. Bitte die Seite neu laden.',
    };

    it('prüft ein eingereichtes Formular und schreibt es ins Audit-Log', async () => {
      const id = await einreichung('SUBMITTED');
      expect(
        await reviewSubmissionAction({ id, updatedAt: await gesehen(id), notes: 'Vollständig' }),
      ).toEqual({ ok: true });
      expect(await stand(id)).toEqual({
        status: 'REVIEWED',
        reviewedByStaff: f.staffId,
        reviewNotes: 'Vollständig',
      });
      expect(await f.audits(id)).toEqual([
        { action: 'form.submission.review', after: { status: 'REVIEWED', hasNotes: true } },
      ]);
    });

    // ACCESS-NOTIFICATION-RECIPIENT-001
    it('schließt den Hinweis auf das eingegangene Formular', async () => {
      const id = await einreichung('SUBMITTED');
      const { id: hinweisId } = await f.owner.notification.create({
        data: {
          tenantId: f.tenantId,
          staffId: f.staffId,
          kind: 'REQUEST_RESPONDED',
          title: 'Formular eingegangen',
          resourceType: 'form_submission',
          resourceId: id,
        },
      });
      expect(await reviewSubmissionAction({ id, updatedAt: await gesehen(id) })).toEqual({
        ok: true,
      });
      expect(
        await f.owner.notification.findUniqueOrThrow({ where: { id: hinweisId } }),
      ).toMatchObject({ clientId: f.clientId, readAt: expect.any(Date) });
    });

    it.each(['PENDING', 'DRAFT', 'REVIEWED'] as const)(
      'lässt ein Formular im Stand %s unverändert',
      async (status) => {
        const id = await einreichung(status);
        const vorher = await stand(id);
        expect(await reviewSubmissionAction({ id, updatedAt: await gesehen(id) })).toEqual(
          GEAENDERT,
        );
        expect(await stand(id)).toEqual(vorher);
        expect(await f.audits(id)).toEqual([]);
      },
    );

    it('prüft keine Antworten, die nach dem Öffnen der Seite neu eingereicht wurden', async () => {
      const id = await einreichung('SUBMITTED');
      const seite = await gesehen(id);
      // Zurückgegeben und mit anderen Antworten erneut eingereicht.
      for (const status of ['DRAFT', 'SUBMITTED'] as const) {
        await f.owner.formSubmission.update({
          where: { id },
          data: { status, answers: { wert: status }, updatedAt: new Date(Date.now() + 1000) },
        });
      }

      expect(await reviewSubmissionAction({ id, updatedAt: seite })).toEqual(GEAENDERT);
      expect(await stand(id)).toMatchObject({ status: 'SUBMITTED', reviewedByStaff: null });

      expect(await reviewSubmissionAction({ id, updatedAt: await gesehen(id) })).toEqual({
        ok: true,
      });
    });
  });
});
