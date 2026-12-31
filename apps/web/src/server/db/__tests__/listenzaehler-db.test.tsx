// Fachkatalog: ACCESS-CLIENT-MODE-001, ACCESS-SEARCH-SCOPE-001
//
// Zähler der Mandanten-, Anforderungs- und Wiedervorlagenliste sowie der
// Portalliste gegen PostgreSQL (App- und Portalrolle): Sie zählen nur für die geladenen
// Zeilen (server/db/counts-by.ts) und lassen Papierkorb, ehemalige Kontakte und
// nicht zugängliche Folgetickets aus. Läuft nur mit DB_TESTS=1.
import { portalmodul } from '@taxtronik/db/testing/zwei-prozesse';
import { randomUUID } from 'node:crypto';
import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { dbSuite } from '@taxtronik/db/testing/db-suite';
import { ohneSchutztrigger } from '@taxtronik/db/testing/admin-verbindung';
import type { StaffSession } from '@/server/auth/staff';

const h = vi.hoisted(() => ({ staff: vi.fn(), portal: vi.fn() }));
vi.mock('@/app/portal/(protected)/requests/page', (laden) => portalmodul(laden));
vi.mock('@/server/auth/staff', () => ({ staffAuth: h.staff }));
vi.mock('@/server/auth/staff-page', () => ({ requireStaffPage: h.staff }));
vi.mock('@/server/auth/portal', () => ({ portalAuth: h.portal }));
vi.mock('@/server/settings/module-page', () => ({ requireStaffModulePage: async () => ({}) }));
vi.mock('@/components/quick-request-dialog', () => ({ QuickRequestDialog: () => null }));
vi.mock('@/components/saved-views', () => ({ SavedViews: () => null }));
vi.mock('@/components/recent-clients', () => ({ RecentClients: () => null }));
vi.mock('@/app/staff/(protected)/requests/bulk-toolbar', () => ({ BulkToolbar: () => null }));
vi.mock('@/app/staff/(protected)/clients/[id]/requests/actions', () => ({
  createQuickRequestAction: vi.fn(),
}));

import { underPortalLayout } from '@/__tests__/portal-layout';
import ClientsPage from '@/app/staff/(protected)/clients/page';
import RequestsOverviewPage from '@/app/staff/(protected)/requests/page';
import PortalRequestsPage from '@/app/portal/(protected)/requests/page';
import { loadReminderOverview } from '@/server/reminders/queries';

async function dokument(element: Promise<ReactElement>): Promise<Document> {
  const { JSDOM } = await vi.importActual<{
    JSDOM: new (html: string) => { window: { document: Document } };
  }>('jsdom');
  return new JSDOM(renderToStaticMarkup(await element)).window.document;
}

/** Zelle der Tabellenzeile, deren Text `name` enthält. */
function zelle(document: Document, name: string, index: number): string | undefined {
  const zeile = [...document.querySelectorAll('tbody tr')].find((tr) =>
    tr.textContent?.includes(name),
  );
  return zeile?.querySelectorAll('td')[index]?.textContent ?? undefined;
}

dbSuite('Listenzähler gegen PostgreSQL', () => {
  let db: typeof import('@taxtronik/db');
  let owner: typeof import('@taxtronik/db/owner-client').prismaOwner;
  let tenantId = '';
  let staffId = '';

  beforeAll(async () => {
    db = await import('@taxtronik/db');
    ({ prismaOwner: owner } = await import('@taxtronik/db/owner-client'));
    tenantId = (
      await owner.tenant.create({ data: { slug: `zaehler-${randomUUID()}`, name: 'Zähler' } })
    ).id;
    staffId = (
      await owner.staffUser.create({
        data: {
          tenantId,
          email: `${randomUUID()}@example.test`,
          fullName: 'Anna Muster',
          passwordHash: 'unused',
          roles: { create: { role: 'EMPLOYEE' } },
        },
      })
    ).id;
    const user = { tenantId, staffId, roles: ['EMPLOYEE'], permissions: [] };
    h.staff.mockResolvedValue({ user });

    const mandant = (name: string, vertraulich = false) =>
      owner.client.create({ data: { tenantId, kind: 'JURPERS', name, vertraulich } });
    const [eins, zwei, geheim] = [
      await mandant('Beispiel Eins GmbH'),
      await mandant('Beispiel Zwei GmbH'),
      await mandant('Beispiel Vertraulich GmbH', true),
    ];
    const kontakt = await owner.clientContact.create({
      data: {
        tenantId,
        clientId: eins.id,
        email: `${randomUUID()}@example.test`,
        fullName: 'Max Beispiel',
      },
    });
    h.portal.mockResolvedValue({
      user: { tenantId, clientId: eins.id, contactId: kontakt.id, fullName: 'Max Beispiel' },
    });

    const wiedervorlage = (subject: string, clientId: string, predecessorId?: string) =>
      owner.clientReminder.create({
        data: {
          tenantId,
          clientId,
          subject,
          dueDate: new Date('2026-12-31'),
          createdByStaff: staffId,
          predecessorId,
        },
      });
    const ticket = await wiedervorlage('Ticket mit Verlauf', eins.id);
    await wiedervorlage('Folgeticket', zwei.id, ticket.id);
    await wiedervorlage('Folgeticket eines vertraulichen Mandanten', geheim.id, ticket.id);
    for (const body of ['Notiz eins', 'Notiz zwei']) {
      await owner.clientReminderNote.create({
        data: { tenantId, reminderId: ticket.id, body, staffId },
      });
    }

    // Nur die Zählung ist Gegenstand: Bestand ohne den GwG-Aktivierungsweg anlegen.
    await ohneSchutztrigger(async (tx) => {
      await tx.client.update({ where: { id: eins.id }, data: { allowActive: true } });
      const beleg = (title: string, over: { reminderId?: string; deletedAt?: Date } = {}) =>
        tx.document.create({
          data: {
            tenantId,
            clientId: eins.id,
            title,
            classification: 'GENERAL',
            mimeType: 'application/pdf',
            ...over,
          },
        });
      await beleg('Beleg');
      await beleg('Anlage', { reminderId: ticket.id });
      await beleg('Gelöschte Anlage', { reminderId: ticket.id, deletedAt: new Date() });

      const anforderung = async (title: string, clientId: string, antworten: number) => {
        const { id } = await tx.request.create({
          data: {
            tenantId,
            clientId,
            title,
            description: 'Bitte senden.',
            createdByStaff: staffId,
          },
        });
        for (let i = 0; i < antworten; i += 1) {
          await tx.requestResponse.create({
            data: {
              requestId: id,
              authorType: 'STAFF',
              authorId: staffId,
              message: `Antwort ${i}`,
            },
          });
        }
      };
      await anforderung('Kontoauszüge', eins.id, 3);
      await anforderung('Mietvertrag', eins.id, 0);
      await anforderung('Fahrtenbuch', zwei.id, 1);
    });
  });

  afterAll(async () => {
    if (tenantId) {
      await ohneSchutztrigger(async (tx) => {
        await tx.document.deleteMany({ where: { tenantId } });
      });
      await owner.tenant.delete({ where: { id: tenantId } });
    }
    await Promise.all([owner.$disconnect(), db.prisma.$disconnect()]);
  });

  it('Mandantenliste: Dokumente ohne Papierkorb', async () => {
    const seite = await dokument(ClientsPage({ searchParams: Promise.resolve({}) }));
    const spalte = [...seite.querySelectorAll('thead th')].findIndex(
      (th) => th.textContent === 'Dokumente',
    );
    expect(zelle(seite, 'Beispiel Eins GmbH', spalte)).toBe('2');
    expect(zelle(seite, 'Beispiel Zwei GmbH', spalte)).toBe('0');
    expect(seite.body.textContent).not.toContain('Vertraulich');
  });

  it('Anforderungslisten von Kanzlei und Portal: Antworten je Anforderung', async () => {
    const kanzlei = await dokument(RequestsOverviewPage({ searchParams: Promise.resolve({}) }));
    const spalte = [...kanzlei.querySelectorAll('thead th')].findIndex(
      (th) => th.textContent === 'Antw.',
    );
    expect(
      ['Kontoauszüge', 'Mietvertrag', 'Fahrtenbuch'].map((titel) => zelle(kanzlei, titel, spalte)),
    ).toEqual(['3', '0', '1']);

    const portal = await dokument(
      underPortalLayout(PortalRequestsPage({ searchParams: Promise.resolve({}) })),
    );
    const zeilen = [...portal.querySelectorAll('li')].map((li) => li.textContent);
    expect(zeilen.find((text) => text?.includes('Kontoauszüge'))).toContain('3 Antworten');
    expect(zeilen.find((text) => text?.includes('Mietvertrag'))).toContain('0 Antworten');
  });

  it('Wiedervorlagen: Notizen, vorhandene Anlagen und zugängliche Folgetickets', async () => {
    const { rows } = await loadReminderOverview(
      { tenantId, actorId: staffId, actorType: 'STAFF' },
      (await h.staff()) as StaffSession,
      { scope: 'alle', status: 'open' },
    );
    const zaehler = (subject: string) => {
      const row = rows.find((r) => r.subject === subject);
      return row && [row.noteCount, row.attachmentCount, row.successorCount];
    };
    expect(zaehler('Ticket mit Verlauf')).toEqual([2, 1, 1]);
    expect(zaehler('Folgeticket')).toEqual([0, 0, 0]);
    expect(rows).toHaveLength(2);
  });
});
