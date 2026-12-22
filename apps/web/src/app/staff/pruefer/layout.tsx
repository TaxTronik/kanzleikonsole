// =============================================================================
// Prüferansicht (F6, ADR 0016; Vertragsregel FIBU-AUDITOR-ACCESS-001 von
// fibu): eigener, schmaler Rahmen ohne Navigation der Staff-Oberfläche, ohne
// Suche, Glocke und Module. Nur Abmelden.
//
// Das Layout prüft die Prüfersitzung (`requireFibuAuditorPage`); jede Seite
// prüft sie selbst erneut über `fibuPrueferSeite` (Layouts lassen sich bei
// Navigation und gezielten RSC-Abrufen überspringen). Eine Staff-Sitzung geht
// zurück in die Staff-Oberfläche, ohne Sitzung zur Anmeldung. Quellstand:
// `pruefer/layout.tsx` (feat/fibu-modul @ 76ca3380).
// =============================================================================

import type { ReactNode } from 'react';
import { LogoutForm } from '@/components/browser-data';
import { requireFibuAuditorPage } from '@/server/auth/fibu-auditor-page';

export default async function FibuPrueferLayout({ children }: { children: ReactNode }) {
  const session = await requireFibuAuditorPage();
  return (
    <div className="app-shell min-h-screen bg-surface-page">
      <a className="skip-link" href="#main-content">
        Zum Hauptinhalt springen
      </a>
      <header className="border-b border-default bg-surface-page">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-8">
          <p className="text-sm text-secondary">
            Prüferzugang ·{' '}
            <span className="font-semibold text-primary">{session.user.fullName}</span>
          </p>
          <LogoutForm action="/api/staff/force-logout">
            <button type="submit" className="btn-secondary">
              Abmelden
            </button>
          </LogoutForm>
        </div>
      </header>
      <main id="main-content" tabIndex={-1} className="mx-auto max-w-7xl p-4 sm:p-8">
        {children}
      </main>
    </div>
  );
}
