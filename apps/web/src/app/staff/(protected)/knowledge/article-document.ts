// =============================================================================
// Markdown ↔ Dokument des Wissenseditors
//
// Der Editor liest denselben Baum wie die Anzeige (lib/markdown-blocks.ts).
// Jedes Element des Baums hat hier ein Gegenstück im Dokument; was der Dialekt
// nicht kennt, ist bereits Text. articleMarkdown schreibt das Dokument so
// zurück, dass erneutes Lesen dasselbe Dokument ergibt. keepsArticle prüft das
// für einen konkreten Text, bevor der Editor ihn übernimmt.
// =============================================================================

import type { JSONContent } from '@tiptap/core';
import {
  COMPARISON,
  parseMarkdown,
  type MarkdownAlign,
  type MarkdownBlock,
} from '@/lib/markdown-blocks';
import {
  safeTextStyle,
  singleLine,
  textStyleCss,
  trimSpace,
  trimSpaceEnd,
  type MarkdownInline,
} from '@/lib/markdown-inline';

type Mark = NonNullable<JSONContent['marks']>[number];

const EMPTY_PARAGRAPH: JSONContent = { type: 'paragraph' };
/** Eine Leerzeile, die im Editor steht, hat in Markdown kein eigenes Zeichen. */
const EMPTY_TEXT = '&nbsp;';

// --- Markdown → Dokument -----------------------------------------------------

/** Reihenfolge der Auszeichnungen, damit gleiche Inhalte gleiche Dokumente ergeben. */
const MARK_ORDER = ['link', 'textStyle', 'underline', 'strike', 'bold', 'italic', 'code'];

function withMark(marks: readonly Mark[], type: string, attrs?: Record<string, unknown>): Mark[] {
  const outer = marks.find((mark) => mark.type === type);
  // Geschachtelte Textstile ergänzen sich, der innere Wert gilt.
  const merged = attrs && { ...outer?.attrs, ...attrs };
  return [
    ...marks.filter((mark) => mark.type !== type),
    merged ? { type, attrs: merged } : { type },
  ].sort((a, b) => MARK_ORDER.indexOf(a.type) - MARK_ORDER.indexOf(b.type));
}

function inlineNodes(nodes: readonly MarkdownInline[], marks: readonly Mark[]): JSONContent[] {
  const marked = marks.length > 0 ? { marks: [...marks] } : {};
  return nodes.flatMap((node): JSONContent[] => {
    switch (node.type) {
      case 'text':
        return [{ type: 'text', text: node.text, ...marked }];
      case 'code':
        return [{ type: 'text', text: node.text, marks: withMark(marks, 'code') }];
      case 'break':
        return [{ type: 'hardBreak' }];
      case 'image': {
        const attrs = { src: node.src, alt: node.alt, title: node.title };
        return [{ type: 'image', attrs, ...marked }];
      }
      case 'link': {
        const link = withMark(marks, 'link', { href: node.href, title: node.title });
        return inlineNodes(node.children, link);
      }
      case 'style': {
        const empty = Object.keys(node.style).length === 0;
        return inlineNodes(
          node.children,
          empty ? marks : withMark(marks, 'textStyle', { ...node.style }),
        );
      }
      case 'strong':
        return inlineNodes(node.children, withMark(marks, 'bold'));
      case 'em':
        return inlineNodes(node.children, withMark(marks, 'italic'));
      case 'strike':
        return inlineNodes(node.children, withMark(marks, 'strike'));
      case 'underline':
        return inlineNodes(node.children, withMark(marks, 'underline'));
    }
  });
}

const isPlain = (node: JSONContent | undefined): boolean =>
  node?.type === 'text' && !node.marks?.some((mark) => mark.type === 'code');

function trimEnd(content: JSONContent[]): void {
  for (let last = content.at(-1)!; isPlain(last); last = content.at(-1)!) {
    last.text = trimSpaceEnd(last.text!);
    if (last.text !== '') return;
    content.pop();
  }
}

/** Leerzeichen am Zeilenrand fallen weg, gleich ausgezeichnete Texte werden eins. */
function inlineContent(nodes: readonly MarkdownInline[]): JSONContent[] {
  const content: JSONContent[] = [];
  for (const node of inlineNodes(nodes, [])) {
    const last = content.at(-1);
    if (node.type !== 'text') {
      if (node.type === 'hardBreak') trimEnd(content);
      content.push(node);
      continue;
    }
    const lineStart = isPlain(node) && (!last || last.type === 'hardBreak');
    const text = lineStart ? node.text!.replace(/^[ \t]+/, '') : node.text!;
    if (text === '') continue;
    if (last?.type === 'text' && JSON.stringify(last.marks) === JSON.stringify(node.marks)) {
      last.text += text;
    } else {
      content.push({ ...node, text });
    }
  }
  trimEnd(content);
  return content;
}

function paragraph(nodes: readonly MarkdownInline[]): JSONContent {
  const node = { type: 'paragraph', content: inlineContent(nodes) };
  return isEmptyParagraph(node) ? EMPTY_PARAGRAPH : node;
}

function blockNode(block: MarkdownBlock): JSONContent {
  switch (block.type) {
    case 'heading':
      return {
        type: 'heading',
        attrs: { level: block.level },
        content: inlineContent(block.children),
      };
    case 'paragraph':
      return paragraph(block.children);
    case 'code':
      return {
        type: 'codeBlock',
        attrs: { language: block.language },
        content: block.text === '' ? [] : [{ type: 'text', text: block.text }],
      };
    case 'rule':
      return { type: 'horizontalRule' };
    case 'quote':
      return { type: 'blockquote', content: blockNodes(block.children) };
    case 'list': {
      const content = block.items.map((item) => {
        const children = blockNodes(item.children);
        // Ein Listenpunkt beginnt im Editor immer mit einem Absatz.
        if (children[0]!.type !== 'paragraph') children.unshift(EMPTY_PARAGRAPH);
        return { type: 'listItem', attrs: { checked: item.checked }, content: children };
      });
      return block.start === null
        ? { type: 'bulletList', content }
        : { type: 'orderedList', attrs: { start: block.start }, content };
    }
    case 'table': {
      const content = block.rows.map((row) => ({
        type: 'tableRow',
        content: row.map((cell, index) => ({
          type: 'tableCell',
          attrs: { align: block.align[index] ?? null },
          content: [paragraph(cell)],
        })),
      }));
      return { type: 'table', content };
    }
  }
}

function blockNodes(blocks: readonly MarkdownBlock[]): JSONContent[] {
  return blocks.length > 0 ? blocks.map(blockNode) : [EMPTY_PARAGRAPH];
}

export function articleContent(markdown: string): JSONContent {
  return { type: 'doc', content: blockNodes(parseMarkdown(markdown)) };
}

// --- Dokument → Markdown: Zeilen ---------------------------------------------

interface Piece {
  type: 'text' | 'markup' | 'break';
  /** Text ohne Maskierung oder fertiges Markdown (Code, Bild). */
  value: string;
  marks: readonly Mark[];
}

function backslash(text: string, characters: RegExp): string {
  return text.replace(characters, '\\$&');
}

/** Hat jede Klammer ihr Gegenstück? */
function isBalanced(text: string): boolean {
  let depth = 0;
  for (const char of text) {
    if (char === '(') depth += 1;
    if (char === ')') depth -= 1;
    if (depth < 0) return false;
  }
  return depth === 0;
}

/** Linkziele sind Rohtext; nur was die Klammer beenden könnte, wird prozentkodiert. */
function target(href: string, title: unknown): string {
  let url = href.trim().replace(/[\r\n]|\s(?=["'])/g, encodeURIComponent);
  if (!isBalanced(url)) url = url.replace(/\(/g, '%28').replace(/\)/g, '%29');
  if (url.startsWith('<') && url.endsWith('>')) url = `%3C${url.slice(1)}`;
  if (typeof title !== 'string' || title === '') return url;
  // Vor einem Titel endet das Ziel am ersten Leerzeichen.
  url = url.replace(/\s/g, encodeURIComponent);
  const line = singleLine(title);
  const text = isBalanced(line) ? line : line.replace(/[()]/g, '');
  if (!text.includes('"')) return `${url} "${text}"`;
  return `${url} '${text.replace(/'/g, '’')}'`;
}

function codeSpan(text: string): string {
  const longest = Math.max(0, ...(text.match(/`+/g) ?? []).map((run) => run.length));
  const fence = '`'.repeat(longest + 1);
  const spaced = text.startsWith(' ') && text.endsWith(' ') && text.trim() !== '';
  const pad = spaced || text.startsWith('`') || text.endsWith('`') ? ' ' : '';
  return `${fence}${pad}${text}${pad}${fence}`;
}

function toPiece(node: JSONContent): Piece {
  const marks = node.marks ?? [];
  if (node.type === 'hardBreak') return { type: 'break', value: '\n', marks };
  if (node.type === 'image') {
    const alt = backslash(singleLine(String(node.attrs?.alt ?? '')), /[\\[\]`&<]/g);
    const value = `![${alt}](${target(String(node.attrs?.src ?? ''), node.attrs?.title)})`;
    return { type: 'markup', value, marks };
  }
  const text = singleLine(node.text ?? '');
  if (!marks.some((mark) => mark.type === 'code')) return { type: 'text', value: text, marks };
  const outer = marks.filter((mark) => mark.type !== 'code');
  return { type: 'markup', value: codeSpan(text), marks: outer };
}

const DELIMITERS: Record<string, string> = { bold: '**', italic: '*', strike: '~~' };
const TAGS: Record<string, readonly [string, string]> = {
  bold: ['<strong>', '</strong>'],
  italic: ['<em>', '</em>'],
};

/** Öffnendes und schließendes Markdown; `null`, wenn die Auszeichnung nichts bewirkt. */
function markup(mark: Mark, tags = false): readonly [string, string] | null {
  const tag = tags ? TAGS[mark.type] : undefined;
  if (tag) return tag;
  const delimiter = DELIMITERS[mark.type];
  if (delimiter) return [delimiter, delimiter];
  if (mark.type === 'underline') return ['<u>', '</u>'];
  if (mark.type === 'textStyle') {
    const css = textStyleCss(safeTextStyle(mark.attrs ?? {}));
    return css ? [`<span style="${css}">`, '</span>'] : null;
  }
  const href = mark.type === 'link' ? mark.attrs?.href : null;
  return typeof href === 'string' && href.trim() !== ''
    ? ['[', `](${target(href, mark.attrs?.title)})`]
    : null;
}

const sameMark = (a: Mark, b: Mark): boolean =>
  a.type === b.type && markup(a)?.[0] === markup(b)?.[0] && markup(a)?.[1] === markup(b)?.[1];
const hasMark = (piece: Piece | undefined, mark: Mark): boolean =>
  piece?.marks.some((other) => sameMark(other, mark)) ?? false;
const without = (piece: Piece, mark: Mark): Piece => ({
  ...piece,
  marks: piece.marks.filter((other) => !sameMark(other, mark)),
});

/** Wie weit reicht die Auszeichnung ab `start`? Ein Link wird dabei nie zerschnitten. */
function extent(pieces: readonly Piece[], start: number, mark: Mark): number {
  let end = start;
  while (hasMark(pieces[end], mark)) end += 1;
  const link = pieces[end - 1]?.marks.find((other) => other.type === 'link');
  if (mark.type === 'link' || !link || !hasMark(pieces[end], link)) return end;
  while (end > start && hasMark(pieces[end - 1], link)) end -= 1;
  return end;
}

const isSpace = (piece: Piece | undefined): boolean =>
  piece?.type === 'break' || (piece?.type === 'text' && piece.value.trim() === '');

/** `**`, `*` und `~~` stehen direkt am Text; Leerraum am Rand rückt nach außen. */
function splitSpace(pieces: readonly Piece[]): [Piece[], Piece[], Piece[]] {
  let from = 0;
  let to = pieces.length;
  while (from < to && isSpace(pieces[from])) from += 1;
  while (to > from && isSpace(pieces[to - 1])) to -= 1;
  const before = pieces.slice(0, from);
  const inner = pieces.slice(from, to);
  const after = pieces.slice(to);
  const first = inner[0];
  if (first?.type === 'text' && /^\s/.test(first.value)) {
    const text = first.value.trimStart();
    before.push({ ...first, value: first.value.slice(0, first.value.length - text.length) });
    inner[0] = { ...first, value: text };
  }
  const last = inner.at(-1);
  if (last?.type === 'text' && /\s$/.test(last.value)) {
    const text = last.value.trimEnd();
    after.unshift({ ...last, value: last.value.slice(text.length) });
    inner[inner.length - 1] = { ...last, value: text };
  }
  return [before, inner, after];
}

interface Token {
  text: boolean;
  value: string;
  label: boolean;
}

/** Schachtelt die Auszeichnungen: zuerst jeweils die am weitesten reichende. */
function nest(pieces: readonly Piece[], tags: boolean, label = false): Token[] {
  const tokens: Token[] = [];
  const raw = (value: string) => tokens.push({ text: false, value, label });
  for (let at = 0; at < pieces.length;) {
    const piece = pieces[at]!;
    let widest: { mark: Mark; end: number } | null = null;
    for (const mark of piece.marks) {
      const end = markup(mark) ? extent(pieces, at, mark) : at;
      if (end > (widest?.end ?? at)) widest = { mark, end };
    }
    if (!widest) {
      tokens.push({ text: piece.type === 'text', value: piece.value, label });
      at += 1;
      continue;
    }
    const { mark, end } = widest;
    const group = pieces.slice(at, end).map((entry) => without(entry, mark));
    const [open, close] = markup(mark, tags)!;
    const [before, inner, after] = DELIMITERS[mark.type] ? splitSpace(group) : [[], group, []];
    tokens.push(...nest(before, tags, label));
    if (inner.length > 0) {
      raw(open);
      tokens.push(...nest(inner, tags, label || mark.type === 'link'));
      raw(close);
    }
    tokens.push(...nest(after, tags, label));
    at = end;
  }
  return tokens;
}

const WORD = /[\p{L}\p{N}]/u;
const ENTITY = /^&(?:#\d{1,7}|#x[\da-f]{1,6}|amp|lt|gt|quot|apos|nbsp);/i;
const TAG = /^<(?:\/?(?:u|strong|em|span)\b|br\b|https?:|mailto:)/i;

interface Surrounding {
  /** Letztes Zeichen davor und erstes danach, auch über Auszeichnungen hinweg. */
  before: string;
  after: string;
  /** Der Text steht in den eckigen Klammern eines Links. */
  label: boolean;
}

/** Läse der Zeilenparser dieses Zeichen sonst als Auszeichnung? */
function isSpecial(text: string, at: number, { before, after, label }: Surrounding): boolean {
  const previous = text[at - 1];
  const next = text[at + 1];
  switch (text[at]) {
    case '\\':
    case '*':
    case '`':
      return true;
    case '_':
      return !(WORD.test(previous ?? ' ') && WORD.test(next ?? ' '));
    case '~':
      return (previous ?? before) === '~' || (next ?? after) === '~';
    case '[':
      return label;
    case ']':
      return label || (next ?? after) === '(';
    case '!':
      return next === undefined && after === '[';
    case '&':
      return ENTITY.test(text.slice(at, at + 12));
    case '<':
      return TAG.test(text.slice(at, at + 10));
    default:
      return false;
  }
}

function escapeText(text: string, surrounding: Surrounding): string {
  // Alle Sonderzeichen sind einzelne UTF-16-Einheiten; Ersatzpaare bleiben ganz.
  return Array.from({ length: text.length }, (_, at) =>
    isSpecial(text, at, surrounding) ? `\\${text[at]}` : text[at],
  ).join('');
}

function inlineMarkdown(content: readonly JSONContent[], tags = false): string {
  const tokens: Token[] = [];
  for (const token of nest(content.map(toPiece), tags)) {
    const last = tokens.at(-1);
    if (token.text && last?.text && last.label === token.label) last.value += token.value;
    else if (token.value !== '') tokens.push({ ...token });
  }
  const markdown = tokens
    .map((token, index) =>
      token.text
        ? escapeText(token.value, {
            before: tokens[index - 1]?.value.at(-1) ?? '',
            after: tokens[index + 1]?.value[0] ?? '',
            label: token.label,
          })
        : token.value,
    )
    .join('');
  // Stoßen Ende und Anfang von fett und kursiv aneinander, ist `****` mehrdeutig.
  return !tags && markdown.includes('****') ? inlineMarkdown(content, true) : markdown;
}

// --- Dokument → Markdown: Blöcke ---------------------------------------------

/** Zeichen am Zeilenanfang, die sonst einen Block begännen. */
function escapeLineStart(line: string): string {
  if (/^[ \t:|-]+$/.test(line) && line.includes('-')) return `\\${line}`;
  return line
    .replace(/^(?:#{1,6}(?=[ \t]|$)|>|[-+](?=[ \t]|$))/, '\\$&')
    .replace(/^(\d{1,9})([.)])(?=[ \t]|$)/, '$1\\$2');
}

function paragraphLines(content: readonly JSONContent[]): string[] {
  const lines = inlineMarkdown(content).split('\n').map(trimSpace);
  // Zwei Leerzeichen am Zeilenende brauchen beiderseits Text.
  if (lines.includes('')) return [escapeLineStart(trimSpace(lines.join('<br>')))];
  return lines.map((line, index) => escapeLineStart(line) + (index < lines.length - 1 ? '  ' : ''));
}

const isEmptyParagraph = (node: JSONContent | undefined): boolean =>
  node?.type === 'paragraph' &&
  (node.content ?? []).every((child) => isPlain(child) && !child.text?.trim());

function codeLines(node: JSONContent): string[] {
  const text = (node.content ?? []).map((child) => child.text ?? '').join('');
  const longest = Math.max(2, ...(text.match(/`{3,}/g) ?? []).map((run) => run.length));
  const fence = '`'.repeat(longest + 1);
  const language = String(node.attrs?.language ?? '').replace(/[`\r\n]+/g, ' ');
  return [`${fence}${language.trim()}`, ...text.split('\n'), fence];
}

function cellMarkdown(cell: JSONContent): string {
  const content = (cell.content ?? []).flatMap((child, index) => [
    ...(index > 0 ? [{ type: 'hardBreak' }] : []),
    ...(child.content ?? []),
  ]);
  return trimSpace(inlineMarkdown(content).replace(/\n/g, '<br>')).replace(/\|/g, '\\|');
}

const SEPARATORS = { left: ':---', center: ':---:', right: '---:' };

function tableLines(node: JSONContent): string[] {
  const rows = (node.content ?? []).map((row) => row.content ?? []);
  const width = Math.max(1, ...rows.map((row) => row.length));
  const line = (cells: string[]) => `| ${cells.join(' | ')} |`;
  const columns = Array.from({ length: width }, (_, index) => index);
  const separator = columns.map((index) => {
    // Neu eingefügte Zeilen tragen keine Ausrichtung; es zählt die der Spalte.
    const aligned = rows.find((row) => row[index]?.attrs?.align);
    const align = aligned?.[index]?.attrs?.align as MarkdownAlign | undefined;
    return align ? SEPARATORS[align] : '---';
  });
  const [head, ...body] = rows.map((row) =>
    line(columns.map((index) => (row[index] ? cellMarkdown(row[index]) : ''))),
  );
  return [head ?? line(columns.map(() => '')), line(separator), ...body];
}

function itemLines(item: JSONContent): string[] {
  const [first, ...rest] = item.content ?? [];
  const leading = isEmptyParagraph(first) && rest[0] && rest[0].type !== 'paragraph';
  const lines = blocksToLines(leading ? rest : (item.content ?? []), true);
  if (lines.length === 0) lines.push(EMPTY_TEXT);
  // `- ---` wäre eine Trennlinie statt eines Listenpunkts, `- > 25` ein Vergleich.
  if (lines[0] === '---' || COMPARISON.test(lines[0]!)) lines.unshift(EMPTY_TEXT, '');
  const checked = item.attrs?.checked as unknown;
  if (typeof checked === 'boolean') lines[0] = `[${checked ? 'x' : ' '}] ${lines[0]}`;
  else if (/^\[[ xX]\](?:[ \t]|$)/.test(lines[0]!)) lines[0] = `\\${lines[0]}`;
  return lines;
}

function listLines(node: JSONContent, alternate: boolean): string[] {
  const start = Number(node.attrs?.start ?? 1);
  const items = node.content ?? [];
  // Nummern haben in Markdown höchstens neun Stellen.
  const first = Number.isInteger(start) && start >= 0 && start + items.length <= 1e9 ? start : 1;
  return items.flatMap((item, index) => {
    const marker =
      node.type === 'orderedList'
        ? `${first + index}${alternate ? ')' : '.'}`
        : alternate
          ? '*'
          : '-';
    const indent = ' '.repeat(marker.length + 1);
    return itemLines(item).map((line, row) =>
      row === 0 ? `${marker} ${line}` : line && `${indent}${line}`,
    );
  });
}

function blockLines(node: JSONContent, alternate: boolean): string[] {
  switch (node.type) {
    case 'heading': {
      const text = trimSpace(inlineMarkdown(node.content ?? []).replace(/\n/g, '<br>'));
      // Rauten am Ende gehörten sonst zur Überschriftenmarkierung.
      const escaped = text.replace(/(^|[ \t])(#+)$/, '$1\\$2');
      return escaped ? [`${'#'.repeat(Number(node.attrs?.level ?? 1))} ${escaped}`] : [];
    }
    case 'codeBlock':
      return codeLines(node);
    case 'horizontalRule':
      return ['---'];
    case 'blockquote': {
      const lines = blocksToLines(node.content ?? []);
      return (lines.length > 0 ? lines : ['']).map((line) => (line ? `> ${line}` : '>'));
    }
    case 'bulletList':
    case 'orderedList':
      return listLines(node, alternate);
    case 'table':
      return tableLines(node);
    default:
      return isEmptyParagraph(node) ? [EMPTY_TEXT] : paragraphLines(node.content ?? []);
  }
}

function blocksToLines(nodes: readonly JSONContent[], inItem = false): string[] {
  let count = nodes.length;
  while (count > 0 && isEmptyParagraph(nodes[count - 1])) count -= 1;
  const lines: string[] = [];
  let previous: string | undefined;
  let alternate = false;
  for (const node of nodes.slice(0, count)) {
    // Zwei Listen gleicher Art hintereinander trennt nur ein anderes Zeichen.
    const follows = node.type === previous && /List$/.test(previous ?? '');
    const block = blockLines(node, follows && !alternate);
    if (block.length === 0) continue;
    alternate = follows && !alternate;
    // Eine Unterliste steht ohne Leerzeile unter dem Text ihres Punkts. Enthält er
    // einen Strich, läse sich ihr erster Punkt sonst als Trennzeile einer Tabelle.
    const tight =
      inItem &&
      previous === 'paragraph' &&
      /^(?:[-*]|1[.)]) /.test(block[0]!) &&
      !lines.at(-1)!.includes('|');
    if (previous !== undefined && !tight) lines.push('');
    for (const line of block) lines.push(line);
    previous = node.type;
  }
  return lines;
}

export function articleMarkdown(document: JSONContent): string {
  return blocksToLines(document.content ?? []).join('\n');
}

/** Inhalt ohne Leerzeilen und ohne Auszeichnung von Leerraum; beides ist unsichtbar. */
function comparable(node: JSONContent): JSONContent[] {
  if (node.type === 'text') {
    return [...node.text!].map((text) => ({
      text,
      content: (node.marks ?? [])
        .filter((mark) => text.trim() || !DELIMITERS[mark.type])
        .map((mark) => ({ type: mark.type, text: markup(mark)?.join('') })),
    }));
  }
  if (node.type === 'image') return [{ text: toPiece(node).value }];
  const content = (node.content ?? []).flatMap(comparable);
  const blank = ['paragraph', 'heading'].includes(node.type!) && content.length === 0;
  return blank ? [] : [{ ...node, content }];
}

/** Übersteht der Text den Weg durch den Editor unverändert? */
export function keepsArticle(markdown: string): boolean {
  const content = articleContent(markdown);
  const again = articleContent(articleMarkdown(content));
  return JSON.stringify(comparable(content)) === JSON.stringify(comparable(again));
}
