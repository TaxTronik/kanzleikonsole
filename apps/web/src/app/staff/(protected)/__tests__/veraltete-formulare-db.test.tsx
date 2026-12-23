// @vitest-environment jsdom
// Fachkatalog: TAX-DEADLINE-AUTOREQUEST-001, BWA-PROJECTION-001, KNOWLEDGE-CONTEXT-001
//
// Bearbeitungsformulare der Kanzlei, die einen Datensatz mehrerer Personen ganz
// ersetzen: echte Seiten, echte Eingaben, echte Actions gegen PostgreSQL als Rolle
// taxtronik_app. Ändert eine andere Person den Datensatz, während die Seite offen
// ist, wird das Speichern abgewiesen und ihre Änderung bleibt stehen; nach dem
// Neuladen gelten beide. Ersetzt sind Sitzung, next/cache, Router, Logger,
// Sitzungswiderruf und die Warteschlange des Workers.
import { randomUUID } from 'node:crypto';
import type { ReactElement } from 'react';
import { act, cleanup, fireEvent, render, waitFor, within } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { WorkflowDbFixture } from '@/server/workflows/__tests__/workflow-db-fixture';

const m = vi.hoisted(() => {
  // jsdom bringt ein eigenes Uint8Array mit; Prisma prüft Bytes gegen das von Node.
  globalThis.Uint8Array = Object.getPrototypeOf(Buffer) as Uint8ArrayConstructor;
  return { session: null as unknown, portal: null as unknown };
});

vi.mock('server-only', () => ({}));
vi.mock('@/server/logger', () => ({
  log: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));
vi.mock('@/server/auth/staff', () => ({ staffAuth: async () => m.session }));
vi.mock('@/server/auth/portal', () => ({ portalAuth: async () => m.portal }));
vi.mock('@/server/auth/staff-page', () => ({ requireStaffPage: async () => m.session }));
vi.mock('@/server/auth/revocation', () => ({ revokeAllSessions: vi.fn() }));
vi.mock('@/server/jobs/tax-deadline-materialize-queue', () => ({
  enqueueTaxDeadlineMaterialize: vi.fn(async () => undefined),
}));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() }));
vi.mock('next/navigation', async (original) => ({
  ...(await original<typeof import('next/navigation')>()),
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }),
}));

import { lockTaxScheduleTx } from '@taxtronik/tax';
import { lockStaffAccountRecovery } from '@/server/auth/staff-account-recovery-lock';
import { workflowDbFixture } from '@/server/workflows/__tests__/workflow-db-fixture';
import CustomFieldsAdminPage from '../admin/custom-fields/page';
import DocumentTypesPage from '../admin/document-types/page';
import EmailTemplatesPage from '../admin/email-templates/page';
import InvoiceCategoriesPage from '../admin/invoice-categories/page';
import RequestTemplatesPage from '../admin/request-templates/page';
import SkillsAdminPage from '../admin/skills/page';
import UsersAdminPage from '../admin/users/page';
import StaffPlanDetailPage from '../clients/[id]/bwa/plans/[planId]/page';
import ClientTaxSchedulePage from '../clients/[id]/tax-schedule/page';
import ClientWorkflowsPage from '../clients/[id]/workflows/page';
import FormEditorPage from '../forms/[id]/page';
import ContextPage from '../knowledge/context/page';
import ReminderDetailPage from '../reminders/[id]/page';
import TemplateEditorPage from '../workflows/templates/[id]/page';

const enabled = process.env['DB_TESTS'] === '1';
if (!enabled && process.env['CI'] === 'true') {
  throw new Error('DB_TESTS=1 fehlt: in CI wird keine DB-Suite übersprungen.');
}

type Ansicht = ReturnType<typeof within>;
type Transaktion = Parameters<Parameters<WorkflowDbFixture['owner']['$transaction']>[0]>[0];

interface Formular {
  name: string;
  /** Legt den Datensatz im Grundstand an und gibt seine Kennung zurück. */
  anlegen: () => Promise<string>;
  seite: (id: string) => Promise<ReactElement>;
  /** Formular öffnen; `eigen` trägt danach die eigene Änderung ein. */
  oeffnen?: (ui: Ansicht, id: string) => void;
  eigen: (ui: Ansicht) => void;
  /** Sperre, mit der auch die Aktion der anderen Person den Datensatz hält. */
  sperre: (tx: Transaktion, id: string) => Promise<unknown>;
  /** Eine andere Person ändert ein anderes Feld desselben Datensatzes. */
  fremd: (id: string, tx: Transaktion) => Promise<unknown>;
  stand: (id: string) => Promise<unknown>;
  nurFremd: unknown;
  beide: unknown;
  /** Bleibt das Formular offen: zweite eigene Änderung und der Stand danach. */
  nochmal?: { eigen: (ui: Ansicht) => void; stand: unknown };
}

const setze = (ui: Ansicht, feld: string | RegExp, value: string, selector = '*') =>
  fireEvent.change(ui.getByLabelText(feld, { selector }), { target: { value } });
const klick = (ui: Ansicht, name: string | RegExp) =>
  fireEvent.click(ui.getByRole('button', { name }));
const zeile = (tabelle: string) => (tx: Transaktion, id: string) =>
  tx.$queryRawUnsafe(`SELECT id FROM ${tabelle} WHERE id = $1::uuid FOR NO KEY UPDATE`, id);
const params = <T,>(werte: T) => ({ params: Promise.resolve(werte) });

(enabled ? describe : describe.skip)('Veraltete Bearbeitungsformulare (PostgreSQL)', () => {
  let f!: WorkflowDbFixture;
  /** Rollen und Rechte ändern beide Aktionen unter der Kontosperre des Tenants. */
  const kontosperre = async (tx: Transaktion, id: string) => {
    await tx.$queryRaw`
      SELECT set_config('app.current_tenant_id', ${f.tenantId}, true),
             set_config('app.current_actor_type', 'SYSTEM', true)`;
    await lockStaffAccountRecovery(tx, id);
  };
  const kurz = () => randomUUID().slice(0, 8);
  const eindeutig = (name: string) => `${name} ${kurz()}`;

  beforeAll(async () => {
    f = await workflowDbFixture();
    m.session = f.session;
    await f.owner.tenantSetting.update({
      where: { tenantId_key: { tenantId: f.tenantId, key: 'modules' } },
      data: {
        value: {
          bwa: true,
          forms: true,
          invoiceMode: 'EXTERNAL',
          invoices: true,
          knowledge: true,
          knowledgeContext: true,
          reminders: true,
          taxNotices: true,
          workflows: true,
        },
      },
    });
    await f.owner.staffUser.create({
      data: {
        tenantId: f.tenantId,
        email: `${randomUUID()}@example.test`,
        fullName: 'Erika Muster',
        passwordHash: 'x',
        roles: { create: { role: 'EMPLOYEE' } },
      },
    });
  });
  afterEach(cleanup);
  afterAll(async () => f?.close());

  /** Zeile der Person „Max Beispiel“ in der Benutzerverwaltung. */
  const person = (ui: Ansicht) => within(ui.getByText('Max Beispiel').closest('tr') as HTMLElement);
  const erika = () =>
    f.owner.staffUser.findFirstOrThrow({
      where: { tenantId: f.tenantId, fullName: 'Erika Muster' },
      select: { id: true },
    });
  const artikel = async (title: string) =>
    (
      await f.owner.kbArticle.create({
        data: {
          tenantId: f.tenantId,
          title,
          slug: `leitfaden-${randomUUID()}`,
          body: 'Text',
          authorId: f.staffId,
          published: true,
        },
      })
    ).id;
  const kollege = async (id: string) =>
    f.owner.staffUser.findUniqueOrThrow({
      where: { id },
      select: {
        datevAdvisorNumber: true,
        isProfessional: true,
        roles: { select: { role: true }, orderBy: { role: 'asc' } },
        permissions: { select: { permission: true }, orderBy: { permission: 'asc' } },
        skillAssignments: { select: { skill: { select: { label: true } } } },
      },
    });

  const formulare: Formular[] = [
    {
      name: 'E-Mail-Vorlage',
      sperre: zeile('email_template'),
      anlegen: async () =>
        (
          await f.owner.emailTemplate.create({
            data: {
              tenantId: f.tenantId,
              name: eindeutig('Belege'),
              subject: 'Alter Betreff',
              bodyMd: 'Alter Text',
            },
          })
        ).id,
      seite: EmailTemplatesPage,
      oeffnen: (ui) => klick(ui, /^E-Mail-Vorlage „Belege .*bearbeiten$/),
      eigen: (ui) => setze(ui, 'Betreff', 'Eigener Betreff'),
      fremd: (id, tx) =>
        tx.emailTemplate.update({ where: { id }, data: { bodyMd: 'Fremder Text' } }),
      stand: (id) =>
        f.owner.emailTemplate.findUnique({
          where: { id },
          select: { subject: true, bodyMd: true },
        }),
      nurFremd: { subject: 'Alter Betreff', bodyMd: 'Fremder Text' },
      beide: { subject: 'Eigener Betreff', bodyMd: 'Fremder Text' },
    },
    {
      name: 'Anforderungsvorlage',
      sperre: zeile('request_template'),
      anlegen: async () =>
        (
          await f.owner.requestTemplate.create({
            data: {
              tenantId: f.tenantId,
              name: eindeutig('Lohn'),
              title: 'Alter Titel',
              description: 'Alte Beschreibung',
              createdByStaff: f.staffId,
            },
          })
        ).id,
      seite: RequestTemplatesPage,
      oeffnen: (ui) => klick(ui, 'Bearbeiten'),
      eigen: (ui) => setze(ui, /^Titel/, 'Eigener Titel'),
      fremd: (id, tx) => tx.requestTemplate.update({ where: { id }, data: { dueAfterDays: 21 } }),
      stand: (id) =>
        f.owner.requestTemplate.findUnique({
          where: { id },
          select: { title: true, dueAfterDays: true },
        }),
      nurFremd: { title: 'Alter Titel', dueAfterDays: 21 },
      beide: { title: 'Eigener Titel', dueAfterDays: 21 },
    },
    {
      name: 'Rechnungstyp',
      sperre: zeile('invoice_category'),
      anlegen: async () =>
        (
          await f.owner.invoiceCategory.create({
            data: { tenantId: f.tenantId, name: 'Honorar', slug: `honorar-${kurz()}` },
          })
        ).id,
      seite: InvoiceCategoriesPage,
      oeffnen: (ui) => klick(ui, 'Rechnungstyp „Honorar“ bearbeiten'),
      eigen: (ui) => setze(ui, 'Anzeige-Name', 'Honorar neu'),
      fremd: (id, tx) => tx.invoiceCategory.update({ where: { id }, data: { active: false } }),
      stand: (id) =>
        f.owner.invoiceCategory.findUnique({
          where: { id },
          select: { name: true, active: true },
        }),
      nurFremd: { name: 'Honorar', active: false },
      beide: { name: 'Honorar neu', active: false },
    },
    {
      name: 'Eigenes Mandantenfeld',
      sperre: zeile('client_custom_field_def'),
      anlegen: async () =>
        (
          await f.owner.clientCustomFieldDef.create({
            data: { tenantId: f.tenantId, key: `feld_${kurz()}`, label: 'Branche', type: 'TEXT' },
          })
        ).id,
      seite: CustomFieldsAdminPage,
      oeffnen: (ui) => klick(ui, 'Bearbeiten'),
      eigen: (ui) => setze(ui, /^Bezeichnung/, 'Wirtschaftszweig'),
      fremd: (id, tx) =>
        tx.clientCustomFieldDef.update({ where: { id }, data: { helpText: 'Hinweis' } }),
      stand: (id) =>
        f.owner.clientCustomFieldDef.findUnique({
          where: { id },
          select: { label: true, helpText: true },
        }),
      nurFremd: { label: 'Branche', helpText: 'Hinweis' },
      beide: { label: 'Wirtschaftszweig', helpText: 'Hinweis' },
    },
    {
      name: 'Datei-Typ',
      sperre: zeile('document_type'),
      anlegen: async () =>
        (
          await f.owner.documentType.create({
            data: { tenantId: f.tenantId, name: 'Arbeitspapiere', tier: 'NONE' },
          })
        ).id,
      seite: DocumentTypesPage,
      oeffnen: (ui) => klick(ui, 'Datei-Typ „Arbeitspapiere“ umbenennen'),
      eigen: (ui) => setze(ui, 'Name', 'Unterlagen'),
      fremd: (id, tx) => tx.documentType.update({ where: { id }, data: { active: false } }),
      stand: (id) =>
        f.owner.documentType.findUnique({ where: { id }, select: { name: true, active: true } }),
      nurFremd: { name: 'Arbeitspapiere', active: false },
      beide: { name: 'Unterlagen', active: false },
    },
    {
      name: 'Tätigkeitsbereich',
      sperre: zeile('staff_skill'),
      anlegen: async () =>
        (
          await f.owner.staffSkill.create({
            data: { tenantId: f.tenantId, slug: `BERATUNG_${Date.now()}`, label: 'Beratung' },
          })
        ).id,
      seite: SkillsAdminPage,
      oeffnen: (ui) => klick(ui, 'Bearbeiten'),
      eigen: (ui) => setze(ui, 'Anzeige-Name', 'Beratung neu', '[id^="skill-row"]'),
      fremd: (id, tx) => tx.staffSkill.update({ where: { id }, data: { color: 'blue' } }),
      stand: (id) =>
        f.owner.staffSkill.findUnique({ where: { id }, select: { label: true, color: true } }),
      nurFremd: { label: 'Beratung', color: 'blue' },
      beide: { label: 'Beratung neu', color: 'blue' },
    },
    {
      name: 'Rollen einer Person',
      sperre: kontosperre,
      anlegen: async () => {
        await f.owner.staffRole.create({ data: { staffUserId: f.kollegeId, role: 'PARTNER' } });
        return f.kollegeId;
      },
      seite: UsersAdminPage,
      // Die Mitarbeiter-Rolle umschalten; entzogen wurde inzwischen die Partner-Rolle.
      eigen: (ui) => {
        klick(person(ui), 'EMPLOYEE');
        if (person(ui).queryAllByRole('button', { name: 'PARTNER' })[0]!.className.includes('gray'))
          klick(person(ui), 'PARTNER');
      },
      fremd: (staffUserId, tx) =>
        tx.staffRole.deleteMany({ where: { staffUserId, role: 'PARTNER' } }),
      stand: async (id) => (await kollege(id)).roles.map((r) => r.role),
      nurFremd: ['EMPLOYEE'],
      beide: ['PARTNER'],
      nochmal: {
        eigen: (ui) => klick(person(ui), 'EMPLOYEE'),
        stand: ['EMPLOYEE', 'PARTNER'],
      },
    },
    {
      name: 'Einzelrechte einer Person',
      sperre: kontosperre,
      anlegen: async () => {
        await f.owner.staffRole.deleteMany({ where: { staffUserId: f.kollegeId } });
        await f.owner.staffRole.create({ data: { staffUserId: f.kollegeId, role: 'EMPLOYEE' } });
        await f.owner.staffPermission.create({
          data: {
            staffUserId: f.kollegeId,
            permission: 'PORTAL_INBOX_MANAGE',
            grantedBy: f.staffId,
          },
        });
        return f.kollegeId;
      },
      seite: UsersAdminPage,
      eigen: (ui) => fireEvent.click(person(ui).getByTitle(/^Rechnungen versenden/)),
      fremd: (staffUserId, tx) => tx.staffPermission.deleteMany({ where: { staffUserId } }),
      stand: async (id) => (await kollege(id)).permissions.length,
      nurFremd: 0,
      beide: 1,
      nochmal: {
        eigen: (ui) => fireEvent.click(person(ui).getByTitle(/^Rechnungen versenden/)),
        stand: 0,
      },
    },
    {
      name: 'Berufliches Profil',
      sperre: zeile('staff_user'),
      anlegen: async () => f.kollegeId,
      seite: UsersAdminPage,
      oeffnen: (ui) => klick(person(ui), 'Bearbeiten'),
      eigen: (ui) => setze(ui, 'DATEV-Beraternummer (intern)', '4711'),
      fremd: (id, tx) => tx.staffUser.update({ where: { id }, data: { isProfessional: true } }),
      stand: async (id) => {
        const { isProfessional, datevAdvisorNumber } = await kollege(id);
        return { isProfessional, datevAdvisorNumber };
      },
      nurFremd: { isProfessional: true, datevAdvisorNumber: null },
      beide: { isProfessional: true, datevAdvisorNumber: '4711' },
    },
    {
      name: 'Tätigkeiten einer Person',
      sperre: zeile('staff_user'),
      anlegen: async () => {
        for (const label of ['Lohn', 'Steuern']) {
          await f.owner.staffSkill.create({
            data: { tenantId: f.tenantId, slug: `${label.toUpperCase()}_${Date.now()}`, label },
          });
        }
        return f.kollegeId;
      },
      seite: UsersAdminPage,
      oeffnen: (ui) => klick(person(ui), 'Tätigkeiten zuordnen'),
      eigen: () => fireEvent.click(dialog().getByLabelText('Lohn')),
      fremd: async (staffId, tx) => {
        const { id: skillId } = await tx.staffSkill.findFirstOrThrow({
          where: { tenantId: f.tenantId, label: 'Steuern' },
        });
        return tx.staffSkillAssignment.create({ data: { staffId, skillId } });
      },
      stand: async (id) => (await kollege(id)).skillAssignments.map((a) => a.skill.label).sort(),
      nurFremd: ['Steuern'],
      beide: ['Lohn', 'Steuern'],
    },
    {
      name: 'Workflow-Vorlage',
      sperre: zeile('workflow_template'),
      anlegen: async () =>
        (
          await f.owner.workflowTemplate.create({
            data: {
              tenantId: f.tenantId,
              name: eindeutig('Abschluss'),
              createdByStaff: f.staffId,
              steps: { create: [{ position: 0, title: 'Belege prüfen' }] },
            },
          })
        ).id,
      seite: (id) => TemplateEditorPage(params({ id })),
      eigen: (ui) => setze(ui, 'Beschreibung', 'Eigene Beschreibung'),
      fremd: (templateId, tx) =>
        tx.workflowStep.create({
          data: { templateId, position: 1, title: 'Abschluss versenden' },
        }),
      stand: (id) =>
        f.owner.workflowTemplate.findUnique({
          where: { id },
          select: {
            description: true,
            steps: { select: { title: true }, orderBy: { position: 'asc' } },
          },
        }),
      nurFremd: {
        description: null,
        steps: [{ title: 'Belege prüfen' }, { title: 'Abschluss versenden' }],
      },
      beide: {
        description: 'Eigene Beschreibung',
        steps: [{ title: 'Belege prüfen' }, { title: 'Abschluss versenden' }],
      },
      nochmal: {
        eigen: (ui) => setze(ui, 'Beschreibung', 'Zweite Fassung'),
        stand: {
          description: 'Zweite Fassung',
          steps: [{ title: 'Belege prüfen' }, { title: 'Abschluss versenden' }],
        },
      },
    },
    {
      name: 'Leitfäden eines Vorlagenschritts im Vorlagen-Editor',
      sperre: zeile('workflow_template'),
      anlegen: async () =>
        (
          await f.owner.workflowTemplate.create({
            data: {
              tenantId: f.tenantId,
              name: eindeutig('Leitfaden'),
              createdByStaff: f.staffId,
              steps: { create: [{ position: 0, title: 'Belege prüfen' }] },
            },
          })
        ).id,
      seite: (id) => TemplateEditorPage(params({ id })),
      eigen: (ui) => setze(ui, 'Beschreibung', 'Eigene Beschreibung'),
      fremd: async (templateId, tx) =>
        tx.workflowStep.updateMany({
          where: { templateId },
          data: { wikiArticleIds: [await artikel('Leitfaden Belege')] },
        }),
      stand: async (id) => {
        const { description, steps } = await f.owner.workflowTemplate.findUniqueOrThrow({
          where: { id },
          include: { steps: true },
        });
        return { description, leitfaeden: steps[0]!.wikiArticleIds.length };
      },
      nurFremd: { description: null, leitfaeden: 1 },
      beide: { description: 'Eigene Beschreibung', leitfaeden: 1 },
      nochmal: {
        eigen: (ui) => setze(ui, 'Beschreibung', 'Zweite Fassung'),
        stand: { description: 'Zweite Fassung', leitfaeden: 1 },
      },
    },
    {
      name: 'Leitfäden einer Anforderungsvorlage',
      sperre: zeile('request_template'),
      anlegen: async () => {
        await artikel('Leitfaden Eigen');
        return (
          await f.owner.requestTemplate.create({
            data: {
              tenantId: f.tenantId,
              name: `Kontext ${kurz()}`,
              title: 'Belege',
              description: 'Bitte Belege hochladen.',
              createdByStaff: f.staffId,
            },
          })
        ).id;
      },
      seite: ContextPage,
      oeffnen: (ui, id) => setze(ui, /^Vorlagenschritt/, `TEMPLATE:${id}`),
      eigen: (ui) => fireEvent.click(ui.getByLabelText('Leitfaden Eigen')),
      fremd: async (id, tx) =>
        tx.requestTemplate.update({
          where: { id },
          data: { wikiArticleIds: [await artikel('Leitfaden Fremd')] },
        }),
      stand: async (id) =>
        (await f.owner.requestTemplate.findUniqueOrThrow({ where: { id } })).wikiArticleIds.length,
      nurFremd: 1,
      beide: 2,
      nochmal: { eigen: (ui) => fireEvent.click(ui.getByLabelText('Leitfaden Eigen')), stand: 1 },
    },
    {
      name: 'Formularvorlage',
      sperre: zeile('form_template'),
      anlegen: async () =>
        (
          await f.owner.formTemplate.create({
            data: {
              tenantId: f.tenantId,
              name: eindeutig('Checkliste'),
              createdByStaff: f.staffId,
              fields: { create: [{ position: 0, key: 'umsatz', label: 'Umsatz', type: 'MONEY' }] },
            },
          })
        ).id,
      seite: (id) => FormEditorPage(params({ id })),
      eigen: (ui) => setze(ui, 'Beschreibung (intern)', 'Eigene Beschreibung'),
      fremd: (templateId, tx) =>
        tx.formField.create({
          data: { templateId, position: 1, key: 'gewinn', label: 'Gewinn', type: 'MONEY' },
        }),
      stand: (id) =>
        f.owner.formTemplate.findUnique({
          where: { id },
          select: {
            description: true,
            fields: { select: { key: true }, orderBy: { position: 'asc' } },
          },
        }),
      nurFremd: { description: null, fields: [{ key: 'umsatz' }, { key: 'gewinn' }] },
      beide: {
        description: 'Eigene Beschreibung',
        fields: [{ key: 'umsatz' }, { key: 'gewinn' }],
      },
      nochmal: {
        eigen: (ui) => setze(ui, 'Beschreibung (intern)', 'Zweite Fassung'),
        stand: {
          description: 'Zweite Fassung',
          fields: [{ key: 'umsatz' }, { key: 'gewinn' }],
        },
      },
    },
    {
      name: 'Steuertermine eines Mandanten',
      sperre: (tx) => lockTaxScheduleTx(tx, f.tenantId),
      anlegen: async () => {
        await f.owner.taxScheduleConfig.create({
          data: {
            tenantId: f.tenantId,
            clientId: f.clientId,
            kind: 'USTA_MONATLICH',
            createdByStaff: f.staffId,
          },
        });
        return f.clientId;
      },
      seite: (id) => ClientTaxSchedulePage(params({ id })),
      eigen: () => fireEvent.click(document.querySelector('input[name="active.EST_ERKLAERUNG"]')!),
      fremd: (clientId, tx) =>
        tx.taxScheduleConfig.updateMany({
          where: { clientId },
          data: { hasDauerfrist: true },
        }),
      stand: (clientId) =>
        f.owner.taxScheduleConfig.findMany({
          where: { clientId },
          select: { kind: true, active: true, hasDauerfrist: true },
          orderBy: { createdAt: 'asc' },
        }),
      nurFremd: [{ kind: 'USTA_MONATLICH', active: true, hasDauerfrist: true }],
      beide: [
        { kind: 'USTA_MONATLICH', active: true, hasDauerfrist: true },
        { kind: 'EST_ERKLAERUNG', active: true, hasDauerfrist: false },
      ],
      nochmal: {
        eigen: () =>
          fireEvent.click(document.querySelector('input[name="active.EST_ERKLAERUNG"]')!),
        stand: [
          { kind: 'USTA_MONATLICH', active: true, hasDauerfrist: true },
          { kind: 'EST_ERKLAERUNG', active: false, hasDauerfrist: false },
        ],
      },
    },
    {
      name: 'BWA-Planung',
      sperre: zeile('bwa_plan'),
      anlegen: async () =>
        (
          await f.owner.bwaPlan.create({
            data: {
              tenantId: f.tenantId,
              clientId: f.clientId,
              name: 'Plan 2027',
              year: 2027,
              status: 'DRAFT',
              createdBy: f.staffId,
              createdByType: 'STAFF',
              lines: { create: [{ axis: 'REVENUE', amount: 1000 }] },
            },
          })
        ).id,
      seite: (planId) => StaffPlanDetailPage(params({ id: f.clientId, planId })),
      eigen: (ui) => setze(ui, 'Name', 'Plan 2027 neu'),
      fremd: (planId, tx) =>
        tx.bwaPlanLine.updateMany({ where: { planId }, data: { amount: 2000.5 } }),
      stand: async (id) => {
        const { name, lines } = await f.owner.bwaPlan.findUniqueOrThrow({
          where: { id },
          include: { lines: { where: { axis: 'REVENUE' } } },
        });
        return { name, umsatz: Number(lines[0]!.amount) };
      },
      nurFremd: { name: 'Plan 2027', umsatz: 2000.5 },
      beide: { name: 'Plan 2027 neu', umsatz: 2000.5 },
      nochmal: {
        eigen: (ui) => setze(ui, 'Name', 'Plan 2027 final'),
        stand: { name: 'Plan 2027 final', umsatz: 2000.5 },
      },
    },
    {
      name: 'Zuständige einer Wiedervorlage',
      sperre: zeile('client_reminder'),
      anlegen: async () =>
        (
          await f.owner.clientReminder.create({
            data: {
              tenantId: f.tenantId,
              clientId: f.clientId,
              subject: 'Rückfrage',
              dueDate: new Date('2027-03-01T00:00:00.000Z'),
              createdByStaff: f.staffId,
              assignees: { create: { staffId: f.staffId } },
            },
          })
        ).id,
      seite: (id) => ReminderDetailPage({ ...params({ id }), searchParams: Promise.resolve({}) }),
      oeffnen: (ui) => klick(ui, 'Zuständige ändern'),
      eigen: (ui) => fireEvent.click(ui.getByLabelText('Max Beispiel')),
      fremd: async (reminderId, tx) =>
        tx.clientReminderAssignee.create({
          data: { reminderId, staffId: (await erika()).id },
        }),
      stand: (reminderId) => f.owner.clientReminderAssignee.count({ where: { reminderId } }),
      nurFremd: 2,
      beide: 3,
    },
    {
      name: 'Team eines Workflows',
      sperre: zeile('workflow_instance'),
      anlegen: async () =>
        (
          await f.owner.workflowInstance.create({
            data: {
              tenantId: f.tenantId,
              clientId: f.clientId,
              name: 'Vorgang',
              startedByStaff: f.staffId,
              items: { create: { position: 1, title: 'Schritt' } },
              members: { create: { staffId: f.staffId, addedBy: f.staffId } },
            },
          })
        ).id,
      seite: () =>
        ClientWorkflowsPage({ ...params({ id: f.clientId }), searchParams: Promise.resolve({}) }),
      oeffnen: (ui) => klick(ui, 'Team'),
      eigen: () => fireEvent.click(dialog().getByLabelText('Max Beispiel')),
      fremd: async (instanceId, tx) =>
        tx.workflowInstanceMember.create({
          data: { instanceId, staffId: (await erika()).id, addedBy: f.staffId },
        }),
      stand: (instanceId) => f.owner.workflowInstanceMember.count({ where: { instanceId } }),
      nurFremd: 2,
      beide: 3,
    },
  ];

  const dialog = () => within(document.querySelector<HTMLElement>('[role="dialog"]')!);

  const speicherKnoepfe = ({ gesperrt = false } = {}) =>
    [...document.querySelectorAll('button')].filter((b) =>
      (gesperrt ? /^(Speichert…|…)$/ : /(^Übernehmen|^Speichern| speichern)$/).test(
        b.textContent ?? '',
      ),
    );

  async function speichern() {
    const knopf = speicherKnoepfe();
    expect(knopf).toHaveLength(1);
    await act(async () => {
      fireEvent.click(knopf[0]!);
    });
  }

  /** Wartet, bis das eigene Speichern auf die Sperre der anderen Person trifft. */
  const wartet = () =>
    waitFor(
      async () => {
        const [{ n }] = await f.owner.$queryRaw<[{ n: bigint }]>`
        SELECT count(*) AS n FROM pg_stat_activity
         WHERE datname = current_database() AND cardinality(pg_blocking_pids(pid)) > 0`;
        expect(n).toBe(1n);
      },
      { timeout: 5000 },
    );

  it.each(formulare)(
    '$name',
    async ({ anlegen, seite, oeffnen, eigen, sperre, fremd, stand, nochmal, ...soll }) => {
      const id = await anlegen();
      const offen = render(await seite(id));
      oeffnen?.(within(offen.container), id);
      eigen(within(offen.container));
      // Die andere Person ist zuerst dran und schreibt erst fest, wenn das eigene
      // Speichern schon läuft: Es muss ihren Stand sehen, nicht den davor.
      await f.owner.$transaction(async (tx) => {
        await sperre(tx, id);
        await fremd(id, tx);
        await speichern();
        await wartet();
      });
      await waitFor(() =>
        expect(document.body.textContent).toMatch(
          /(inzwischen|parallel) geändert.*(neu|Neu) laden/,
        ),
      );
      expect(await stand(id)).toEqual(soll.nurFremd);

      // Nach dem Neuladen steht die fremde Änderung im Formular und bleibt erhalten.
      offen.unmount();
      const neu = render(await seite(id));
      oeffnen?.(within(neu.container), id);
      eigen(within(neu.container));
      await speichern();
      await waitFor(async () => expect(await stand(id)).toEqual(soll.beide));
      expect(document.body.textContent).not.toMatch(/inzwischen geändert/);

      // Der eigene Stand gilt im offenen Formular sofort, auch vor dem Neuladen.
      if (!nochmal) return;
      await waitFor(() => expect(speicherKnoepfe({ gesperrt: true })).toHaveLength(0));
      nochmal.eigen(within(neu.container));
      await speichern();
      await waitFor(async () => expect(await stand(id)).toEqual(nochmal.stand));
    },
  );
});
