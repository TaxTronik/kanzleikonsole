// =============================================================================
// Markdown → HTML für Wissensartikel, Hinweise und Rechercheergebnisse
//
// Unterstützt: Überschriften, Absätze mit harten Umbrüchen, Aufzählungen,
// Nummerierungen und Aufgabenlisten (auch geschachtelt), Zitate, Codeblöcke,
// Tabellen, Trennlinien; **fett**, *kursiv*, ~~gestrichen~~, `code`, Links,
// intern hochgeladene Wissensbilder, Maskierungen (\*) und Entitäten (&amp;).
// Den Quelltext lesen markdown-blocks.ts und markdown-inline.ts; der
// Wissenseditor benutzt denselben Baum.
//
// Sicherheit: Der Baum enthält nur Text und eine feste Liste von Elementen. Jeder
// Text und jeder Attributwert wird hier maskiert, auch nach dem Auflösen von
// Entitäten; Linkziele, Bildquellen und Textstile sind auf geprüfte Werte
// begrenzt. Kein HTML des Quelltexts wird durchgereicht.
// =============================================================================

import {
  parseMarkdown,
  type MarkdownAlign,
  type MarkdownBlock,
  type MarkdownListItem,
} from './markdown-blocks';
import { textStyleCss, type MarkdownInline } from './markdown-inline';
import { escapeHtml, safeHref } from './markdown-safety';

const KNOWLEDGE_IMAGE_SRC =
  /^\/api\/staff\/knowledge\/attachments\/[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function safeImageSrc(url: string): string {
  const safe = safeHref(url);
  return KNOWLEDGE_IMAGE_SRC.test(safe) ? safe : '#';
}

function titleAttribute(title: string | null): string {
  return title ? ` title="${escapeHtml(title)}"` : '';
}

function renderInline(node: MarkdownInline): string {
  switch (node.type) {
    case 'text':
      return escapeHtml(node.text);
    case 'code':
      return `<code>${escapeHtml(node.text)}</code>`;
    case 'break':
      return '<br>';
    case 'image':
      return `<img src="${safeImageSrc(node.src)}" alt="${escapeHtml(node.alt)}"${titleAttribute(node.title)} loading="lazy">`;
    case 'link':
      return `<a href="${escapeHtml(safeHref(node.href))}"${titleAttribute(node.title)}>${inline(node.children)}</a>`;
    case 'style': {
      const css = textStyleCss(node.style);
      return css ? `<span style="${css}">${inline(node.children)}</span>` : inline(node.children);
    }
    case 'strong':
      return `<strong>${inline(node.children)}</strong>`;
    case 'em':
      return `<em>${inline(node.children)}</em>`;
    case 'strike':
      return `<s>${inline(node.children)}</s>`;
    case 'underline':
      return `<u>${inline(node.children)}</u>`;
  }
}

function inline(nodes: readonly MarkdownInline[]): string {
  return nodes.map(renderInline).join('');
}

/** Ein einzelner Absatz in Zitat oder Listenpunkt steht ohne eigenes `<p>`. */
function renderContained(blocks: readonly MarkdownBlock[]): string {
  const single = blocks.filter((block) => block.type === 'paragraph').length === 1;
  return blocks
    .map((block) =>
      single && block.type === 'paragraph' ? inline(block.children) : renderBlock(block),
    )
    .join('');
}

function renderItem({ checked, children }: MarkdownListItem, ordered: boolean): string {
  if (checked === null) return `<li>${renderContained(children)}</li>`;
  const state = checked ? ' checked aria-label="Erledigt"' : ' aria-label="Offen"';
  // Der erste Absatz steht neben dem Kästchen, auch wenn weitere folgen.
  const [first, ...rest] = children;
  const content =
    first?.type === 'paragraph'
      ? inline(first.children) + rest.map(renderBlock).join('')
      : renderContained(children);
  return `<li${ordered ? '' : ' class="list-none"'}><input type="checkbox" disabled${state}> ${content}</li>`;
}

function renderRow(cells: readonly MarkdownInline[][], align: MarkdownAlign[], tag: string) {
  const html = cells.map((cell, index) => {
    const side = align[index];
    const style = side ? ` style="text-align: ${side}"` : '';
    return `<${tag}${style}>${inline(cell)}</${tag}>`;
  });
  return `<tr>${html.join('')}</tr>`;
}

function renderBlock(block: MarkdownBlock): string {
  switch (block.type) {
    case 'heading':
      return `<h${block.level}>${inline(block.children)}</h${block.level}>`;
    case 'paragraph':
      return `<p>${inline(block.children)}</p>`;
    case 'code':
      return `<pre><code>${escapeHtml(block.text)}</code></pre>`;
    case 'rule':
      return '<hr>';
    case 'quote':
      return `<blockquote>${renderContained(block.children)}</blockquote>`;
    case 'list': {
      const tag = block.start === null ? 'ul' : 'ol';
      const start = (block.start ?? 1) === 1 ? '' : ` start="${block.start}"`;
      return `<${tag}${start}>${block.items.map((item) => renderItem(item, block.start !== null)).join('')}</${tag}>`;
    }
    case 'table': {
      const [head, ...body] = block.rows;
      const rows = body.map((row) => renderRow(row, block.align, 'td')).join('');
      return `<table><thead>${renderRow(head!, block.align, 'th')}</thead><tbody>${rows}</tbody></table>`;
    }
  }
}

export function renderMarkdown(source: string): string {
  return parseMarkdown(source).map(renderBlock).join('\n');
}
