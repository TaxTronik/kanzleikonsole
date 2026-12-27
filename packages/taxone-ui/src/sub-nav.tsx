'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useTaxone } from './config';
import type { TaxonePaths } from './paths';
import { subNavEntries } from './sub-nav-entries';

/**
 * Bereichsnavigation als Leiste über dem Inhalt. Gedacht für Host-Anwendungen,
 * die taxone unter einem einzigen Menüpunkt führen (Mandantenportal). Die
 * Standalone-App hat eine eigene Seitenleiste und braucht sie nicht.
 */
export function TaxoneSubNav({
  showAdvisor = false,
  hide = [],
}: {
  showAdvisor?: boolean;
  /** Seiten, die die Host-Anwendung (noch) nicht führt; ihr Eintrag fehlt dann, etwa `['monthly']`. */
  hide?: ReadonlyArray<keyof TaxonePaths>;
}) {
  const { paths } = useTaxone();
  const entries = subNavEntries(paths, usePathname(), { showAdvisor }).filter(
    (entry) => !hide.includes(entry.page),
  );

  return (
    <nav
      aria-label="Bereiche"
      className="scrollbar-thin flex gap-2 overflow-x-auto border-b border-default px-4 py-2.5 md:px-8"
    >
      {entries.map((entry) => (
        <Link
          key={entry.href}
          href={entry.href}
          className="tx1-chip shrink-0"
          aria-current={entry.active ? 'page' : undefined}
        >
          {entry.label}
        </Link>
      ))}
    </nav>
  );
}
