// Fachkatalog: CLIENT-ASSISTANCE-001
// Assistentenvorgänge gegen echtes PostgreSQL (Rolle taxtronik_app): Der direkt
// verlinkte Vorgang öffnet sich unabhängig davon, wie viele neuere es gibt, und
// Liste wie Fassungsverlauf lassen sich vollständig durchblättern.
import { randomUUID } from 'node:crypto';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import {
  assertLoopbackDatabase,
  createInboxClient,
  createInboxDbFixture,
  portalSessionOf,
  staffSessionOf,
  type InboxDbFixture,
} from '@/server/inbox/__tests__/inbox-db-fixture';
import { anwendungAbgewiesen } from '@taxtronik/db/testing/db-fehler';

const h = vi.hoisted(() => ({ staff: null as unknown, portal: null as unknown }));
vi.mock('server-only', () => ({}));
vi.mock('@/server/auth/staff', () => ({ staffAuth: async () => h.staff }));
vi.mock('@/server/auth/portal', () => ({ portalAuth: async () => h.portal }));
vi.mock('@/server/logger', () => ({ log: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));
vi.mock('next/navigation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/navigation')>()),
  useRouter: () => ({ refresh: vi.fn(), replace: vi.fn() }),
  usePathname: () => '/staff/client-assistance',
}));

import { prisma, prismaOwner as owner } from '@taxtronik/db';
import { CASE_DEFINITIONS } from '@/server/client-assistance/definitions';
import { saveAssistance } from '@/server/client-assistance/service';
import { AssistancePage } from '../assistance-page';

// B-02: lokal per ASSISTANCE_PAGE_DB_TEST=1, im db-CI-Job per DB_TESTS=1.
const enabled = process.env.ASSISTANCE_PAGE_DB_TEST === '1' || process.env.DB_TESTS === '1';
if (!enabled && process.env.CI === 'true') {
  throw new Error(
    'ASSISTANCE_PAGE_DB_TEST=1 oder DB_TESTS=1 fehlt: in CI wird keine DB-Suite übersprungen.',
  );
}
if (enabled) assertLoopbackDatabase('ASSISTANCE_PAGE_DB_TEST');

const CASES = 101;

(enabled ? describe : describe.skip)('CLIENT-ASSISTANCE-001 Vorgangsliste', () => {
  let f: InboxDbFixture;
  let oldest: string;
  let revised: string;
  let otherClient: string;

  const caseData = (n: number, clientId: string) => ({
    id: randomUUID(),
    tenantId: f.tenantId,
    clientId,
    kind: 'EIGENBELEG',
    title: `Eigenbeleg ${String(n).padStart(3, '0')}`,
    schemaSnapshot: CASE_DEFINITIONS.EIGENBELEG as object,
    answers: { purpose: `Zweck ${n}` },
    revision: 1,
    updatedAt: new Date(Date.UTC(2026, 0, 1, 0, n)),
  });

  beforeAll(async () => {
    const [role] = await prisma.$queryRaw<Array<{ name: string }>>`SELECT current_user AS name`;
    expect(role?.name).toBe('taxtronik_app');
    f = await createInboxDbFixture(owner);
    await owner.tenantSetting.create({
      data: { tenantId: f.tenantId, key: 'modules', value: { expenseAssistance: true } },
    });
    h.staff = staffSessionOf(f.tenantId, f.adminId, 'ADMIN');
    h.portal = portalSessionOf(f);
    const cases = Array.from({ length: CASES }, (_, n) => caseData(n + 1, f.clientId));
    oldest = cases[0]!.id;
    await owner.clientAssistanceCase.createMany({ data: cases });
    // 101 Fassungen über den echten Speicherweg.
    const other = await createInboxClient(owner, f.tenantId, f.adminId);
    otherClient = other.clientId;
    for (let revision = 0; revision < CASES; revision += 1)
      revised = (
        await saveAssistance('staff', {
          ...(revision ? { id: revised } : {}),
          clientId: otherClient,
          kind: 'EIGENBELEG',
          expectedRevision: revision,
          submit: false,
          confirmed: false,
          answers: { purpose: `Fassung ${revision + 1}` },
        })
      ).id;
  }, 120_000);

  const render = async (surface: 'staff' | 'portal', search: Record<string, string> = {}) =>
    renderToStaticMarkup(
      await AssistancePage({
        surface,
        search: { clientId: f.clientId, kind: 'EIGENBELEG', ...search },
        saveAction: async () => ({ ok: true }),
        archiveAction: async () => ({ ok: true }),
        reimportAction: async () => ({ ok: true }),
      }),
    );
  /** Folgt „Weiter“ bis zur letzten Seite und sammelt die Treffer. */
  async function walk(pageParam: string, search: Record<string, string>, pattern: RegExp) {
    const found = new Set<string>();
    for (let page = 1; page <= 20; page += 1) {
      const html = await render('staff', { ...search, [pageParam]: String(page) });
      for (const match of html.matchAll(pattern)) found.add(match[1]!);
      const next = new RegExp(`href="[^"]*[?&;]${pageParam}=${page + 1}["&]`);
      if (!next.test(html)) return found;
    }
    throw new Error('Seitennavigation endet nicht.');
  }

  it.each(['staff', 'portal'] as const)(
    'öffnet den 101. Vorgang per Link (%s)',
    async (surface) => {
      const html = await render(surface, { id: oldest });
      expect(html).toContain('Zweck 1');
      expect(html).toContain('Fassungen, Prüfverlauf');
    },
  );

  it('blättert durch alle Vorgänge und alle Fassungen', async () => {
    const titles = await walk('page', { id: oldest }, />(Eigenbeleg \d{3}) ·/g);
    expect(titles.size).toBe(CASES);
    const versions = await walk('versions', { clientId: otherClient, id: revised }, />V(\d+) ·/g);
    expect(versions.size).toBe(CASES);
  });

  it('findet auch Belege jenseits der 200 neuesten über den Titel', async () => {
    const documents = Array.from({ length: 201 }, (_, n) => ({
      id: randomUUID(),
      tenantId: f.tenantId,
      clientId: f.clientId,
      title: n === 0 ? 'Bewirtung Gasthaus 100%' : `Schriftstück ${n}`,
      mimeType: 'application/pdf',
      classification: 'GENERAL' as const,
    }));
    await owner.document.createMany({ data: documents });
    await owner.documentVersion.createMany({
      data: documents.map((document, n) => ({
        documentId: document.id,
        versionNo: 1,
        storageBucket: 'general',
        storageKey: `pruefung/${document.id}.pdf`,
        sha256: Buffer.alloc(32, 1),
        sizeBytes: 12n,
        createdById: f.adminId,
        scanStatus: 'CLEAN' as const,
        scanCompletedAt: new Date(),
        createdAt: new Date(Date.UTC(2026, 0, 1, 0, n)),
      })),
    });
    const receipts = async (search: Record<string, string> = {}) => {
      const html = await render('staff', { kind: 'BEWIRTUNG', ...search });
      return { html, titles: [...html.matchAll(/>([^<>]+) · Version 1</g)].map((m) => m[1]) };
    };
    const newest = await receipts();
    expect(newest.titles).toHaveLength(200);
    expect(newest.titles).not.toContain('Bewirtung Gasthaus 100%');
    expect(newest.html).toContain('200 neuesten');
    // Prozentzeichen und Großschreibung sind Teil des Suchtexts, kein Muster.
    expect((await receipts({ documents: 'gasthaus 100%' })).titles).toEqual([
      'Bewirtung Gasthaus 100%',
    ]);
    expect((await receipts({ documents: '%' })).titles).toEqual(['Bewirtung Gasthaus 100%']);
    const none = await receipts({ documents: 'nicht vorhanden' });
    expect(none.titles).toEqual([]);
    expect(none.html).toContain('Keine Datei mit diesem Titel.');
  });

  it('öffnet weder fremde noch andersartige Vorgänge', async () => {
    const searches: Array<Record<string, string>> = [
      { id: revised },
      { id: oldest, kind: 'BEWIRTUNG' },
      { id: 'keine-kennung' },
    ];
    for (const search of searches)
      await anwendungAbgewiesen(render('staff', search), /NEXT_HTTP_ERROR_FALLBACK;404/);
  });
});
