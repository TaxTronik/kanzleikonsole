import { fmtNumber } from '@/lib/fmt';

/** Hinweis an einer Liste, die nur ihre neuesten Einträge lädt (lib/list-cap.ts). */
export function ListCapNote({
  shown,
  total,
  vorrang,
}: {
  shown: number;
  total: number;
  /** Was unabhängig vom Alter in die Auswahl kommt, etwa „Planungen der Kanzlei“. */
  vorrang?: string;
}) {
  if (total <= shown) return null;
  return (
    <p className="px-6 py-3 text-xs text-muted">
      Angezeigt werden die {fmtNumber(shown)} neuesten von {fmtNumber(total)}.
      {vorrang && ` ${vorrang} gehen vor.`}
    </p>
  );
}
