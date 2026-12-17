'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useTaxone } from './config';
import type { TaxonePaths } from './paths';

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
  const pathname = usePathname();
  const home = paths.home.replace(/\/$/, '') || '/';
  const documentBase = paths.document('').replace(/\/$/, '');

  const all: Array<{ page: keyof TaxonePaths; href: string; label: string; active: boolean }> = [
    { page: 'home', href: paths.home, label: 'Start', active: pathname === home },
    // Heute umfasst auch die festen Termine (/heute/plan).
    { page: 'today', href: paths.today, label: 'Heute', active: pathname.startsWith(paths.today) },
    {
      page: 'invoices',
      href: paths.invoices,
      label: 'Rechnungen',
      active: pathname.startsWith(paths.invoices) || pathname.startsWith(documentBase),
    },
    {
      page: 'monthly',
      href: paths.monthly(),
      label: 'Monatslauf',
      active: pathname.startsWith(paths.monthly()),
    },
    {
      page: 'offers',
      href: paths.offers,
      label: 'Angebote',
      active: pathname.startsWith(paths.offers),
    },
    {
      page: 'customers',
      href: paths.customers,
      label: 'Kunden',
      active: pathname.startsWith(paths.customers),
    },
    {
      page: 'inbound',
      href: paths.inbound,
      label: 'Belege',
      active: pathname.startsWith(paths.inbound),
    },
    {
      page: 'accounts',
      href: paths.accounts,
      label: 'Konten',
      active: pathname.startsWith(paths.accounts),
    },
    {
      page: 'travel',
      href: paths.travel,
      label: 'Fahrten',
      active: pathname.startsWith(paths.travel),
    },
    {
      page: 'catalog',
      href: paths.catalog,
      label: 'Leistungen',
      active: pathname.startsWith(paths.catalog),
    },
    {
      page: 'health',
      href: paths.health,
      label: 'Alles in Ordnung?',
      active: pathname.startsWith(paths.health),
    },
    {
      page: 'settings',
      href: paths.settings,
      label: 'Einstellungen',
      active: pathname.startsWith(paths.settings),
    },
    ...(showAdvisor
      ? [
          {
            page: 'advisor' as const,
            href: paths.advisor,
            label: 'Betreuung',
            active: pathname.startsWith(paths.advisor),
          },
        ]
      : []),
  ];
  const entries = all.filter((entry) => !hide.includes(entry.page));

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
