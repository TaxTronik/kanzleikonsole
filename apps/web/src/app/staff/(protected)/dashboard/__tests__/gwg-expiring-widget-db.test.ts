// Fachkatalog: GWG-REVERIFICATION-VALIDITY-001, CLIENT-MANDATE-LIFECYCLE-001
//
// Das Dashboard-Widget „GwG läuft bald aus“ mahnt wie gwg-expiry-check nur
// laufende Mandate: Beendete und anonymisierte Mandanten fehlen in der Liste,
// ebenso vernichtete Prüfungen (GWG-RETENTION-DESTRUCTION-001).
// Gegen echtes PostgreSQL über die App-Rolle (RLS); läuft nur mit DB_TESTS=1.
import { randomUUID } from 'node:crypto';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { dbSuite } from '@taxtronik/db/testing/db-suite';
import { ohneSchutztrigger } from '@taxtronik/db/testing/admin-verbindung';
import type { RenderCtx } from '../widgets/_shared';
import { GwgExpiring } from '../widgets/list-widgets';

// Telefonzettel-Zeile eines anderen Widgets; zieht sonst den Auth-Stack herein.
vi.mock('../phone-note-check', () => ({ PhoneNoteRow: () => null }));

dbSuite('Widget „GwG läuft bald aus“ gegen PostgreSQL', () => {
  let db: typeof import('@taxtronik/db');
  let owner: typeof import('@taxtronik/db/owner-client').prismaOwner;
  let tenantId = '';
  let staffId = '';

  async function clientWithExpiringCheck(name: string): Promise<string> {
    const client = await owner.client.create({
      data: { tenantId, kind: 'JURPERS', name },
    });
    const { createVerifiedLegalEntityGwgFixture } =
      await import('@taxtronik/db/testing/gwg-fixture');
    await createVerifiedLegalEntityGwgFixture(owner as never, {
      tenantId,
      clientId: client.id,
      verifiedBy: staffId,
      validUntil: new Date(Date.now() + 20 * 24 * 60 * 60 * 1000),
    });
    return client.id;
  }

  beforeAll(async () => {
    db = await import('@taxtronik/db');
    ({ prismaOwner: owner } = await import('@taxtronik/db/owner-client'));
    tenantId = (
      await owner.tenant.create({
        data: { slug: `gwg-widget-${randomUUID()}`, name: 'GwG-Widget' },
      })
    ).id;
    staffId = (
      await owner.staffUser.create({
        data: {
          tenantId,
          email: `${randomUUID()}@example.test`,
          fullName: 'Anna Muster',
          passwordHash: 'unused',
        },
      })
    ).id;
    await clientWithExpiringCheck('Laufend Beispiel GmbH');
    const ended = await clientWithExpiringCheck('Beendet Beispiel GmbH');
    const anonymized = await clientWithExpiringCheck('Anonymisiert Beispiel GmbH');
    await owner.client.update({
      where: { id: ended },
      data: { mandateEndedAt: new Date() },
    });
    await owner.client.update({
      where: { id: anonymized },
      data: { anonymizedAt: new Date() },
    });
    const destroyed = await clientWithExpiringCheck('Vernichtet Beispiel GmbH');
    await ohneSchutztrigger((tx) =>
      tx.gwgCheck.updateMany({
        where: { clientId: destroyed },
        data: { destroyedAt: new Date() },
      }),
    );
  });

  // Die GwG-Prüfungen sind aufbewahrungspflichtig; der Tenant bleibt in der
  // Wegwerf-Datenbank.
  afterAll(async () => {
    await db.prisma.$disconnect();
  });

  it('listet nur laufende Mandate, mit und ohne Zugriffsfilter', async () => {
    for (const clientAccess of [{}, { tenantId }]) {
      const html = await db.withTenantContext(
        { tenantId, actorId: staffId, actorType: 'STAFF' },
        async (tx) =>
          renderToStaticMarkup(
            await GwgExpiring({
              tx: tx as RenderCtx['tx'],
              staffId,
              modules: {} as RenderCtx['modules'],
              clientAccess,
            }),
          ),
      );
      expect(html).toContain('Laufend Beispiel GmbH');
      expect(html).not.toContain('Beendet Beispiel GmbH');
      expect(html).not.toContain('Anonymisiert Beispiel GmbH');
      expect(html).not.toContain('Vernichtet Beispiel GmbH');
    }
  });
});
