import type { TaxonePaths } from './paths';

/** Ein Bereich der Leiste `TaxoneSubNav`. */
export interface SubNavEntry {
  page: keyof TaxonePaths;
  href: string;
  label: string;
  active: boolean;
}

/** Die Bereiche der Leiste, mit dem, in dem die Seite `pathname` liegt. */
export function subNavEntries(
  paths: TaxonePaths,
  pathname: string,
  { showAdvisor = false }: { showAdvisor?: boolean } = {},
): SubNavEntry[] {
  const home = paths.home.replace(/\/$/, '') || '/';
  // Eine Seite gehört zu einem Bereich, wenn sie seine Adresse oder eine darunter hat.
  const within = (...bases: string[]) =>
    bases.some((base) => pathname === base || pathname.startsWith(`${base}/`));
  const documentBase = paths.document('').replace(/\/$/, '');
  const entry = (page: keyof TaxonePaths, href: string, label: string, ...also: string[]) => ({
    page,
    href,
    label,
    active: within(href, ...also),
  });
  return [
    { page: 'home', href: paths.home, label: 'Start', active: pathname === home },
    // Heute umfasst auch die festen Termine (/heute/plan).
    entry('today', paths.today, 'Heute'),
    entry('invoices', paths.invoices, 'Rechnungen', documentBase),
    entry('monthly', paths.monthly(), 'Monatslauf'),
    entry('offers', paths.offers, 'Angebote'),
    entry('customers', paths.customers, 'Kunden'),
    entry('inbound', paths.inbound, 'Belege'),
    entry('questions', paths.questions, 'Fragen'),
    entry('accounts', paths.accounts, 'Konten'),
    entry('travel', paths.travel, 'Fahrten'),
    entry('catalog', paths.catalog, 'Leistungen'),
    entry('health', paths.health, 'Alles in Ordnung?'),
    entry('settings', paths.settings, 'Einstellungen'),
    // Zur Einrichtung führt nach den ersten Schritten nur noch die Hilfe.
    entry('help', paths.help, 'Hilfe', paths.setup),
    ...(showAdvisor ? [entry('advisor', paths.advisor, 'Betreuung')] : []),
  ];
}
