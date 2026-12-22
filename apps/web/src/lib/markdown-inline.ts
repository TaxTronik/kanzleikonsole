// =============================================================================
// Zeilenelemente des Markdown-Dialekts der Konsole (Fett, Links, Code …).
//
// Anzeige (lib/markdown.ts) und Wissenseditor (knowledge/article-document.ts)
// lesen denselben Baum. Was hier kein Element wird, ist in beiden Text.
//
// Der Lauf bleibt linear: Jeder Öffner steht auf einem Stapel und wird höchstens
// einmal entfernt, die Suche nach einem passenden Auszeichnungszeichen ist
// begrenzt (MAX_LOOKBACK), ebenso die Schachtelung (MAX_NESTING).
// =============================================================================

const SAFE_COLOR = /^#[0-9a-f]{6}$/i;
const SAFE_FONT_SIZE = /^(?:0\.875|1|1\.125|1\.25|1\.5)rem$/;

export interface MarkdownTextStyle {
  color?: string;
  backgroundColor?: string;
  fontSize?: string;
}

export type MarkdownInline =
  | { type: 'text'; text: string }
  | { type: 'code'; text: string }
  | { type: 'break' }
  | { type: 'image'; src: string; alt: string; title: string | null }
  | { type: 'link'; href: string; title: string | null; children: MarkdownInline[] }
  | { type: 'style'; style: MarkdownTextStyle; children: MarkdownInline[] }
  | { type: 'strong' | 'em' | 'strike' | 'underline'; children: MarkdownInline[] };

/** Nur die Textstile, die der Wissenseditor anbietet; alles andere entfällt. */
export function safeTextStyle(style: {
  [key in keyof MarkdownTextStyle]?: unknown;
}): MarkdownTextStyle {
  const safe: MarkdownTextStyle = {};
  const { color, backgroundColor, fontSize } = style;
  if (typeof color === 'string' && SAFE_COLOR.test(color)) safe.color = color.toLowerCase();
  if (typeof backgroundColor === 'string' && SAFE_COLOR.test(backgroundColor)) {
    safe.backgroundColor = backgroundColor.toLowerCase();
  }
  if (typeof fontSize === 'string' && SAFE_FONT_SIZE.test(fontSize)) safe.fontSize = fontSize;
  return safe;
}

/** `style`-Attributwert zu geprüften Textstilen; leer, wenn keine übrig sind. */
export function textStyleCss(style: MarkdownTextStyle): string {
  return [
    style.color && `color: ${style.color}`,
    style.backgroundColor && `background-color: ${style.backgroundColor}`,
    style.fontSize && `font-size: ${style.fontSize}`,
  ]
    .filter(Boolean)
    .join('; ');
}

function parseTextStyle(css: string): MarkdownTextStyle {
  const values = new Map<string, string>();
  for (const declaration of css.split(';')) {
    const separator = declaration.indexOf(':');
    if (separator < 0) continue;
    const property = declaration.slice(0, separator).trim().toLowerCase();
    values.set(
      property,
      declaration
        .slice(separator + 1)
        .trim()
        .toLowerCase(),
    );
  }
  return safeTextStyle({
    color: values.get('color'),
    backgroundColor: values.get('background-color'),
    fontSize: values.get('font-size'),
  });
}

const ENTITY = /&(?:#(\d{1,7})|#[xX]([\da-fA-F]{1,6})|(amp|lt|gt|quot|apos|nbsp));/y;
const NAMED_ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: '\u00a0',
};

function readEntity(source: string, at: number): { text: string; end: number } | null {
  ENTITY.lastIndex = at;
  const match = ENTITY.exec(source);
  if (!match) return null;
  const end = ENTITY.lastIndex;
  if (match[3]) return { text: NAMED_ENTITIES[match[3]]!, end };
  const code = match[1] ? Number(match[1]) : Number.parseInt(match[2]!, 16);
  const valid = code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff);
  return valid ? { text: String.fromCodePoint(code), end } : null;
}

/**
 * Leerzeichen und Tabulatoren am Ende entfernen. Als Schleife, weil `/[ \t]+$/`
 * eine lange Lücke mitten im Text von jeder ihrer Stellen aus durchliefe.
 */
export function trimSpaceEnd(text: string): string {
  let end = text.length;
  while (end > 0 && (text[end - 1] === ' ' || text[end - 1] === '\t')) end -= 1;
  return text.slice(0, end);
}

/** Leerzeichen und Tabulatoren am Rand entfernen; geschützte Leerzeichen bleiben. */
export function trimSpace(text: string): string {
  return trimSpaceEnd(text.replace(/^[ \t]+/, ''));
}

/** Fasst Zeilen zusammen; Leerraum um einen Zeilenwechsel wird ein Leerzeichen. */
export function singleLine(text: string): string {
  const lines = text.split(/[\r\n]/);
  if (lines.length === 1) return text;
  const last = lines.length - 1;
  return lines
    .map((line, index) => {
      if (index === 0) return line.trimEnd();
      return index === last ? line.trimStart() : line.trim();
    })
    .filter((line, index) => line !== '' || index === 0 || index === last)
    .join(' ');
}

const PUNCTUATION = /[!-/:-@[-`{-~]/;

/** Maskierungen und Entitäten eines Textstücks ohne Auszeichnung auflösen. */
export function unescapeMarkdown(source: string): string {
  let text = '';
  for (let at = 0; at < source.length;) {
    const char = source[at]!;
    const next = source[at + 1];
    const entity = char === '&' ? readEntity(source, at) : null;
    if (entity) {
      text += entity.text;
      at = entity.end;
    } else if (char === '\\' && next !== undefined && PUNCTUATION.test(next)) {
      text += next;
      at += 2;
    } else {
      text += char;
      at += 1;
    }
  }
  return text;
}

const MAX_NESTING = 64;
const MAX_LOOKBACK = 32;

// Von Hand geschriebene Windows-Pfade behalten ihre Backslashes. Der Editor
// verdoppelt jeden Backslash; ein einzelner vor Buchstabe, Ziffer oder `$` stammt
// also nie aus einer Maskierung.
const DRIVE_PATH = /\\(?=[\p{L}\p{N}])[^\s*?"<>|`[\]]*/uy;
const SHARE_PATH = /\\\\[\p{L}\p{N}._-]+\\(?=[\p{L}\p{N}$])[^\s*?"<>|`[\]]*/uy;
const PLAIN = /[^\\`*_~[\]!&<\n]+/y;
const LINE_BREAK_TAG = /<br\s*\/?>/iy;
// `<strong>` und `<em>` schreibt der Editor, wo Sternchen mehrdeutig wären.
const OPEN_TAG = /<(?:(u|strong|em)|span\s+style=(['"])([^'"<>]*)\2)>/iy;
const CLOSE_TAG = /<\/(u|strong|em|span)>/iy;
const AUTOLINK = /<((?:https?:\/\/|mailto:)[^\s<>]+)>/iy;
const LINK_TITLE = /^(\S*)\s+(?:"([^"]*)"|'([^']*)')$/;
const WORD = /[\p{L}\p{N}]/u;
const BARE_URL = /(?:https?:\/\/|www\.)[^\s<>()[\]]*$/i;

/** Folge von `*`, `_` oder `~~`, die eine Auszeichnung öffnen oder schließen kann. */
interface Run {
  type: 'run';
  char: string;
  count: number;
  open: boolean;
  close: boolean;
}
type Piece = MarkdownInline | Run;

interface Bracket {
  at: number;
  image: boolean;
  contentStart: number;
}
interface Target {
  url: string;
  title: string | null;
  end: number;
}
type TagName = 'u' | 'strong' | 'em' | 'span';
interface Tag {
  at: number;
  style: MarkdownTextStyle;
}

function match(pattern: RegExp, source: string, at: number): RegExpExecArray | null {
  pattern.lastIndex = at;
  return pattern.exec(source);
}

function nesting(nodes: readonly MarkdownInline[]): number {
  return nodes.reduce(
    (deepest, node) =>
      'children' in node ? Math.max(deepest, 1 + nesting(node.children)) : deepest,
    0,
  );
}

/** Aufeinander folgende Texte zusammenfassen, übrige Folgen als Text. */
function mergeText(pieces: readonly Piece[]): MarkdownInline[] {
  const merged: MarkdownInline[] = [];
  let texts: string[] = [];
  const flush = () => {
    if (texts.length > 0) merged.push({ type: 'text', text: texts.join('') });
    texts = [];
  };
  for (const piece of pieces) {
    if (piece.type === 'text') texts.push(piece.text);
    else if (piece.type === 'run') texts.push(piece.char.repeat(piece.count));
    else {
      flush();
      merged.push(piece);
    }
  }
  flush();
  return merged.filter((node) => node.type !== 'text' || node.text !== '');
}

/** CommonMark: `*` und `**` in einer Folge bleiben unterscheidbar („Regel der Drei“). */
function matches(opener: Run, closer: Run): boolean {
  if (opener.char === '~') return true;
  const ambiguous = opener.close || closer.open;
  return (
    !ambiguous ||
    (opener.count + closer.count) % 3 !== 0 ||
    (opener.count % 3 === 0 && closer.count % 3 === 0)
  );
}

/** Paart die Folgen einer Ebene zu fett, kursiv und durchgestrichen. */
function resolveRuns(pieces: readonly Piece[]): MarkdownInline[] {
  const out: Piece[] = [];
  const openers: Record<string, Array<{ at: number; run: Run }>> = { '*': [], _: [], '~': [] };

  const closeWith = (closer: Run): boolean => {
    const stack = openers[closer.char]!;
    let index = stack.length - 1;
    const last = Math.max(0, stack.length - MAX_LOOKBACK);
    while (index >= last && !matches(stack[index]!.run, closer)) index -= 1;
    const opener = stack[index];
    if (index < last || !opener) return false;

    const used = Math.min(opener.run.count, closer.count, 2);
    const children = mergeText(out.slice(opener.at + 1));
    if (nesting(children) >= MAX_NESTING) {
      for (const open of Object.values(openers)) open.length = 0;
      return false;
    }
    out.length = opener.at + 1;
    stack.length = index + 1;
    for (const other of Object.values(openers)) {
      while (other.length > 0 && other.at(-1)!.at > opener.at) other.pop();
    }
    opener.run.count -= used;
    closer.count -= used;
    if (opener.run.count === 0) {
      out.pop();
      stack.pop();
    }
    const type = closer.char === '~' ? 'strike' : used === 2 ? 'strong' : 'em';
    out.push({ type, children });
    return true;
  };

  for (const piece of pieces) {
    if (piece.type !== 'run') {
      out.push(piece);
      continue;
    }
    // Kopie: Scheitert das umgebende Element, wird die Folge noch einmal gelesen.
    const run = { ...piece };
    let paired = run.close;
    while (paired && run.count > 0) paired = closeWith(run);
    if (run.count === 0) continue;
    if (run.open) openers[run.char]!.push({ at: out.length, run });
    out.push(run);
  }
  return mergeText(out);
}

class InlineParser {
  private readonly pieces: Piece[] = [];
  private readonly brackets: Bracket[] = [];
  private readonly tags: Record<TagName, Tag[]> = { u: [], strong: [], em: [], span: [] };
  private readonly missingCode = new Set<number>();
  /** Zu jeder öffnenden Klammer die schließende; erst beim ersten Link berechnet. */
  private parentheses: Map<number, number> | null = null;
  /** Links enthalten keine Links, Bilder keine Bilder: ältere Öffner davor sind Text. */
  private linkFloor = 0;
  private imageFloor = 0;
  private at = 0;

  constructor(private readonly source: string) {}

  parse(): MarkdownInline[] {
    while (this.at < this.source.length) {
      const plain = match(PLAIN, this.source, this.at);
      if (plain) this.text(plain[0], plain[0].length);
      else this.special(this.source[this.at]!);
    }
    return resolveRuns(this.pieces);
  }

  private text(text: string, length: number): void {
    this.pieces.push({ type: 'text', text });
    this.at += length;
  }

  private special(char: string): void {
    switch (char) {
      case '\\':
        return this.backslash();
      case '`':
        return this.code();
      case '\n':
        return this.newline();
      case '[':
        return this.bracket(false);
      case '!':
        return this.source[this.at + 1] === '[' ? this.bracket(true) : this.text('!', 1);
      case ']':
        return this.closeBracket();
      case '&': {
        const entity = readEntity(this.source, this.at);
        return entity ? this.text(entity.text, entity.end - this.at) : this.text('&', 1);
      }
      case '<':
        return this.tag();
      default:
        return this.run(char);
    }
  }

  private backslash(): void {
    const { source, at } = this;
    const next = source[at + 1];
    const drive = /[A-Za-z]:/.test(source.slice(Math.max(0, at - 2), at));
    const path =
      drive && !WORD.test(source[at - 3] ?? ' ')
        ? match(DRIVE_PATH, source, at)
        : WORD.test(source[at - 1] ?? ' ')
          ? null
          : match(SHARE_PATH, source, at);
    if (path) this.text(path[0], path[0].length);
    else if (next === '\n') this.lineBreak(2);
    else if (next !== undefined && PUNCTUATION.test(next)) this.text(next, 2);
    else this.text('\\', 1);
  }

  private code(): void {
    const { source, at } = this;
    let open = at;
    while (source[open] === '`') open += 1;
    const length = open - at;
    let close = this.missingCode.has(length) ? -1 : source.indexOf('`', open);
    while (close >= 0) {
      let end = close;
      while (source[end] === '`') end += 1;
      if (end - close === length) {
        const content = source.slice(open, close).replace(/\n/g, ' ');
        const padded = content.startsWith(' ') && content.endsWith(' ') && content.trim() !== '';
        this.pieces.push({ type: 'code', text: padded ? content.slice(1, -1) : content });
        this.at = end;
        return;
      }
      close = source.indexOf('`', end);
    }
    this.missingCode.add(length);
    this.text(source.slice(at, open), length);
  }

  /** Zeilenende: zwei Leerzeichen davor sind ein Umbruch, sonst ein Leerzeichen. */
  private newline(): void {
    const last = this.pieces.at(-1);
    let hard = false;
    if (last?.type === 'text') {
      hard = last.text.endsWith('  ');
      last.text = trimSpaceEnd(last.text);
    }
    if (hard) this.lineBreak(1);
    else this.text(last?.type === 'break' ? '' : ' ', 1);
  }

  private lineBreak(length: number): void {
    this.pieces.push({ type: 'break' });
    this.at += length;
  }

  private bracket(image: boolean): void {
    const length = image ? 2 : 1;
    this.brackets.push({ at: this.pieces.length, image, contentStart: this.at + length });
    this.text(image ? '![' : '[', length);
  }

  private closeBracket(): void {
    const opener = this.brackets.pop();
    const target = opener && this.canClose(opener) ? this.target(this.at + 1) : null;
    if (!opener || !target) return this.text(']', 1);
    if (opener.image) return this.image(opener, target);

    const children = resolveRuns(this.pieces.slice(opener.at + 1));
    if (nesting(children) >= MAX_NESTING) {
      this.brackets.length = 0;
      return this.text(']', 1);
    }
    this.replaceFrom(opener.at, { type: 'link', href: target.url, title: target.title, children });
    this.linkFloor = this.pieces.length;
    this.at = target.end;
  }

  /** Ein Link braucht einen Text; ein Bild darf ohne Beschreibung stehen. */
  private canClose({ at, image }: Bracket): boolean {
    if (image) return at >= this.imageFloor;
    return at >= this.linkFloor && at < this.pieces.length - 1;
  }

  private image({ at, contentStart }: Bracket, { url, title, end }: Target): void {
    const alt = singleLine(unescapeMarkdown(this.source.slice(contentStart, this.at)));
    this.replaceFrom(at, { type: 'image', src: url, alt, title });
    this.imageFloor = this.pieces.length;
    this.at = end;
  }

  /** Ersetzt alle Stücke ab `at` durch das Element, das sie umschließt. */
  private replaceFrom(at: number, node: MarkdownInline): void {
    this.pieces.length = at;
    this.pieces.push(node);
    this.dropTags(at);
    this.linkFloor = Math.min(this.linkFloor, this.pieces.length);
    this.imageFloor = Math.min(this.imageFloor, this.pieces.length);
  }

  /** Linkziel samt Titel. Es bleibt Rohtext: Maskierungen und Entitäten gelten darin nicht. */
  private target(open: number): Target | null {
    const { source } = this;
    if (source[open] !== '(') return null;
    this.parentheses ??= matchingParentheses(source);
    const close = this.parentheses.get(open);
    if (close === undefined) return null;
    const raw = source
      .slice(open + 1, close)
      .replace(/\n/g, ' ')
      .trim();
    const titled = LINK_TITLE.exec(raw);
    const url = titled ? titled[1]! : raw;
    if (url === '') return null;
    return {
      url: url.startsWith('<') && url.endsWith('>') ? url.slice(1, -1) : url,
      title: titled ? (titled[2] ?? titled[3] ?? null) : null,
      end: close + 1,
    };
  }

  private tag(): void {
    const { source, at } = this;
    const lineBreak = match(LINE_BREAK_TAG, source, at);
    if (lineBreak) return this.lineBreak(lineBreak[0].length);
    const open = match(OPEN_TAG, source, at);
    if (open) {
      const name = (open[1]?.toLowerCase() ?? 'span') as TagName;
      this.tags[name].push({ at: this.pieces.length, style: parseTextStyle(open[3] ?? '') });
      return this.text(open[0], open[0].length);
    }
    const close = match(CLOSE_TAG, source, at);
    if (close) return this.closeTag(close[1]!.toLowerCase() as TagName, close[0]);
    const link = match(AUTOLINK, source, at);
    if (!link) return this.text('<', 1);
    const href = link[1]!;
    this.pieces.push({ type: 'link', href, title: null, children: [{ type: 'text', text: href }] });
    this.at += link[0].length;
  }

  private closeTag(name: TagName, raw: string): void {
    const opener = this.tags[name].pop();
    if (!opener) return this.text(raw, raw.length);
    const children = resolveRuns(this.pieces.slice(opener.at + 1));
    if (nesting(children) >= MAX_NESTING) {
      this.dropTags(0);
      return this.text(raw, raw.length);
    }
    while (this.brackets.length > 0 && this.brackets.at(-1)!.at >= opener.at) this.brackets.pop();
    this.replaceFrom(
      opener.at,
      name === 'span'
        ? { type: 'style', style: opener.style, children }
        : { type: name === 'u' ? 'underline' : name, children },
    );
    this.at += raw.length;
  }

  private dropTags(from: number): void {
    for (const stack of Object.values(this.tags)) {
      while (stack.length > 0 && stack.at(-1)!.at >= from) stack.pop();
    }
  }

  private run(char: string): void {
    const { source, at } = this;
    let end = at;
    while (source[end] === char) end += 1;
    const count = end - at;
    const before = source[at - 1] ?? ' ';
    const after = source[end] ?? ' ';
    // `~` zeichnet nur doppelt aus, `_` nicht innerhalb von Wörtern und
    // Adressen; längere `_`-Folgen sind Ausfüll- und Unterschriftslinien.
    const inWord = char === '_';
    const usable = inWord
      ? count <= 3 && !BARE_URL.test(source.slice(Math.max(0, at - 200), at))
      : char !== '~' || count === 2;
    this.pieces.push({
      type: 'run',
      char,
      count,
      open: usable && !/\s/.test(after) && !(inWord && WORD.test(before)),
      close: usable && !/\s/.test(before) && !(inWord && WORD.test(after)),
    });
    this.at = end;
  }
}

function matchingParentheses(source: string): Map<number, number> {
  const pairs = new Map<number, number>();
  const open: number[] = [];
  for (let at = 0; at < source.length; at += 1) {
    if (source[at] === '(') open.push(at);
    else if (source[at] === ')') {
      const start = open.pop();
      if (start !== undefined) pairs.set(start, at);
    }
  }
  return pairs;
}

/** Liest einen Absatz-, Überschriften- oder Zellentext; `\n` trennt Zeilen ohne Einzug. */
export function parseMarkdownInline(source: string): MarkdownInline[] {
  return new InlineParser(source).parse();
}
