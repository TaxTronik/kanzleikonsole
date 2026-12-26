// Fachkatalog: KNOWLEDGE-CONTEXT-001, WORKFLOW-LIFECYCLE-001
//
// Verknüpfte Leitfäden nach dem Löschen oder Entpublizieren ihres Artikels:
// echte Actions gegen PostgreSQL mit der App-Rolle. Ein fehlender Artikel darf
// weder einen Workflow-Start noch eine Vorlage oder Anforderung aufhalten.
// Ersetzt sind Sitzung, Next-Cache, Weiterleitung und der Mailversand.
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { StaffSession } from '@/server/auth/staff';
import type { WorkflowDbFixture } from '@/server/workflows/__tests__/workflow-db-fixture';

const m = vi.hoisted(() => ({ session: null as StaffSession | null, ziel: '' }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('next/navigation', async (original) => ({
  ...(await original<typeof import('next/navigation')>()),
  redirect: (ziel: string) => {
    m.ziel = ziel;
    throw new Error('WEITERLEITUNG');
  },
}));
vi.mock('@/server/auth/staff', () => ({ staffAuth: async () => m.session }));
vi.mock('@/server/mail/send', () => ({ sendMail: vi.fn() }));
vi.mock('@/server/n8n/emit', () => ({ emitN8nEvent: vi.fn() }));
vi.mock('@/server/mail/outbox', async (original) => ({
  ...(await original<typeof import('@/server/mail/outbox')>()),
  kickMailOutboxDelivery: vi.fn(),
}));
vi.mock('@/server/container', async () => {
  const { EvidenceService, LocalTimestampAdapter } = await import('@taxtronik/evidence');
  return { evidenceService: new EvidenceService(new LocalTimestampAdapter()) };
});

import { withTenantContext, type TxClient } from '@taxtronik/db';
import { anwendungAbgewiesen } from '@taxtronik/db/testing/db-fehler';
import { lockWorkflowItemTx } from '@taxtronik/db/workflow-lifecycle';
import { createRequestAction } from '@/app/staff/(protected)/clients/[id]/requests/actions';
import { startInstanceAction } from '@/app/staff/(protected)/clients/[id]/workflows/actions';
import {
  quickStartWorkflowAction,
  saveTemplateAction,
} from '@/app/staff/(protected)/workflows/actions';
import { formRevision } from '@/server/actions/form-revision';
import { workflowTemplateState } from '@/server/actions/record-states';
import { loadScopeDocumentsTx } from '@/server/documents/title-search';
import { executeWorkflowStep } from '@/server/workflows/execute-step';
import { workflowDbFixture } from '@/server/workflows/__tests__/workflow-db-fixture';
import { articleUsageAction, deleteArticleAction } from '../actions';
import { saveKnowledgeContextAction } from '../context/actions';

const enabled = process.env.DB_TESTS === '1';
if (!enabled && process.env.CI === 'true') {
  throw new Error('DB_TESTS=1 fehlt: in CI wird keine DB-Suite übersprungen.');
}

const formular = (felder: Record<string, string>) => {
  const fd = new FormData();
  for (const [name, wert] of Object.entries(felder)) fd.set(name, wert);
  return fd;
};

(enabled ? describe : describe.skip)('Leitfäden nach dem Löschen gegen PostgreSQL', () => {
  let f!: WorkflowDbFixture;

  const artikel = (titel: string, published = true) =>
    f.owner.kbArticle
      .create({
        data: {
          tenantId: f.tenantId,
          title: titel,
          slug: `leitfaden-${crypto.randomUUID()}`,
          body: 'Text',
          authorId: f.staffId,
          published,
        },
        select: { id: true },
      })
      .then(({ id }) => id);
  const vorlage = (...wikiArticleIds: string[]) =>
    f.owner.workflowTemplate.create({
      data: {
        tenantId: f.tenantId,
        name: `Vorlage ${crypto.randomUUID().slice(0, 8)}`,
        createdByStaff: f.staffId,
        steps: { create: [{ position: 0, title: 'Unterlagen prüfen', wikiArticleIds }] },
      },
      include: { steps: true },
    });
  const anforderungsvorlage = (...wikiArticleIds: string[]) =>
    f.owner.requestTemplate.create({
      data: {
        tenantId: f.tenantId,
        name: `Anforderung ${crypto.randomUUID().slice(0, 8)}`,
        title: 'Belege',
        description: 'Bitte Belege hochladen.',
        createdByStaff: f.staffId,
        wikiArticleIds,
      },
    });
  const loeschen = async (id: string) => {
    m.ziel = '';
    await anwendungAbgewiesen(deleteArticleAction(null, formular({ id })), 'WEITERLEITUNG');
    expect(m.ziel).toBe('/staff/knowledge');
  };
  const sitzung = async (tx: TxClient) => {
    const [eigene] = await tx.$queryRaw<Array<{ pid: number }>>`SELECT pg_backend_pid() AS pid`;
    return eigene!.pid;
  };
  // Die Frist begrenzt nur den Fehlerfall; sie liegt unter lock_timeout der App-Rolle (5 s).
  const jemandWartetAuf = (pid: number) =>
    vi.waitFor(
      async () => {
        const [stand] = await f.owner.$queryRaw<Array<{ wartet: boolean }>>`
          SELECT EXISTS (
            SELECT 1 FROM pg_stat_activity WHERE ${pid}::int = ANY (pg_blocking_pids(pid))
          ) AS wartet`;
        expect(stand!.wartet).toBe(true);
      },
      { timeout: 4_000, interval: 25 },
    );
  const anfordern = async (templateId: string) => {
    const requestId = crypto.randomUUID();
    await anwendungAbgewiesen(
      createRequestAction(
        null,
        formular({
          requestId,
          clientId: f.clientId,
          title: 'Belege',
          description: 'Bitte Belege hochladen.',
          templateId,
        }),
      ),
      'WEITERLEITUNG',
    );
    return f.owner.request.findUniqueOrThrow({ where: { id: requestId } });
  };
  /** Bestand vor der Korrektur: Die Vorlage verweist auf einen gelöschten Artikel. */
  const verwaist = async (id: string) => {
    await f.owner.kbArticle.delete({ where: { id } });
  };

  beforeAll(async () => {
    f = await workflowDbFixture();
    await f.owner.tenantSetting.update({
      where: { tenantId_key: { tenantId: f.tenantId, key: 'modules' } },
      data: { value: { forms: true, workflows: true, knowledge: true, knowledgeContext: true } },
    });
  });
  afterAll(async () => f?.close());
  beforeEach(() => {
    m.session = f.session;
  });

  it('entfernt beim Löschen alle Verknüpfungen in derselben Transaktion', async () => {
    const weg = await artikel('Alter Leitfaden');
    const bleibt = await artikel('Neuer Leitfaden');
    const wf = await vorlage(bleibt, weg);
    const av = await anforderungsvorlage(weg, bleibt);
    const schritt = await f.schritt('TASK', {}, { wikiArticleIds: [weg, bleibt] });
    const anforderung = await anfordern(av.id);

    await loeschen(weg);

    expect(await f.owner.kbArticle.findUnique({ where: { id: weg } })).toBeNull();
    expect(
      await f.owner.workflowStep.findUniqueOrThrow({ where: { id: wf.steps[0]!.id } }),
    ).toMatchObject({ wikiArticleIds: [bleibt] });
    expect(await f.owner.requestTemplate.findUniqueOrThrow({ where: { id: av.id } })).toMatchObject(
      { wikiArticleIds: [bleibt] },
    );
    expect(await f.item(schritt.id)).toMatchObject({ wikiArticleIds: [bleibt] });
    expect(
      await f.owner.request.findUniqueOrThrow({ where: { id: anforderung.id } }),
    ).toMatchObject({ wikiArticleIds: [bleibt] });
    expect(await f.audits(weg)).toEqual([
      {
        action: 'kb.article.delete',
        after: {
          removedLinks: { workflowSteps: 1, requestTemplates: 1, workflowItems: 1, requests: 1 },
        },
      },
    ]);
  });

  it('löscht auch, wenn eine Vorlage zusätzlich auf einen früher gelöschten Artikel zeigt', async () => {
    const weg = await artikel('Leitfaden A');
    const frueher = await artikel('Leitfaden B');
    const wf = await vorlage(frueher, weg);
    await verwaist(frueher);

    await loeschen(weg);

    expect(
      await f.owner.workflowStep.findUniqueOrThrow({ where: { id: wf.steps[0]!.id } }),
    ).toMatchObject({ wikiArticleIds: [] });
  });

  it('lässt angehängte Dateien als kanzleiinterne Dokumente stehen', async () => {
    const id = await artikel('Leitfaden mit Anhang');
    const { id: documentId } = await f.owner.document.create({
      data: {
        tenantId: f.tenantId,
        title: `Anhang ${id}`,
        classification: 'GENERAL',
        mimeType: 'application/pdf',
        knowledgeAttachment: {
          create: {
            tenantId: f.tenantId,
            articleId: id,
            draftToken: crypto.randomUUID(),
            uploadedBy: f.staffId,
            displayName: 'anhang.pdf',
            mimeType: 'application/pdf',
          },
        },
      },
    });

    await loeschen(id);

    // Die Rückfrage vor dem Löschen verweist auf diese Ansicht.
    const ctx = { tenantId: f.tenantId, actorId: f.staffId, actorType: 'STAFF' as const };
    const { docs } = await withTenantContext(ctx, (tx) =>
      loadScopeDocumentsTx(tx, {
        tenantId: f.tenantId,
        clientId: null,
        folderId: null,
        deleted: false,
        q: '',
        cap: 100,
      }),
    );
    expect(docs.map((doc) => doc.id)).toContain(documentId);
  });

  it('nennt vor dem Löschen die Verwendungen', async () => {
    const id = await artikel('Verwendeter Leitfaden');
    expect(await articleUsageAction({ id })).toEqual({
      ok: true,
      usage: { workflowSteps: [], requestTemplates: [], openItems: 0, openRequests: 0 },
    });
    const wf = await vorlage(id);
    const av = await anforderungsvorlage(id);
    await f.schritt('TASK', {}, { wikiArticleIds: [id] });
    await f.schritt(
      'TASK',
      {},
      { wikiArticleIds: [id], doneAt: new Date(), doneByStaff: f.staffId },
    );
    await anfordern(av.id);

    expect(await articleUsageAction({ id })).toEqual({
      ok: true,
      usage: {
        workflowSteps: [`${wf.name}: Unterlagen prüfen`],
        requestTemplates: [av.name],
        openItems: 1,
        openRequests: 1,
      },
    });
    m.session = {
      user: { ...f.session.user, staffId: f.kollegeId, roles: ['EMPLOYEE'] },
    } as unknown as StaffSession;
    expect(await articleUsageAction({ id })).toMatchObject({ ok: false });
  });

  describe.each([
    ['über die Anwendung gelöscht', (id: string) => loeschen(id)],
    ['Bestand mit verwaister Verknüpfung', (id: string) => verwaist(id)],
  ])('%s', (_name, entfernen) => {
    it('startet die Workflow-Vorlage mit den übrigen Leitfäden', async () => {
      const weg = await artikel('Leitfaden');
      const bleibt = await artikel('Leitfaden');
      const wf = await vorlage(weg, bleibt);
      await entfernen(weg);

      expect(await startInstanceAction({ clientId: f.clientId, templateId: wf.id })).toMatchObject({
        ok: true,
      });
      expect(
        await quickStartWorkflowAction({ clientId: f.clientId, templateId: wf.id }),
      ).toMatchObject({ ok: true });
      const items = await f.owner.workflowItem.findMany({
        where: { instance: { templateId: wf.id } },
      });
      expect(items.map((item) => item.wikiArticleIds)).toEqual([[bleibt], [bleibt]]);
    });

    it('speichert die offene Vorlage ohne den fehlenden Leitfaden', async () => {
      const weg = await artikel('Leitfaden');
      const bleibt = await artikel('Leitfaden');
      const wf = await vorlage(weg, bleibt);
      await entfernen(weg);

      // Der Vorlageneditor hält die Auswahl aus der Zeit vor dem Löschen.
      expect(
        await saveTemplateAction({
          templateId: wf.id,
          expectedRevision: formRevision(workflowTemplateState(wf)),
          loadedArticleIds: [[weg, bleibt]],
          description: null,
          defaultSkillId: null,
          steps: [
            {
              title: 'Unterlagen prüfen',
              wikiArticleIds: [weg, bleibt],
              dueAfterDays: null,
              skillId: null,
              kind: 'TASK',
            },
          ],
        }),
      ).toMatchObject({ ok: true });
      const steps = await f.owner.workflowStep.findMany({ where: { templateId: wf.id } });
      expect(steps.map((step) => step.wikiArticleIds)).toEqual([[bleibt]]);
    });

    it('legt die Anforderung aus der Vorlage an', async () => {
      const weg = await artikel('Leitfaden');
      const bleibt = await artikel('Leitfaden');
      const av = await anforderungsvorlage(weg, bleibt);
      await entfernen(weg);

      expect(await anfordern(av.id)).toMatchObject({ wikiArticleIds: [bleibt] });
    });

    it('stößt den laufenden Anforderungsschritt an', async () => {
      const weg = await artikel('Leitfaden');
      const bleibt = await artikel('Leitfaden');
      const av = await anforderungsvorlage(weg);
      const { id: itemId } = await f.schritt(
        'CLIENT_REQUEST',
        { requestTemplateId: av.id },
        { wikiArticleIds: [weg, bleibt] },
      );
      await entfernen(weg);

      expect(
        await executeWorkflowStep({ tenantId: f.tenantId, staffId: f.staffId, itemId }),
      ).toMatchObject({ ok: true });
      expect(await f.owner.request.findMany({ where: { workflowItemId: itemId } })).toMatchObject([
        { wikiArticleIds: [bleibt] },
      ]);
    });
  });

  it('speichert eine Vorlage mit Leitfäden auch bei abgeschaltetem Modul', async () => {
    const verknuepft = await artikel('Leitfaden');
    const neu = await artikel('Leitfaden');
    const wf = await vorlage(verknuepft);
    let expectedRevision = formRevision(workflowTemplateState(wf));
    const speichern = async (...wikiArticleIds: string[]) => {
      const ergebnis = await saveTemplateAction({
        templateId: wf.id,
        expectedRevision,
        loadedArticleIds: [[verknuepft]],
        description: null,
        defaultSkillId: null,
        steps: [
          { title: 'Umbenannt', wikiArticleIds, dueAfterDays: null, skillId: null, kind: 'TASK' },
        ],
      });
      if (ergebnis.ok) expectedRevision = ergebnis.revision!;
      return ergebnis;
    };
    const schalte = (knowledgeContext: boolean) =>
      f.owner.tenantSetting.update({
        where: { tenantId_key: { tenantId: f.tenantId, key: 'modules' } },
        data: { value: { forms: true, workflows: true, knowledge: true, knowledgeContext } },
      });

    await schalte(false);
    try {
      expect(await speichern(verknuepft)).toMatchObject({ ok: true });
      expect(await speichern(verknuepft, neu)).toEqual({
        ok: false,
        error: expect.not.stringContaining('inzwischen geändert'),
      });
    } finally {
      await schalte(true);
    }
    const steps = await f.owner.workflowStep.findMany({ where: { templateId: wf.id } });
    expect(steps).toMatchObject([{ title: 'Umbenannt', wikiArticleIds: [verknuepft] }]);
  });

  it('hält die Auswahl, während ein Start sie gerade übernimmt', async () => {
    const id = await artikel('Leitfaden');
    const wf = await vorlage(id);
    const { availableArticleIdsTx } = await import('@/server/knowledge/article-links');
    const ctx = { tenantId: f.tenantId, actorId: f.staffId, actorType: 'STAFF' as const };
    let loeschung!: Promise<void>;
    let fertig = false;

    // Der Start hat die IDs geprüft und noch nicht festgeschrieben.
    await withTenantContext(ctx, async (tx) => {
      const wikiArticleIds = await availableArticleIdsTx(tx, wf.steps[0]!.wikiArticleIds);
      const start = await sitzung(tx);
      loeschung = loeschen(id).then(() => {
        fertig = true;
      });
      loeschung.catch(() => undefined);
      await jemandWartetAuf(start);
      expect(fertig).toBe(false);
      await tx.workflowInstance.create({
        data: {
          tenantId: f.tenantId,
          clientId: f.clientId,
          templateId: wf.id,
          name: 'Gleichzeitiger Start',
          startedByStaff: f.staffId,
          items: { create: { position: 0, title: 'Prüfen', wikiArticleIds } },
        },
      });
    });
    await loeschung;

    const items = await f.owner.workflowItem.findMany({
      where: { instance: { templateId: wf.id } },
    });
    expect(items.map((item) => item.wikiArticleIds)).toEqual([[]]);
  });

  it('verklemmt sich nicht mit einem Schritt, der gerade angestoßen wird', async () => {
    const weg = await artikel('Leitfaden');
    const bleibt = await artikel('Leitfaden');
    const { id: itemId } = await f.schritt('CLIENT_REQUEST', {}, { wikiArticleIds: [weg, bleibt] });
    const { availableArticleIdsTx } = await import('@/server/knowledge/article-links');
    const ctx = { tenantId: f.tenantId, actorId: f.staffId, actorType: 'STAFF' as const };
    let loeschung!: Promise<void>;

    // Das Anstoßen sperrt erst den Schritt und liest dann die Leitfäden; das
    // Löschen hält den Artikel und wartet auf den Schritt.
    const uebernommen = await withTenantContext(ctx, async (tx) => {
      await lockWorkflowItemTx(tx, itemId);
      const anstoss = await sitzung(tx);
      loeschung = loeschen(weg);
      loeschung.catch(() => undefined);
      await jemandWartetAuf(anstoss);
      return availableArticleIdsTx(tx, [weg, bleibt]);
    });
    await loeschung;

    expect(uebernommen).toEqual([bleibt]);
    expect(await f.item(itemId)).toMatchObject({ wikiArticleIds: [bleibt] });
  });

  describe('Auswahl auf der Leitfadenseite', () => {
    it('behält entpublizierte Artikel, lässt sie abwählen und ändert den Rest', async () => {
      const entwurf = await artikel('Zurückgezogener Leitfaden', false);
      const alt = await artikel('Leitfaden');
      const neu = await artikel('Weiterer Leitfaden');
      const wf = await vorlage(entwurf, alt);
      const id = wf.steps[0]!.id;
      const stand = async () =>
        (await f.owner.workflowStep.findUniqueOrThrow({ where: { id } })).wikiArticleIds;

      const speichern = async (...articleIds: string[]) =>
        saveKnowledgeContextAction({
          type: 'STEP',
          id,
          loadedArticleIds: await stand(),
          articleIds,
        });

      expect(await speichern(entwurf, alt, neu)).toEqual({
        ok: true,
        articleIds: [entwurf, alt, neu],
      });
      expect(await stand()).toEqual([entwurf, alt, neu]);

      expect(await speichern(neu)).toEqual({ ok: true, articleIds: [neu] });
      expect(await stand()).toEqual([neu]);

      // Neu verknüpfen lässt sich weiterhin nur ein veröffentlichter Artikel.
      expect(await speichern(neu, entwurf)).toEqual({
        ok: false,
        error: 'Nur veröffentlichte Kanzleiartikel können verknüpft werden.',
      });
      expect(await stand()).toEqual([neu]);
    });

    it.each(['STEP', 'TEMPLATE'] as const)(
      'speichert %s auch mit einer bereits gelöschten Verknüpfung',
      async (type) => {
        const weg = await artikel('Leitfaden');
        const neu = await artikel('Leitfaden');
        const id =
          type === 'STEP' ? (await vorlage(weg)).steps[0]!.id : (await anforderungsvorlage(weg)).id;
        await verwaist(weg);

        expect(
          await saveKnowledgeContextAction({
            type,
            id,
            loadedArticleIds: [weg],
            articleIds: [weg, neu],
          }),
        ).toEqual({ ok: true, articleIds: [neu] });
      },
    );
  });
});
