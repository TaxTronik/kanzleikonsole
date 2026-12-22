// Rundlauf Markdown → Editor → Markdown: Kein Element der Anzeige geht im
// Wissenseditor verloren, und was im Editor steht, zeigt danach die Anzeige.
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { getSchema, type JSONContent } from '@tiptap/core';
import { Node } from '@tiptap/pm/model';
import { describe, expect, it } from 'vitest';
import { renderMarkdown } from '@/lib/markdown';
import { articleContent, articleMarkdown, keepsArticle } from '../article-document';
import { knowledgeEditorExtensions } from '../knowledge-editor-extensions';

const IMAGE = '/api/staff/knowledge/attachments/11111111-1111-4111-8111-111111111111';
const schema = getSchema(knowledgeEditorExtensions);

/** Schickt den Text durch das echte Editor-Schema, so wie Öffnen und Speichern. */
function roundTrip(markdown: string): string {
  const document = Node.fromJSON(schema, articleContent(markdown));
  document.check();
  return articleMarkdown(document.toJSON() as JSONContent);
}

const ELEMENTS: Record<string, string> = {
  Überschriften: '# Eins\n\n## Zwei\n\n### Drei\n\n#### Vier\n\n##### Fünf\n\n###### Sechs',
  Auszeichnung: '**fett**, *kursiv*, ~~weg~~, <u>unter</u>, ***beides*** und **a *b* c**',
  Textstil:
    '<span style="color: #ff0000; background-color: #ffff00; font-size: 1.25rem">bunt **fett**</span>',
  'Code im Text': '`a_b*c*`, `` a ` b ``, **`fett`** und `C:\\x`',
  Links: '[Text **fett**](https://example.test/a_(b) "Titel") und <https://example.test>',
  Bild: `Vorher ![Alt "Text" \\[1\\]](${IMAGE}) nachher`,
  Umbrüche: 'Zeile 1  \nZeile 2<br><br>Zeile 4',
  Sonderzeichen: 'Muster & Partner, a < b, 2 * 3, snake_case, C:\\\\Daten, \\*Stern\\*, 5\u00a0€',
  Aufzählung: '- a\n- b\n  - b1\n    - b2\n- c',
  Nummerierung: '3. drei\n4. vier\n   1. eins\n   2. zwei',
  Aufgaben: '- [x] fertig\n- [ ] offen\n  - [x] teilweise',
  'Absätze im Listenpunkt':
    '- a\n\n  zweiter Absatz\n\n  > Zitat\n\n  ```\n  code\n\n    mehr\n  ```\n- b',
  'zwei Listen hintereinander': '- a\n\n* b\n\n1. c\n\n1) d',
  Zitat: '> Teil 1\n>\n> - Liste\n>\n> > innen',
  'Vergleich und Zitat im Listenpunkt': '- >50 %\n- > 25.000 €\n- &nbsp;\n\n  > 25 Euro',
  Codeblock: '````md\n```\nx\n```\n````',
  Tabelle: '| a | b | c | d |\n| --- | :--- | :---: | ---: |\n| x \\| y | **z** | `p \\| q` |  |',
  'Tabelle in Liste und Zitat': '- Punkt\n\n  | a |\n  | --- |\n  | b |\n\n> | c |\n> | --- |',
  Trennlinie: 'oben\n\n---\n\nunten',
  Fußnote: 'Text[^1]\n\n[^1]: Anmerkung',
  'fremdes HTML': '<div class="x">Text</div>\n\n<!-- Notiz -->',
};

describe('Rundlauf durch den Wissenseditor', () => {
  it.each(Object.entries(ELEMENTS))('bewahrt %s', (_name, markdown) => {
    const saved = roundTrip(markdown);
    expect(renderMarkdown(saved)).toBe(renderMarkdown(markdown));
    expect(roundTrip(saved)).toBe(saved);
    expect(keepsArticle(markdown)).toBe(true);
  });

  it('kennt zu jedem Element des Editors eine Schreibweise', () => {
    const used = new Set(['doc']);
    const collect = (node: JSONContent) => {
      used.add(node.type!);
      node.marks?.forEach((mark) => used.add(mark.type));
      node.content?.forEach(collect);
    };
    Object.values(ELEMENTS).forEach((markdown) => collect(articleContent(markdown)));
    expect([...used].sort()).toEqual(
      [...Object.keys(schema.nodes), ...Object.keys(schema.marks)].sort(),
    );
  });

  it('liest, was der frühere Editor gespeichert hat', () => {
    const saved =
      'M&amp;A, a &lt; b, \\[1\\], snake\\_case\n\n&nbsp;\n\n1986\\. war gut\n\n- \n  offen\n- fertig';
    expect(renderMarkdown(roundTrip(saved))).toBe(
      '<p>M&amp;A, a &lt; b, [1], snake_case</p>\n<p>\u00a0</p>\n<p>1986. war gut</p>\n' +
        '<ul><li>offen</li><li>fertig</li></ul>',
    );
    expect(keepsArticle(saved)).toBe(true);
  });
});

const text = (value: string, ...marks: string[]): JSONContent => ({
  type: 'text',
  text: value,
  ...(marks.length > 0 ? { marks: marks.map((type) => ({ type })) } : {}),
});
const paragraph = (...content: JSONContent[]): JSONContent => ({ type: 'paragraph', content });
const save = (...content: JSONContent[]) => articleMarkdown({ type: 'doc', content });

describe('Eingaben im Editor', () => {
  it.each([
    '1986. war ein Jahr',
    '15. Januar',
    '1) eins',
    '# kein Titel',
    '#',
    '- kein Punkt',
    '-',
    '+ plus',
    '> kein Zitat',
    '---',
    '- - -',
    '***',
    '___',
    '===',
    '```',
    '~~~',
    '| a | b |',
    '[ ] offen',
    '[x](https://example.test)',
    '![x](y)',
    '<https://example.test>',
    '<u>x</u> <br> <em>',
    '&amp; &#38; &nbsp;',
    '\\*',
    '\\\\server\\_x\\$y',
    'C:\\Daten\\_alt',
    'a*b*c _d_ __e__ ~~f~~ `g`',
    '~5 % und a_b_c',
    'https://example.test/_a_/b_c?x=1&amp;y=2',
  ])('zeigt getippten Text wörtlich an: %s', (typed) => {
    for (const context of [
      save(paragraph(text(typed))),
      save({ type: 'heading', attrs: { level: 2 }, content: [text(typed)] }),
      save({
        type: 'bulletList',
        content: [{ type: 'listItem', content: [paragraph(text(typed))] }],
      }),
      save({
        type: 'table',
        content: [
          { type: 'tableRow', content: [{ type: 'tableCell', content: [paragraph(text(typed))] }] },
        ],
      }),
      save(paragraph(text('Vorzeile'), { type: 'hardBreak' }, text(typed))),
    ]) {
      const html = renderMarkdown(context);
      const shown = html
        .replace(/<[^>]*>/g, '')
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&amp;/g, '&');
      expect(shown.replace(/^Vorzeile/, ''), context).toBe(typed);
    }
  });

  it('hält Leerraum aus der Auszeichnung heraus', () => {
    expect(save(paragraph(text('a'), text(' fett ', 'bold'), text('b')))).toBe('a **fett** b');
    expect(save(paragraph(text('a', 'bold'), text(' ', 'bold'), text('b', 'italic')))).toBe(
      '**a** *b*',
    );
  });

  it('weicht auf Tags aus, wo Sternchen mehrdeutig wären', () => {
    const markdown = save(
      paragraph(text(' ', 'bold'), text('a', 'bold', 'italic'), text('b', 'italic', 'underline')),
    );
    expect(markdown).toBe('<strong><em>a</em></strong><em><u>b</u></em>');
    expect(renderMarkdown(markdown)).toBe(`<p>${markdown}</p>`);
  });

  it('macht aus mehreren Absätzen einer Zelle Umbrüche', () => {
    const markdown = save({
      type: 'table',
      content: [
        {
          type: 'tableRow',
          content: [{ type: 'tableCell', content: [paragraph(text('a')), paragraph(text('b'))] }],
        },
      ],
    });
    expect(markdown).toBe('| a<br>b |\n| --- |');
  });

  it('macht aus einem Listentext mit Strich und der Unterliste darunter keine Tabelle', () => {
    const cell = { type: 'tableCell', content: [{ type: 'paragraph' }] };
    const table = { type: 'table', content: [{ type: 'tableRow', content: [cell] }] };
    const list = (...content: JSONContent[]): JSONContent => ({
      type: 'bulletList',
      content: [{ type: 'listItem', content }],
    });
    const markdown = save(
      list(paragraph(text('Soll | Haben')), list({ type: 'paragraph' }, table)),
    );
    expect(renderMarkdown(markdown)).toBe(
      '<ul><li>Soll | Haben<ul><li><table><thead><tr><th></th></tr></thead><tbody></tbody></table></li></ul></li></ul>',
    );
  });

  it('hält ein Zitat am Anfang eines Listenpunkts auch vor einer Zahl', () => {
    const quote = { type: 'blockquote', content: [paragraph(text('25 Euro'))] };
    const markdown = save({
      type: 'bulletList',
      content: [{ type: 'listItem', content: [{ type: 'paragraph' }, quote] }],
    });
    expect(renderMarkdown(markdown)).toContain('<blockquote>25 Euro</blockquote>');
  });

  it('prüft auch lange Lücken und breite Tabellen in vertretbarer Zeit', () => {
    const gap = ' '.repeat(100_000);
    const inputs = [
      `a${gap}b`,
      `[a](x${gap}b)`,
      `# a${'#'.repeat(100_000)} b`,
      `- a${'\t'.repeat(100_000)}b`,
      `| a${gap}b |\n| - |`,
      `|a|\n|-|\n${'|a|\n'.repeat(20_000)}${'|'.repeat(20_000)}`,
    ];
    // Nur eine Prozessfrist beendet eine hängende synchrone Schleife.
    const child = spawnSync(
      process.execPath,
      [
        '--import',
        pathToFileURL(createRequire(import.meta.url).resolve('tsx')).href,
        '--input-type=module',
        '-e',
        `import { readFileSync } from 'node:fs';
         const { keepsArticle } = await import(${JSON.stringify(new URL('../article-document.ts', import.meta.url).href)});
         const inputs = JSON.parse(readFileSync(0, 'utf8'));
         process.stdout.write(JSON.stringify(inputs.map((input) => keepsArticle(input))));`,
      ],
      {
        // Der Pfad `@/` kommt aus der tsconfig der Webanwendung.
        cwd: fileURLToPath(new URL('../../../../../../', import.meta.url)),
        input: JSON.stringify(inputs),
        encoding: 'utf8',
        timeout: 20_000,
        windowsHide: true,
      },
    );
    expect(child.error, child.stderr).toBeUndefined();
    expect(child.status, child.stderr).toBe(0);
    expect(JSON.parse(child.stdout)).toEqual(inputs.map(() => true));
  }, 30_000);

  it('kodiert Linkziele, die ihre Klammer sprengen würden', () => {
    const link = (href: string, title: string | null = null) =>
      save(
        paragraph({ type: 'text', text: 'x', marks: [{ type: 'link', attrs: { href, title } }] }),
      );
    expect(link('https://example.test/a)b')).toBe('[x](https://example.test/a%29b)');
    expect(link('https://example.test/a b', 'T')).toBe('[x](https://example.test/a%20b "T")');
    expect(link('https://example.test/a_(b)')).toBe('[x](https://example.test/a_(b))');
  });
});

// --- Zufallsdokumente --------------------------------------------------------

function generator(seed: number) {
  let state = seed;
  const random = () => {
    state = (state + 0x6d2b79f5) | 0;
    let value = Math.imul(state ^ (state >>> 15), 1 | state);
    value = (value + Math.imul(value ^ (value >>> 7), 61 | value)) ^ value;
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
  return {
    random,
    pick: <T>(values: readonly T[]): T => values[Math.floor(random() * values.length)]!,
    repeat: <T>(least: number, most: number, create: () => T): T[] =>
      Array.from({ length: least + Math.floor(random() * (most - least + 1)) }, create),
  };
}

const FRAGMENTS =
  'a|B|wort|ä| |  |*|**|_|__|~|~~|`|```|[|]|(|)|](x)|!|![|<u>|</em>|<br>|\\|&amp;|&|<|>|- |+ |1. |23) |# |---|[ ] |https://x.test/_a_|C:\\x|\\\\s\\f|\t|.|\u00a0|"|€|😀|:|='
    .split('|')
    .concat('|');
const MARKS = [
  { type: 'bold' },
  { type: 'italic' },
  { type: 'strike' },
  { type: 'underline' },
  { type: 'code' },
  { type: 'textStyle', attrs: { color: '#ff0000' } },
  { type: 'link', attrs: { href: 'https://example.test/a_(b)', title: null } },
];

describe('Zufallsdokumente', () => {
  it('überstehen Speichern und Öffnen mit jedem Zeichen und jeder Auszeichnung', () => {
    const { random, pick, repeat } = generator(20261222);
    const inline = (): JSONContent[] => {
      const nodes: JSONContent[] = [];
      for (const node of repeat(0, 5, (): JSONContent => {
        if (random() < 0.12) return { type: 'hardBreak' };
        const marks = MARKS.filter(() => random() < 0.25);
        return { type: 'text', text: repeat(1, 4, () => pick(FRAGMENTS)).join(''), marks };
      })) {
        const last = nodes.at(-1);
        const same = JSON.stringify(last?.marks) === JSON.stringify(node.marks);
        if (last?.type === 'text' && node.type === 'text' && same) last.text += node.text!;
        else nodes.push(node);
      }
      return nodes;
    };
    const blocks = (depth: number): JSONContent[] => repeat(1, 3, () => block(depth));
    const block = (depth: number): JSONContent => {
      const kind = depth > 3 ? 0 : Math.floor(random() * 9);
      const ordered = kind === 5;
      if (kind === 1) return { type: 'heading', attrs: { level: 2 }, content: inline() };
      if (kind === 2) return { type: 'horizontalRule' };
      if (kind === 3) return { type: 'blockquote', content: blocks(depth + 1) };
      if (kind === 4 || ordered) {
        const content = repeat(1, 3, () => ({
          type: 'listItem',
          attrs: { checked: pick([null, null, true, false]) },
          content: [paragraph(...inline()), ...(random() < 0.5 ? blocks(depth + 1) : [])],
        }));
        return ordered
          ? { type: 'orderedList', attrs: { start: pick([0, 1, 7]) }, content }
          : { type: 'bulletList', content };
      }
      if (kind === 6) {
        const align = repeat(1, 3, () => pick([null, 'left', 'center', 'right']));
        const row = () => ({
          type: 'tableRow',
          content: align.map((side) => ({
            type: 'tableCell',
            attrs: { align: side },
            content: [paragraph(...inline())],
          })),
        });
        return { type: 'table', content: repeat(1, 3, row) };
      }
      if (kind === 7) {
        const lines = repeat(1, 4, () => pick(['```', '', '  x', '\ty', '````', '- b', '> c']));
        return {
          type: 'codeBlock',
          attrs: { language: pick([null, 'ts']) },
          content: [text(lines.join('\n') || 'z')],
        };
      }
      return paragraph(...inline());
    };
    /** Aufbau und Zeichen mit ihren Auszeichnungen; Leerraum und Leerzeilen zählen nicht. */
    const outline = (node: JSONContent): string[] => {
      const marks = (node.marks ?? [])
        .map((mark) => JSON.stringify([mark.type, mark.attrs]))
        .sort()
        .join('');
      if (node.type === 'text') {
        return [...node.text!].filter((char) => char.trim()).map((char) => char + marks);
      }
      if (node.type === 'codeBlock') return [JSON.stringify(node)];
      const content = (node.content ?? []).flatMap(outline);
      const blank = ['paragraph', 'heading'].includes(node.type!) && content.length === 0;
      return blank ? [] : [`<${node.type}${JSON.stringify(node.attrs ?? {})}`, ...content, '>'];
    };

    for (let run = 0; run < 1500; run += 1) {
      const document = { type: 'doc', content: blocks(0) };
      const markdown = articleMarkdown(document);
      expect(outline(articleContent(markdown)), markdown).toEqual(outline(document));
      expect(keepsArticle(markdown), markdown).toBe(true);
    }
  });
});
