// Fachkatalog: ACCESS-CLIENT-MODE-001
//
// Auswertungen, Formularvorlagen und Workflow-Vorlagen gegen PostgreSQL mit der
// App-Rolle: Kanzleiweite Zahlen sehen nur Admin und Partner. Alle übrigen zählen
// nur Mandanten, auf die sie Zugriff haben.
import { randomUUID } from 'node:crypto';
import type { ReactNode } from 'react';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { dbSuite } from '@taxtronik/db/testing/db-suite';
import { renderServerMarkup } from '@/__tests__/render-helpers';
import type { WorkflowDbFixture } from '@/server/workflows/__tests__/workflow-db-fixture';

const m = vi.hoisted(() => ({ session: null as unknown }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }) }));
vi.mock('@/server/auth/staff', () => ({ staffAuth: async () => m.session }));
vi.mock('@/server/auth/staff-page', () => ({ requireStaffPage: async () => m.session }));
vi.mock('@/server/settings/module-page', () => ({ requireStaffModulePage: vi.fn() }));

import FormsListPage from '../../forms/page';
import WorkflowTemplatesPage from '../../workflows/templates/page';
import ReportsPage from '../page';
import { workflowDbFixture } from '@/server/workflows/__tests__/workflow-db-fixture';

const TAG = 24 * 60 * 60 * 1000;
const vor = (tage: number) => new Date(Date.now() - tage * TAG);

type Rolle = 'ADMIN' | 'PARTNER' | 'EMPLOYEE';
type Modus = 'OPEN' | 'RESTRICTED';

async function seite(node: Promise<ReactNode>): Promise<Document> {
  const { JSDOM } = await vi.importActual<{
    JSDOM: new (html: string) => { window: { document: Document } };
  }>('jsdom');
  return new JSDOM(await renderServerMarkup(node)).window.document;
}

function finde(wurzel: ParentNode, selektor: string, text: string): Element {
  const treffer = [...wurzel.querySelectorAll(selektor)].filter((el) => el.textContent === text);
  expect(treffer, text).toHaveLength(1);
  return treffer[0]!;
}

dbSuite('Kanzleiweite Zahlen', () => {
  let f!: WorkflowDbFixture;
  const personen = {} as Record<Rolle, string>;
  const formular = `Formular ${randomUUID()}`;
  const workflow = `Workflow ${randomUUID()}`;

  beforeAll(async () => {
    f = await workflowDbFixture();
    const { createVerifiedLegalEntityGwgFixture } =
      await import('@taxtronik/db/testing/gwg-fixture');
    const { tenantId, staffId } = f;
    const { id: partner } = await f.owner.staffUser.create({
      data: {
        tenantId,
        email: `${randomUUID()}@example.test`,
        fullName: 'Erika Beispiel',
        passwordHash: 'x',
        roles: { create: { role: 'PARTNER' } },
      },
    });
    Object.assign(personen, { ADMIN: staffId, PARTNER: partner, EMPLOYEE: f.kollegeId });
    const { id: geheim } = await f.owner.client.create({
      data: { tenantId, kind: 'JURPERS', name: 'Vertraulich Beispiel GmbH', vertraulich: true },
    });
    await createVerifiedLegalEntityGwgFixture(f.owner, {
      tenantId,
      clientId: geheim,
      verifiedBy: staffId,
    });
    await f.owner.client.update({ where: { id: geheim }, data: { allowActive: true } });
    const { id: formTemplateId } = await f.owner.formTemplate.create({
      data: { tenantId, name: formular, createdByStaff: staffId },
    });
    const { id: templateId } = await f.owner.workflowTemplate.create({
      data: { tenantId, name: workflow, createdByStaff: staffId },
    });

    // Offener Mandant: 1 beantwortete Anforderung nach 2 Tagen. Vertraulicher Mandant:
    // 2 beantwortete nach 8 Tagen und 1 überfällige; dazu je 1 und 3 Vorgänge und Formulare.
    const anforderung = (clientId: string, antwortNach: number | null) =>
      f.owner.request.create({
        data: {
          tenantId,
          clientId,
          title: 'Belege',
          description: 'Bitte senden.',
          createdByStaff: staffId,
          createdAt: vor(20),
          ...(antwortNach === null
            ? { dueAt: vor(5) }
            : {
                status: 'RESPONDED',
                responses: {
                  create: {
                    authorType: 'CLIENT_CONTACT',
                    authorId: randomUUID(),
                    message: 'Anbei.',
                    createdAt: vor(20 - antwortNach),
                  },
                },
              }),
        },
      });
    for (const [clientId, anzahl] of [
      [f.clientId, 1],
      [geheim, 3],
    ] as const) {
      for (let i = 0; i < anzahl; i += 1) {
        await f.owner.workflowInstance.create({
          data: { tenantId, clientId, templateId, name: 'Vorgang', startedByStaff: staffId },
        });
        await f.owner.formSubmission.create({
          data: {
            tenantId,
            clientId,
            templateId: formTemplateId,
            name: 'Angaben',
            createdByStaff: staffId,
          },
        });
      }
    }
    await anforderung(f.clientId, 2);
    await anforderung(geheim, 8);
    await anforderung(geheim, 8);
    await anforderung(geheim, null);
  });
  afterAll(async () => f?.close());

  const als = async (rolle: Rolle, modus: Modus) => {
    await f.owner.tenantSetting.upsert({
      where: { tenantId_key: { tenantId: f.tenantId, key: 'access' } },
      create: { tenantId: f.tenantId, key: 'access', value: { clientAccessMode: modus } },
      update: { value: { clientAccessMode: modus } },
    });
    m.session = { user: { ...f.session.user, staffId: personen[rolle], roles: [rolle] } };
  };

  /** Die Zahlen der drei Seiten, wie sie auf dem Bildschirm stehen. */
  async function zahlen() {
    const auswertung = await seite(ReportsPage());
    const kpi = (label: string) =>
      finde(auswertung, 'p', label).parentElement!.nextElementSibling!.textContent;
    const status = (label: string) =>
      finde(auswertung, 'span', label).nextElementSibling!.textContent;
    const ueberfaellig = [...auswertung.querySelectorAll('p')].find((el) =>
      el.textContent!.includes('überfällige offene Anforderung'),
    );
    const formularzeile = finde(await seite(FormsListPage()), 'a', formular).closest('tr')!;
    const vorlage = finde(await seite(WorkflowTemplatesPage()), 'a', workflow).closest('li')!;
    return {
      antwortrate: kpi('Antwortrate (90 Tage)'),
      antwortzeit: kpi('Avg. Antwortzeit'),
      offen: status('Offen'),
      beantwortet: status('Beantwortet'),
      ueberfaellig: ueberfaellig?.textContent!.trim() ?? null,
      anfragen: formularzeile.querySelectorAll('td')[2]!.textContent,
      vorgaenge: finde(vorlage, 'dt', 'Instanzen').nextElementSibling!.textContent,
    };
  }

  describe.each(['OPEN', 'RESTRICTED'] as const)('Modus %s', (modus) => {
    it.each(['ADMIN', 'PARTNER'] as const)('%s sieht die ganze Kanzlei', async (rolle) => {
      await als(rolle, modus);
      expect(await zahlen()).toEqual({
        antwortrate: '75 %',
        antwortzeit: '6 Tage',
        offen: '1',
        beantwortet: '3',
        ueberfaellig: '1 überfällige offene Anforderung',
        anfragen: '4',
        vorgaenge: '4',
      });
    });
  });

  it('zählt für die übrigen Personen nur Mandanten mit Zugriff', async () => {
    await als('EMPLOYEE', 'OPEN');
    expect(await zahlen()).toEqual({
      antwortrate: '100 %',
      antwortzeit: '2 Tage',
      offen: '0',
      beantwortet: '1',
      ueberfaellig: null,
      anfragen: '1',
      vorgaenge: '1',
    });
  });

  it('zeigt im Modus RESTRICTED ohne Zuständigkeit keine Zahlen', async () => {
    await als('EMPLOYEE', 'RESTRICTED');
    expect(await zahlen()).toEqual({
      antwortrate: '—',
      antwortzeit: '—',
      offen: '0',
      beantwortet: '0',
      ueberfaellig: null,
      anfragen: '0',
      vorgaenge: '0',
    });
  });
});
