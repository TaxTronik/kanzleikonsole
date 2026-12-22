// „Standard wiederherstellen“ für RSS-Feeds gegen PostgreSQL mit der App-Rolle:
// Fehlende Vorgaben kommen dazu, vorhandene und eigene Feeds bleiben unverändert.
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { StaffSession } from '@/server/auth/staff';
import type { WorkflowDbFixture } from '@/server/workflows/__tests__/workflow-db-fixture';

const m = vi.hoisted(() => ({ session: null as StaffSession | null }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('@/server/auth/staff', () => ({ staffAuth: async () => m.session }));
vi.mock('@/server/container', async () => {
  const { EvidenceService, LocalTimestampAdapter } = await import('@taxtronik/evidence');
  return { evidenceService: new EvidenceService(new LocalTimestampAdapter()) };
});

import { DEFAULT_RSS_FEEDS } from '@/server/rss/defaults';
import { workflowDbFixture } from '@/server/workflows/__tests__/workflow-db-fixture';
import { resetRssFeedDefaultsAction } from '../rss-feed-actions';

const enabled = process.env.DB_TESTS === '1';
if (!enabled && process.env.CI === 'true') {
  throw new Error('DB_TESTS=1 fehlt: in CI wird keine DB-Suite übersprungen.');
}

(enabled ? describe : describe.skip)('RSS-Vorgaben wiederherstellen gegen PostgreSQL', () => {
  let f!: WorkflowDbFixture;
  const urls = DEFAULT_RSS_FEEDS.map((feed) => feed.url).sort();
  const feeds = () =>
    f.owner.rssFeed.findMany({
      where: { staffId: f.staffId },
      orderBy: { url: 'asc' },
      select: { name: true, url: true, active: true },
    });

  beforeAll(async () => {
    f = await workflowDbFixture();
    await f.owner.tenantSetting.update({
      where: { tenantId_key: { tenantId: f.tenantId, key: 'modules' } },
      data: { value: { rssReader: true } },
    });
  });
  afterAll(async () => f?.close());
  beforeEach(async () => {
    m.session = f.session;
    await f.owner.rssFeed.deleteMany({ where: { staffId: f.staffId } });
  });

  it.each(DEFAULT_RSS_FEEDS)('ergänzt neben $name nur, was fehlt', async (vorhanden) => {
    await f.owner.rssFeed.createMany({
      data: [
        { ...vorhanden, name: 'Eigener Name', active: false },
        { name: 'Eigener Feed', url: 'https://feeds.example.test/rss' },
      ].map((feed) => ({ ...feed, tenantId: f.tenantId, staffId: f.staffId })),
    });

    expect(await resetRssFeedDefaultsAction()).toMatchObject({ ok: true });

    const danach = await feeds();
    expect(danach.map((feed) => feed.url)).toEqual(
      [...urls, 'https://feeds.example.test/rss'].sort(),
    );
    expect(danach.find((feed) => feed.url === vorhanden.url)).toEqual({
      name: 'Eigener Name',
      url: vorhanden.url,
      active: false,
    });
  });

  it('lässt sich beliebig oft wiederholen', async () => {
    for (let i = 0; i < 2; i += 1) {
      expect(await resetRssFeedDefaultsAction()).toMatchObject({ ok: true });
      expect((await feeds()).map((feed) => feed.url).sort()).toEqual(urls);
    }
  });
});
