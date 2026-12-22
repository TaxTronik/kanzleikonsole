// Fachkatalog: ACCESS-SEARCH-SCOPE-001
//
// Suchbegriffe der Listen gelten wörtlich: „%“, „_“ und „\“ sind in ILIKE
// Metazeichen. Jede Liste enthält zu jedem Begriff einen Eintrag, der ihn
// wörtlich trägt, und einen, den nur das unmaskierte Muster träfe. Geprüft über
// die Einstiege der Oberfläche gegen PostgreSQL (App-Rolle). Läuft nur mit
// DB_TESTS=1.
import { randomUUID } from 'node:crypto';
import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { TxClient } from '@taxtronik/db';
import type { StaffSession } from '@/server/auth/staff';

const h = vi.hoisted(() => ({ staff: vi.fn() }));
vi.mock('@/server/auth/staff', () => ({ staffAuth: h.staff }));
vi.mock('@/server/auth/staff-page', () => ({ requireStaffPage: h.staff }));
vi.mock('@/server/auth/portal', () => ({ portalAuth: vi.fn() }));
vi.mock('@/server/settings/module-page', () => ({ requireModulePage: async () => ({}) }));
vi.mock('@/components/quick-request-dialog', () => ({ QuickRequestDialog: () => null }));
vi.mock('@/components/document-explorer', () => ({
  DocumentExplorer: ({ entries }: { entries: Array<{ title?: string }> }) =>
    entries.map((entry) => entry.title).join('\n'),
}));
vi.mock('next/navigation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/navigation')>()),
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
}));
vi.mock('@/components/saved-views', () => ({ SavedViews: () => null }));
vi.mock('@/components/recent-clients', () => ({ RecentClients: () => null }));
vi.mock('@/app/staff/(protected)/requests/bulk-toolbar', () => ({ BulkToolbar: () => null }));
vi.mock('@/app/staff/(protected)/clients/[id]/requests/actions', () => ({
  createQuickRequestAction: vi.fn(),
}));

import { loadClientDocumentsPage } from '@/app/staff/(protected)/clients/[id]/_data';
import ClientsPage from '@/app/staff/(protected)/clients/page';
import DocumentsPage from '@/app/staff/(protected)/documents/page';
import StaffInboxPage from '@/app/staff/(protected)/inbox/page';
import KnowledgePage from '@/app/staff/(protected)/knowledge/page';
import RemindersPage from '@/app/staff/(protected)/reminders/page';
import RequestsOverviewPage from '@/app/staff/(protected)/requests/page';
import TaxDeadlineGroupPage from '@/app/staff/(protected)/tax-deadlines/group/page';
import TaxDeadlinesPage from '@/app/staff/(protected)/tax-deadlines/page';
import { loadScopeDocumentsTx } from '@/server/documents/title-search';
import { listPortalInboxThreadsTx, listStaffInboxThreadsTx } from '@/server/inbox/queries';
import { loadReminderOverview } from '@/server/reminders/queries';

const enabled = process.env['DB_TESTS'] === '1';
if (!enabled && process.env['CI'] === 'true') {
  throw new Error('DB_TESTS=1 fehlt: in CI wird keine DB-Suite übersprungen.');
}

/** Suchbegriff, wörtlicher Treffer, Treffer nur des unmaskierten Musters. */
const BEGRIFFE = [
  ['50%G', 'Rabatt 50%GmbH', 'Rabatt 500 GmbH'],
  ['kunde_1', 'Kunde_1 GmbH', 'Kunde-1 GmbH'],
  ['C:\\Akten', 'Ablage C:\\Akten GmbH', 'Ablage C:Akten GmbH'],
] as const;
const TITEL = BEGRIFFE.flatMap(([, wortlich, muster]) => [wortlich, muster]);

const suche = (begriff: string) => Promise.resolve({ q: begriff });

/** Die Testnamen, die im gerenderten Seiteninhalt vorkommen. */
async function namen(element: Promise<ReactElement>): Promise<string[]> {
  const { JSDOM } = await vi.importActual<{
    JSDOM: new (html: string) => { window: { document: Document } };
  }>('jsdom');
  const text = new JSDOM(renderToStaticMarkup(await element)).window.document.body.textContent;
  return TITEL.filter((titel) => text.includes(titel));
}

(enabled ? describe : describe.skip)('Suchbegriffe gelten in jeder Liste wörtlich', () => {
  let db: typeof import('@taxtronik/db');
  let tenantId = '';
  let staffId = '';
  let clientId = '';
  let contactId = '';
  const ctx = () => ({ tenantId, actorId: staffId, actorType: 'STAFF' as const });
  const alsKanzlei = <T,>(run: (tx: TxClient) => Promise<T>) => db.withTenantContext(ctx(), run);
  const sitzung = async () => (await h.staff()) as StaffSession;

  beforeAll(async () => {
    db = await import('@taxtronik/db');
    const owner = db.prismaOwner;
    tenantId = (
      await owner.tenant.create({ data: { slug: `suche-${randomUUID()}`, name: 'Suche' } })
    ).id;
    await owner.tenantSetting.create({
      data: { tenantId, key: 'portal.features', value: { clientInbox: true } },
    });
    staffId = (
      await owner.staffUser.create({
        data: {
          tenantId,
          email: `${randomUUID()}@example.test`,
          fullName: 'Anna Muster',
          passwordHash: 'unused',
          roles: { create: { role: 'ADMIN' } },
        },
      })
    ).id;
    h.staff.mockResolvedValue({ user: { tenantId, staffId, roles: ['ADMIN'], permissions: [] } });

    // Gegenstand ist die Suche: Bestand ohne den GwG-Aktivierungsweg anlegen.
    await owner.$transaction(async (tx) => {
      await tx.$executeRaw`SET LOCAL session_replication_role = replica`;
      const mandant = async (name: string) =>
        (await tx.client.create({ data: { tenantId, kind: 'JURPERS', name, allowActive: true } }))
          .id;
      clientId = await mandant('Max Beispiel');
      contactId = (
        await tx.clientContact.create({
          data: {
            tenantId,
            clientId,
            email: `${randomUUID()}@example.test`,
            fullName: 'Max Beispiel',
          },
        })
      ).id;
      for (const [index, titel] of TITEL.entries()) {
        await tx.taxDeadline.create({
          data: {
            tenantId,
            clientId: await mandant(titel),
            kind: 'USTA_MONATLICH',
            period: '2099-01',
            dueDate: new Date('2099-02-10'),
          },
        });
        await tx.request.create({
          data: { tenantId, clientId, title: titel, description: 'x', createdByStaff: staffId },
        });
        await tx.clientReminder.create({
          data: {
            tenantId,
            clientId,
            ticketNumber: index + 1,
            subject: titel,
            dueDate: new Date('2099-01-01'),
            createdByStaff: staffId,
          },
        });
        await tx.document.create({
          data: {
            tenantId,
            clientId,
            title: titel,
            classification: 'GENERAL',
            mimeType: 'application/pdf',
          },
        });
        await tx.portalInboxThread.create({
          data: { tenantId, clientId, subject: titel, createdByContactId: contactId },
        });
      }
    });
  });

  afterAll(async () => {
    if (tenantId) {
      await db.prismaOwner.$transaction(async (tx) => {
        await tx.$executeRaw`SET LOCAL session_replication_role = replica`;
        await tx.portalInboxThread.deleteMany({ where: { tenantId } });
        await tx.document.deleteMany({ where: { tenantId } });
      });
      await db.prismaOwner.tenant.delete({ where: { id: tenantId } });
    }
    await Promise.all([db.prismaOwner.$disconnect(), db.prisma.$disconnect()]);
  });

  const EINSTIEGE: Array<[string, (begriff: string) => Promise<string[]>]> = [
    ['Mandantenliste', (q) => namen(ClientsPage({ searchParams: suche(q) }))],
    ['Anforderungsliste', (q) => namen(RequestsOverviewPage({ searchParams: suche(q) }))],
    [
      'Steuertermine',
      (q) => namen(TaxDeadlinesPage({ searchParams: Promise.resolve({ view: 'list', q }) })),
    ],
    [
      'Steuertermine je Gruppe',
      (q) =>
        namen(
          TaxDeadlineGroupPage({
            searchParams: Promise.resolve({ kind: 'USTA_MONATLICH', period: '2099-01', q }),
          }),
        ),
    ],
    [
      'Wiedervorlagen',
      async (q) =>
        (
          await loadReminderOverview(ctx(), await sitzung(), { scope: 'alle', status: 'open', q })
        ).rows.map((row) => row.subject),
    ],
    [
      'Dokumente im Mandanten',
      async (q) =>
        (await loadClientDocumentsPage(ctx(), await sitzung(), clientId, {
          page: 1,
          deleted: false,
          folder: 'all',
          q,
        }))!.documents.map((doc) => doc.title),
    ],
    [
      'Dokumentenseite',
      async (q) =>
        (
          await alsKanzlei((tx) =>
            loadScopeDocumentsTx(tx, {
              tenantId,
              clientId,
              folderId: null,
              deleted: false,
              q,
              cap: 100,
            }),
          )
        ).docs.map((doc) => doc.title),
    ],
    [
      'Posteingang der Kanzlei',
      async (q) => {
        const session = await sitzung();
        const { items } = await alsKanzlei((tx) =>
          listStaffInboxThreadsTx(tx, session, { scope: 'all', query: q }),
        );
        return items.map((item) => item.subject);
      },
    ],
    [
      'Posteingang im Portal',
      async (q) =>
        (
          await db.withTenantContext(
            { tenantId, actorId: contactId, actorType: 'CLIENT_CONTACT' },
            (tx) => listPortalInboxThreadsTx(tx, { tenantId, clientId, contactId }, { query: q }),
          )
        ).items.map((item) => item.subject),
    ],
  ];

  it.each(EINSTIEGE)('%s', async (_name, finde) => {
    const gefunden: Record<string, string[]> = {};
    for (const [begriff] of BEGRIFFE) gefunden[begriff] = await finde(begriff);
    expect(gefunden).toEqual(
      Object.fromEntries(BEGRIFFE.map(([begriff, wortlich]) => [begriff, [wortlich]])),
    );
    // Ein gewöhnlicher Teilbegriff findet weiter alle passenden Einträge.
    expect((await finde('gmbh')).sort()).toEqual([...TITEL].sort());
  });

  // Next reicht einen doppelten Parameter als Feld weiter; an einem Nullbyte
  // (%00) bricht PostgreSQL mit einem Fehler ab.
  type Adresse = Record<string, string | string[]>;
  const SEITEN: Array<[string, (q: string | string[]) => Promise<ReactElement>]> = [
    ['Mandantenliste', (q) => seite(ClientsPage, { q })],
    ['Anforderungsliste', (q) => seite(RequestsOverviewPage, { q })],
    ['Steuertermine', (q) => seite(TaxDeadlinesPage, { view: 'list', q })],
    [
      'Steuertermine je Gruppe',
      (q) => seite(TaxDeadlineGroupPage, { kind: 'USTA_MONATLICH', period: '2099-01', q }),
    ],
    ['Wiedervorlagen', (q) => seite(RemindersPage, { scope: 'alle', status: 'open', q })],
    ['Dokumentenseite', (q) => seite(DocumentsPage, { type: 'JURPERS', client: clientId, q })],
    ['Posteingang der Kanzlei', (q) => seite(StaffInboxPage, { scope: 'all', q })],
  ];

  /** Seite mit der Adresse, wie sie Next zur Laufzeit übergibt. */
  function seite<P extends object>(
    Page: (props: { searchParams: Promise<P> }) => Promise<ReactElement>,
    adresse: Adresse,
  ): Promise<ReactElement> {
    return Page({ searchParams: Promise.resolve(adresse as P) });
  }

  it.each(SEITEN)('%s: doppelter Parameter und Nullbyte', async (_name, zeige) => {
    const [begriff, wortlich] = BEGRIFFE[0];
    expect(await namen(zeige([begriff, 'anderer Begriff']))).toEqual([wortlich]);
    expect(await namen(zeige(`${begriff}\0`))).toEqual([wortlich]);
    expect((await namen(zeige('\0'))).sort()).toEqual([...TITEL].sort());
  });

  it('Wissensdatenbank: doppelter Parameter und Nullbyte', async () => {
    for (const q of [['Muster', 'Beispiel'], 'Muster\0', '\0'])
      await expect(seite(KnowledgePage, { q })).resolves.toBeTruthy();
  });
});
