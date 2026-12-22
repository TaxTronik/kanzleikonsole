// PostgreSQL nimmt in Textfeldern kein NUL-Zeichen an. Ein Feed mit `&#0;` oder
// einem rohen NUL brachte deshalb den ganzen Einfüge-Stapel zu Fall.
import { describe, expect, it } from 'vitest';
import { parseRss } from '../index';

const SOURCE = 'https://news.example.de/feed.xml';
const NUL = '\0';
const REPLACEMENT = String.fromCodePoint(0xfffd);

function parseItem(fields: { title: string; guid?: string; description?: string }) {
  const items = parseRss(
    `<rss><channel><item><title>${fields.title}</title><link>https://news.example.de/a</link>` +
      `<guid>${fields.guid ?? 'guid-1'}</guid>` +
      `<description>${fields.description ?? ''}</description></item></channel></rss>`,
    SOURCE,
  );
  expect(items).toHaveLength(1);
  return items[0]!;
}

describe('parseRss: in PostgreSQL nicht speicherbare Zeichen', () => {
  it.each(['&#0;', '&#00;', '&#x0;', '&#X0000;'])('ersetzt %s in Titel, guid und Text', (nul) => {
    const item = parseItem({
      title: `Neu${nul}es Schreiben`,
      guid: `guid${nul}1`,
      description: `Text${nul}`,
    });

    expect(item).toMatchObject({
      title: `Neu${REPLACEMENT}es Schreiben`,
      guid: `guid${REPLACEMENT}1`,
      summary: `Text${REPLACEMENT}`,
    });
  });

  it('entfernt rohe NUL-Zeichen aus dem Feed', () => {
    const item = parseItem({ title: `Neu${NUL}es Schreiben`, guid: `guid${NUL}-1` });

    expect(item).toMatchObject({ title: 'Neues Schreiben', guid: 'guid-1' });
  });

  it('ersetzt einzelne Surrogate und lässt als Paar kodierte Emoji stehen', () => {
    expect(parseItem({ title: 'A &#xD83D; B &#56832; C' }).title).toBe(
      `A ${REPLACEMENT} B ${REPLACEMENT} C`,
    );
    expect(parseItem({ title: 'Neu &#xD83D;&#xDE00;' }).title).toBe(
      `Neu ${String.fromCodePoint(0x1f600)}`,
    );
  });

  it('teilt beim Kürzen kein Zeichen außerhalb der Grundebene', () => {
    const emoji = String.fromCodePoint(0x1f600);
    expect(parseItem({ title: `${'x'.repeat(499)}${emoji}` }).title).toBe('x'.repeat(499));
    expect(parseItem({ title: `${'x'.repeat(498)}${emoji}` }).title).toBe(
      `${'x'.repeat(498)}${emoji}`,
    );
  });
});
