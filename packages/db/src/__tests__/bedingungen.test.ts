// Fachkatalog: ACCESS-CLIENT-MODE-001, ACCESS-TENANT-RLS-001
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { BedingungOhneWertError, bedingungOhneWert } from '../bedingungen';
import { prisma } from '../client';
import { prismaOwner } from '../owner-client';
import { withTenantContext } from '../tenant-context';

describe('bedingungOhneWert', () => {
  it.each([
    ['fehlende ID neben dem Tenant', { where: { id: undefined, tenantId: 't' } }, 'where.id'],
    ['Bedingung ganz ohne Wert', { where: undefined }, 'where'],
    ['Vergleich', { where: { createdAt: { gte: undefined } } }, 'where.createdAt.gte'],
    ['Verknüpfung', { where: { OR: [{ a: 1 }, { b: undefined }] } }, 'where.OR[].b'],
    ['Lücke in einer Liste', { where: { id: { in: ['a', undefined] } } }, 'where.id.in[]'],
    ['Relation', { where: { client: { is: { id: undefined } } } }, 'where.client.is.id'],
    ['cursor', { cursor: { id: undefined } }, 'cursor.id'],
    ['having', { having: { betrag: { _sum: { gt: undefined } } } }, 'having.betrag._sum.gt'],
    [
      'Bedingung in einer Auswahl',
      { select: { items: { where: { staffId: undefined } } } },
      'select.items.where.staffId',
    ],
    [
      'tief geschachtelte Auswahl',
      { include: { a: { select: { b: { where: { c: undefined } } } } } },
      'include.a.select.b.where.c',
    ],
  ])('findet: %s', (_name, args, pfad) => {
    expect(bedingungOhneWert(args)).toBe(pfad);
  });

  it.each([
    ['keine Argumente', undefined],
    ['null ist ein Wert', { where: { clientId: null, deletedAt: { not: null } } }],
    ['Datum und Binärdaten', { where: { am: new Date(0), hash: new Uint8Array([1]) } }],
    ['leere Liste', { where: { id: { in: [] } } }],
    ['leere Bedingung', { where: {} }],
    ['undefined in Schreibdaten', { where: { id: 'a' }, data: { name: undefined } }],
    [
      'undefined außerhalb der Bedingung',
      { where: { id: 'a' }, take: undefined, select: undefined },
    ],
    ['Auswahl ohne Bedingung', { select: { id: true, items: { select: { id: true } } } }],
  ])('lässt durch: %s', (_name, args) => {
    expect(bedingungOhneWert(args)).toBeNull();
  });

  it('nennt in der Meldung Felder, aber keine Werte', () => {
    expect(new BedingungOhneWertError('Document', 'findFirst', 'where.clientId')).toMatchObject({
      message: '[db] Document.findFirst: Bedingung „where.clientId“ hat keinen Wert (undefined).',
    });
  });
});

const hasDatabase = Boolean(process.env['DATABASE_URL'] && process.env['DATABASE_APP_URL']);
if (process.env['CI'] === 'true' && !hasDatabase) {
  throw new Error('Der Test der Abfragebedingungen braucht PostgreSQL in CI.');
}
const describeWithDatabase = hasDatabase ? describe : describe.skip;

describeWithDatabase('App- und Owner-Client weisen Bedingungen ohne Wert ab', () => {
  const tenantId = randomUUID();
  const slug = `bedingungen-${tenantId.slice(0, 8)}`;
  // Ein Browser kann das Argument weglassen, obwohl der Typ eine Zeichenkette verlangt.
  const fehlt = undefined as unknown as string;
  const kontext = { tenantId, actorId: null, actorType: 'SYSTEM' } as const;

  beforeAll(async () => {
    await prismaOwner.tenant.create({ data: { id: tenantId, slug, name: 'Muster Kanzlei' } });
    await prismaOwner.client.createMany({
      data: ['Muster GmbH', 'Beispiel GmbH'].map((name) => ({
        tenantId,
        name,
        kind: 'JURPERS' as const,
      })),
    });
  });

  afterAll(async () => {
    await prismaOwner.client.deleteMany({ where: { tenantId } });
    await prismaOwner.tenant.delete({ where: { id: tenantId } });
    await Promise.all([prisma.$disconnect(), prismaOwner.$disconnect()]);
  });

  it('updateMany in einer Tenant-Transaktion ändert keine Zeile', async () => {
    await expect(
      withTenantContext(kontext, (tx) =>
        tx.client.updateMany({ where: { id: fehlt, tenantId }, data: { city: 'Musterstadt' } }),
      ),
    ).rejects.toBeInstanceOf(BedingungOhneWertError);
    expect(await prismaOwner.client.count({ where: { tenantId, city: 'Musterstadt' } })).toBe(0);
  });

  it('gilt auch für den Owner-Client und für Bedingungen in einer Auswahl', async () => {
    await expect(
      prismaOwner.client.findFirst({ where: { id: fehlt, tenantId } }),
    ).rejects.toBeInstanceOf(BedingungOhneWertError);
    await expect(
      prismaOwner.tenant.findUnique({
        where: { id: tenantId },
        select: { clients: { where: { id: fehlt } } },
      }),
    ).rejects.toBeInstanceOf(BedingungOhneWertError);
  });

  it('lässt vollständige Bedingungen und undefined in Schreibdaten zu', async () => {
    const geaendert = await withTenantContext(kontext, (tx) =>
      tx.client.updateMany({
        where: { tenantId, name: 'Muster GmbH' },
        data: { city: 'Beispielort', name: undefined },
      }),
    );
    expect(geaendert.count).toBe(1);
    expect(
      await prismaOwner.client.findFirst({
        where: { tenantId, name: 'Muster GmbH' },
        select: { name: true, city: true },
      }),
    ).toEqual({ name: 'Muster GmbH', city: 'Beispielort' });
  });
});
