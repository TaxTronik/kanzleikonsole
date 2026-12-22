// Fachkatalog: INV-DUE-OVERDUE-001, INV-STORNO-REFERENCE-001
//
// Portal-Startseite, Portal-Rechnungsliste und Auswertung gegen PostgreSQL mit
// storniertem Original und versendetem Korrekturbeleg: Der Korrekturbeleg ist
// keine Forderung. Die Uhr steht so, dass UTC und Kanzleizeit verschiedene Tage
// ergeben und der tägliche Statuswechsel noch aussteht.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { PrismaClient } from '@taxtronik/db';
import { createVerifiedLegalEntityGwgFixture } from '../../../../../../../packages/db/src/__tests__/gwg-test-fixture';

const h = vi.hoisted(() => ({ session: vi.fn() }));
vi.mock('@/server/auth/portal', () => ({ portalAuth: h.session }));
vi.mock('@/server/auth/staff', () => ({
  staffAuth: async () => null,
  fibuAuditorAuth: async () => null,
}));
vi.mock('@/server/settings/module-page', () => ({ requireModulePage: async () => ({}) }));
vi.mock('next/navigation', () => ({
  redirect: (href: string) => {
    throw new Error(`redirect:${href}`);
  },
  unstable_rethrow: () => undefined,
  unstable_isUnrecognizedActionError: () => false,
}));
vi.mock('@/components/document-actions', () => ({ DocumentActions: () => null }));

import { underPortalLayout } from '@/__tests__/portal-layout';
import PortalDashboardPage from '../dashboard/page';
import PortalInvoicesPage from '../invoices/page';
import { loadReports } from '../../../staff/(protected)/reports/data';

const enabled = process.env.DB_TESTS === '1';
if (!enabled && process.env.CI === 'true') {
  throw new Error('DB_TESTS=1 fehlt: in CI wird keine DB-Suite übersprungen.');
}

/** Ohne jsdom-Umgebung: Deren Bytefelder nimmt der Datenbanktreiber nicht an. */
async function seite(element: Promise<ReactElement>): Promise<Document> {
  const { JSDOM } = await vi.importActual<{
    JSDOM: new (html: string) => { window: { document: Document } };
  }>('jsdom');
  return new JSDOM(renderToStaticMarkup(await underPortalLayout(element))).window.document;
}

(enabled ? describe : describe.skip)('Korrekturbelege sind keine Forderung (PostgreSQL)', () => {
  let db!: typeof import('@taxtronik/db');
  let owner!: PrismaClient;
  let tenantId = '';
  let staffId = '';

  beforeAll(async () => {
    db = await import('@taxtronik/db');
    owner = db.prismaOwner;
    const suffix = randomUUID();
    tenantId = (
      await owner.tenant.create({
        data: { slug: `korrekturbeleg-${suffix}`, name: 'Kanzlei Beispiel' },
      })
    ).id;
    staffId = (
      await owner.staffUser.create({
        data: {
          tenantId,
          email: `korrekturbeleg-${suffix}@example.test`,
          fullName: 'Person Verwaltung',
          passwordHash: 'x',
          roles: { create: { role: 'ADMIN' } },
        },
      })
    ).id;
    const clientId = (
      await owner.client.create({ data: { tenantId, kind: 'JURPERS', name: 'Max Beispiel GmbH' } })
    ).id;
    await createVerifiedLegalEntityGwgFixture(owner, { tenantId, clientId, verifiedBy: staffId });
    await owner.client.update({ where: { id: clientId }, data: { allowActive: true } });
    const contact = await owner.clientContact.create({
      data: {
        tenantId,
        clientId,
        email: `anna.muster-${suffix}@example.test`,
        fullName: 'Anna Muster',
      },
    });

    const beleg = async (
      number: string,
      over: { net: number; dueDate?: string; status?: 'CANCELLED'; stornoOfId?: string },
    ) => {
      const { id } = await owner.invoice.create({
        data: {
          tenantId,
          clientId,
          number,
          subject: 'Beratung',
          issueDate: new Date('2026-08-01'),
          dueDate: new Date(over.dueDate ?? '2026-08-15'),
          netAmount: over.net,
          vatRate: 19,
          vatAmount: over.net * 0.19,
          totalAmount: over.net * 1.19,
          stornoOfId: over.stornoOfId,
          createdByStaff: staffId,
        },
      });
      await owner.invoice.update({
        where: { id },
        data: { status: 'SENT', sentAt: new Date('2026-08-01T10:00:00.000Z') },
      });
      if (over.status) await owner.invoice.update({ where: { id }, data: { status: over.status } });
      return id;
    };
    const original = await beleg('RE-STORNIERT', { net: 1000, status: 'CANCELLED' });
    await beleg('RE-KORREKTUR', { net: -1000, stornoOfId: original });
    await beleg('RE-FAELLIG', { net: 200, dueDate: '2026-08-31' });
    await beleg('RE-OFFEN', { net: 300, dueDate: '2026-09-01' });
    h.session.mockResolvedValue({
      user: { tenantId, contactId: contact.id, clientId, fullName: contact.fullName },
    });
  }, 60_000);

  beforeEach(() => {
    // 31.08.2026 22:30 Uhr UTC ist in der Kanzlei der 01.09.2026, 00:30 Uhr.
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-08-31T22:30:00.000Z'));
    return () => vi.useRealTimers();
  });

  // Ausgestellte Rechnungen sind unlöschbar: Die Fixtures bleiben in der Wegwerf-Datenbank.
  afterAll(async () => {
    await Promise.all([owner?.$disconnect(), db?.prisma.$disconnect()]);
  });

  it('führt auf der Portal-Startseite nur offene Rechnungen und deren Fälligkeit', async () => {
    const container = await seite(PortalDashboardPage());
    const karte = [...container.querySelectorAll('.card')].find(
      (el) => el.querySelector('h2')?.textContent === 'Offene Rechnungen',
    )!;
    expect(karte.querySelector('.badge-yellow')?.textContent).toBe('2');
    const zeilen = [...karte.querySelectorAll('li')].map((el) => ({
      nummer: /RE-[A-Z]+/.exec(el.textContent ?? '')?.[0],
      ueberfaellig: el.querySelector('.badge-red') !== null,
    }));
    expect(zeilen).toEqual([
      { nummer: 'RE-FAELLIG', ueberfaellig: true },
      { nummer: 'RE-OFFEN', ueberfaellig: false },
    ]);
  });

  it('kennzeichnet Korrekturbelege in der Portal-Liste und nennt keine Fälligkeit', async () => {
    const container = await seite(PortalInvoicesPage({ searchParams: Promise.resolve({}) }));
    for (const selector of ['ul.md\\:hidden > li', 'tbody > tr']) {
      const zeilen = [...container.querySelectorAll(selector)];
      expect(zeilen).toHaveLength(4);
      const korrektur = zeilen.find((el) => el.textContent?.includes('RE-KORREKTUR'))!;
      expect(korrektur.querySelector('[class^="badge-"]')?.textContent).toBe('Korrekturbeleg');
      expect(korrektur.textContent).not.toContain('15.8.2026');
      const offen = zeilen.find((el) => el.textContent?.includes('RE-OFFEN'))!;
      expect(offen.querySelector('[class^="badge-"]')?.textContent).toBe('Offen');
      expect(offen.textContent).toContain('1.9.2026');
    }
  });

  it('zeigt Korrekturbelege nicht unter dem Status „Offen“', async () => {
    const container = await seite(
      PortalInvoicesPage({ searchParams: Promise.resolve({ status: 'SENT' }) }),
    );
    expect(container.querySelector('tbody')?.textContent).not.toContain('RE-KORREKTUR');
    expect(container.querySelector('tbody')?.textContent).toContain('RE-OFFEN');
  });

  it('mindert die offenen Beträge der Auswertung nicht', async () => {
    const { billing } = await db.withTenantContext(
      { tenantId, actorId: staffId, actorType: 'STAFF' },
      (tx) => loadReports(tx, true, {}),
    );
    const summen = Object.fromEntries(
      billing!.invoiceStatusSums.map((s) => [
        s.status,
        [s._count._all, Number(s._sum.totalAmount)],
      ]),
    );
    expect(summen).toEqual({ SENT: [2, 595], CANCELLED: [1, 1190] });
  });
});
