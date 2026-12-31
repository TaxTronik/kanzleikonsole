// Fachkatalog: ACCESS-TENANT-RLS-001
//
// auditFixturesEntfernen löscht mit ruhenden Fremdschlüsseln. Bliebe dabei eine Kindzeile
// stehen, scheiterte ein späterer Lauf gegen dieselbe Datenbank; träfe es eine fremde Zeile,
// verlöre eine gleichzeitig laufende Suite ihre Fixtures.
import { randomUUID } from 'node:crypto';
import { afterAll, describe, expect, it } from 'vitest';
import { PrismaClient } from '../prisma-client';
import { createPostgresAdapter, optionalDatabaseUrl } from '../prisma-adapter';
import { auditFixturesEntfernen } from '../testing/audit-aufraeumen';

const databaseUrl = process.env['DATABASE_URL'];
if (process.env['CI'] === 'true' && !databaseUrl) {
  throw new Error('Der Test des Aufräumhelfers braucht DATABASE_URL in CI.');
}
const describeWithDatabase = databaseUrl ? describe : describe.skip;

describeWithDatabase('auditFixturesEntfernen', () => {
  const owner = new PrismaClient({
    adapter: createPostgresAdapter(optionalDatabaseUrl(databaseUrl)),
  });
  const tenants: string[] = [];

  afterAll(async () => {
    await auditFixturesEntfernen(tenants);
    await owner.$disconnect();
  });

  /** Kanzlei mit Zeilen in Tabellen mit und ohne eigene tenant_id. */
  async function kanzlei() {
    const { id: tenantId } = await owner.tenant.create({
      data: { slug: `aufraeumen-${randomUUID()}`, name: 'Musterkanzlei' },
    });
    tenants.push(tenantId);
    return owner.$transaction(async (tx) => {
      const { id: staffId } = await tx.staffUser.create({
        data: {
          tenantId,
          email: `${randomUUID()}@example.test`,
          fullName: 'Erika Beispiel',
          passwordHash: 'synthetic',
          roles: { create: { role: 'ADMIN' } },
        },
      });
      await tx.$queryRaw`SELECT set_config('app.current_tenant_id', ${tenantId}, true), set_config('app.current_actor_id', ${staffId}, true), set_config('app.current_actor_type', 'STAFF', true)`;
      const { id: clientId } = await tx.client.create({
        data: { tenantId, kind: 'NATPERS', name: 'Anna Muster' },
      });
      const { id: checkId } = await tx.gwgCheck.create({ data: { tenantId, clientId } });
      const person = await tx.gwgBeneficialOwner.create({
        data: { gwgCheckId: checkId, fullName: 'Anna Muster' },
      });
      const document = await tx.document.create({
        data: {
          tenantId,
          clientId,
          title: 'Ausweis',
          classification: 'GWG_EVIDENCE',
          mimeType: 'image/png',
        },
      });
      const version = await tx.documentVersion.create({
        data: {
          documentId: document.id,
          versionNo: 1,
          storageBucket: 'gwg',
          storageKey: `tenants/${tenantId}/gwg/${document.id}`,
          storageVersionId: randomUUID(),
          sha256: Buffer.alloc(32, 1),
          sizeBytes: 1n,
          immutable: true,
          scanStatus: 'CLEAN',
          scanCompletedAt: new Date(),
          createdById: staffId,
        },
      });
      const identity = await tx.gwgIdDocument.create({
        data: {
          gwgCheckId: checkId,
          type: 'PERSONALAUSWEIS',
          ownerName: 'Anna Muster',
          documentId: document.id,
          beneficialOwnerSubjectId: person.id,
        },
      });
      return {
        tenantId,
        zeilen: () =>
          Promise.all([
            owner.tenant.count({ where: { id: tenantId } }),
            owner.staffUser.count({ where: { id: staffId } }),
            owner.staffRole.count({ where: { staffUserId: staffId } }),
            owner.client.count({ where: { id: clientId } }),
            owner.gwgCheck.count({ where: { id: checkId } }),
            owner.gwgBeneficialOwner.count({ where: { id: person.id } }),
            owner.gwgIdDocument.count({ where: { id: identity.id } }),
            owner.document.count({ where: { id: document.id } }),
            owner.documentVersion.count({ where: { id: version.id } }),
          ]),
      };
    });
  }

  it('entfernt alle Zeilen der genannten Kanzlei und keine einer anderen', async () => {
    const [eigene, andere] = [await kanzlei(), await kanzlei()];
    const vorhanden = Array.from({ length: 9 }, () => 1);
    expect(await eigene.zeilen()).toEqual(vorhanden);

    await auditFixturesEntfernen([eigene.tenantId]);
    expect(await eigene.zeilen()).toEqual(vorhanden.map(() => 0));
    expect(await andere.zeilen()).toEqual(vorhanden);
  });
});
