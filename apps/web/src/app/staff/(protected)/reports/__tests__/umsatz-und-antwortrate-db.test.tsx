// Fachkatalog: INV-STORNO-REFERENCE-001, REQ-LIFECYCLE-001
//
// Auswertungsseite gegen PostgreSQL (App-Rolle): Der Umsatz des laufenden Jahres
// beginnt am 1. Januar der Kanzleizeit und zählt nur ausgestellte Rechnungen; die
// Antwortrate gilt für die Anforderungen der letzten 90 Tage. issue_date ist eine
// reine Datumsspalte: Die Prozesszeitzone (Produktion: Europe/Berlin, CI: UTC) darf
// das Ergebnis nicht verändern.
import { randomUUID } from 'node:crypto';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { PrismaClient } from '@taxtronik/db';
import { createVerifiedLegalEntityGwgFixture } from '../../../../../../../../packages/db/src/__tests__/gwg-test-fixture';

const h = vi.hoisted(() => ({ session: vi.fn() }));
vi.mock('@/server/auth/staff', () => ({ staffAuth: async () => null }));
vi.mock('@/server/auth/staff-page', () => ({ requireStaffPage: h.session }));
vi.mock('@/server/settings/module-page', () => ({ requireModulePage: async () => ({}) }));

import ReportsPage from '../page';

const enabled = process.env['DB_TESTS'] === '1';
if (!enabled && process.env['CI'] === 'true') {
  throw new Error('DB_TESTS=1 fehlt: in CI wird keine DB-Suite übersprungen.');
}

const PROZESS_TZ = process.env['TZ'];

async function seite(): Promise<Document> {
  const { JSDOM } = await vi.importActual<{
    JSDOM: new (html: string) => { window: { document: Document } };
  }>('jsdom');
  return new JSDOM(renderToStaticMarkup(await ReportsPage())).window.document;
}

/** Wert und Unterzeile einer Kennzahl. */
function kennzahl(document: Document, label: string): [string?, string?] {
  const karte = [...document.querySelectorAll('.card')].find(
    (el) => el.querySelector('p')?.textContent === label,
  );
  const texte = [...(karte?.querySelectorAll('p') ?? [])].map((p) => p.textContent ?? '');
  return [texte[1]?.replace(/\u00a0/g, ' '), texte[2]];
}

(enabled ? describe : describe.skip)('Auswertungen: Umsatz und Antwortrate (PostgreSQL)', () => {
  let db!: typeof import('@taxtronik/db');
  let owner!: PrismaClient;

  beforeAll(async () => {
    db = await import('@taxtronik/db');
    owner = db.prismaOwner;
    const suffix = randomUUID();
    const tenantId = (
      await owner.tenant.create({ data: { slug: `umsatz-${suffix}`, name: 'Kanzlei Beispiel' } })
    ).id;
    const staffId = (
      await owner.staffUser.create({
        data: {
          tenantId,
          email: `umsatz-${suffix}@example.test`,
          fullName: 'Anna Muster',
          passwordHash: 'x',
          roles: { create: { role: 'ADMIN' } },
        },
      })
    ).id;
    h.session.mockResolvedValue({
      user: { tenantId, staffId, roles: ['ADMIN'], permissions: [] },
    });
    const clientId = (
      await owner.client.create({ data: { tenantId, kind: 'JURPERS', name: 'Max Beispiel GmbH' } })
    ).id;
    await createVerifiedLegalEntityGwgFixture(owner, { tenantId, clientId, verifiedBy: staffId });
    await owner.client.update({ where: { id: clientId }, data: { allowActive: true } });

    const rechnung = async (number: string, issueDate: string, net: number, versendet: boolean) => {
      const { id } = await owner.invoice.create({
        data: {
          tenantId,
          clientId,
          number,
          subject: 'Beratung',
          issueDate: new Date(issueDate),
          dueDate: new Date(issueDate),
          netAmount: net,
          vatRate: 19,
          vatAmount: net * 0.19,
          totalAmount: net * 1.19,
          createdByStaff: staffId,
        },
      });
      if (versendet) {
        await owner.invoice.update({
          where: { id },
          data: { status: 'SENT', sentAt: new Date(`${issueDate}T10:00:00.000Z`) },
        });
      }
      return id;
    };
    await rechnung('RE-2025-1231', '2025-12-31', 10_000, true);
    await rechnung('RE-2026-0101', '2026-01-01', 1_000, true);
    await rechnung('RE-2026-1231', '2026-12-31', 200, true);
    await rechnung('RE-2026-ENTWURF', '2026-06-01', 500, false);
    const storniert = await rechnung('RE-2026-STORNO', '2026-05-01', 700, true);
    await owner.invoice.update({ where: { id: storniert }, data: { status: 'CANCELLED' } });
    await rechnung('RE-2027-0101', '2027-01-01', 30, true);

    const anforderung = (createdAt: string, status: 'OPEN' | 'CLOSED' | 'CANCELLED') =>
      owner.request.create({
        data: {
          tenantId,
          clientId,
          title: 'Belege',
          description: 'Bitte Belege senden.',
          createdByStaff: staffId,
          createdAt: new Date(createdAt),
          status,
        },
      });
    for (let i = 0; i < 9; i += 1) await anforderung('2025-06-01T10:00:00Z', 'CLOSED');
    await anforderung('2026-12-01T10:00:00Z', 'OPEN');
    await anforderung('2026-12-02T10:00:00Z', 'OPEN');
    await anforderung('2026-12-03T10:00:00Z', 'CLOSED');
    await anforderung('2026-12-04T10:00:00Z', 'CANCELLED');
  });

  afterEach(() => {
    vi.useRealTimers();
    process.env['TZ'] = PROZESS_TZ ?? 'UTC';
  });

  // Ausgestellte Rechnungen sind unlöschbar: Die Fixtures bleiben in der Wegwerf-Datenbank.
  afterAll(async () => {
    await Promise.all([owner?.$disconnect(), db?.prisma.$disconnect()]);
  });

  function uhr(instant: string, tz: string) {
    process.env['TZ'] = tz;
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(instant));
  }

  it.each(['Europe/Berlin', 'UTC'])(
    'zählt den 31.12. des Vorjahres und Entwürfe nicht zum Umsatz (Prozesszeitzone %s)',
    async (tz) => {
      uhr('2026-12-21T09:00:00.000Z', tz);
      const document = await seite();
      expect(kennzahl(document, 'Umsatz lfd. Jahr (netto)')).toEqual([
        '1.200 €',
        '2 Rechnungen, ohne Entwürfe und stornierte',
      ]);
      const rangliste = [...document.querySelectorAll('.card')].find((el) =>
        el.querySelector('h2')?.textContent?.includes('Umsatz im lfd. Jahr'),
      );
      expect(rangliste?.querySelector('li')?.textContent?.replace(/\u00a0/g, ' ')).toBe(
        'Max Beispiel GmbH1.200 €',
      );
      expect(rangliste?.textContent).toContain('ohne Entwürfe und stornierte');
    },
  );

  it.each(['Europe/Berlin', 'UTC'])(
    'beginnt das Jahr um 00:00 Uhr der Kanzleizeit (Prozesszeitzone %s)',
    async (tz) => {
      // In der Kanzlei ist bereits der 01.01.2027, 00:30 Uhr.
      uhr('2026-12-31T23:30:00.000Z', tz);
      expect(kennzahl(await seite(), 'Umsatz lfd. Jahr (netto)')).toEqual([
        '30 €',
        '1 Rechnung, ohne Entwürfe und stornierte',
      ]);
    },
  );

  it('rechnet die Antwortrate nur über die letzten 90 Tage ohne abgebrochene', async () => {
    uhr('2026-12-21T09:00:00.000Z', 'UTC');
    const document = await seite();
    expect(kennzahl(document, 'Antwortrate (90 Tage)')).toEqual([
      '33 %',
      '1 von 3 Anforderungen, ohne abgebrochene',
    ]);
    // Die Statusübersicht daneben zeigt weiter den gesamten Bestand.
    const status = [...document.querySelectorAll('.card')].find(
      (el) => el.querySelector('h2')?.textContent === 'Anforderungs-Status',
    );
    expect([...status!.querySelectorAll('.font-mono')].map((el) => el.textContent)).toEqual([
      '2',
      '0',
      '0',
      '10',
      '1',
    ]);
  });

  it('nennt ohne Anforderungen im Zeitraum keine Quote', async () => {
    uhr('2027-06-01T09:00:00.000Z', 'UTC');
    expect(kennzahl(await seite(), 'Antwortrate (90 Tage)')).toEqual([
      '—',
      'Keine Anforderungen im Zeitraum',
    ]);
  });
});
