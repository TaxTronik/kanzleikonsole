// Fachkatalog: MANDATE-STRUCTURE-001, ACCESS-CLIENT-MODE-001
//
// Ob eine Person eine Mandatsstruktur vollständig lesen darf, sagt die Datenbank, ohne die
// gesperrten Mandanten zu nennen. Aus den sichtbaren Knoten allein ist es nicht zu erkennen.
import { randomUUID } from 'node:crypto';

import type { Prisma } from '@prisma/client';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createPostgresAdapter, optionalDatabaseUrl } from '../prisma-adapter';
import { PrismaClient } from '../prisma-client';

const hasDatabase = Boolean(process.env['DATABASE_URL'] && process.env['DATABASE_APP_URL']);
if (process.env['CI'] === 'true' && !hasDatabase) {
  throw new Error('Test zur Mandatsstruktur braucht DATABASE_URL und DATABASE_APP_URL in CI.');
}
const verbindung = (url: string | undefined) =>
  new PrismaClient({ adapter: createPostgresAdapter(optionalDatabaseUrl(url)) });

(hasDatabase ? describe : describe.skip)('Zugriff auf eine Mandatsstruktur', () => {
  const owner = verbindung(process.env['DATABASE_URL']);
  const app = verbindung(process.env['DATABASE_APP_URL']);
  const suffix = randomUUID();
  let tenantId = '';
  let andereKanzleiId = '';
  let leitungId = '';
  let personId = '';
  let ausgangId = '';
  let verknuepftId = '';
  let versionId = '';

  type Akteur = { typ: 'STAFF' | 'CLIENT_CONTACT' | 'SYSTEM'; id?: string; kanzlei?: string };
  const als = <T>(akteur: Akteur, arbeit: (tx: Prisma.TransactionClient) => Promise<T>) =>
    app.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT set_config('app.current_tenant_id', ${akteur.kanzlei ?? tenantId}, true),
        set_config('app.current_actor_id', ${akteur.id ?? ''}, true),
        set_config('app.current_actor_type', ${akteur.typ}, true)`;
      return arbeit(tx);
    });
  const zugaenglich = (akteur: Akteur, id = versionId) =>
    als(akteur, async (tx) => {
      const [zeile] = await tx.$queryRaw<Array<{ antwort: boolean }>>`
        SELECT app.mandate_structure_accessible(${id}::uuid) AS antwort`;
      return zeile?.antwort;
    });
  const person = (rolle: 'ADMIN' | 'EMPLOYEE') =>
    owner.staffUser.create({
      data: {
        tenantId,
        email: `${rolle.toLowerCase()}-${suffix}@example.test`,
        fullName: 'Paula Probe',
        passwordHash: 'x',
        roles: { create: { role: rolle } },
      },
    });
  const zuordnen = (clientId: string) =>
    owner.clientResponsibility.create({ data: { tenantId, clientId, staffId: personId } });
  const mandant = async (name: string) =>
    (
      await owner.client.create({
        data: { tenantId, kind: 'NATPERS', name, vertraulich: true },
      })
    ).id;

  beforeAll(async () => {
    const kanzlei = (slug: string) =>
      owner.tenant.create({ data: { slug: `${slug}-${suffix}`, name: 'Beispielkanzlei' } });
    tenantId = (await kanzlei('struktur')).id;
    andereKanzleiId = (await kanzlei('struktur-andere')).id;
    leitungId = (await person('ADMIN')).id;
    personId = (await person('EMPLOYEE')).id;
    ausgangId = await mandant('Max Mustermann');
    verknuepftId = await mandant('Erika Musterfrau');
    await zuordnen(ausgangId);
    // Mit dem gesperrten Mandanten beginnt die Struktur; ihre übrigen Knoten sind frei.
    versionId = (
      await als({ typ: 'STAFF', id: leitungId }, async (tx) => {
        const version = await tx.mandateStructureVersion.create({
          data: {
            tenantId,
            clientId: ausgangId,
            revision: 1,
            contentHash: 'a'.repeat(64),
            createdBy: leitungId,
          },
        });
        const knoten = [
          {
            nodeKey: 'n1',
            kind: 'CLIENT',
            label: 'Erika Musterfrau',
            linkedClientId: verknuepftId,
          },
          { nodeKey: 'n2', kind: 'CLIENT', label: 'Max Mustermann', linkedClientId: ausgangId },
          { nodeKey: 'n3', kind: 'PERSON', label: 'Otto Muster', linkedClientId: null },
        ];
        for (const daten of knoten)
          await tx.mandateStructureNode.create({
            data: { ...daten, tenantId, versionId: version.id, x: 0, y: 0 },
          });
        return version;
      })
    ).id;
  });
  afterAll(async () => {
    await Promise.all([owner.$disconnect(), app.$disconnect()]);
  });

  it('gilt für Leitung und Systemprozesse, nicht für andere Kanzleien oder das Portal', async () => {
    expect(await zugaenglich({ typ: 'STAFF', id: leitungId })).toBe(true);
    expect(await zugaenglich({ typ: 'SYSTEM' })).toBe(true);
    expect(await zugaenglich({ typ: 'SYSTEM', kanzlei: andereKanzleiId })).toBe(false);
    expect(await zugaenglich({ typ: 'STAFF', id: leitungId, kanzlei: andereKanzleiId })).toBe(
      false,
    );
    expect(await zugaenglich({ typ: 'CLIENT_CONTACT', id: randomUUID() })).toBe(false);
    expect(await zugaenglich({ typ: 'STAFF', id: leitungId }, randomUUID())).toBe(false);
  });

  it('verlangt Zugriff auf den Ausgangsmandanten und jeden verknüpften', async () => {
    const ich = { typ: 'STAFF', id: personId } as const;
    // Die Person sieht die Version und zwei der drei Knoten, aber keinen Hinweis auf den dritten.
    expect(await als(ich, (tx) => tx.mandateStructureNode.count({ where: { versionId } }))).toBe(2);
    expect(await zugaenglich(ich)).toBe(false);

    const { id } = await zuordnen(verknuepftId);
    expect(await zugaenglich(ich)).toBe(true);

    await owner.clientResponsibility.deleteMany({ where: { clientId: ausgangId } });
    expect(await zugaenglich(ich)).toBe(false);
    await owner.clientResponsibility.delete({ where: { id } });
    await zuordnen(ausgangId);
  });
});
