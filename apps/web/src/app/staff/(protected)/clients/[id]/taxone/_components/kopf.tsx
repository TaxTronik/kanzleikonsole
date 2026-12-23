'use client';

// =============================================================================
// Titel und Bereichsnavigation des taxone-Bereichs in der Mandantenakte (F6)
// Fachkatalog: FIBU-PORTAL-001
//
// Client-Komponente, weil das Layout bei Navigation stehen bleibt: Welcher
// Bereich offen ist, weiß nur `useSelectedLayoutSegment`. Die Ansichten aus
// @taxone/ui tragen in den Unterbereichen ihre eigene Hauptüberschrift; dort ist
// der Titel des Rahmens nur Text, damit jede Seite genau eine <h1> hat. Steht
// statt der Ansicht ein Hinweis (`ansicht` ist falsch), bleibt er die <h1>.
// =============================================================================

import Link from 'next/link';
import { useSelectedLayoutSegment } from 'next/navigation';

const BEREICHE = [
  { slug: '', label: 'Freischaltung und Bankkonten' },
  { slug: 'leistungen', label: 'Leistungen' },
  { slug: 'betreuung', label: 'Betriebe und Rahmendaten' },
  { slug: 'fragen', label: 'Fragen' },
] as const;

export function TaxoneKanzleiTitel({ ansicht }: { ansicht: boolean }) {
  const bereich = useSelectedLayoutSegment();
  const Titel = ansicht && bereich ? 'p' : 'h1';
  return <Titel className="page-title">taxone im Portal</Titel>;
}

export function TaxoneKanzleiBereiche({ basis }: { basis: string }) {
  const bereich = useSelectedLayoutSegment() ?? '';
  return (
    <nav
      aria-label="taxone im Portal"
      className="flex flex-wrap items-center gap-2 border-b border-default px-4 py-2.5 md:px-8"
    >
      {BEREICHE.map(({ slug, label }) => (
        <Link
          key={slug || 'start'}
          className="tx1-chip"
          href={slug ? `${basis}/${slug}` : basis}
          aria-current={slug === bereich ? 'page' : undefined}
        >
          {label}
        </Link>
      ))}
    </nav>
  );
}
