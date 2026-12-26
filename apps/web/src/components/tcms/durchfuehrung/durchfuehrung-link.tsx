// Verweis auf die Detailseite einer Durchführung (portiert aus der Demo
// components/durchfuehrung/durchfuehrung-link.tsx). Im historischen Stand kann
// eine Neuplanung die Durchführung inzwischen entfernt haben (`entfernt`): Dann
// gibt es keine Detailseite, und Titel und zugänglicher Text nennen den Grund.

import Link from 'next/link';
import type { ReactNode } from 'react';

export const DURCHFUEHRUNG_ENTFERNT = 'nach dem Stichtag durch eine Neuplanung entfernt';

export function DurchfuehrungLink({
  entfernt,
  href,
  className,
  title,
  label,
  children,
}: {
  entfernt: boolean;
  href: string;
  className?: string;
  title?: string;
  /** Zugänglicher Name, wenn der Inhalt nur ein Symbol ist. */
  label?: string;
  children: ReactNode;
}) {
  if (!entfernt) {
    return (
      <Link href={href} className={className} title={title} aria-label={label}>
        {children}
      </Link>
    );
  }
  return (
    <span
      className={className?.replace('hover:underline', '').trim()}
      title={title ? `${title} · ${DURCHFUEHRUNG_ENTFERNT}` : DURCHFUEHRUNG_ENTFERNT}
      {...(label ? { role: 'img', 'aria-label': `${label}, ${DURCHFUEHRUNG_ENTFERNT}` } : {})}
    >
      {children}
      {label ? null : <span className="sr-only"> ({DURCHFUEHRUNG_ENTFERNT})</span>}
    </span>
  );
}
