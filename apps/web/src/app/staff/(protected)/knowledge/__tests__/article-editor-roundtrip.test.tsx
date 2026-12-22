// @vitest-environment jsdom
// Bestandsartikel im echten Artikelformular: Öffnen, eine Stelle ändern und
// Ansichten wechseln darf den übrigen Inhalt nicht verändern.
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { Editor } from '@tiptap/core';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderMarkdown } from '@/lib/markdown';
import { keepsArticle } from '../article-document';
import { ArticleEditor } from '../article-editor';

vi.mock('../article-document', async (importOriginal) => {
  const original = await importOriginal<typeof import('../article-document')>();
  return { ...original, keepsArticle: vi.fn(original.keepsArticle) };
});
vi.mock('next/navigation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/navigation')>()),
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }),
}));

const IMAGE = '/api/staff/knowledge/attachments/11111111-1111-4111-8111-111111111111';

const BODY = `Einleitung zu Muster & Partner

## Fristen

| Steuer | Tag | Hinweis |
| --- | :-: | --: |
| Umsatzsteuer | **10.** | siehe [Kalender](https://example.test/a_(b)) |
| Lohn \\| Kirche | 10. | \`a \\| b\` |

- [x] Belege angefordert
- [ ] Buchung geprüft
  1. Bank
  2. Kasse

> Zitat Teil 1
>
> Teil 2

Siehe Anmerkung[^1] und ![Skizze](${IMAGE})

[^1]: Nur bei Dauerfristverlängerung.

\`\`\`sql
SELECT 1;
\`\`\``;

const form = (
  body: string,
  displayNames: string[] = [],
  updatedAt = '2026-10-01T10:00:00.000Z',
) => (
  <ArticleEditor
    action={vi.fn()}
    categories={[]}
    draftToken="11111111-1111-4111-8111-111111111111"
    initial={{
      id: 'article-1',
      title: 'Fristen',
      body,
      categoryId: '',
      published: true,
      updatedAt,
      attachments: displayNames.map((displayName, index) => ({
        id: `att-${index}`,
        displayName,
        mimeType: displayName.endsWith('.png') ? 'image/png' : 'application/pdf',
      })),
    }}
  />
);

async function openEditor(body: string, displayNames: string[] = []) {
  const view = render(form(body, displayNames));
  await screen.findByRole('group', { name: 'Bearbeitungsansicht' });
  await waitFor(() => expect(screen.queryByText('Editor lädt …')).toBeNull());
  return view;
}

const editor = (): Editor =>
  (document.querySelector('.ProseMirror') as unknown as { editor: Editor }).editor;
const body = (): string =>
  document.querySelector<HTMLInputElement>('input[type="hidden"][name="body"]')!.value;
const surface = (): HTMLElement =>
  screen.getByRole('textbox', { name: 'Artikelinhalt direkt formatiert bearbeiten' });

function type(text: string, position = 1) {
  act(() => {
    editor().commands.insertContentAt(position, text);
  });
}

/** Setzt die Schreibmarke hinter den gesuchten Text. */
function cursorAfter(text: string) {
  let position = -1;
  editor().state.doc.descendants((node, start) => {
    if (node.isText && node.text!.endsWith(text)) position = start + node.nodeSize;
  });
  act(() => {
    editor().commands.setTextSelection(position);
  });
}

beforeEach(() => {
  // ProseMirror fragt Layoutdaten ab, die jsdom nicht berechnet.
  Range.prototype.getClientRects ??= () => [] as unknown as DOMRectList;
  Range.prototype.getBoundingClientRect ??= () => new DOMRect();
  document.elementFromPoint ??= () => null;
});

describe('Bestandsartikel im Artikelformular', () => {
  it('ändert beim Tippen nur die bearbeitete Stelle', async () => {
    await openEditor(BODY);
    type('Neu: ');
    expect(body()).toContain('Neu: ');
    expect(renderMarkdown(body())).toBe(
      renderMarkdown(BODY.replace('Einleitung', 'Neu: Einleitung')),
    );
  });

  it('ändert beim bloßen Anklicken nichts', async () => {
    const source = '* a\n* b\n\n```\nx\n```';
    await openEditor(source);
    cursorAfter('a');
    cursorAfter('b');
    expect(body()).toBe(source);
  });

  it('bleibt beim Quelltext, wenn die Inline-Ansicht etwas verlöre', async () => {
    vi.mocked(keepsArticle).mockReturnValue(false);
    await openEditor(BODY);
    const source = screen.getByLabelText<HTMLTextAreaElement>('Markdown-Quelltext');
    expect(source.value).toBe(BODY);
    expect(screen.getByText(/nicht verlustfrei bearbeiten/).getAttribute('role')).toBe('status');
    fireEvent.click(screen.getByRole('button', { name: 'Inline' }));
    expect(screen.getByLabelText('Markdown-Quelltext')).toBe(source);
    expect(body()).toBe(BODY);

    vi.mocked(keepsArticle).mockReturnValue(true);
    fireEvent.click(screen.getByRole('button', { name: 'Inline' }));
    await waitFor(() => expect(surface().querySelector('h2')!.textContent).toBe('Fristen'));
    expect(screen.queryByText(/nicht verlustfrei bearbeiten/)).toBeNull();
    vi.mocked(keepsArticle).mockRestore();
  });

  it('fügt Anhänge mit Sonderzeichen im Namen ein, ohne den Absatz zu teilen', async () => {
    await openEditor('Vorhandener Text', ['Beleg_*neu* [1].pdf', 'Plan [a].png']);
    const [first, second] = screen.getAllByRole('button', { name: 'Im Text einfügen' });
    fireEvent.click(first!);
    expect(renderMarkdown(body())).toBe(
      '<p><a href="/api/staff/knowledge/attachments/att-0?download=1">Beleg_*neu* [1].pdf</a></p>\n' +
        '<p>Vorhandener Text</p>',
    );
    fireEvent.click(screen.getByRole('button', { name: 'Markdown' }));
    fireEvent.click(second!);
    expect(renderMarkdown(body())).toContain('alt="Plan [a].png"');
  });

  it('fügt im Quelltext an der Schreibmarke ein, auch bei gespeicherten Windows-Zeilenenden', async () => {
    // Der Browser schickt Formulartexte mit CRLF; so stehen Artikel in der Datenbank.
    await openEditor('Zeile 1\r\nZeile 2\r\n\r\nAlt und Ende', ['Plan.pdf']);
    fireEvent.click(screen.getByRole('button', { name: 'Markdown' }));
    const source = screen.getByLabelText<HTMLTextAreaElement>('Markdown-Quelltext');
    expect(source.placeholder).toBe('# Überschrift\n\nMarkdown-Quelltext');
    const start = source.value.indexOf('Alt');
    source.setSelectionRange(start, start + 'Alt'.length);
    fireEvent.click(screen.getByRole('button', { name: 'Im Text einfügen' }));
    expect(body()).toBe(
      'Zeile 1\nZeile 2\n\n\n[Plan.pdf](/api/staff/knowledge/attachments/att-0?download=1)\n und Ende',
    );
  });

  it('lässt den Quelltext beim Ansichtswechsel ohne Änderung unberührt', async () => {
    await openEditor(BODY);
    fireEvent.click(screen.getByRole('button', { name: 'Markdown' }));
    expect(body()).toBe(BODY);
    fireEvent.click(screen.getByRole('button', { name: 'Inline' }));
    await waitFor(() => expect(surface().querySelectorAll('td, th')).toHaveLength(9));
    expect(body()).toBe(BODY);
  });
});

describe('Tabellen und Aufgaben in der Inline-Ansicht', () => {
  const button = (name: string) => screen.getByRole('button', { name });
  const click = (name: string) =>
    act(async () => {
      fireEvent.click(button(name));
    });

  it('bearbeitet eine vorhandene Tabelle', async () => {
    await openEditor('| a | b |\n| --- | ---: |\n| c | d |');
    cursorAfter('a');
    await click('Zeile darunter einfügen');
    expect(body()).toBe('| a | b |\n| --- | ---: |\n|  |  |\n| c | d |');
    await click('Spalte rechts einfügen');
    expect(body()).toBe('| a |  | b |\n| --- | --- | ---: |\n|  |  |  |\n| c |  | d |');
    await click('Spalte löschen');
    await click('Zeile löschen');
    expect(body()).toBe('|  |  |\n| --- | ---: |\n|  | d |');
  });

  it('fügt eine Tabelle ein und schreibt mit dem Tabulator weiter', async () => {
    await openEditor('Text');
    cursorAfter('Text');
    await click('Tabelle einfügen');
    act(() => {
      editor().commands.insertContent('Kopf');
    });
    fireEvent.keyDown(surface(), { key: 'Tab' });
    act(() => {
      editor().commands.insertContent('zwei');
    });
    expect(body()).toBe('Text\n\n| Kopf | zwei |  |\n| --- | --- | --- |\n|  |  |  |\n|  |  |  |');
    await click('Tabelle löschen');
    expect(body()).toBe('Text');
  });

  it('hakt Aufgaben ab, ergänzt sie und wandelt sie zurück', async () => {
    await openEditor('- [x] fertig\n- [ ] offen');
    const boxes = () => within(surface()).getAllByRole<HTMLInputElement>('checkbox');
    expect(boxes().map((box) => box.checked)).toEqual([true, false]);
    fireEvent.click(boxes()[1]!);
    expect(body()).toBe('- [x] fertig\n- [x] offen');

    cursorAfter('offen');
    fireEvent.keyDown(surface(), { key: 'Enter' });
    act(() => {
      editor().commands.insertContent('neu');
    });
    expect(body()).toBe('- [x] fertig\n- [x] offen\n- [ ] neu');
    expect(button('Aufgabenliste').getAttribute('aria-pressed')).toBe('true');
    await click('Aufgabenliste');
    expect(body()).toBe('- [x] fertig\n- [x] offen\n- neu');
  });

  it('macht aus einem Absatz eine Aufgabe und lässt übergeordnete Punkte stehen', async () => {
    await openEditor('Text\n\n- oben\n  - unten');
    cursorAfter('Text');
    await click('Aufgabenliste');
    expect(body()).toBe('- [ ] Text\n- oben\n  - unten');
    cursorAfter('unten');
    await click('Aufgabenliste');
    expect(body()).toBe('- [ ] Text\n- oben\n  - [ ] unten');
  });
});

describe('Bearbeitungsstand', () => {
  it('bleibt beim geöffneten Text, auch wenn die Seite einen neueren Artikel nachlädt', async () => {
    const { rerender } = await openEditor('Fassung beim Öffnen');
    rerender(form('Fassung einer anderen Person', [], '2026-10-02T10:00:00.000Z'));
    // Der neuere Stand am alten Text ließe die fremde Fassung unbemerkt überschreiben.
    expect(body()).toBe('Fassung beim Öffnen');
    expect(document.querySelector<HTMLInputElement>('input[name="expectedUpdatedAt"]')?.value).toBe(
      '2026-10-01T10:00:00.000Z',
    );
  });
});

describe('Einfügen aus der Zwischenablage', () => {
  /** Ersetzt den ganzen Text durch den Inhalt der Zwischenablage. */
  function paste(data: Record<string, string>) {
    const event = Object.assign(new Event('paste', { bubbles: true, cancelable: true }), {
      clipboardData: { getData: (type: string) => data[type] ?? '' },
    });
    act(() => {
      editor().commands.selectAll();
      surface().dispatchEvent(event);
    });
  }

  it('übernimmt Tabellen und Aufgaben aus anderen Programmen', async () => {
    await openEditor('Text');
    paste({
      'text/html':
        '<table><thead><tr><th>a</th><th align="right">b</th></tr></thead><tbody>' +
        '<tr><td colspan="2"><p>c</p><p>d</p></td></tr></tbody></table>' +
        '<ul><li><input type="checkbox" checked> fertig</li><li><input type="checkbox"> offen</li></ul>',
    });
    expect(body()).toBe('| a | b |\n| --- | ---: |\n| c<br>d |  |\n\n- [x] fertig\n- [ ] offen');
  });

  it('macht nur aus echten Nummerierungen eine Liste', async () => {
    await openEditor('');
    paste({ 'text/plain': 'z. B. Miete' });
    expect(body()).toBe('z. B. Miete');
    paste({ 'text/plain': '1. a\n2. b' });
    expect(body()).toBe('1. a\n2. b');
  });
});
