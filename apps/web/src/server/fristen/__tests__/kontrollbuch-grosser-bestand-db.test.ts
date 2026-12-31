// Fachkatalog: TAX-CONTROL-STATUS-001
//
// Die vollständige Kontrollsicht (CSV-Export, Tagesabschluss) hat keine Obergrenze:
// Offene Fristen erscheinen ohne untere Datumsgrenze. Prisma lädt den Mandanten je
// Zeile über (tenant_id, client_id) nach und übergibt beide Listen als Parameter.
// Kurz unter der Parametergrenze dauert das Minuten, darüber bricht es ab. Gelesen wird
// deshalb in Blöcken nach ID.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { dbSuite } from '@taxtronik/db/testing/db-suite';
import { prisma } from '@taxtronik/db';
import { prismaOwner as owner } from '@taxtronik/db/owner-client';
import { withTenantContext } from '@taxtronik/db/tenant-context';
import type { StaffSession } from '@/server/auth/staff';
import { loadOpenDueForDailyReview } from '../tagesabschluss';

vi.mock('@/server/auth/rbac', () => ({ accessibleClientsWhereFor: async () => ({}) }));

const HEUTE = new Date('2026-12-22T00:00:00.000Z');
const FRISTEN = 32_768;

dbSuite('Fristenkontrollbuch mit großem Bestand', () => {
  let tenantId = '';
  let staffId = '';

  beforeAll(async () => {
    tenantId = (
      await owner.tenant.create({ data: { slug: `kb-gross-${randomUUID()}`, name: 'Kanzlei' } })
    ).id;
    staffId = (
      await owner.staffUser.create({
        data: {
          tenantId,
          email: `${randomUUID()}@example.test`,
          fullName: 'Anna Muster',
          passwordHash: 'x',
          roles: { create: { role: 'ADMIN' } },
        },
      })
    ).id;
    const { id: clientId } = await owner.client.create({
      data: { tenantId, kind: 'JURPERS', name: 'Max Beispiel GmbH' },
    });
    await owner.$executeRaw`
      INSERT INTO tax_deadline (tenant_id, client_id, kind, period, due_date, updated_at)
      SELECT ${tenantId}::uuid, ${clientId}::uuid, 'EST_VZ', 'T-' || n, ${HEUTE}::date, now()
        FROM generate_series(1, ${FRISTEN}) n`;
  }, 60_000);

  afterAll(async () => {
    if (tenantId) await owner.tenant.delete({ where: { id: tenantId } });
    await Promise.all([prisma.$disconnect(), owner.$disconnect()]);
  }, 60_000);

  it('lädt für den Tagesabschluss jede offene Frist', async () => {
    const session = { user: { tenantId, staffId, roles: ['ADMIN'] } } as unknown as StaffSession;
    const eintraege = await withTenantContext(
      { tenantId, actorId: staffId, actorType: 'STAFF' },
      (tx) => loadOpenDueForDailyReview(tx, session, HEUTE),
      { isolationLevel: 'RepeatableRead', timeout: 60_000 },
    );

    expect(eintraege).toHaveLength(FRISTEN);
  }, 90_000);
});
