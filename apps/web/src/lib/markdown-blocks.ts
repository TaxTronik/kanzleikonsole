// =============================================================================
// Blöcke des Markdown-Dialekts der Konsole (Überschriften, Listen, Tabellen …).
//
// Der Baum ist die gemeinsame Grundlage von Anzeige (lib/markdown.ts) und
// Wissenseditor (knowledge/article-document.ts). Unbekanntes bleibt Text.
//
// Abweichungen von CommonMark, damit bestehende Texte ihr Aussehen behalten:
//   - `Text` gefolgt von `---` ist Absatz und Trennlinie, keine Überschrift.
//   - Eingerückter Text ist kein Codeblock.
//   - Eine Zeile ohne Zeichen beendet Zitat und Listenpunkt.
//   - Unterlisten brauchen zwei Leerzeichen, auch unter Nummern.
//   - Vergleiche und Zuschläge bleiben Text: `>25 %`, `- > 25 %`, `+ 5 %`.
// =============================================================================

import {
  parseMarkdownInline,
  trimSpace,
  trimSpaceEnd,
  type MarkdownInline,
} from './markdown-inline';

export type MarkdownAlign = 'left' | 'center' | 'right' | null;

export interface MarkdownListItem {
  /** Aufgabenliste: erledigt oder offen; `null` bei gewöhnlichen Punkten. */
  checked: boolean | null;
  children: MarkdownBlock[];
}

export type MarkdownBlock =
  | { type: 'heading'; level: number; children: MarkdownInline[] }
  | { type: 'paragraph'; children: MarkdownInline[] }
  | { type: 'code'; language: string | null; text: string }
  | { type: 'rule' }
  | { type: 'quote'; children: MarkdownBlock[] }
  /** `start` ist `null` bei Aufzählungen, sonst die erste Nummer. */
  | { type: 'list'; start: number | null; items: MarkdownListItem[] }
  /** Die erste Zeile ist der Tabellenkopf; alle Zeilen haben `align.length` Zellen. */
  | { type: 'table'; align: MarkdownAlign[]; rows: MarkdownInline[][][] };

const MAX_DEPTH = 24;
/** Ab dieser Spalte ist ein Zeichen Teil des Textes (außerhalb von Listen). */
const TEXT_COLUMN = 4;
/** So weit rückt eine Unterliste mindestens ein. */
const NESTED_INDENT = 2;

/** So viele leere Zellen darf das Auffüllen kurzer Tabellenzeilen zusätzlich erzeugen. */
const MAX_FILLER_CELLS = 10_000;

// `s`: Auch U+2028 aus eingefügten Texten gehört zur Zeile.
const HEADING = /^(#{1,6})[ \t]+(.*)$/s;
const FENCE = /^(`{3,}(?!`)|~{3,}(?!~))([^`]*)$/;
const QUOTE = /^>(?:[ \t>]|$)/;
const LIST_MARKER = /^([-*]|\+(?![ \t]+\d)|\d{1,9}[.)])(?:([ \t]+)(.*))?$/s;
/** Ein Betrag nach `>` am Anfang eines Listenpunkts ist ein Vergleich, kein Zitat. */
export const COMPARISON = /^>[ \t]*(?:(?:T?€|T?EUR)[ \t]*)?\d/;
const TASK = /^\[([ xX])\](?:[ \t]+|$)/;

interface Block {
  block: MarkdownBlock | null;
  next: number;
}

function isBlank(line: string | undefined): boolean {
  return line === undefined || /^[ \t]*$/.test(line);
}

function indentation(line: string): string {
  return /^[ \t]*/.exec(line)![0];
}

/** Breite eines Einzugs; ein Tabulator reicht bis zur nächsten Vierergrenze. */
function columns(indent: string, from = 0): number {
  let column = from;
  for (const char of indent) column += char === '\t' ? 4 - (column % 4) : 1;
  return column - from;
}

function column(line: string): number {
  return columns(indentation(line));
}

/** Entfernt höchstens `count` Spalten Einzug. */
function outdent(line: string, count: number): string {
  if (/^ *$/.test(line.slice(0, count))) return line.slice(count);
  const indent = indentation(line);
  return ' '.repeat(Math.max(0, columns(indent) - count)) + line.slice(indent.length);
}

function isRule(line: string): boolean {
  return /^(?:-{3,}|\*{3,}|_{3,})$/.test(line.replace(/[ \t]/g, ''));
}

/** Zellen einer Tabellenzeile; `\|` trennt nicht. */
function tableCells(line: string): string[] {
  const row = trimSpace(line);
  const cells: string[] = [];
  let start = row.startsWith('|') ? 1 : 0;
  for (let at = start; at < row.length; at += 1) {
    if (row[at] !== '|' || row[at - 1] === '\\') continue;
    cells.push(row.slice(start, at));
    start = at + 1;
  }
  if (start < row.length) cells.push(row.slice(start));
  return cells.map((cell) => trimSpace(cell).replace(/\\\|/g, '|'));
}

/** Eine Zeile mit `|` und darunter die Trennzeile; ohne äußere Striche gleich viele Zellen. */
function isTable(lines: readonly string[], index: number): boolean {
  const header = lines[index]!;
  const separator = trimSpace(lines[index + 1] ?? '');
  if (!header.includes('|') || !separator.includes('-') || !/^[ \t:|-]+$/.test(separator)) {
    return false;
  }
  if (header.trimStart().startsWith('|')) return true;
  return separator.includes('|') && tableCells(header).length === tableCells(separator).length;
}

interface Marker {
  column: number;
  /** Eine Liste endet, wo das Zeichen wechselt (`-` zu `*`, `1.` zu `1)`). */
  delimiter: string;
  number: number | null;
  /** Spalte des Inhalts; Folgezeilen dieses Punkts sind so weit eingerückt. */
  content: number;
  text: string;
}

function listMarker(line: string): Marker | null {
  const indent = indentation(line);
  const match = LIST_MARKER.exec(line.slice(indent.length));
  if (!match || isRule(line)) return null;
  const marker = match[1]!;
  const at = columns(indent);
  const gap = columns(match[2] ?? ' ', at + marker.length);
  return {
    column: at,
    delimiter: marker.at(-1)!,
    number: marker.length > 1 ? Number.parseInt(marker, 10) : null,
    content: at + marker.length + (gap > 4 ? 1 : gap),
    text: match[3] ?? '',
  };
}

type Kind = Exclude<MarkdownBlock['type'], 'paragraph'>;

/**
 * Beginnt hier ein Block? `following` steht nur mitten in einem Absatz, den der
 * Block beenden müsste: die Nummer, mit der die letzte Liste weiterginge.
 */
function blockStart(
  lines: readonly string[],
  index: number,
  depth: number,
  following: number | null,
): Kind | null {
  const line = lines[index]!;
  const text = line.slice(indentation(line).length);
  const indented = column(line) >= TEXT_COLUMN;
  if (!indented) {
    if (FENCE.test(text)) return 'code';
    if (HEADING.test(text)) return 'heading';
    if (isRule(text)) return 'rule';
  }
  if (depth < MAX_DEPTH) {
    if (!indented && QUOTE.test(text)) return 'quote';
    const marker = indented && depth === 0 ? null : listMarker(line);
    if (marker && startsList(line, marker, following)) return 'list';
  }
  return isTable(lines, index) ? 'table' : null;
}

function startsList(line: string, marker: Marker, following: number | null): boolean {
  if (following === null) return marker.text !== '' || /[ \t]$/.test(line);
  // Mitten im Absatz beginnt eine Liste nur mit Text und passender Nummer; „Bis
  // zum 15. Januar“ bleibt nach einem Zeilenwechsel Text.
  const number = marker.number ?? 1;
  return marker.text !== '' && (number === 1 || number === following);
}

function parseHeading(line: string): MarkdownBlock {
  const match = HEADING.exec(line.trimStart())!;
  let text = trimSpace(match[2]!);
  // Schließende Rauten gehören nicht zum Text.
  let end = text.length;
  while (text[end - 1] === '#') end -= 1;
  const open = text.slice(0, end);
  if (open.length < text.length && /(?:^|[ \t])$/.test(open)) text = open.trimEnd();
  return { type: 'heading', level: match[1]!.length, children: parseMarkdownInline(text) };
}

function parseCode(lines: readonly string[], start: number): Block {
  const indent = column(lines[start]!);
  const [, fence, info] = FENCE.exec(lines[start]!.trimStart())!;
  const content: string[] = [];
  let next = start + 1;
  for (; next < lines.length; next += 1) {
    const text = trimSpace(lines[next]!);
    if (text.length >= fence!.length && text === fence![0]!.repeat(text.length)) break;
    content.push(outdent(lines[next]!, indent));
  }
  const block = { type: 'code' as const, language: info!.trim() || null, text: content.join('\n') };
  return { block, next: next + 1 };
}

function alignment(separator: string): MarkdownAlign {
  const right = separator.endsWith(':');
  if (separator.startsWith(':')) return right ? 'center' : 'left';
  return right ? 'right' : null;
}

/**
 * Überzählige Zellen einer Zeile bleiben sichtbar: Die breiteste Zeile zählt. Eine
 * einzelne überlange Zeile darf aber nicht alle übrigen vervielfachen; was dann
 * nicht in die Breite passt, steht zusammen in der letzten Zelle.
 */
function tableWidth(rows: readonly string[][]): number {
  const widest = rows.reduce((most, row) => Math.max(most, row.length), 1);
  const cells = rows.reduce((sum, row) => sum + row.length, 0);
  const affordable = Math.floor((2 * cells + MAX_FILLER_CELLS) / rows.length);
  return Math.max(1, Math.min(widest, affordable));
}

function parseTable(lines: readonly string[], start: number): Block {
  const framed = lines[start]!.trimStart().startsWith('|');
  const rows = [tableCells(lines[start]!)];
  let next = start + 2;
  while (next < lines.length) {
    const line = lines[next]!;
    if (framed ? !line.trimStart().startsWith('|') : !line.includes('|')) break;
    rows.push(tableCells(line));
    next += 1;
  }
  const separators = tableCells(lines[start + 1]!);
  const width = tableWidth(rows);
  return {
    block: {
      type: 'table',
      align: Array.from({ length: width }, (_, index) => alignment(separators[index] ?? '')),
      rows: rows.map((row) => {
        const cells =
          row.length > width ? [...row.slice(0, width - 1), row.slice(width - 1).join(' | ')] : row;
        return Array.from({ length: width }, (_, index) => parseMarkdownInline(cells[index] ?? ''));
      }),
    },
    next,
  };
}

function parseQuote(lines: readonly string[], start: number, depth: number): Block {
  const content: string[] = [];
  let next = start;
  while (next < lines.length && column(lines[next]!) < TEXT_COLUMN) {
    const text = lines[next]!.trimStart();
    if (!QUOTE.test(text)) break;
    content.push(text.slice(/^>[ \t]/.test(text) ? 2 : 1));
    next += 1;
  }
  return { block: { type: 'quote', children: parseLines(content, depth + 1) }, next };
}

function nextText(lines: readonly string[], from: number): number {
  let index = from;
  while (index < lines.length && isBlank(lines[index])) index += 1;
  return index;
}

/** Zeilen eines Listenpunkts ab der Zeile nach seinem Zeichen. */
function itemLines(lines: readonly string[], start: number, marker: Marker, base: number) {
  const content = [marker.text];
  let next = start;
  while (next < lines.length) {
    const text = nextText(lines, next);
    if (text >= lines.length || column(lines[text]!) < base + NESTED_INDENT) break;
    for (; next <= text; next += 1) content.push(outdent(lines[next]!, marker.content));
  }
  return { content, next };
}

function parseList(lines: readonly string[], start: number, depth: number): Block {
  const first = listMarker(lines[start]!)!;
  const items: MarkdownListItem[] = [];
  let next = start;
  for (;;) {
    // Leerzeilen zwischen zwei Punkten trennen die Liste nicht.
    const index = nextText(lines, next);
    const marker = index < lines.length ? listMarker(lines[index]!) : null;
    if (
      !marker ||
      marker.delimiter !== first.delimiter ||
      marker.column >= first.column + NESTED_INDENT
    ) {
      break;
    }
    const item = itemLines(lines, index + 1, marker, first.column);
    const task = TASK.exec(item.content[0]!);
    if (task) item.content[0] = item.content[0]!.slice(task[0].length);
    if (COMPARISON.test(item.content[0]!)) item.content[0] = `\\${item.content[0]}`;
    items.push({
      checked: task ? task[1] !== ' ' : null,
      children: parseLines(item.content, depth + 1),
    });
    next = item.next;
  }
  return { block: { type: 'list', start: first.number, items }, next };
}

function parseParagraph(
  lines: readonly string[],
  start: number,
  depth: number,
  following: number,
): Block {
  let next = start + 1;
  while (
    next < lines.length &&
    !isBlank(lines[next]) &&
    blockStart(lines, next, depth, following) === null
  ) {
    next += 1;
  }
  const text = trimSpaceEnd(
    lines
      .slice(start, next)
      .map((line) => line.replace(/^[ \t]+/, ''))
      .join('\n'),
  );
  return { block: { type: 'paragraph', children: parseMarkdownInline(text) }, next };
}

function parseBlock(
  lines: readonly string[],
  index: number,
  depth: number,
  following: number,
): Block {
  if (isBlank(lines[index])) return { block: null, next: index + 1 };
  switch (blockStart(lines, index, depth, null)) {
    case 'code':
      return parseCode(lines, index);
    case 'heading':
      return { block: parseHeading(lines[index]!), next: index + 1 };
    case 'rule':
      return { block: { type: 'rule' }, next: index + 1 };
    case 'table':
      return parseTable(lines, index);
    case 'quote':
      return parseQuote(lines, index, depth);
    case 'list':
      return parseList(lines, index, depth);
    case null:
      return parseParagraph(lines, index, depth, following);
  }
}

function parseLines(lines: readonly string[], depth: number): MarkdownBlock[] {
  const blocks: MarkdownBlock[] = [];
  let index = 0;
  let following = 1;
  while (index < lines.length) {
    const { block, next } = parseBlock(lines, index, depth, following);
    if (block) blocks.push(block);
    if (block?.type === 'list') following = (block.start ?? 1) + block.items.length;
    index = next;
  }
  return blocks;
}

export function parseMarkdown(source: string): MarkdownBlock[] {
  return parseLines(source.split(/\r\n|\r|\n/), 0);
}
