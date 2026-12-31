// Fachkatalog: AUDIT-HASH-CHAIN-001
//
// Ein Kontakt füllt Ereignis und Gegenstand seiner Einträge, so weit die Datenbank es zulässt. Der
// CSV-Export des Protokolls liest diese Spalten für bis zu 10.001 Zeilen auf einmal.
import { createHash, randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { NextRequest } from 'next/server';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { dbSuite } from '@taxtronik/db/testing/db-suite';
import { rollenUrl } from '@taxtronik/db/testing/portalanmeldung';
import {
  createInboxDbFixture,
  staffSessionOf,
  type InboxDbFixture,
} from '@/server/inbox/__tests__/inbox-db-fixture';

const h = vi.hoisted(() => ({ staff: null as unknown }));
vi.mock('@/server/auth/staff', () => ({ staffAuth: async () => h.staff }));
vi.mock('@/server/rate-limit', () => ({
  getClientIp: () => '127.0.0.1',
  checkStaffExportLimit: async () => ({ ok: true }),
}));

import { prisma } from '@taxtronik/db';
import { prismaOwner as owner } from '@taxtronik/db/owner-client';
import { GET } from '../route';

const { Client } = createRequire(
  new URL('../../../../../../../../../../packages/db/package.json', import.meta.url),
)('pg');

dbSuite('CSV-Export des Protokolls nach Einträgen eines übernommenen Portals', () => {
  let f: InboxDbFixture;
  beforeAll(async () => {
    f = await createInboxDbFixture(owner);
    h.staff = staffSessionOf(f.tenantId, f.adminId, 'ADMIN');
  });
  afterAll(async () => {
    await Promise.all([owner.$disconnect(), prisma.$disconnect()]);
  });

  it('gelingt, auch wenn jede Zeile an die Größengrenze reicht', async () => {
    const laenge = 500;
    const contact = await owner.clientContact.findFirstOrThrow({
      where: { tenantId: f.tenantId, clientId: f.clientId },
      select: { id: true },
    });
    const g = randomUUID() + randomUUID();
    const admin = new Client({ connectionString: rollenUrl('taxtronik') });
    const portal = new Client({ connectionString: rollenUrl('taxtronik_portal') });
    await Promise.all([admin.connect(), portal.connect()]);
    try {
      await admin.query(
        `INSERT INTO portal_session (secret_hash, tenant_id, contact_id, origin_contact_id, expires_at) VALUES ($1,$2,$3,$3, now() + interval '1 hour')`,
        [createHash('sha256').update(g).digest(), f.tenantId, contact.id],
      );
      await portal.query(`SELECT set_config('app.portal_session',$1,false)`, [g]);
      await portal.query(
        `SELECT count(*) FROM generate_series(1, $3::int) i,
                LATERAL app.audit_record($1,'CLIENT_CONTACT',$2,repeat('"',$4::int),repeat('"',$4::int),repeat('"',$4::int),NULL,NULL,NULL,NULL)`,
        [f.tenantId, contact.id, 9_000, laenge],
      );
    } finally {
      await Promise.all([admin.end(), portal.end()]);
    }
    const antwort = await GET(
      new NextRequest('http://localhost/api/staff/admin/audit/export?sort=oldest'),
    );
    expect(antwort.status).toBe(200);
  }, 600_000);
});
