// Fachkatalog: ACCESS-SEARCH-SCOPE-001, DOC-VERSION-IMMUTABILITY-001
//
// Artikel der Wissensdatenbank über die echten Actions, Seiten und Suchwege
// gegen PostgreSQL mit der App-Rolle: gleiche Titel, Entwürfe, gleichzeitige
// Bearbeitung und Aufrufzähler. Ersetzt sind Sitzung, Next-Cache, Weiterleitung
// und das Suchlimit (Redis).
import { renderToStaticMarkup } from 'react-dom/server';
import { NextRequest } from 'next/server';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { StaffSession } from '@/server/auth/staff';
import type { WorkflowDbFixture } from '@/server/workflows/__tests__/workflow-db-fixture';

const m = vi.hoisted(() => ({ session: null as StaffSession | null, ziel: '' }));
vi.mock('server-only', () => ({}));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('next/navigation', async (original) => ({
  ...(await original<typeof import('next/navigation')>()),
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }),
  redirect: (ziel: string) => {
    m.ziel = ziel;
    throw new Error('WEITERLEITUNG');
  },
}));
vi.mock('@/server/auth/staff', () => ({ staffAuth: async () => m.session }));
vi.mock('@/server/auth/staff-page', () => ({ requireStaffPage: async () => m.session }));
vi.mock('@/server/settings/module-page', () => ({ requireModulePage: vi.fn() }));
vi.mock('@/server/rate-limit', async (original) => ({
  ...(await original<Record<string, unknown>>()),
  checkStaffSearchLimit: async () => ({ ok: true, remaining: 1, retryAfter: 0 }),
}));
vi.mock('@/server/container', async () => {
  const { EvidenceService, LocalTimestampAdapter } = await import('@taxtronik/evidence');
  return { evidenceService: new EvidenceService(new LocalTimestampAdapter()) };
});

import { anwendungAbgewiesen } from '@taxtronik/db/testing/db-fehler';
import { GET as globaleSuche } from '@/app/api/staff/search/route';
import { workflowDbFixture } from '@/server/workflows/__tests__/workflow-db-fixture';
import { createArticleAction, searchArticles, updateArticleAction } from '../actions';
import KnowledgePage from '../page';
import KbArticlePage from '../[id]/page';
import EditArticlePage from '../[id]/edit/page';

const enabled = process.env.DB_TESTS === '1';
if (!enabled && process.env.CI === 'true') {
  throw new Error('DB_TESTS=1 fehlt: in CI wird keine DB-Suite übersprungen.');
}

const formular = (felder: Record<string, string>) => {
  const fd = new FormData();
  for (const [name, wert] of Object.entries(felder)) fd.set(name, wert);
  return fd;
};

(enabled ? describe : describe.skip)('Wissensartikel gegen PostgreSQL', () => {
  let f!: WorkflowDbFixture;

  /** Legt einen Artikel über die Action an und liefert ihn aus der Datenbank. */
  const anlegen = async (felder: Record<string, string>) => {
    await anwendungAbgewiesen(
      createArticleAction(null, formular({ body: 'Text', ...felder })),
      'WEITERLEITUNG',
    );
    const id = m.ziel.replace('/staff/knowledge/', '');
    return f.owner.kbArticle.findUniqueOrThrow({ where: { id } });
  };
  const liste = async (params: Record<string, string> = {}) =>
    renderToStaticMarkup(await KnowledgePage({ searchParams: Promise.resolve(params) }));
  const bearbeiten = async (id: string) => {
    const html = renderToStaticMarkup(await EditArticlePage({ params: Promise.resolve({ id }) }));
    const wert = (name: string) =>
      html.match(new RegExp(`name="${name}"[^>]*value="([^"]*)"`))?.[1] ?? '';
    return { html, stand: wert('expectedUpdatedAt') };
  };

  beforeAll(async () => {
    f = await workflowDbFixture();
    await f.owner.tenantSetting.update({
      where: { tenantId_key: { tenantId: f.tenantId, key: 'modules' } },
      data: { value: { knowledge: true } },
    });
  });
  afterAll(async () => f?.close());
  beforeEach(() => {
    m.session = f.session;
    m.ziel = '';
  });

  describe('gleiche Titel', () => {
    it('legt mehrere Artikel mit demselben Titel an', async () => {
      const erster = await anlegen({ title: 'Reisekosten 2026', published: '1' });
      const zweiter = await anlegen({ title: 'Reisekosten 2026', published: '1' });
      const dritter = await anlegen({ title: 'Reisekosten 2026', published: '1' });

      expect(erster.slug).toBe('reisekosten-2026');
      for (const artikel of [zweiter, dritter]) {
        expect(artikel.title).toBe('Reisekosten 2026');
        expect(artikel.slug).toMatch(/^reisekosten-2026-[0-9a-f]{4}$/);
        expect(await f.audits(artikel.id)).toEqual([
          { action: 'kb.article.create', after: expect.objectContaining({ slug: artikel.slug }) },
        ]);
      }
    });

    it('ordnet Anhänge auch beim zweiten Artikel gleichen Titels zu', async () => {
      await anlegen({ title: 'Merkblatt' });
      const draftToken = crypto.randomUUID();
      const { id: documentId } = await f.owner.document.create({
        data: {
          tenantId: f.tenantId,
          title: 'merkblatt.pdf',
          classification: 'GENERAL',
          mimeType: 'application/pdf',
        },
      });
      const { id: anhangId } = await f.owner.kbAttachment.create({
        data: {
          tenantId: f.tenantId,
          documentId,
          draftToken,
          uploadedBy: f.staffId,
          displayName: 'merkblatt.pdf',
          mimeType: 'application/pdf',
        },
      });
      const artikel = await anlegen({
        title: 'Merkblatt',
        attachmentIds: JSON.stringify([anhangId]),
        attachmentDraftToken: draftToken,
      });
      expect(
        await f.owner.kbAttachment.findUniqueOrThrow({ where: { id: anhangId } }),
      ).toMatchObject({ articleId: artikel.id });
    });
  });

  it('richtet Symbol und Einfügen eines Anhangs nach der neuesten Fassung', async () => {
    const artikel = await anlegen({ title: 'Arbeitsablauf' });
    const anhang = async (displayName: string, typen: [string, string | null, string | null]) => {
      const { id: documentId } = await f.owner.document.create({
        data: {
          tenantId: f.tenantId,
          title: displayName,
          classification: 'GENERAL',
          mimeType: typen[0],
          versions: {
            create: typen.slice(1).map((mimeType, i) => ({
              versionNo: i + 1,
              storageBucket: 'general',
              storageKey: `wissen/${crypto.randomUUID()}`,
              sha256: Buffer.alloc(32, i + 1),
              sizeBytes: 1n,
              scanStatus: 'CLEAN' as const,
              scanCompletedAt: new Date(),
              createdById: f.staffId,
              mimeType,
            })),
          },
        },
      });
      await f.owner.kbAttachment.create({
        data: {
          tenantId: f.tenantId,
          articleId: artikel.id,
          draftToken: crypto.randomUUID(),
          documentId,
          uploadedBy: f.staffId,
          displayName,
          mimeType: typen[0],
        },
      });
    };
    // Typ des Dokuments, der ersten und der neuesten Fassung.
    await anhang('Ablauf-jetzt-Bild', ['application/pdf', 'application/pdf', 'image/png']);
    await anhang('Schema-jetzt-PDF', ['image/png', 'image/png', 'application/pdf']);
    await anhang('Altbestand-Bild', ['image/png', null, null]);

    const artikelseite = renderToStaticMarkup(
      await KbArticlePage({ params: Promise.resolve({ id: artikel.id }) }),
    );
    const { html: editor } = await bearbeiten(artikel.id);
    const symbol = (html: string, trenner: string, name: string) =>
      /lucide-(image|file)/.exec(html.split(trenner).find((teil) => teil.includes(name))!)?.[1];
    const symbole = (html: string, trenner: string) =>
      ['Ablauf-jetzt-Bild', 'Schema-jetzt-PDF', 'Altbestand-Bild'].map((name) =>
        symbol(html, trenner, name),
      );
    expect(symbole(artikelseite, '<li')).toEqual(['image', 'file', 'image']);
    expect(symbole(editor, '<div class="inline-flex')).toEqual(['image', 'file', 'image']);
  });

  describe('Entwürfe', () => {
    let entwurf!: Awaited<ReturnType<typeof anlegen>>;
    const NACHT = 'Nachtzuschlagsberechnung';

    beforeAll(async () => {
      m.session = f.session;
      entwurf = await anlegen({ title: 'Lohnentwurf für Montage', body: `Notizen zur ${NACHT}.` });
      await anlegen({
        title: 'Lohnartikel für Montage',
        body: `Fertig: ${NACHT}.`,
        published: '1',
      });
      expect(entwurf.published).toBe(false);
    });

    it.each(['ADMIN', 'EMPLOYEE'] as const)(
      'führt %s zum gespeicherten Entwurf, wie die direkte Adresse',
      async (rolle) => {
        m.session = {
          user: {
            ...f.session.user,
            staffId: rolle === 'ADMIN' ? f.staffId : f.kollegeId,
            roles: [rolle],
          },
        } as unknown as StaffSession;
        const link = `href="/staff/knowledge/${entwurf.id}"`;

        const uebersicht = await liste();
        expect(uebersicht).not.toContain(link);
        expect(uebersicht).toContain('href="/staff/knowledge?drafts=1"');

        const entwuerfe = await liste({ drafts: '1' });
        expect(entwuerfe).toContain(link);
        expect(entwuerfe).not.toContain('Lohnartikel für Montage');

        const treffer = await searchArticles(NACHT);
        expect(treffer.rows.map((t) => [t.title, t.published])).toEqual(
          expect.arrayContaining([
            ['Lohnentwurf für Montage', false],
            ['Lohnartikel für Montage', true],
          ]),
        );
        const suche = await liste({ q: NACHT });
        const eintrag = suche.split('<li').find((teil) => teil.includes(link))!;
        expect(eintrag).toContain('Entwurf</span>');

        const antwort = await globaleSuche(
          new NextRequest(`https://kanzlei.example.test/api/staff/search?q=Lohnentwurf`),
        );
        expect(await antwort.json()).toMatchObject({
          results: [
            {
              type: 'kb_article',
              id: entwurf.id,
              subtitle: 'Wissensartikel · Entwurf',
              href: `/staff/knowledge/${entwurf.id}`,
            },
          ],
        });
        const detail = renderToStaticMarkup(
          await KbArticlePage({ params: Promise.resolve({ id: entwurf.id }) }),
        );
        expect(detail).toContain('Lohnentwurf für Montage');
        // Die Lösch-Action verlangt ADMIN oder PARTNER; andere sehen den Knopf nicht.
        expect(/Löschen<\/button>/.test(detail)).toBe(rolle === 'ADMIN');
      },
    );

    it('zählt Entwürfe getrennt von den veröffentlichten Artikeln je Kategorie', async () => {
      const kategorie = await f.owner.kbCategory.create({
        data: { tenantId: f.tenantId, name: 'Zählung', slug: 'zaehlung' },
      });
      await anlegen({ title: 'Zählung A', categoryId: kategorie.id, published: '1' });
      await anlegen({ title: 'Zählung B', categoryId: kategorie.id });
      const html = await liste();
      const eintrag = html.split(`href="/staff/knowledge?cat=${kategorie.id}"`)[1]!;
      expect(eintrag.match(/<span class="text-xs[^>]*>(\d+)<\/span>/)![1]).toBe('1');
    });
  });

  it('ändert beim Lesen nur den Zähler, nicht den Bearbeitungsstand', async () => {
    const { id } = await anlegen({ title: 'Oft gelesen', published: '1' });
    const vorher = new Date('2026-03-02T10:00:00.000Z');
    await f.owner.$executeRaw`UPDATE kb_article SET updated_at = ${vorher} WHERE id = ${id}::uuid`;

    await KbArticlePage({ params: Promise.resolve({ id }) });
    await KbArticlePage({ params: Promise.resolve({ id }) });

    expect(await f.owner.kbArticle.findUniqueOrThrow({ where: { id } })).toMatchObject({
      viewCount: 2,
      updatedAt: vorher,
    });
  });

  describe('Kategorie beim Bearbeiten', () => {
    const kategorie = async (tenantId: string, name: string) =>
      (await f.owner.kbCategory.create({ data: { tenantId, name, slug: crypto.randomUUID() } })).id;
    const zuordnen = async (id: string, categoryId: string) =>
      updateArticleAction(
        null,
        formular({
          id,
          expectedUpdatedAt: (await bearbeiten(id)).stand,
          title: 'Geändert',
          body: 'Neuer Text',
          categoryId,
        }),
      );

    it('weist fremde und unbekannte Kategorien gleich ab, wie beim Anlegen', async () => {
      const eigene = await kategorie(f.tenantId, 'Eigene');
      const { id: fremderTenant } = await f.owner.tenant.create({
        data: { slug: `wissen-fremd-${crypto.randomUUID()}`, name: 'Andere Kanzlei' },
      });
      const fremde = await kategorie(fremderTenant, 'Fremde');
      const { id } = await anlegen({ title: 'Zuordnung', categoryId: eigene });

      const abgelehnt = { ok: false, error: 'Kategorie nicht in diesem Tenant.' };
      for (const categoryId of [fremde, crypto.randomUUID()]) {
        expect(await zuordnen(id, categoryId)).toEqual(abgelehnt);
        expect(
          await createArticleAction(
            null,
            formular({ title: 'Zuordnung', body: 'Text', categoryId }),
          ),
        ).toEqual(abgelehnt);
      }
      expect(await f.owner.kbArticle.findUniqueOrThrow({ where: { id } })).toMatchObject({
        title: 'Zuordnung',
        categoryId: eigene,
      });
      expect((await f.audits(id)).map((a) => a.action)).toEqual(['kb.article.create']);
    });

    it('übernimmt eine andere eigene Kategorie und das Entfernen', async () => {
      const { id } = await anlegen({ title: 'Zuordnung' });
      const eigene = await kategorie(f.tenantId, 'Andere eigene');
      for (const categoryId of [eigene, '']) {
        await anwendungAbgewiesen(zuordnen(id, categoryId), 'WEITERLEITUNG');
        expect(await f.owner.kbArticle.findUniqueOrThrow({ where: { id } })).toMatchObject({
          title: 'Geändert',
          categoryId: categoryId || null,
        });
      }
    });
  });

  describe('gleichzeitige Bearbeitung', () => {
    const speichern = (id: string, expectedUpdatedAt: string, body: string) =>
      updateArticleAction(
        null,
        formular({ id, expectedUpdatedAt, title: 'Gemeinsam', body, published: '1' }),
      );

    it('weist die zweite Speicherung vom selben Stand ab und behält die erste', async () => {
      const { id } = await anlegen({ title: 'Gemeinsam', published: '1' });
      // Beide öffnen den Artikel; ein Lesezugriff dazwischen ändert den Stand nicht.
      const { stand: anna } = await bearbeiten(id);
      await KbArticlePage({ params: Promise.resolve({ id }) });
      const { stand: max } = await bearbeiten(id);
      expect(anna).toBe(max);

      await anwendungAbgewiesen(speichern(id, anna, 'Fassung Anna'), 'WEITERLEITUNG');
      expect(await speichern(id, max, 'Fassung Max')).toMatchObject({
        ok: false,
        error: expect.stringMatching(/inzwischen geändert/),
      });
      expect(await f.owner.kbArticle.findUniqueOrThrow({ where: { id } })).toMatchObject({
        body: 'Fassung Anna',
      });
      expect((await f.audits(id)).map((a) => a.action)).toEqual([
        'kb.article.create',
        'kb.article.update',
      ]);

      const { stand: neu } = await bearbeiten(id);
      expect(neu).not.toBe(max);
      await anwendungAbgewiesen(speichern(id, neu, 'Fassung Max'), 'WEITERLEITUNG');
    });

    it('lässt von zwei gleichzeitig eintreffenden Speicherungen nur eine zu', async () => {
      const { id } = await anlegen({ title: 'Gemeinsam', published: '1' });
      const { stand } = await bearbeiten(id);
      const ergebnisse = await Promise.allSettled([
        speichern(id, stand, 'Fassung A'),
        speichern(id, stand, 'Fassung B'),
      ]);
      expect(ergebnisse.map((e) => e.status).sort()).toEqual(['fulfilled', 'rejected']);
    });

    it('meldet einen inzwischen gelöschten Artikel und verlangt einen Stand', async () => {
      const { id } = await anlegen({ title: 'Gemeinsam', published: '1' });
      const { stand } = await bearbeiten(id);
      expect(await speichern(id, '', 'Ohne Stand')).toMatchObject({ ok: false });
      await f.owner.kbArticle.delete({ where: { id } });
      expect(await speichern(id, stand, 'Zu spät')).toEqual({
        ok: false,
        error: 'Artikel nicht gefunden.',
      });
    });
  });
});
