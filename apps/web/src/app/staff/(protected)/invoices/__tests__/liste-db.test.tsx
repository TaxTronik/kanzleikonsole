// Fachkatalog: INV-STORNO-REFERENCE-001
//
// Rechnungsliste gegen PostgreSQL: Reihenfolge nach Rechnungsdatum, lückenloses
// Blättern über gleiche Tage hinweg, ungültige Cursor und Korrekturbelege ohne
// Fälligkeit.
import { randomUUID } from 'node:crypto';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { PrismaClient } from '@taxtronik/db';
import { createVerifiedLegalEntityGwgFixture } from '../../../../../../../../packages/db/src/__tests__/gwg-test-fixture';

const h = vi.hoisted(() => ({ session: vi.fn() }));
vi.mock('@/server/auth/staff-page', () => ({ requireStaffPage: h.session }));
vi.mock('@/server/settings/module-page', () => ({ requireModulePage: async () => ({}) }));
vi.mock('@/server/auth/staff', () => ({
  staffAuth: async () => null,
  fibuAuditorAuth: async () => null,
}));

import InvoicesPage from '../page';

const enabled = process.env.DB_TESTS === '1';
if (!enabled && process.env.CI === 'true') {
  throw new Error('DB_TESTS=1 fehlt: in CI wird keine DB-Suite übersprungen.');
}

(enabled ? describe : describe.skip)('Rechnungsliste (PostgreSQL)', () => {
  let owner!: PrismaClient;
  let app!: PrismaClient;
  /** Sollreihenfolge: Rechnungsdatum absteigend, am selben Tag nach ID absteigend. */
  let soll: string[] = [];
  let anlegen!: (number: string, stornoOfId?: string) => Promise<string>;

  beforeAll(async () => {
    const db = await import('@taxtronik/db');
    owner = db.prismaOwner;
    app = db.prisma;
    const suffix = randomUUID();
    const tenantId = (
      await owner.tenant.create({
        data: { slug: `rechnungsliste-${suffix}`, name: 'Kanzlei Beispiel' },
      })
    ).id;
    const staffId = (
      await owner.staffUser.create({
        data: {
          tenantId,
          email: `rechnungsliste-${suffix}@example.test`,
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
    // 120 Rechnungen an sechs Tagen, je 20 mit gleichem Datum und zufälliger ID:
    // Beide Seitenwechsel (nach 50 und 100) liegen mitten in einem Tag.
    const rechnungen = Array.from({ length: 120 }, (_, index) => ({
      id: randomUUID(),
      number: `RE-${String(index + 1).padStart(3, '0')}`,
      issueDate: new Date(Date.UTC(2026, 7, 1 + (index % 6))),
    }));
    await owner.invoice.createMany({
      data: rechnungen.map((r) => ({
        ...r,
        tenantId,
        clientId,
        subject: 'Beratung',
        dueDate: new Date('2026-09-20'),
        netAmount: 100,
        vatRate: 19,
        vatAmount: 19,
        totalAmount: 119,
        createdByStaff: staffId,
      })),
    });
    anlegen = async (number, stornoOfId) => {
      const betrag = stornoOfId ? -1 : 1;
      const { id } = await owner.invoice.create({
        data: {
          tenantId,
          clientId,
          number,
          stornoOfId,
          subject: 'Beratung',
          issueDate: new Date('2026-08-07'),
          dueDate: new Date('2026-09-20'),
          netAmount: 100 * betrag,
          vatRate: 19,
          vatAmount: 19 * betrag,
          totalAmount: 119 * betrag,
          createdByStaff: staffId,
        },
      });
      await owner.invoice.update({ where: { id }, data: { status: 'SENT', sentAt: new Date() } });
      return id;
    };
    soll = [...rechnungen]
      .sort((a, b) => b.issueDate.getTime() - a.issueDate.getTime() || (a.id < b.id ? 1 : -1))
      .map((r) => r.number);
    h.session.mockResolvedValue({
      user: { tenantId, staffId, roles: ['ADMIN'], permissions: [] },
    });
  }, 60_000);

  afterAll(async () => {
    await Promise.all([owner?.$disconnect(), app?.$disconnect()]);
  });

  async function seite(cursor?: string) {
    const html = renderToStaticMarkup(
      await InvoicesPage({ searchParams: Promise.resolve({ status: 'DRAFT', cursor }) }),
    );
    return {
      nummern: [...html.matchAll(/>(RE-\d{3})</g)].map((m) => m[1]!),
      weiter: /cursor=([^"&]+)/.exec(html)?.[1],
      ersteSeite: html.includes('Erste Seite'),
      treffer: /([\d.]+) Treffer/.exec(html)?.[1],
    };
  }

  it('zeigt die neuesten Rechnungen zuerst und blättert ohne Lücke und Dopplung', async () => {
    const gesehen: string[] = [];
    const laengen: number[] = [];
    let cursor: string | undefined;
    do {
      const aktuell = await seite(cursor);
      expect(aktuell.treffer).toBe('120');
      expect(aktuell.ersteSeite).toBe(cursor !== undefined);
      gesehen.push(...aktuell.nummern);
      laengen.push(aktuell.nummern.length);
      cursor = aktuell.weiter && decodeURIComponent(aktuell.weiter);
    } while (cursor && laengen.length < 10);
    expect(laengen).toEqual([50, 50, 20]);
    expect(gesehen).toEqual(soll);
  });

  it('nennt für einen Korrekturbeleg keine Fälligkeit', async () => {
    await anlegen('KB-2', await anlegen('RE-ORIGINAL'));
    const html = renderToStaticMarkup(
      await InvoicesPage({ searchParams: Promise.resolve({ status: 'SENT' }) }),
    );
    const zellen = (nummer: string) =>
      [
        ...html
          .split(`>${nummer}<`)[1]!
          .split('</tr>')[0]!
          .matchAll(/<td[^>]*>([^<]*)</g),
      ].map((m) => m[1]);
    // Mandant, Rechnungsdatum, Fälligkeit
    expect(zellen('RE-ORIGINAL').slice(0, 3)).toEqual([
      'Max Beispiel GmbH',
      '7.8.2026',
      '20.9.2026',
    ]);
    expect(zellen('KB-2').slice(0, 3)).toEqual(['Max Beispiel GmbH', '7.8.2026', '—']);
  });

  it.each([
    'kein-cursor',
    '11111111-1111-4111-8111-111111111111',
    '2026-02-31_11111111-1111-4111-8111-111111111111',
    '2026-08-03_unbekannt',
    '',
  ])('beginnt bei ungültigem Cursor „%s“ auf der ersten Seite', async (cursor) => {
    const aktuell = await seite(cursor);
    expect(aktuell.nummern).toEqual(soll.slice(0, 50));
    expect(aktuell.ersteSeite).toBe(false);
  });
});
