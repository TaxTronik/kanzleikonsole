import type { ReactNode } from 'react';

/** Kopfzeile einer Tabelle aus ihren Spaltentiteln; die Zellen bleiben normales Markup. */
export function TableHead({ columns }: { columns: readonly string[] }) {
  return (
    <thead>
      <tr className="border-b border-default bg-gray-50">
        {columns.map((title) => (
          <th key={title} scope="col" className="th">
            {title}
          </th>
        ))}
      </tr>
    </thead>
  );
}

/** Text einer Liste ohne Einträge. */
export function EmptyState({ children }: { children: ReactNode }) {
  return <p className="px-5 py-8 text-center text-sm text-muted">{children}</p>;
}
