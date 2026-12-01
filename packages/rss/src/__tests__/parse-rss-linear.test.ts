// =============================================================================
// Regression: parseRss läuft linear (Code-Sweep 2026-12-01, „RSS-Parser mit
// quadratischer Laufzeit").
//
// Die früheren Ausdrücke `/<item\b[\s\S]*?<\/item>/gi`,
// `<tag[^>]*>([\s\S]*?)<\/tag>` und `/<[^>]+>/g` suchten von jedem Start bis
// zum Textende. Ein präparierter Feed im 2-MiB-Limit blockierte den Event-Loop
// von Web und Worker minutenlang. Geprüft wird:
//   - präparierte Eingaben in voller Limit-Größe enden im Zeitbudget
//   - der Scanner liefert dasselbe wie die frühere Regex-Fassung (unten als
//     Referenz eingefroren), an festen Feeds und an erzeugten Bruchstücken
// =============================================================================

import { describe, it, expect } from 'vitest';
import { parseRss, type FetchedRssItem } from '../index';

const SOURCE = 'https://news.example.de/feed.xml';

/** Großzügig für ausgelastete CI-Runner; die frühere Fassung brauchte Minuten. */
const BUDGET_MS = 2_000;

function timed<T>(run: () => T): { value: T; ms: number } {
  const start = performance.now();
  const value = run();
  return { value, ms: performance.now() - start };
}

// ---------------------------------------------------------------------------
// Referenz: Parser-Fassung vor dem Fix (unverändert übernommen).
// ---------------------------------------------------------------------------

function refStripCData(s: string): string {
  return s.replace(/^<!\[CDATA\[/, '').replace(/\]\]>$/, '');
}

function refFromCodePointSafe(cp: number): string {
  if (!Number.isInteger(cp) || cp < 0 || cp > 0x10ffff) return '�';
  return String.fromCodePoint(cp);
}

function refDecodeEntities(s: string): string {
  return s
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => refFromCodePointSafe(parseInt(n, 16)))
    .replace(/&#(\d+);/g, (_, n) => refFromCodePointSafe(Number(n)))
    .replace(/&amp;/g, '&');
}

function refPickTag(xml: string, tag: string): string | null {
  const m = xml.match(new RegExp(`<${tag}[^>]*>([\\s\\S]*?)<\\/${tag}>`, 'i'));
  if (!m) return null;
  return refDecodeEntities(refStripCData(m[1]!.trim()));
}

function refIsSafeHttpUrl(s: string): boolean {
  try {
    const u = new URL(s);
    return u.protocol === 'http:' || u.protocol === 'https:';
  } catch {
    return false;
  }
}

function referenceParseRss(xml: string, sourceUrl: string): FetchedRssItem[] {
  const items: FetchedRssItem[] = [];
  const itemRe = /<item\b[\s\S]*?<\/item>/gi;
  let m: RegExpExecArray | null;
  while ((m = itemRe.exec(xml)) !== null) {
    const block = m[0];
    const title = refPickTag(block, 'title') ?? '';
    const link = refPickTag(block, 'link') ?? '';
    const description = refPickTag(block, 'description');
    const guid = refPickTag(block, 'guid') ?? link;
    const pubDate = refPickTag(block, 'pubDate');
    if (!title || !link) continue;
    if (!refIsSafeHttpUrl(link)) continue;
    const d = pubDate ? new Date(pubDate) : null;
    items.push({
      source: sourceUrl,
      guid,
      title: title.replace(/<[^>]+>/g, '').slice(0, 500),
      summary: description ? description.replace(/<[^>]+>/g, '').slice(0, 2000) : null,
      link,
      publishedAt: d && !Number.isNaN(d.getTime()) ? d : null,
    });
  }
  return items;
}

// ---------------------------------------------------------------------------
// Laufzeit
// ---------------------------------------------------------------------------

describe('parseRss — präparierte Eingaben bis zum 2-MiB-Limit bleiben im Zeitbudget', () => {
  it('<item ohne Abschluss, 350.000-mal → [] ', () => {
    const xml = '<item '.repeat(350_000);
    const { value, ms } = timed(() => parseRss(xml, SOURCE));
    expect(value).toEqual([]);
    expect(ms).toBeLessThan(BUDGET_MS);
  });

  it('<item><title> ohne Abschluss, 160.000-mal → []', () => {
    const xml = '<item><title>'.repeat(160_000);
    const { value, ms } = timed(() => parseRss(xml, SOURCE));
    expect(value).toEqual([]);
    expect(ms).toBeLessThan(BUDGET_MS);
  });

  it.each([
    ['<title> ohne </title>', '<title>'],
    ['<title ohne >', '<title '],
    ['<link> ohne </link>', '<link>'],
    ['<description ohne >', '<description '],
  ])('ein Item mit 250.000-mal %s → Item ohne Pflichtfeld entfällt', (_name, piece) => {
    const xml = `<item>${piece.repeat(250_000)}</item>`;
    const { value, ms } = timed(() => parseRss(xml, SOURCE));
    expect(value).toEqual([]);
    expect(ms).toBeLessThan(BUDGET_MS);
  });

  it('Titel und Beschreibung aus 1.000.000-mal < ohne > bleiben unverändert', () => {
    const lots = '<'.repeat(1_000_000);
    const xml = `<item><title>${lots}</title><link>https://x.de/a</link><description>${lots}</description></item>`;
    const { value, ms } = timed(() => parseRss(xml, SOURCE));
    expect(value).toHaveLength(1);
    expect(value[0]!.title).toBe('<'.repeat(500));
    expect(value[0]!.summary).toBe('<'.repeat(2000));
    expect(ms).toBeLessThan(BUDGET_MS);
  });

  it('viele vollständige Items (2 MiB) werden alle geliefert', () => {
    const one = '<item><title>A</title><link>https://x.de/a</link></item>';
    const count = Math.floor((2 * 1024 * 1024) / one.length);
    const { value, ms } = timed(() => parseRss(one.repeat(count), SOURCE));
    expect(value).toHaveLength(count);
    expect(ms).toBeLessThan(BUDGET_MS);
  });
});

// ---------------------------------------------------------------------------
// Gleiches Ergebnis wie die frühere Fassung
// ---------------------------------------------------------------------------

const RSS_HEAD =
  '<?xml version="1.0" encoding="UTF-8"?>\n<rss version="2.0"><channel><title>T</title>';
const RSS_TAIL = '</channel></rss>';

const FEEDS: Array<[string, string]> = [
  ['leer', ''],
  ['kein XML', 'hallo welt, kein feed'],
  [
    'vollständiges Item',
    `${RSS_HEAD}<item><title>BMF-Schreiben</title><link>https://news.example.de/a1</link>` +
      `<description>Zusammenfassung.</description><guid>guid-1</guid>` +
      `<pubDate>Tue, 10 Jun 2025 07:00:00 GMT</pubDate></item>${RSS_TAIL}`,
  ],
  [
    'Attribute an item, guid und link',
    `${RSS_HEAD}<item rdf:about="https://x.de/a"><title type="text">A</title>` +
      `<link rel="alternate">https://x.de/a</link><guid isPermaLink="false">g-1</guid>` +
      `<description xml:lang="de">D</description></item>${RSS_TAIL}`,
  ],
  [
    'Groß-/Kleinschreibung der Tags',
    `<RSS><ITEM><TITLE>A</TITLE><Link>https://x.de/a</Link><PUBDATE>Tue, 10 Jun 2025 07:00:00 GMT</PUBDATE>` +
      `<Description>d</Description></ITEM><Item><title>B</title><link>https://x.de/b</link></iTEM></RSS>`,
  ],
  [
    'CDATA mit Markup',
    `${RSS_HEAD}<item><title><![CDATA[Ein <em>wichtiger</em> Hinweis & mehr]]></title>` +
      `<link>https://x.de/a</link><description><![CDATA[<p>Absatz</p> mit <a href="https://x.de">Link</a>]]></description></item>${RSS_TAIL}`,
  ],
  [
    'Entities',
    `${RSS_HEAD}<item><title>K&#228;ufer &amp;#60; &lt;b&gt;fett&lt;/b&gt; &#x1F600; &#9999999999;</title>` +
      `<link>https://x.de/a?x=1&amp;y=2</link></item>${RSS_TAIL}`,
  ],
  [
    'Zeilenumbrüche und Leerraum',
    `${RSS_HEAD}\n<item>\n  <title>\n  A\n  </title>\n  <link>\n https://x.de/a \n</link>\n</item>\n${RSS_TAIL}`,
  ],
  [
    'abgeschnittenes Item nach vollständigem',
    `${RSS_HEAD}<item><title>OK</title><link>https://x.de/ok</link></item><item><title>Kaputt</title>`,
  ],
  [
    'Item ohne Abschluss vor vollständigem Item (wird zusammengezogen)',
    `<item><title>Erstes</title><item><title>Zweites</title><link>https://x.de/2</link></item>`,
  ],
  ['itemfoo ist kein item', `<itemfoo><title>A</title><link>https://x.de/a</link></itemfoo>`],
  [
    'titlefoo und linkfoo zählen wie bisher als Treffer',
    `<item><titlefoo>A</titlefoo><title>B</title><linkx>https://x.de/x</linkx><link>https://x.de/a</link></item>`,
  ],
  [
    'Atom-artiges link ohne Inhalt',
    `<item><title>A</title><link href="https://x.de/a"/><link>https://x.de/b</link></item>`,
  ],
  [
    'Atom entry statt item',
    `<feed><entry><title>A</title><link href="https://x.de/a"/></entry></feed>`,
  ],
  [
    'leere spitze Klammern und offenes < im Titel',
    `<item><title><![CDATA[a <> b < c <d> e > f]]></title><link>https://x.de/a</link>` +
      `<description>x &lt;&gt; y &lt; z</description></item>`,
  ],
  [
    'unsichere Links und fehlende Pflichtfelder',
    `<item><title>A</title><link>javascript:alert(1)</link></item><item><link>https://x.de/a</link></item>` +
      `<item><title>B</title></item><item><title>C</title><link>https://x.de/c</link><pubDate>???</pubDate></item>`,
  ],
  [
    'Längen-Caps',
    `<item><title>${'x'.repeat(600)}</title><link>https://x.de/a</link><description>${'y'.repeat(2500)}</description></item>`,
  ],
  [
    'schließendes Tag vor öffnendem',
    `</item><item></title><title>A</title><link>https://x.de/a</link></item>`,
  ],
];

/** Deterministischer Zufall (mulberry32), damit ein Fehlschlag reproduzierbar bleibt. */
function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const PIECES = [
  '<item>',
  '<item ',
  '<ITEM a="1">',
  '</item>',
  '</Item>',
  '<items>',
  '<title>',
  '<title',
  '</title>',
  '</TITLE>',
  '<link>',
  '<link href="https://x.de/h"/>',
  '</link>',
  '<description>',
  '</description>',
  '<guid>',
  '</guid>',
  '<pubDate>',
  '</pubDate>',
  '<![CDATA[',
  ']]>',
  '<',
  '>',
  '<>',
  '<b>',
  '&lt;',
  '&gt;',
  '&amp;',
  '&#65;',
  '&#x41;',
  'https://x.de/a',
  'Text',
  ' ',
  '\n',
  'Tue, 10 Jun 2025 07:00:00 GMT',
];

describe('parseRss — gleiches Ergebnis wie die frühere Regex-Fassung', () => {
  it.each(FEEDS)('%s', (_name, xml) => {
    expect(parseRss(xml, SOURCE)).toEqual(referenceParseRss(xml, SOURCE));
  });

  it('die festen Feeds liefern zusammen Items (Vergleich ist nicht leer)', () => {
    const total = FEEDS.reduce((sum, [, xml]) => sum + parseRss(xml, SOURCE).length, 0);
    expect(total).toBeGreaterThanOrEqual(12);
  });

  it('3.000 erzeugte Bruchstück-Feeds', () => {
    const next = rng(20261201);
    let withItems = 0;
    for (let i = 0; i < 3_000; i++) {
      const pick = <T>(list: readonly T[]): T => list[Math.floor(next() * list.length)]!;
      const soup = (max: number): string => {
        let out = '';
        const parts = Math.floor(next() * max);
        for (let p = 0; p < parts; p++) out += pick(PIECES);
        return out;
      };
      // Item-Gerüst mit zufälligem Inhalt und gelegentlich fehlendem Abschluss,
      // dazwischen freie Bruchstücke.
      const field = (tag: string, content: string): string =>
        `<${tag}${pick(['', '', ' a="1"'])}>${content}${next() < 0.9 ? `</${tag}>` : ''}`;
      let xml = soup(6);
      const blocks = Math.floor(next() * 4);
      for (let b = 0; b < blocks; b++) {
        xml += pick(['<item>', '<item>', '<ITEM x="1">', '<item\n>']);
        xml += field('title', next() < 0.7 ? `T${soup(4)}` : soup(6));
        xml += field('link', next() < 0.8 ? `https://x.de/${i}` : soup(4));
        if (next() < 0.5) xml += field('description', soup(8));
        if (next() < 0.3) xml += field('guid', soup(3));
        if (next() < 0.3) xml += field('pubDate', pick(['Tue, 10 Jun 2025 07:00:00 GMT', '???']));
        xml += next() < 0.85 ? pick(['</item>', '</ITEM>']) : '';
        xml += soup(5);
      }
      const actual = parseRss(xml, SOURCE);
      expect(actual, `Feed ${i}: ${JSON.stringify(xml)}`).toEqual(referenceParseRss(xml, SOURCE));
      if (actual.length > 0) withItems++;
    }
    // Der Erzeuger muss auch gültige Items treffen, sonst vergliche der Test nur [].
    expect(withItems).toBeGreaterThan(500);
  });
});
