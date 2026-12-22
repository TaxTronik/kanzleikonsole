import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  safeFetch: vi.fn(),
}));

vi.mock('@taxtronik/http-utils', () => ({ safeFetch: mocks.safeFetch }));

import { fetchRssFeed } from '../index';

beforeEach(() => {
  vi.clearAllMocks();
  mocks.safeFetch.mockResolvedValue(
    new Response(
      '<rss><channel><item><title>Hinweis</title><link>https://news.example/item</link></item></channel></rss>',
      { status: 200 },
    ),
  );
});

describe('fetchRssFeed SSRF policy', () => {
  it('uses the strict public policy instead of the infrastructure allowlist', async () => {
    await fetchRssFeed('https://feeds.example/rss.xml');

    expect(mocks.safeFetch).toHaveBeenCalledWith(
      'https://feeds.example/rss.xml',
      expect.objectContaining({
        headers: expect.objectContaining({
          accept: expect.stringContaining('application/rss+xml'),
        }),
      }),
      { mode: 'public' },
    );
  });
});

describe('fetchRssFeed: Zeichensatz', () => {
  const feed = (deklaration: string) =>
    `${deklaration}<rss><channel><item><title>Einkünfte für Körperschaften</title><link>https://news.example/item</link></item></channel></rss>`;
  const titel = async (body: string | Uint8Array, contentType: string) => {
    mocks.safeFetch.mockResolvedValue(
      new Response(body as ConstructorParameters<typeof Response>[0], {
        headers: { 'content-type': contentType },
      }),
    );
    return (await fetchRssFeed('https://feeds.example/rss.xml'))[0]?.title;
  };
  const latin1 = (text: string) => Uint8Array.from(text, (c) => c.charCodeAt(0));

  it.each([
    ['XML-Deklaration', '<?xml version="1.0" encoding="ISO-8859-1"?>', 'application/rss+xml'],
    ['HTTP-Kopf', '', 'text/xml; charset="iso-8859-1"'],
  ])('liest einen Feed in ISO-8859-1 laut %s', async (_quelle, deklaration, contentType) => {
    expect(await titel(latin1(feed(deklaration)), contentType)).toBe(
      'Einkünfte für Körperschaften',
    );
  });

  it('liest gültiges UTF-8 auch bei falscher oder unbekannter Angabe', async () => {
    for (const charset of ['iso-8859-1', 'gibt-es-nicht']) {
      expect(await titel(feed(''), `text/xml; charset=${charset}`)).toBe(
        'Einkünfte für Körperschaften',
      );
    }
  });

  it('bricht bei unbekanntem Zeichensatz nicht ab', async () => {
    expect(await titel(latin1(feed('')), 'text/xml; charset=gibt-es-nicht')).toBe(
      'Eink\ufffdnfte f\ufffdr K\ufffdrperschaften',
    );
  });
});
