// =============================================================================
// Hinweis statt Daten in taxone im Portal (F6, ADR 0016): fibu nicht
// eingerichtet (FIBU_DEPLOYMENT=disabled), kein Zugriff (auch: taxone für den
// Mandanten nicht freigeschaltet, 403 PORTAL_GESPERRT), Dienst gestört. Feste
// Texte aus server/fibu/zustand.ts über FibuZustandHinweis.
// Fachkatalog: FIBU-PORTAL-001
// =============================================================================

import { FibuZustandHinweis } from '@/components/fibu/zustand';
import type { FibuSeitenZustand } from '@/server/fibu/zustand';

export function TaxoneZustand({ zustand }: { zustand: FibuSeitenZustand }) {
  return (
    <div className="tx1-page tx1-page-narrow">
      <FibuZustandHinweis zustand={zustand} />
    </div>
  );
}
