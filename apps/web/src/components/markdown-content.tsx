// =============================================================================
// MarkdownContent — die einzige Stelle, an der Markdown als HTML ins DOM gelangt.
//
// Die Komponente nimmt Markdown-QUELLTEXT entgegen, nie fertiges HTML. Der
// Renderer (lib/markdown) escapet jeden Textblock und erzeugt nur eine feste
// Tag-Liste mit geprüften href-, src- und style-Werten
// (lib/__tests__/markdown*.test.ts). Aufrufer können so kein ungeprüftes HTML
// durchreichen. Zusätzlich blockiert die CSP (proxy.ts: script-src mit Nonce
// und 'strict-dynamic', ohne 'unsafe-inline') Inline-Skripte und
// Event-Handler.
//
// Weitere dangerouslySetInnerHTML-Stellen sperrt eslint.config.mjs
// (HTML_SINK_ALLOWLIST).
//
// Bewusst OHNE 'use client': Die Komponente hat keine Hooks und funktioniert
// im Server- wie im Client-Tree.
// =============================================================================

import { renderMarkdown } from '@/lib/markdown';

/**
 * Listenzeichen und Tabellenlinien, ohne die der Inhalt nicht lesbar wäre. Über
 * `:where()` haben Klassen des Aufrufers Vorrang.
 */
const BASE_CLASS =
  '[&_:where(p,ul,ol,table,pre,blockquote)]:my-2 [&_:where(ul,ol)]:ml-6 ' +
  '[&_:where(ul)]:list-disc [&_:where(ol)]:list-decimal ' +
  '[&_:where(table)]:w-full [&_:where(table)]:border-collapse ' +
  '[&_:where(th,td)]:border [&_:where(th,td)]:border-default [&_:where(th,td)]:px-2.5 ' +
  '[&_:where(th,td)]:py-1.5 [&_:where(th,td)]:align-top ' +
  '[&_:where(th)]:text-left [&_:where(th)]:font-semibold';

export function MarkdownContent({
  source,
  className,
  as: Tag = 'div',
}: {
  /** Markdown-Quelltext; wird vor dem Einfügen vollständig escapet. */
  source: string;
  className?: string;
  as?: 'div' | 'article';
}) {
  return (
    <Tag
      className={className ? `${BASE_CLASS} ${className}` : BASE_CLASS}
      dangerouslySetInnerHTML={{ __html: renderMarkdown(source) }}
    />
  );
}
