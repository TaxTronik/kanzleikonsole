// Fachkatalog: ACCESS-TENANT-RLS-001
// S-01: Der manuelle Abruf läuft vollständig im Kontext des Mitarbeiters
// (App-Rolle, fetcher-db.test.ts), auch der globale Nachrichten-Cache.
import { beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({
  rssFeedFindMany: vi.fn(),
  taxNewsCreateMany: vi.fn(),
  tenantSettingUpsert: vi.fn(),
  fetchRssFeed: vi.fn(),
  readBooleanTenantModules: vi.fn(),
  contexts: [] as unknown[],
}));

vi.mock('@taxtronik/db', () => ({
  withTenantContext: async (ctx: unknown, fn: (tx: unknown) => unknown) => {
    m.contexts.push(ctx);
    return fn({
      rssFeed: { findMany: m.rssFeedFindMany },
      taxNewsItem: { createManyAndReturn: m.taxNewsCreateMany },
      tenantSetting: { upsert: m.tenantSettingUpsert },
    });
  },
}));
vi.mock('@taxtronik/rss', () => ({ fetchRssFeed: m.fetchRssFeed }));
vi.mock('@taxtronik/db/tenant-modules', () => ({
  readBooleanTenantModules: m.readBooleanTenantModules,
}));

import { fetchAndPersistTaxNews } from '../fetcher';

const staff = { tenantId: 'tenant-1', actorId: 'staff-1', actorType: 'STAFF' };

describe('fetchAndPersistTaxNews', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    m.contexts.length = 0;
    m.rssFeedFindMany.mockResolvedValue([{ url: 'https://example.com/feed.xml' }]);
    m.fetchRssFeed.mockReset().mockResolvedValue([]);
    m.tenantSettingUpsert.mockResolvedValue({});
    m.readBooleanTenantModules.mockResolvedValue({ rssReader: true });
  });

  it('beschränkt einen Mitarbeiter-Refresh auf dessen eigene Feeds und Tenant-Marker', async () => {
    await fetchAndPersistTaxNews({ tenantId: 'tenant-1', staffId: 'staff-1' });

    expect(m.rssFeedFindMany).toHaveBeenCalledTimes(1);
    expect(m.rssFeedFindMany).toHaveBeenCalledWith({
      where: { active: true, tenantId: 'tenant-1', staffId: 'staff-1' },
      select: { url: true },
      distinct: ['url'],
    });
    expect(m.fetchRssFeed).toHaveBeenCalledWith('https://example.com/feed.xml');
    expect(m.tenantSettingUpsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          tenantId_key: {
            tenantId: 'tenant-1',
            key: 'tax-news.last-fetch-at.staff-1',
          },
        },
      }),
    );
    expect(m.contexts).toEqual([staff, staff]);
  });

  it('setzt den Marker nur, wenn mindestens ein Feed abrufbar war', async () => {
    m.rssFeedFindMany.mockResolvedValue([
      { url: 'https://example.com/a.xml' },
      { url: 'https://example.com/b.xml' },
    ]);
    m.fetchRssFeed.mockRejectedValue(new Error('HTTP 503'));

    await expect(
      fetchAndPersistTaxNews({ tenantId: 'tenant-1', staffId: 'staff-1' }),
    ).resolves.toMatchObject({
      inserted: 0,
      errors: ['https://example.com/a.xml: HTTP 503', 'https://example.com/b.xml: HTTP 503'],
    });
    expect(m.tenantSettingUpsert).not.toHaveBeenCalled();

    m.fetchRssFeed.mockResolvedValueOnce([]);
    await fetchAndPersistTaxNews({ tenantId: 'tenant-1', staffId: 'staff-1' });
    expect(m.tenantSettingUpsert).toHaveBeenCalledOnce();
  });

  it('legt die Cache-Einträge in einer Transaktion an und überspringt Duplikate', async () => {
    const item = (guid: string) => ({
      source: 'https://example.com/feed.xml',
      guid,
      title: `Titel ${guid}`,
      summary: null,
      link: `https://example.com/${guid}`,
      publishedAt: null,
    });
    m.fetchRssFeed.mockResolvedValue([item('a'), item('b')]);
    // 'a' ist schon bekannt: ON CONFLICT DO NOTHING liefert nur die neue Zeile.
    m.taxNewsCreateMany.mockResolvedValueOnce([
      {
        id: 'news-b',
        source: 'https://example.com/feed.xml',
        title: 'Titel b',
        link: 'https://example.com/b',
        publishedAt: null,
      },
    ]);

    await expect(
      fetchAndPersistTaxNews({ tenantId: 'tenant-1', staffId: 'staff-1' }),
    ).resolves.toMatchObject({
      feeds: 1,
      fetched: 2,
      inserted: 1,
      newItems: [{ id: 'news-b', source: 'https://example.com/feed.xml' }],
      errors: [],
    });
    expect(m.taxNewsCreateMany).toHaveBeenCalledOnce();
    expect(m.taxNewsCreateMany).toHaveBeenCalledWith(
      expect.objectContaining({ data: [item('a'), item('b')], skipDuplicates: true }),
    );
    // Feeds, Einträge, Marker.
    expect(m.contexts).toEqual([staff, staff, staff]);
  });

  it('bricht bei deaktiviertem Modul vor jedem Abruf ab', async () => {
    m.readBooleanTenantModules.mockResolvedValue({ rssReader: false });

    await expect(
      fetchAndPersistTaxNews({ tenantId: 'tenant-1', staffId: 'staff-1' }),
    ).rejects.toThrow('Modul rssReader ist deaktiviert.');
    expect(m.rssFeedFindMany).not.toHaveBeenCalled();
    expect(m.fetchRssFeed).not.toHaveBeenCalled();
  });
});
