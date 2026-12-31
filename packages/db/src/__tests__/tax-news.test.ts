// Gemeinsame Einfügelogik des Nachrichten-Caches (Worker und manueller Abruf)
// gegen PostgreSQL über die App-Rolle, wie im Dashboard.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withTenantContext, type TenantContext } from '../index';
import { prismaOwner } from '../owner-client';
import { storeTaxNewsItems, type RunTaxNewsDb, type TaxNewsEntry } from '../tax-news';
import { dbAbgewiesen } from '../testing/db-fehler';

const hasDatabase = Boolean(process.env['DATABASE_URL'] && process.env['DATABASE_APP_URL']);
if (process.env['CI'] === 'true' && !hasDatabase) {
  throw new Error('Test des Nachrichten-Caches braucht DATABASE_URL und DATABASE_APP_URL in CI.');
}

(hasDatabase ? describe : describe.skip)('storeTaxNewsItems gegen PostgreSQL', () => {
  const source = `https://tax-news-store.example.test/${randomUUID()}/rss.xml`;
  let ctx: TenantContext;
  let transactions = 0;

  const runInDb: RunTaxNewsDb = (work) => {
    transactions += 1;
    return withTenantContext(ctx, work);
  };
  const entry = (guid: string): TaxNewsEntry => ({
    source,
    guid,
    title: `Titel ${guid}`,
    summary: null,
    link: 'https://tax-news-store.example.test/1',
    publishedAt: null,
  });

  beforeAll(async () => {
    const tenantId = (
      await prismaOwner.tenant.create({
        data: { slug: `tax-news-store-${randomUUID()}`, name: 'Nachrichten-Cache' },
      })
    ).id;
    const staff = await prismaOwner.staffUser.create({
      data: {
        tenantId,
        email: `tax-news-store-${randomUUID()}@example.test`,
        fullName: 'Anna Muster',
        passwordHash: 'x',
      },
    });
    await prismaOwner.rssFeed.create({
      data: { tenantId, staffId: staff.id, name: 'Probe', url: source },
    });
    ctx = { tenantId, actorType: 'STAFF', actorId: staff.id };
  });

  afterAll(async () => {
    await prismaOwner.taxNewsItem.deleteMany({ where: { source } });
    await prismaOwner.tenant.delete({ where: { id: ctx.tenantId } });
  });

  it('legt neue Einträge in einer Transaktion an und verwirft bekannte und doppelte', async () => {
    transactions = 0;
    const first = await storeTaxNewsItems(runInDb, [entry('a'), entry('b'), entry('a')]);
    expect(first.unique.map(({ guid }) => guid)).toEqual(['a', 'b']);
    expect(first.created).toHaveLength(2);

    const second = await storeTaxNewsItems(runInDb, [entry('b'), entry('c')]);
    expect(second.unique).toHaveLength(2);
    expect(second.created.map(({ title }) => title)).toEqual(['Titel c']);
    expect(second.rejected).toEqual([]);
    expect(transactions).toBe(2);
  });

  it('speichert die übrigen Einträge, wenn PostgreSQL den Inhalt eines Eintrags ablehnt', async () => {
    const result = await storeTaxNewsItems(runInDb, [entry('d'), entry('nul\0'), entry('e')]);

    expect(result.created.map(({ title }) => title).sort()).toEqual(['Titel d', 'Titel e']);
    expect(result.rejected).toHaveLength(1);
    await dbAbgewiesen(Promise.reject(result.rejected[0]!.error), {
      sqlState: '22021',
      meldung: /invalid byte sequence/,
    });
  });

  it('gibt andere Datenbankfehler ohne Einzelversuche weiter', async () => {
    transactions = 0;
    const denied: RunTaxNewsDb = (work) => {
      transactions += 1;
      return withTenantContext(ctx, async (tx) => {
        await tx.$executeRaw`SET LOCAL transaction_read_only = on`;
        return work(tx);
      });
    };

    await dbAbgewiesen(storeTaxNewsItems(denied, [entry('f'), entry('g')]), {
      sqlState: '25006',
      meldung: /read-only transaction/,
    });
    expect(transactions).toBe(1);
  });
});
