// =============================================================================
// Tabellen im Wissenseditor
//
// Verhalten (Zellauswahl, Zeilen und Spalten, Reparatur ungleicher Zeilen) kommt
// aus prosemirror-tables. Markdown kennt weder verbundene Zellen noch Blöcke in
// Zellen: Eingefügte Tabellen verlieren ihre Verbünde, nicht aber ihren Text.
// Die erste Zeile ist der Tabellenkopf.
// =============================================================================

import { Node, type Editor, type JSONContent } from '@tiptap/core';
import {
  addColumnAfter,
  addRowAfter,
  deleteColumn,
  deleteRow,
  deleteTable,
  goToNextCell,
  isInTable,
  tableEditing,
} from '@tiptap/pm/tables';

const TABLE_ROLES: Record<string, string> = {
  table: 'table',
  tableRow: 'row',
  tableCell: 'cell',
};

const Table = Node.create({
  name: 'table',
  group: 'block',
  content: 'tableRow+',
  isolating: true,
  // Tabulator wechselt die Zelle, auch wenn die Tabelle in einem Listenpunkt steht.
  priority: 200,

  extendNodeSchema: ({ name }) => ({ tableRole: TABLE_ROLES[name] }),
  parseHTML: () => [{ tag: 'table' }],
  renderHTML: () => ['table', ['tbody', 0]],
  addProseMirrorPlugins: () => [tableEditing()],

  addKeyboardShortcuts() {
    const move = (direction: 1 | -1) =>
      this.editor.commands.command(({ state, dispatch }) =>
        goToNextCell(direction)(state, dispatch),
      );
    return {
      Tab: () => {
        if (!isInTable(this.editor.state)) return false;
        return move(1) || (changeTable(this.editor, 'addRow') && move(1));
      },
      'Shift-Tab': () => isInTable(this.editor.state) && (move(-1) || true),
    };
  },
});

const TableRow = Node.create({
  name: 'tableRow',
  content: 'tableCell+',
  parseHTML: () => [{ tag: 'tr' }],
  renderHTML: () => ['tr', 0],
});

const fixed = (value: number | null) => ({
  default: value,
  parseHTML: () => value,
  rendered: false,
});

const ALIGNMENTS = ['left', 'center', 'right'];

const TableCell = Node.create({
  name: 'tableCell',
  // Weitere Absätze einer Zelle werden in Markdown zu Umbrüchen.
  content: 'paragraph+',
  isolating: true,
  parseHTML: () => [{ tag: 'td' }, { tag: 'th' }],
  renderHTML: ({ HTMLAttributes }) => ['td', HTMLAttributes, 0],

  addAttributes: () => ({
    align: {
      default: null,
      parseHTML: (element) => {
        const align = element.style.textAlign || element.getAttribute('align') || '';
        return ALIGNMENTS.includes(align) ? align : null;
      },
      renderHTML: ({ align }) => (align ? { style: `text-align: ${align}` } : {}),
    },
    // Von prosemirror-tables erwartet.
    colspan: fixed(1),
    rowspan: fixed(1),
    colwidth: fixed(null),
  }),
});

export const tableExtensions = [Table, TableRow, TableCell];

const TABLE_CHANGES = {
  addRow: addRowAfter,
  addColumn: addColumnAfter,
  deleteRow,
  deleteColumn,
  deleteTable,
};
export type TableChange = keyof typeof TABLE_CHANGES;

export function changeTable(editor: Editor, change: TableChange): boolean {
  return editor.commands.command(({ state, dispatch }) => TABLE_CHANGES[change](state, dispatch));
}

/** Fügt eine Tabelle mit Kopfzeile ein und setzt die Schreibmarke in die erste Zelle. */
export function insertTable(editor: Editor): void {
  const row: JSONContent = {
    type: 'tableRow',
    content: Array.from({ length: 3 }, () => ({
      type: 'tableCell',
      content: [{ type: 'paragraph' }],
    })),
  };
  editor
    .chain()
    .focus()
    .insertContent({ type: 'table', content: [row, row, row] })
    .command(({ tr, commands }) => {
      let cell: number | null = null;
      tr.doc.nodesBetween(0, tr.selection.from, (node, position) => {
        if (node.type.name === 'table') cell = position + 4;
        return cell === null;
      });
      return cell === null || commands.setTextSelection(cell);
    })
    .run();
}
