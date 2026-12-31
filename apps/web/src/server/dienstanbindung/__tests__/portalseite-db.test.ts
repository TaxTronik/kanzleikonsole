// Fachkatalog: ACCESS-TENANT-RLS-001, FIBU-DIENST-001, TCMS-DIENST-001
//
// Einstieg der Portalseiten von taxone und Tax-CMS gegen PostgreSQL mit der Portalrolle:
// Modulschalter, Akteur und Mandant kommen aus Spalten, die taxtronik_portal lesen darf.
// Ersetzt ist nur die Sitzung.
import '@taxtronik/db/testing/portalprozess';
import { generateKeyPairSync, randomBytes, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { dbSuite } from '@taxtronik/db/testing/db-suite';
import type { PrismaClient } from '@taxtronik/db';
import { openPortalFixture } from '@taxtronik/db/testing/gwg-fixture';

const m = vi.hoisted(() => ({ session: null as unknown }));

vi.mock('@/server/auth/portal', () => ({ portalAuth: async () => m.session }));
vi.mock('@/server/auth/staff', () => ({
  staffAuth: async () => null,
  fibuAuditorAuth: async () => null,
}));

import { fibuDienstZuruecksetzen } from '@/server/fibu/dienst';
import { fibuPortalSeite } from '@/server/fibu/portal-seite';
import { tcmsDienstZuruecksetzen } from '@/server/tcms/dienst';
import { tcmsPortalSeite } from '@/server/tcms/portal-seite';

const ORIGINAL_ENV = process.env;

function zugang(dienst: 'FIBU' | 'TCMS', url: string) {
  const { privateKey } = generateKeyPairSync('ed25519');
  return {
    [`${dienst}_DEPLOYMENT`]: 'managed',
    [`${dienst}_URL`]: url,
    [`${dienst}_SERVICE_TOKEN`]: randomBytes(32).toString('base64url'),
    [`${dienst}_ACTOR_PRIVATE_KEY`]: privateKey
      .export({ format: 'der', type: 'pkcs8' })
      .toString('base64'),
    [`${dienst}_ACTOR_KEY_ID`]: 'kk-portal-test',
  };
}

dbSuite('Portalseiten von taxone und Tax-CMS', () => {
  let owner!: PrismaClient;
  let app!: PrismaClient;
  let tenantId = '';
  let clientId = '';

  beforeAll(async () => {
    process.env = {
      ...ORIGINAL_ENV,
      TAXTRONIK_PROZESS: 'portal',
      ...zugang('FIBU', 'http://fibu-api:3300'),
      ...zugang('TCMS', 'http://tcms-api:3200'),
    };
    fibuDienstZuruecksetzen();
    tcmsDienstZuruecksetzen();
    ({ prisma: app } = await import('@taxtronik/db'));
    ({ prismaOwner: owner } = await import('@taxtronik/db/owner-client'));

    const suffix = randomUUID();
    tenantId = (
      await owner.tenant.create({
        data: { slug: `portalseite-${suffix}`, name: 'Kanzlei Beispiel' },
      })
    ).id;
    await owner.tenantSetting.create({
      data: { tenantId, key: 'modules', value: { fibu: true, tcms: true } },
    });
    const verifiedBy = (
      await owner.staffUser.create({
        data: {
          tenantId,
          email: `portalseite-${suffix}@example.test`,
          fullName: 'Person Beispiel',
          passwordHash: 'x',
          roles: { create: { role: 'ADMIN' } },
        },
      })
    ).id;
    clientId = (
      await owner.client.create({
        data: { tenantId, kind: 'JURPERS', name: 'Beispiel GmbH', datevNo: '10001' },
      })
    ).id;
    await openPortalFixture(owner, { tenantId, clientId, verifiedBy });
    const kontakt = await owner.clientContact.create({
      data: {
        tenantId,
        clientId,
        email: `kontakt-${suffix}@example.test`,
        fullName: 'Kontakt Beispiel',
      },
    });
    m.session = {
      user: {
        tenantId,
        clientId,
        contactId: kontakt.id,
        email: kontakt.email,
        fullName: kontakt.fullName,
      },
      expires: new Date(Date.now() + 3_600_000).toISOString(),
    };
  }, 60_000);

  afterAll(async () => {
    process.env = ORIGINAL_ENV;
    fibuDienstZuruecksetzen();
    tcmsDienstZuruecksetzen();
    if (tenantId) await owner.tenant.delete({ where: { id: tenantId } });
    await Promise.all([owner?.$disconnect(), app?.$disconnect()]);
  }, 60_000);

  it.each([
    ['taxone', () => fibuPortalSeite()],
    ['Tax-CMS', () => tcmsPortalSeite()],
  ])('%s öffnet mit Kennung und Name des Mandanten', async (_name, seite) => {
    expect(await seite()).toMatchObject({
      ok: true,
      art: 'PORTAL',
      mandantId: clientId,
      // Die Mandantennummer der Kanzlei gehört nicht ins Portal.
      mandant: { id: clientId, name: 'Beispiel GmbH' },
    });
  });
});
