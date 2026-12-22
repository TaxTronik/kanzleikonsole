// =============================================================================
// @taxtronik/rss — Geteilter RSS-Fetcher + Parser.
//
// Vorher Code-Duplikation Web (apps/web/src/server/tax-news/fetcher.ts) und
// Worker (apps/worker/src/jobs/tax-news-fetch.ts). Beide Pfade haben dieselbe
// Regex-XML-Extraktion, dieselbe MIME-/URL-Validierung und dieselbe
// Body-Cap-Logik — Drift-Klasse, wenn jemand den Parser bug-fixt oder den
// Cap auf 5 MB hochsetzt.
//
// Konsolidierung Round 12: dieses Package ist Single Source of Truth.
// =============================================================================

import { safeFetch, type HttpTargetPolicy } from '@taxtronik/http-utils';

// K-10: typisierte Policy aus @taxtronik/http-utils statt eines Signatur-Casts.
const PUBLIC_TARGET: HttpTargetPolicy = { mode: 'public' };

export interface FetchedRssItem {
  source: string; // = feed URL
  guid: string;
  title: string;
  summary: string | null;
  link: string;
  publishedAt: Date | null;
}

export interface FetchRssOptions {
  /** Cap auf Body-Größe (Default: 2 MB). Größer ist OOM-Risiko. */
  maxBytes?: number;
  /** Timeout in ms (Default: 20s, an safeFetch durchgereicht). */
  timeoutMs?: number;
  /** User-Agent. Default: `taxtronik-news-bot/1.0`. */
  userAgent?: string;
}

const DEFAULT_MAX_BYTES = 2 * 1024 * 1024;
const DEFAULT_TIMEOUT_MS = 20_000;
const DEFAULT_USER_AGENT = 'taxtronik-news-bot/1.0';

// ---------------------------------------------------------------------------
// Parser (linearer Scanner über feste Literale; RSS 2.0 ist regulär genug)
// ---------------------------------------------------------------------------

function stripCData(s: string): string {
  return s.replace(/^<!\[CDATA\[/, '').replace(/\]\]>$/, '');
}

/**
 * String.fromCodePoint statt fromCharCode: Codepoints > U+FFFF (Emoji etc.)
 * brauchen Surrogate-Paare. fromCodePoint wirft RangeError für ungültige
 * Codepoints (> U+10FFFF, NaN) — kaputte Entities → U+FFFD statt Item-Verlust.
 * NUL ebenso: PostgreSQL nimmt es in Textfeldern nicht an.
 */
function fromCodePointSafe(cp: number): string {
  if (!Number.isInteger(cp) || cp <= 0 || cp > 0x10ffff) return '�';
  return String.fromCodePoint(cp);
}

/** Löst HTML-/XML-Zeichenreferenzen auf; auch für den Word-Import der Subsumtion. */
export function decodeEntities(s: string): string {
  // &amp; MUSS zuletzt aufgelöst werden: sonst würde `&amp;#60;` (die
  // Escapesequenz für den Literaltext `&#60;`) erst zu `&#60;` und dann fälsch-
  // lich zu `<` doppelt-dekodiert. Named/numerische Entities daher zuerst,
  // &amp; als Abschluss. Davor einzelne Surrogate: Als Paar kodierte Emoji
  // (&#xD83D;&#xDE00;) sind dann ganz, der Ausdruck mit Flag `u` trifft sie nicht.
  return s
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => fromCodePointSafe(parseInt(n, 16)))
    .replace(/&#(\d+);/g, (_, n) => fromCodePointSafe(Number(n)))
    .replace(/\p{Surrogate}/gu, '�')
    .replace(/&amp;/g, '&');
}

/** Kürzt auf `max` UTF-16-Einheiten, ohne ein Surrogat-Paar zu teilen. */
function clip(s: string, max: number): string {
  return s.slice(0, max).replace(/\p{Surrogate}$/u, '');
}

/** Sucht `re` (Flag `g`) ab `from`; die Suche nach einem festen Literal ist linear. */
function searchFrom(re: RegExp, s: string, from: number): RegExpExecArray | null {
  re.lastIndex = from;
  return re.exec(s);
}

/**
 * Linearer Ersatz für `<tag[^>]*>([\s\S]*?)<\/tag>` (Flag `i`) mit gleichem
 * Ergebnis: Scheitert das erste `<tag` (kein `>` oder kein `</tag>` dahinter),
 * scheitert auch jedes spätere. Der Ausdruck versuchte trotzdem jeden Start bis
 * zum Blockende (quadratisch bei `<title>`-Wiederholungen ohne Abschluss).
 */
function pickTag(xml: string, tag: string): string | null {
  const open = searchFrom(new RegExp(`<${tag}`, 'gi'), xml, 0);
  if (!open) return null;
  const openEnd = xml.indexOf('>', open.index + open[0].length);
  if (openEnd === -1) return null;
  const close = searchFrom(new RegExp(`<\\/${tag}>`, 'gi'), xml, openEnd + 1);
  if (!close) return null;
  return decodeEntities(stripCData(xml.slice(openEnd + 1, close.index).trim()));
}

/**
 * Linearer Ersatz für `s.replace(/<[^>]+>/g, '')` mit gleichem Ergebnis: Ein
 * `<` ohne späteres `>` beendet die Suche, `<>` bleibt stehen. Der Ausdruck
 * lief bei vielen `<` ohne `>` von jedem Start bis zum Textende.
 */
function stripTags(s: string): string {
  let out = '';
  let pos = 0;
  for (;;) {
    const lt = s.indexOf('<', pos);
    if (lt === -1) break;
    const gt = s.indexOf('>', lt + 1);
    if (gt === -1) break;
    if (gt === lt + 1) {
      out += s.slice(pos, lt + 1);
      pos = lt + 1;
      continue;
    }
    out += s.slice(pos, lt);
    pos = gt + 1;
  }
  return out + s.slice(pos);
}

/**
 * pubDate → Date, aber NUR wenn parsebar. Ein Invalid Date würde beim
 * DB-Insert werfen — das Item ginge komplett verloren, obwohl Titel/Link
 * brauchbar sind. Unparsebares Datum → null (Item bleibt erhalten).
 */
function parsePubDate(raw: string | null): Date | null {
  if (!raw) return null;
  const d = new Date(raw);
  return Number.isNaN(d.getTime()) ? null : d;
}

/**
 * S-1: javascript:/data:/file:-URIs aus RSS-Links filtern.
 */
function isSafeHttpUrl(s: string): boolean {
  try {
    const u = new URL(s);
    return u.protocol === 'http:' || u.protocol === 'https:';
  } catch {
    return false;
  }
}

export function parseRss(rawXml: string, sourceUrl: string): FetchedRssItem[] {
  const xml = rawXml.replaceAll('\0', '');
  const items: FetchedRssItem[] = [];
  // Linearer Ersatz für /<item\b[\s\S]*?<\/item>/gi mit gleichen Blöcken: Ohne
  // `</item>` hinter einem `<item` gibt es auch für spätere Starts keinen Block.
  // Der Ausdruck suchte von jedem `<item` bis zum Dokumentende (quadratisch,
  // 8 s bei 480 KB präparierter Eingabe) und blockierte den Event-Loop.
  const openRe = /<item\b/gi;
  const closeRe = /<\/item>/gi;
  let pos = 0;
  for (;;) {
    const open = searchFrom(openRe, xml, pos);
    if (!open) break;
    const close = searchFrom(closeRe, xml, open.index + open[0].length);
    if (!close) break;
    pos = close.index + close[0].length;
    const block = xml.slice(open.index, pos);
    const title = pickTag(block, 'title') ?? '';
    const link = pickTag(block, 'link') ?? '';
    const description = pickTag(block, 'description');
    const guid = pickTag(block, 'guid') ?? link;
    const pubDate = pickTag(block, 'pubDate');
    if (!title || !link) continue;
    if (!isSafeHttpUrl(link)) continue;
    items.push({
      source: sourceUrl,
      guid,
      title: clip(stripTags(title), 500),
      summary: description ? clip(stripTags(description), 2000) : null,
      link,
      publishedAt: parsePubDate(pubDate),
    });
  }
  return items;
}

// ---------------------------------------------------------------------------
// Fetcher (SSRF-Guard + DNS-Pinning + Body-Cap)
// ---------------------------------------------------------------------------

/**
 * Lädt einen RSS-Feed mit SSRF-Guard, DNS-Pinning, redirect:'error' und
 * Body-Streaming-Cap. Verwendet `safeFetch` aus @taxtronik/http-utils.
 */
export async function fetchRssFeed(
  url: string,
  opts: FetchRssOptions = {},
): Promise<FetchedRssItem[]> {
  const maxBytes = opts.maxBytes ?? DEFAULT_MAX_BYTES;
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const userAgent = opts.userAgent ?? DEFAULT_USER_AGENT;

  const res = await safeFetch(
    url,
    {
      headers: {
        'user-agent': userAgent,
        accept: 'application/rss+xml, application/xml, text/xml',
      },
      signal: AbortSignal.timeout(timeoutMs),
      // redirect: 'error' ist Default in safeFetch (Round 12).
    },
    PUBLIC_TARGET,
  );
  if (!res.ok) {
    throw new Error(`HTTP ${res.status}`);
  }
  const cl = res.headers.get('content-length');
  if (cl && Number(cl) > maxBytes) {
    throw new Error(`Feed-Größe ${cl} überschreitet Limit ${maxBytes}`);
  }
  const reader = res.body?.getReader();
  if (!reader) throw new Error('Feed ohne Body');
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) {
      total += value.length;
      if (total > maxBytes) {
        await reader.cancel().catch(() => void 0);
        throw new Error(`Feed-Body überschreitet Limit ${maxBytes} (gestreamt: ${total})`);
      }
      chunks.push(value);
    }
  }
  const xml = decodeFeed(Buffer.concat(chunks), res.headers.get('content-type'));
  return parseRss(xml, url);
}

/**
 * Gültiges UTF-8 gilt immer; falsche Angaben zum Zeichensatz sind verbreitet.
 * Sonst zählt der Zeichensatz aus dem HTTP-Kopf, dann der aus der
 * XML-Deklaration. Unbekannte Bytes werden zu U+FFFD statt den Feed abzuweisen.
 */
function decodeFeed(bytes: Uint8Array, contentType: string | null): string {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    const head = new TextDecoder('latin1').decode(bytes.subarray(0, 200));
    const charset =
      /charset=["']?([\w.:-]+)/i.exec(contentType ?? '')?.[1] ??
      /^\s*<\?xml[^>]*\sencoding=["']([\w.:-]+)/i.exec(head)?.[1];
    try {
      return new TextDecoder(charset ?? 'utf-8').decode(bytes);
    } catch {
      return new TextDecoder('utf-8').decode(bytes);
    }
  }
}
