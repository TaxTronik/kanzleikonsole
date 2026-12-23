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
import { TaxoneKanzleiBereiche, TaxoneKanzleiTitel } from './kopf';

export function TaxoneKanzleiRahmen({
  mandantId,
  mandantName,
  ansicht = false,
  children,
}: {
  mandantId: string;
  mandantName?: string;
  /** Die Seite zeigt eine Ansicht aus @taxone/ui statt eines Hinweises (kopf.tsx). */
  ansicht?: boolean;
  children: ReactNode;
}) {
  return (
    <div className="space-y-4">
      <div className="space-y-2 px-4 pt-4 md:px-8">
        <Link className="back-link" href={`/staff/clients/${encodeURIComponent(mandantId)}`}>
          ← {mandantName ?? 'Zurück zum Mandanten'}
        </Link>
        <p className="text-xs font-semibold uppercase tracking-wide text-muted">
          Mein Betrieb (Portal)
        </p>
        <TaxoneKanzleiTitel ansicht={ansicht} />
      </div>
      <TaxoneKanzleiBereiche basis={taxoneKanzleiBasis(mandantId)} />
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
