// =============================================================================
// RSS-Fetcher (manueller Dashboard-Trigger) — zieht die aktiven Feeds im
// angeforderten Scope, dedupliziert pro URL und persistiert neue Einträge in
// tax_news_item. Der globale automatische Lauf lebt separat im Worker.
//
// Konsolidierung Round 12: Parser + Body-Cap leben in @taxtronik/rss.
// Diese Datei ist nur noch der DB-Orchestrator.
//
// S-01: Der Abruf läuft vollständig über die App-Rolle im Kontext des
// angemeldeten Mitarbeiters (withTenantContext, RLS): Modulschalter, eigene
// Feeds, eigener Marker und der globale Nachrichten-Cache tax_news_item (ohne
// Tenantbezug; anlegen darf eine Person nur aus dem eigenen aktiven Feed).
// Eingefügt wird wie im Worker über storeTaxNewsItems (@taxtronik/db/tax-news):
// stapelweise in kurzen Transaktionen, bekannte Einträge per ON CONFLICT DO
// NOTHING; während des Netzabrufs ist keine Transaktion offen.
// =============================================================================

import { withTenantContext, type TenantContext } from '@taxtronik/db';
import { storeTaxNewsItems, type CreatedTaxNewsItem } from '@taxtronik/db/tax-news';
import { readBooleanTenantModules } from '@taxtronik/db/tenant-modules';
import { writeTenantSettingValue } from '@taxtronik/db/tenant-settings';
import { fetchRssFeed, type FetchedRssItem } from '@taxtronik/rss';

export type FetchedItem = FetchedRssItem;

export interface TaxNewsFetchScope {
  tenantId: string;
  staffId: string;
}

export async function fetchAndPersistTaxNews(scope: TaxNewsFetchScope): Promise<{
  feeds: number;
  fetched: number;
  inserted: number;
  newItems: CreatedTaxNewsItem[];
  errors: string[];
}> {
  const ctx: TenantContext = {
    tenantId: scope.tenantId,
    actorId: scope.staffId,
    actorType: 'STAFF',
  };
  const activeFeeds = await withTenantContext(ctx, async (tx) => {
    const modules = await readBooleanTenantModules(tx, scope.tenantId);
    if (!modules.rssReader) throw new Error('Modul rssReader ist deaktiviert.');
    return tx.rssFeed.findMany({
      where: {
        active: true,
        tenantId: scope.tenantId,
        staffId: scope.staffId,
      },
      select: { url: true },
      distinct: ['url'],
    });
  });

  const errors: string[] = [];
  const all: FetchedItem[] = [];
  let reachedFeeds = 0;
  for (const f of activeFeeds) {
    try {
      const items = await fetchRssFeed(f.url);
      all.push(...items);
      reachedFeeds += 1;
    } catch (e) {
      errors.push(`${f.url}: ${(e as Error).message}`);
    }
  }

  let newItems: CreatedTaxNewsItem[] = [];
  try {
    const stored = await storeTaxNewsItems((work) => withTenantContext(ctx, work), all);
    newItems = stored.created;
    errors.push(...stored.rejected.map(({ error }) => `Insert: ${(error as Error).message}`));
  } catch (e) {
    errors.push(`Insert: ${(e as Error).message}`);
  }

  // Der Worker schreibt den globalen Tenant-Marker. Ein manueller Abruf lädt
  // dagegen nur die Feeds EINER Person und bekommt deshalb einen eigenen
  // Marker — sonst sähen Kollegen ihre abweichenden Feeds fälschlich als
  // frisch aktualisiert. War kein Feed abrufbar, wurde nichts aktualisiert.
  if (reachedFeeds > 0) {
    await withTenantContext(ctx, (tx) =>
      writeTenantSettingValue(tx, {
        tenantId: scope.tenantId,
        key: `tax-news.last-fetch-at.${scope.staffId}`,
        value: new Date().toISOString(),
      }),
    );
  }

  return {
    feeds: activeFeeds.length,
    fetched: all.length,
    inserted: newItems.length,
    newItems,
    errors,
  };
}
