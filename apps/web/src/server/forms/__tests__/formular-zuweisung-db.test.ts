// Fachkatalog: FORM-SCHEMA-SNAPSHOT-001, YEAR-END-CAMPAIGN-001
//
// Vollprüfung 2026-12-21 (M87) gegen PostgreSQL mit der App-Rolle: Vorlage speichern,
// zuweisen, den vom Trigger eingefrorenen Stand mit der Antwortprüfung lesen.
// Vorlagen von vor der Prüfung können Grenzen tragen, die jede Antwort abweisen;
// kein Einstieg darf sie noch zuweisen. Ersetzt sind Session, Ratenbegrenzung,
// n8n, Mailversand und Nachweisdienst.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { PrismaClient } from '@taxtronik/db';
import type { StaffSession } from '@/server/auth/staff';

const fx = vi.hoisted(() => ({ session: null as StaffSession | null }));
vi.mock('next/cache', () => ({ revalidatePath: () => undefined }));
vi.mock('@/server/auth/staff', () => ({
  staffAuth: async () => fx.session,
  fibuAuditorAuth: async () => null,
}));
vi.mock('@/server/rate-limit', () => ({ checkRateLimit: async () => ({ ok: true }) }));
vi.mock('@/server/n8n/emit', () => ({ emitN8nEvent: async () => undefined }));
vi.mock('@/server/mail/outbox', () => ({
  enqueueClientContactsMailTx: async () => undefined,
  kickMailOutboxDelivery: () => undefined,
}));
vi.mock('@/server/container', () => ({ evidenceService: { record: async () => undefined } }));

import {
  createSubmissionAction,
  saveFormTemplateAction,
} from '@/app/staff/(protected)/forms/actions';
import { createQuickRequestAction } from '@/app/staff/(protected)/clients/[id]/requests/actions';
import {
  createCampaignAction,
  rolloutCampaignAction,
} from '@/app/staff/(protected)/year-end/actions';
import { formRevision } from '@/server/actions/form-revision';
import { formTemplateState } from '@/server/actions/record-states';
import { executeWorkflowStep } from '@/server/workflows/execute-step';
import { freezeFormSchema, readFormSchema } from '../schema-snapshot';
import { validateFormAnswers } from '../validate-answers';

const enabled = process.env.DB_TESTS === '1';
if (!enabled && process.env.CI === 'true') {
  throw new Error('DB_TESTS=1 fehlt: in CI wird keine DB-Suite übersprungen.');
}

type Feldtyp = 'NUMBER' | 'MONEY' | 'DATE';
const formular = (werte: Record<string, string>) => {
  const daten = new FormData();
  for (const [name, wert] of Object.entries(werte)) daten.set(name, wert);
  return daten;
};

(enabled ? describe : describe.skip)('Formular zuweisen gegen PostgreSQL', () => {
  let owner!: PrismaClient;
  let app!: PrismaClient;
  let tenantId = '';
  let staffId = '';
  let clientId = '';

  /** Vorlage so, wie sie vor der Prüfung der Grenzen gespeichert wurde; ohne Feldtyp leer. */
  async function vorlage(type: Feldtyp | null, minValue: string | null, maxValue: string | null) {
    return owner.formTemplate.create({
      data: {
        tenantId,
        name: `Vorlage ${randomUUID().slice(0, 8)}`,
        active: true,
        createdByStaff: staffId,
        fields: {
          create: type
            ? [{ key: 'wert', label: 'Betrag', type, position: 0, minValue, maxValue }]
            : [],
        },
      },
      include: { fields: true },
    });
  }

  async function schritt(kind: 'CLIENT_FORM' | 'CLIENT_REQUEST', config: object) {
    const instance = await owner.workflowInstance.create({
      data: { tenantId, clientId, name: 'Vorgang', startedByStaff: staffId },
    });
    return owner.workflowItem.create({
      data: { instanceId: instance.id, position: 1, title: 'Angaben', kind, config },
    });
  }

  const zuweisungen = (templateId: string) =>
    owner.formSubmission.findMany({ where: { templateId } });

  beforeAll(async () => {
    const { createVerifiedLegalEntityGwgFixture } =
      await import('../../../../../../packages/db/src/__tests__/gwg-test-fixture');
    ({ prismaOwner: owner, prisma: app } = await import('@taxtronik/db'));
    const suffix = randomUUID();
    tenantId = (
      await owner.tenant.create({
        data: { slug: `formular-zuweisung-${suffix}`, name: 'Kanzlei Beispiel' },
      })
    ).id;
    staffId = (
      await owner.staffUser.create({
        data: {
          tenantId,
          email: `formular-zuweisung-${suffix}@example.test`,
          fullName: 'Person Verwaltung',
          passwordHash: 'x',
          roles: { create: { role: 'ADMIN' } },
        },
      })
    ).id;
    await owner.tenantSetting.create({
      data: {
        tenantId,
        key: 'modules',
        value: { yearEndCampaigns: true, forms: true, workflows: true },
      },
    });
    clientId = (
      await owner.client.create({ data: { tenantId, kind: 'JURPERS', name: 'Max Beispiel GmbH' } })
    ).id;
    await createVerifiedLegalEntityGwgFixture(owner, { tenantId, clientId, verifiedBy: staffId });
    await owner.client.update({ where: { id: clientId }, data: { allowActive: true } });
    fx.session = {
      user: { tenantId, staffId, roles: ['ADMIN'], permissions: [] },
    } as unknown as StaffSession;
  }, 60_000);

  afterAll(async () => {
    try {
      if (tenantId) await owner.tenant.delete({ where: { id: tenantId } });
    } finally {
      await Promise.all([owner?.$disconnect(), app?.$disconnect()]);
    }
  });

  it.each<[Feldtyp, string | null, string | null, unknown, unknown]>([
    ['NUMBER', null, '1.000', 500, 1000.5],
    ['MONEY', null, '1,5', 1.5, 1.51],
    ['MONEY', '100 €', null, 100, 99.99],
    ['DATE', '01.01.2024', null, '2024-01-01', '2023-12-31'],
  ])(
    '%s %s bis %s: gespeichert, zugewiesen und ausfüllbar',
    async (type, minValue, maxValue, zulaessig, unzulaessig) => {
      const template = await vorlage(type, null, null);
      await expect(
        saveFormTemplateAction({
          templateId: template.id,
          expectedRevision: formRevision(
            formTemplateState(
              await owner.formTemplate.findUniqueOrThrow({
                where: { id: template.id },
                include: { fields: { orderBy: { position: 'asc' } } },
              }),
            ),
          ),
          description: null,
          introMd: null,
          fields: [
            {
              key: 'wert',
              label: 'Betrag',
              type,
              required: true,
              helpText: null,
              defaultValue: null,
              minValue,
              maxValue,
              options: null,
            },
          ],
        }),
      ).resolves.toMatchObject({ ok: true });
      await expect(createSubmissionAction({ templateId: template.id, clientId })).resolves.toEqual(
        expect.objectContaining({ ok: true }),
      );
      const [zugewiesen] = await zuweisungen(template.id);
      const { fields } = readFormSchema(zugewiesen!.schemaSnapshot, template);
      expect(fields).toMatchObject([{ key: 'wert', type }]);
      const pruefe = (wert: unknown) => () =>
        validateFormAnswers(fields, { wert }, { requireRequired: true });
      expect(pruefe(zulaessig)).not.toThrow();
      expect(pruefe(unzulaessig)).toThrow('Ungültiger Wert');
    },
  );

  it.each<[Feldtyp, string | null, string | null, RegExp]>([
    ['MONEY', null, 'viel', /Bei „Betrag“ das Maximum ist nicht lesbar/],
    ['NUMBER', '100', '10', /Bei „Betrag“ das Minimum liegt über dem Maximum/],
    ['DATE', '30.02.2024', null, /Bei „Betrag“ das Minimum ist nicht lesbar/],
  ])('Altvorlage %s %s bis %s: kein Einstieg weist sie zu', async (type, min, max, meldung) => {
    const template = await vorlage(type, min, max);
    const abgewiesen = { ok: false, error: expect.stringMatching(meldung) };

    await expect(createSubmissionAction({ templateId: template.id, clientId })).resolves.toEqual(
      abgewiesen,
    );
    await expect(
      createQuickRequestAction(
        null,
        formular({
          requestId: randomUUID(),
          clientId,
          title: 'Angaben',
          description: 'Bitte ausfüllen.',
          priority: 'NORMAL',
          formTemplateId: template.id,
        }),
      ),
    ).resolves.toEqual(abgewiesen);

    const requestTemplate = await owner.requestTemplate.create({
      data: {
        tenantId,
        name: `Anforderung ${randomUUID().slice(0, 8)}`,
        title: 'Angaben',
        description: 'Bitte ausfüllen.',
        formTemplateId: template.id,
        createdByStaff: staffId,
      },
    });
    for (const item of [
      await schritt('CLIENT_FORM', { formTemplateId: template.id }),
      await schritt('CLIENT_REQUEST', { requestTemplateId: requestTemplate.id }),
    ]) {
      await expect(executeWorkflowStep({ tenantId, staffId, itemId: item.id })).resolves.toEqual(
        abgewiesen,
      );
      // Der Schritt bleibt offen und lässt sich nach der Korrektur anstoßen.
      const { startedAt } = await owner.workflowItem.findUniqueOrThrow({ where: { id: item.id } });
      expect(startedAt).toBeNull();
    }

    await expect(
      createCampaignAction(
        formular({
          name: 'Jahreswechsel',
          year: '2026',
          templateId: template.id,
          due: '2026-12-31',
        }),
      ),
    ).resolves.toEqual(abgewiesen);
    // Eine früher angelegte Kampagne trägt den Stand schon in sich.
    const campaign = await owner.yearEndCampaign.create({
      data: {
        tenantId,
        name: `Jahreswechsel ${randomUUID().slice(0, 8)}`,
        year: 2026,
        templateId: template.id,
        schemaSnapshot: freezeFormSchema(template) as object,
        dueAt: new Date('2026-12-31T22:59:00Z'),
        createdByStaff: staffId,
      },
    });
    await expect(
      rolloutCampaignAction(formular({ campaignId: campaign.id, clientId })),
    ).resolves.toEqual({ ok: false, error: expect.stringMatching(/Kampagne neu anlegen/) });

    await expect(zuweisungen(template.id)).resolves.toEqual([]);
  });

  it('Vorlage ohne Felder: kein Einstieg weist sie zu', async () => {
    const template = await vorlage(null, null, null);
    const anforderung = await owner.requestTemplate.create({
      data: {
        tenantId,
        name: `Anforderung ${randomUUID().slice(0, 8)}`,
        title: 'Angaben',
        description: 'Bitte ausfüllen.',
        formTemplateId: template.id,
        createdByStaff: staffId,
      },
    });
    const schritte = [
      await schritt('CLIENT_FORM', { formTemplateId: template.id }),
      await schritt('CLIENT_REQUEST', { requestTemplateId: anforderung.id }),
    ];
    const anlegen = {
      clientId,
      title: 'Angaben',
      description: 'Bitte ausfüllen.',
      priority: 'NORMAL',
      formTemplateId: template.id,
    };
    const ergebnisse = [
      await createSubmissionAction({ templateId: template.id, clientId }),
      await createQuickRequestAction(null, formular({ requestId: randomUUID(), ...anlegen })),
      await executeWorkflowStep({ tenantId, staffId, itemId: schritte[0]!.id }),
      await executeWorkflowStep({ tenantId, staffId, itemId: schritte[1]!.id }),
    ];

    expect(ergebnisse).toEqual(
      ergebnisse.map(() => ({ ok: false, error: expect.stringMatching(/hat keine Felder/) })),
    );
    expect(
      await createCampaignAction(
        formular({ name: 'Leer', year: '2026', templateId: template.id, due: '2026-12-31' }),
      ),
    ).toEqual({ ok: false, error: 'Aktive Vorlage mit Feldern erforderlich.' });
    await expect(zuweisungen(template.id)).resolves.toEqual([]);
  });

  it('weist eine Altvorlage mit lesbaren Grenzen über jeden Weg weiter zu', async () => {
    const template = await vorlage('MONEY', '100 €', '1.000');
    const formularschritt = await schritt('CLIENT_FORM', { formTemplateId: template.id });
    const ergebnisse = [
      await createSubmissionAction({ templateId: template.id, clientId }),
      await createQuickRequestAction(
        null,
        formular({
          requestId: randomUUID(),
          clientId,
          title: 'Angaben',
          description: 'Bitte ausfüllen.',
          priority: 'NORMAL',
          formTemplateId: template.id,
        }),
      ),
      await executeWorkflowStep({ tenantId, staffId, itemId: formularschritt.id }),
      await createCampaignAction(
        formular({ name: 'Lesbar', year: '2026', templateId: template.id, due: '2026-12-31' }),
      ),
    ];
    const campaign = await owner.yearEndCampaign.findFirstOrThrow({
      where: { tenantId, name: 'Lesbar' },
    });
    ergebnisse.push(await rolloutCampaignAction(formular({ campaignId: campaign.id, clientId })));

    expect(ergebnisse.map(({ ok, error }) => error ?? ok)).toEqual([true, true, true, true, true]);
    const zugewiesen = await zuweisungen(template.id);
    expect(zugewiesen).toHaveLength(4);
    for (const { schemaSnapshot } of zugewiesen) {
      const { fields } = readFormSchema(schemaSnapshot, template);
      expect(() =>
        validateFormAnswers(fields, { wert: 500 }, { requireRequired: true }),
      ).not.toThrow();
    }
  });
});
