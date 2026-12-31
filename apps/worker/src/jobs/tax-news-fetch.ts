// =============================================================================
// tax-news-fetch-Worker (RSS-Reader)
//
// Alle zwei Stunden zwischen 06:30 und 20:30 Europe/Berlin: aktive RSS-Feeds
// (rss_feed.active=true) holen, neue Einträge in tax_news_item ablegen und pro
// neuem Item abonnierte Staff-Members (taxNewsNotify=true) informieren.
//
// Konsolidierung Round 12: Parser + Body-Cap aus @taxtronik/rss; Einfügen wie im
// manuellen Abruf über storeTaxNewsItems (@taxtronik/db/tax-news).
//
// Ein einzelner nicht abrufbarer Feed ist kein Job-Fehler. War kein Feed
// abrufbar oder ist ein Tenant gescheitert, laufen die übrigen Schritte weiter
// und der Job endet danach als Fehler (TenantRun). Eine Wiederholung legt
// Hinweise nicht doppelt an: Vorhandene werden je Person und Nachricht gelesen.
//
// S-01: Abonnenten, vorhandene und neue Hinweise sowie den Lauf-Marker liest
// und schreibt der Job je Tenant über die App-Rolle im SYSTEM-Kontext des
// Tenants (withSystemContext, RLS). Beim Owner-Client bleiben die
// mandantenübergreifende Liste aktiver Feeds (Tenant und URL) und der globale
// Nachrichten-Cache tax_news_item: Über die App-Rolle legt nur eine Person
// Nachrichten an, und nur aus ihrem eigenen Feed.
// =============================================================================

import { createWorker } from '../worker-factory';
import { JOB_QUEUES } from '@taxtronik/config/job-queues';
import { withSystemContext } from '@taxtronik/db';
import { storeTaxNewsItems } from '@taxtronik/db/tax-news';
import { writeTenantSettingValue } from '@taxtronik/db/tenant-settings';
import { fetchRssFeed, type FetchedRssItem } from '@taxtronik/rss';
import { connection, type ChecksJob } from '../queues';
import { log } from '../logger';
import { prismaOwner } from '../prisma-owner';
import { notify } from '../notify';
import { isWorkerTenantModuleEnabled } from '../module-gate';
import { errorMessage, TenantRun } from '../tenant-run';

const RSS_FETCH_CONCURRENCY = 5;
const DB_BATCH_SIZE = 250;
// Nur für „frische" Items benachrichtigen. Bindet den Kandidatensatz an die
// jüngere Vergangenheit, damit ein Feed, der ältere Einträge weiter listet,
// keine Backfill-Flut auslöst — deckt aber das Retry-Fenster ab (Item wurde in
// einem vorherigen, abgebrochenen Lauf schon eingefügt).
const NOTIFY_MAX_AGE_MS = 14 * 24 * 60 * 60 * 1000;

interface NewsItem {
  id: string;
  source: string;
  title: string;
  link: string;
}

function chunks<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

/** Aktive Feed-URLs je Tenant mit eingeschaltetem RSS-Modul. */
async function loadActiveFeeds(run: TenantRun): Promise<Map<string, string[]>> {
  // S-01: mandantenübergreifende Feed-Liste (Tenant und URL) über den Owner-Client.
  const rows = await prismaOwner.rssFeed.findMany({
    where: { active: true },
    select: { tenantId: true, url: true },
    distinct: ['tenantId', 'url'],
  });
  const feeds = new Map<string, string[]>();
  await run.forEachTenant([...new Set(rows.map((row) => row.tenantId))], async (tenantId) => {
    if (!(await isWorkerTenantModuleEnabled(tenantId, 'rssReader'))) return;
    feeds.set(
      tenantId,
      rows.filter((row) => row.tenantId === tenantId).map((row) => row.url),
    );
  });
  return feeds;
}

/** Ruft jede URL einmal ab; `reached` sind die erfolgreich abgerufenen. */
async function fetchFeeds(
  urls: string[],
): Promise<{ items: FetchedRssItem[]; reached: Set<string>; errors: string[] }> {
  const items: FetchedRssItem[] = [];
  const reached = new Set<string>();
  const errors: string[] = [];
  for (const batch of chunks(urls, RSS_FETCH_CONCURRENCY)) {
    const results = await Promise.allSettled(batch.map((url) => fetchRssFeed(url)));
    for (const [index, result] of results.entries()) {
      const url = batch[index]!;
      if (result.status === 'fulfilled') {
        reached.add(url);
        items.push(...result.value);
      } else {
        const error = errorMessage(result.reason);
        errors.push(error);
        log.warn({ url, err: error }, 'tax-news-fetch: Feed nicht abrufbar');
      }
    }
  }
  return { items, reached, errors };
}

/**
 * Lauf-Marker für „aktualisiert am“ im RSS-Widget: je Tenant, von dem
 * mindestens ein Feed abrufbar war. Auch ohne neue Einträge, sonst bliebe die
 * Anzeige stehen, obwohl der Abruf stattgefunden hat.
 */
async function writeFetchMarkers(
  run: TenantRun,
  feeds: ReadonlyMap<string, string[]>,
  reached: ReadonlySet<string>,
): Promise<void> {
  const lastFetchAt = new Date().toISOString();
  for (const [tenantId, urls] of feeds) {
    if (!urls.some((url) => reached.has(url))) continue;
    await run.step(
      { tenantId },
      () =>
        withSystemContext(tenantId, (tx) =>
          writeTenantSettingValue(tx, {
            tenantId,
            key: 'tax-news.last-fetch-at',
            value: lastFetchAt,
          }),
        ),
      'Lauf-Marker nicht gespeichert',
    );
  }
}

/** Zeilen des Nachrichten-Caches zu den frisch geholten Einträgen. */
async function loadNotifyCandidates(fetched: FetchedRssItem[]): Promise<NewsItem[]> {
  // Benachrichtigungs-Kandidaten sind ALLE frisch geholten Items (nicht nur
  // die in DIESEM Lauf eingefügten): Bricht ein Lauf zwischen Insert und
  // Notification-Phase ab, wären die Items beim Retry bereits vorhanden und
  // keine neuen mehr — die Abonnenten bekämen dann NIE eine Notification. Die
  // Idempotenz sichert notifySubscribers über die vorhandenen Hinweise.
  const notifyCutoff = Date.now() - NOTIFY_MAX_AGE_MS;
  const candidates = fetched.filter(
    // Ohne publishedAt lässt sich das Alter nicht bestimmen → einschließen
    // (lieber eine Notification zu viel als eine verpasste).
    (item) => item.publishedAt === null || item.publishedAt.getTime() >= notifyCutoff,
  );
  const items: NewsItem[] = [];
  for (const batch of chunks(candidates, DB_BATCH_SIZE)) {
    const rows = await prismaOwner.taxNewsItem.findMany({
      where: { OR: batch.map((item) => ({ source: item.source, guid: item.guid })) },
      select: { id: true, source: true, title: true, link: true },
    });
    items.push(...rows);
  }
  return items;
}

/**
 * Pro neuem Item: jeder Staff, der diese URL aktiv abonniert hat UND
 * taxNewsNotify=true gesetzt hat, bekommt eine Notification. Je Tenant (S-01):
 * Abonnenten und vorhandene Hinweise im SYSTEM-Kontext lesen, dann die neuen
 * Hinweise in einer eigenen Transaktion schreiben.
 */
async function notifySubscribers(tenantId: string, items: NewsItem[]): Promise<number> {
  const sources = Array.from(new Set(items.map((item) => item.source)));
  const itemIds = items.map((item) => item.id);
  const { subscribers, existingNotifications } = await withSystemContext(tenantId, async (tx) => ({
    subscribers: await tx.rssFeed.findMany({
      where: {
        tenantId,
        url: { in: sources },
        active: true,
        staff: { active: true, taxNewsNotify: true },
      },
      select: { staffId: true, name: true, url: true },
    }),
    existingNotifications: await tx.notification.findMany({
      where: {
        tenantId,
        kind: 'TAX_NEWS_NEW',
        resourceType: 'tax_news_item',
        resourceId: { in: itemIds },
      },
      select: { staffId: true, resourceId: true },
    }),
  }));

  const subscribersBySource = new Map<string, typeof subscribers>();
  for (const sub of subscribers) {
    subscribersBySource.set(sub.url, [...(subscribersBySource.get(sub.url) ?? []), sub]);
  }
  const existingNotificationKeys = new Set(
    existingNotifications.map((n) => `${n.staffId ?? ''}\0${n.resourceId ?? ''}`),
  );

  const rows = items.flatMap((item) =>
    (subscribersBySource.get(item.source) ?? [])
      .filter((sub) => !existingNotificationKeys.has(`${sub.staffId}\0${item.id}`))
      .map((sub) => ({
        tenantId,
        staffId: sub.staffId,
        kind: 'TAX_NEWS_NEW' as const,
        title: `${sub.name}: ${item.title}`,
        body: null,
        href: '/staff/dashboard',
        resourceType: 'tax_news_item',
        resourceId: item.id,
      })),
  );
  if (rows.length === 0) return 0;
  // R-11: RSS-Titel stammen aus externen Feeds — notify() schreibt sie nur
  // über den gemeinsamen Sanitizer (vorher: createMany ohne Filter).
  return (await withSystemContext(tenantId, (tx) => notify(tx, rows))).created;
}

export const taxNewsFetchWorker = createWorker<ChecksJob>(
  JOB_QUEUES.taxNewsFetch.name,
  async () => {
    const run = new TenantRun('tax-news-fetch');
    const feeds = await loadActiveFeeds(run);
    // Distinct URLs aus aktiven Feeds — pro URL nur ein Fetch.
    const urls = [...new Set([...feeds.values()].flat())];
    const { items, reached, errors } = await fetchFeeds(urls);

    const { unique, created, rejected } = await storeTaxNewsItems(
      (work) => work(prismaOwner),
      items,
    );
    for (const { source, error } of rejected) {
      // Inhalt, den PostgreSQL nicht annimmt; eine Wiederholung ändert daran nichts.
      log.warn(
        { url: source, err: errorMessage(error) },
        'tax-news-fetch: Eintrag nicht speicherbar',
      );
    }
    await writeFetchMarkers(run, feeds, reached);

    const newItems = await loadNotifyCandidates(unique);
    let notifications = 0;
    if (newItems.length > 0) {
      for (const tenantId of feeds.keys()) {
        const sent = await run.step({ tenantId }, () => notifySubscribers(tenantId, newItems));
        if (sent.ok) notifications += sent.value;
      }
    }

    const result = {
      feeds: urls.length,
      fetched: items.length,
      inserted: created.length,
      notifications,
    };
    log.info({ ...result, unreachable: errors.length }, 'tax-news-fetch: done');
    run.throwIfFailed();
    if (urls.length > 0 && reached.size === 0) {
      throw new Error(`tax-news-fetch: keiner von ${urls.length} Feeds abrufbar (${errors[0]})`);
    }
    return result;
  },
  { connection, concurrency: 1 },
);
