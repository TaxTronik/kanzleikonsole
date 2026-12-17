// =============================================================================
// Gemeinsamer Anfang der taxone-Seiten in der Mandantenakte (F6, ADR 0016):
// Ergebnis eines Lesezugriffs → Hinweis statt Daten (Zustand, kein Recht,
// Buchhaltung nicht eingerichtet). Den Einstieg fibuMandantSeite(id) ruft jede
// Seite selbst als Erstes.
// Fachkatalog: FIBU-PORTAL-001
// =============================================================================

import type { ReactNode } from 'react';
import type { FibuLeseErgebnis } from '@/server/fibu/seite';
import { FibuNotSetUp } from '../../fibu/_components/fibu-frame';
import { TaxoneKanzleiHinweis, TaxoneKanzleiZustand } from './rahmen';

/**
 * Hinweis zu gescheiterten oder leeren (`null`: keine Buchhaltung) Lesezugriffen
 * oder `null`, wenn alle Daten da sind.
 */
export function kanzleiHinweis(
  mandantId: string,
  ...ergebnisse: FibuLeseErgebnis<unknown>[]
): ReactNode | null {
  for (const ergebnis of ergebnisse) {
    if (!ergebnis.ok) return <TaxoneKanzleiZustand zustand={ergebnis.zustand} />;
  }
  if (ergebnisse.some((ergebnis) => ergebnis.ok && ergebnis.daten === null)) {
    return (
      <TaxoneKanzleiHinweis>
        <FibuNotSetUp clientId={mandantId} />
      </TaxoneKanzleiHinweis>
    );
  }
  return null;
}
