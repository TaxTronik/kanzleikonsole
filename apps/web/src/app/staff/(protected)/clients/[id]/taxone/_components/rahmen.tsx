// =============================================================================
// Rahmen des taxone-Bereichs in der Mandantenakte (F6, ADR 0016): Rücklink,
// Titel, Bereichsnavigation; Hinweise statt Daten.
// Fachkatalog: FIBU-PORTAL-001
//
// Bereiche wie im Quellstand (76ca3380, taxone/layout.tsx): Freischaltung und
// Bankkonten, Leistungen, Betriebe und Rahmendaten, Fragen. Die Belege schreibt
// die Mandantin im Portal. Ohne eingerichtete Buchhaltung gibt es in fibu
// keinen taxone-Bestand: Dann steht der Hinweis auf die Einrichtung im
// fibu-Bereich (FibuNotSetUp).
// =============================================================================

import Link from 'next/link';
import type { ReactNode } from 'react';
import { FibuZustandHinweis } from '@/components/fibu/zustand';
import type { FibuSeitenZustand } from '@/server/fibu/zustand';
import { taxoneKanzleiBasis } from '@/server/fibu/taxone/pfade';

const BEREICHE = [
  { slug: '', label: 'Freischaltung und Bankkonten' },
  { slug: 'leistungen', label: 'Leistungen' },
  { slug: 'betreuung', label: 'Betriebe und Rahmendaten' },
  { slug: 'fragen', label: 'Fragen' },
] as const;

export function TaxoneKanzleiRahmen({
  mandantId,
  mandantName,
  children,
}: {
  mandantId: string;
  mandantName?: string;
  children: ReactNode;
}) {
  const basis = taxoneKanzleiBasis(mandantId);
  return (
    <div className="space-y-4">
      <div className="space-y-2 px-4 pt-4 md:px-8">
        <Link className="back-link" href={`/staff/clients/${encodeURIComponent(mandantId)}`}>
          ← {mandantName ?? 'Zurück zum Mandanten'}
        </Link>
        <p className="text-xs font-semibold uppercase tracking-wide text-muted">
          Mein Betrieb (Portal)
        </p>
        <h1 className="page-title">taxone im Portal</h1>
      </div>
      <nav
        aria-label="taxone im Portal"
        className="flex flex-wrap items-center gap-2 border-b border-default px-4 py-2.5 md:px-8"
      >
        {BEREICHE.map((bereich) => (
          <Link
            key={bereich.slug || 'start'}
            className="tx1-chip"
            href={bereich.slug ? `${basis}/${bereich.slug}` : basis}
          >
            {bereich.label}
          </Link>
        ))}
      </nav>
      {children}
    </div>
  );
}

/** Hinweis statt Daten im Inhalt einer Seite (Rahmen steht im Layout). */
export function TaxoneKanzleiHinweis({ children }: { children: ReactNode }) {
  return <div className="mx-auto max-w-3xl px-4 py-6 md:px-8">{children}</div>;
}

export function TaxoneKanzleiZustand({ zustand }: { zustand: FibuSeitenZustand }) {
  return (
    <TaxoneKanzleiHinweis>
      <FibuZustandHinweis zustand={zustand} />
    </TaxoneKanzleiHinweis>
  );
}
