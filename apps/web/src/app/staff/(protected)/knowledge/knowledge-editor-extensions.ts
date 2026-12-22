// =============================================================================
// Schema des Wissenseditors
//
// Zu jedem Element des Markdown-Dialekts (lib/markdown-blocks.ts und
// lib/markdown-inline.ts) gibt es hier genau ein Gegenstück; die Übersetzung
// steht in article-document.ts. Neue Elemente gehören an alle drei Stellen, sonst
// schlägt der Rundlauftest (__tests__/article-document.test.ts) fehl.
// =============================================================================

import { InputRule, Mark, Node, type Editor } from '@tiptap/core';
import Image from '@tiptap/extension-image';
import { BackgroundColor, Color, FontSize, TextStyle } from '@tiptap/extension-text-style';
import { Plugin } from '@tiptap/pm/state';
import StarterKit from '@tiptap/starter-kit';
import { parseMarkdown } from '@/lib/markdown-blocks';
import { articleContent } from './article-document';
import { tableExtensions } from './article-table';

/** Listenpunkt mit Aufgabenkästchen: `checked` ist `null` bei gewöhnlichen Punkten. */
const extendListItem = (listItem: Node) =>
  listItem.extend({
    addAttributes() {
      return {
        ...this.parent?.(),
        checked: {
          default: null,
          parseHTML: (element: HTMLElement) => {
            const box = element.querySelector<HTMLInputElement>(
              ':scope > input[type="checkbox"], :scope > :is(label, p) > input[type="checkbox"]',
            );
            if (box) return box.hasAttribute('checked');
            const { checked } = element.dataset;
            return checked === undefined ? null : checked === 'true';
          },
          renderHTML: ({ checked }: { checked?: boolean | null }) =>
            typeof checked === 'boolean' ? { 'data-checked': String(checked) } : {},
        },
      };
    },

    addNodeView() {
      return ({ node, view, getPos }) => {
        const dom = document.createElement('li');
        if (node.attrs.checked === null) return { dom, contentDOM: dom };

        dom.className = 'flex list-none items-start gap-2';
        const box = document.createElement('input');
        box.type = 'checkbox';
        box.className = 'mt-[1.125rem] shrink-0';
        box.contentEditable = 'false';
        box.ariaLabel = 'Aufgabe erledigt';
        box.checked = node.attrs.checked;
        box.addEventListener('change', () => {
          const position = getPos();
          if (position === undefined) return;
          view.dispatch(view.state.tr.setNodeAttribute(position, 'checked', box.checked));
        });
        const contentDOM = document.createElement('div');
        contentDOM.className = 'min-w-0 flex-1';
        dom.append(box, contentDOM);
        return {
          dom,
          contentDOM,
          stopEvent: (event) => event.target === box,
          update: (next) => {
            if (next.type !== node.type || next.attrs.checked === null) return false;
            box.checked = next.attrs.checked;
            return true;
          },
        };
      };
    },

    addKeyboardShortcuts() {
      return {
        ...this.parent?.(),
        // Unter einer erledigten Aufgabe entsteht eine offene.
        Enter: () => {
          const { checked } = this.editor.getAttributes(this.name);
          return this.editor.commands.splitListItem(this.name, {
            checked: typeof checked === 'boolean' ? false : null,
          });
        },
      };
    },

    addInputRules() {
      return [
        // „[ ] “ am Anfang eines Listenpunkts macht ihn zur Aufgabe.
        new InputRule({
          find: /^\[([ xX])\]\s$/,
          handler: ({ state, range, match }) => {
            const { $from } = state.selection;
            if ($from.depth < 2 || $from.node(-1).type !== this.type || $from.index(-1) !== 0) {
              return null;
            }
            state.tr
              .delete(range.from, range.to)
              .setNodeAttribute($from.before(-1), 'checked', match[1] !== ' ');
          },
        }),
      ];
    },
  });

/**
 * Nummerierungen beginnen in Markdown immer mit einer Zahl. Eingefügter Klartext
 * wird deshalb nur zur Liste, wenn ihn auch die Anzeige so läse; „z. B. Miete“
 * bleibt Text.
 */
const extendOrderedList = (orderedList: Node) =>
  orderedList.extend({
    addAttributes() {
      const attributes = Object.entries(this.parent?.() ?? {});
      return Object.fromEntries(attributes.filter(([name]) => name === 'start'));
    },

    addProseMirrorPlugins: () => [
      new Plugin({
        props: {
          handlePaste: (view, event) => {
            const text = event.clipboardData?.getData('text/plain') ?? '';
            const inCode = view.state.selection.$from.parent.type.spec.code;
            if (inCode || event.clipboardData?.getData('text/html').trim()) return false;
            const [list, ...others] = parseMarkdown(text);
            if (list?.type !== 'list' || list.items.length < 2 || others.length > 0) return false;
            const node = view.state.schema.nodeFromJSON(articleContent(text).content![0]);
            view.dispatch(view.state.tr.replaceSelectionWith(node).scrollIntoView());
            return true;
          },
        },
      }),
    ],
  });

const ArticleKit = StarterKit.extend({
  addExtensions() {
    return (this.parent?.() ?? []).map((extension) => {
      if (extension.name === 'listItem' && extension instanceof Node) {
        return extendListItem(extension);
      }
      if (extension.name === 'orderedList' && extension instanceof Node) {
        return extendOrderedList(extension);
      }
      // Code darf zugleich fett, farbig oder verlinkt sein.
      if (extension.name === 'code' && extension instanceof Mark) {
        return extension.extend({ excludes: '' });
      }
      return extension;
    });
  },
});

export const knowledgeEditorExtensions = [
  ArticleKit,
  TextStyle,
  Color,
  BackgroundColor,
  FontSize,
  Image.configure({ inline: true, allowBase64: false }),
  ...tableExtensions,
];

export function isTaskList(editor: Editor): boolean {
  return typeof editor.getAttributes('listItem').checked === 'boolean';
}

/** Macht die ausgewählten Listenpunkte zu Aufgaben oder wieder zu gewöhnlichen Punkten. */
export function toggleTaskList(editor: Editor): void {
  const checked = isTaskList(editor) ? null : false;
  const chain = editor.chain().focus();
  if (!editor.isActive('listItem')) chain.toggleBulletList();
  chain
    .command(({ tr }) => {
      const { from, to, $from } = tr.selection;
      let depth = $from.depth;
      while (depth > 0 && $from.node(depth).type.name !== 'listItem') depth -= 1;
      const innermost = depth > 0 ? $from.before(depth) : -1;
      tr.doc.nodesBetween(from, to, (node, position) => {
        if (node.type.name !== 'listItem') return;
        // Übergeordnete Punkte umschließen die Auswahl nur und bleiben, wie sie sind.
        const text = position + 1 + node.firstChild!.nodeSize;
        if (position === innermost || (text > from && position >= from)) {
          tr.setNodeAttribute(position, 'checked', checked);
        }
      });
      return true;
    })
    .run();
}
