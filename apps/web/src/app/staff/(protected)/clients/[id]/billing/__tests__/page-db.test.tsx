// Fachkatalog: INV-TIME-ENTRY-CLAIM-001
//
// Vollprüfung 2026-12-21 (N125): Die Tabelle zeigte je Zeiteintrag einen
// „Stundensatz“, der nirgends erfasst werden konnte und immer „Default“ lautete.
// Der Satz gilt für die ganze Rechnung und steht im Formular darunter. Seite
// gegen PostgreSQL unter der App-Rolle; ersetzt sind Anmeldung und Modulschalter.
import { randomUUID } from 'node:crypto';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { dbSuite } from '@taxtronik/db/testing/db-suite';
import type { PrismaClient } from '@taxtronik/db';

const m = vi.hoisted(() => ({ staff: null as unknown }));
vi.mock('next/navigation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/navigation')>()),
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }),
}));
vi.mock('@/server/auth/staff', () => ({
  staffAuth: async () => m.staff,
  fibuAuditorAuth: async () => null,
}));
vi.mock('@/server/auth/staff-page', () => ({ requireStaffPage: async () => m.staff }));
vi.mock('@/server/settings/module-page', () => ({ requireStaffModulePage: async () => undefined }));

import ClientBillingPage from '../page';

dbSuite('Stunden abrechnen (PostgreSQL)', () => {
  let owner!: PrismaClient;
  let app!: PrismaClient;
  let clientId = '';

  beforeAll(async () => {
    ({ prisma: app } = await import('@taxtronik/db'));
    ({ prismaOwner: owner } = await import('@taxtronik/db/owner-client'));
    const suffix = randomUUID();
    const tenantId = (
      await owner.tenant.create({ data: { slug: `stunden-${suffix}`, name: 'Kanzlei Beispiel' } })
    ).id;
    const staffId = (
      await owner.staffUser.create({
        data: {
          tenantId,
          email: `stunden-${suffix}@example.test`,
          fullName: 'Anna Muster',
          passwordHash: 'x',
          roles: { create: { role: 'ADMIN' } },
        },
      })
    ).id;
    clientId = (
      await owner.client.create({ data: { tenantId, kind: 'JURPERS', name: 'Max Beispiel GmbH' } })
    ).id;
    await owner.timeEntry.create({
      data: {
        tenantId,
        staffId,
        clientId,
        description: 'Telefonberatung',
        startedAt: new Date('2026-12-01T09:00:00Z'),
        endedAt: new Date('2026-12-01T10:30:00Z'),
      },
    });
    m.staff = {
      user: {
        id: staffId,
        staffId,
        tenantId,
        fullName: 'Anna Muster',
        roles: ['ADMIN'],
        permissions: [],
        accountKind: 'STAFF',
      },
    };
  });

  afterAll(async () => {
    await Promise.all([owner?.$disconnect(), app?.$disconnect()]);
  });

  it('zeigt je Eintrag Datum, Beschreibung, Person und Stunden, aber keinen Satz', async () => {
    const html = renderToStaticMarkup(
      await ClientBillingPage({ params: Promise.resolve({ id: clientId }) }),
    );
    const zellen = (tag: 'th' | 'td') =>
      [...html.matchAll(new RegExp(`<${tag}(?: [^>]*)?>(.*?)</${tag}>`, 'gs'))].map((t) => t[1]);
    expect(zellen('th')).toEqual(['Datum', 'Beschreibung', 'Mitarbeiter', 'Stunden']);
    expect(zellen('td')).toEqual(['1.12.2026', 'Telefonberatung', 'Anna Muster', '1,50']);
  });
});
