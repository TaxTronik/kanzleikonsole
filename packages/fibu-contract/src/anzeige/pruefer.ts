// =============================================================================
// Anzeige des Prüferzugangs: Umfang einer Freigabe (F6)
// Fachkatalog: FIBU-AUDITOR-ACCESS-001 (ungeprüfter Entwurf)
//
// Die Seite „Prüfung“ eines Mandanten und die Prüferansicht der Konsole zeigen
// dieselben Texte. Quellstand: `auditor-format.ts` (Konsole `feat/fibu-modul`
// @ 76ca3380).
// =============================================================================

import { ABGABE_ART, text } from './bezeichnungen';
import { kalendertag } from './format';

/** Prüfungsumfang (Steuerbereiche) in der Reihenfolge der Freigabe. */
export function steuerbereichText(bereiche: readonly string[]): string {
  return bereiche.map((bereich) => text(ABGABE_ART, bereich)).join(', ');
}

/** Zeitlicher und betrieblicher Umfang einer Freigabe in einem Satz. */
export function freigabeUmfangText(freigabe: {
  readonly scopeKind: 'PERIOD' | 'FISCAL_YEARS';
  readonly periodFrom: string | null;
  readonly periodTo: string | null;
  readonly businessUnits: readonly string[];
  readonly fiscalYears: readonly string[];
}): string {
  if (freigabe.scopeKind === 'FISCAL_YEARS') {
    return `Wirtschaftsjahre: ${freigabe.fiscalYears.join(', ') || '–'}`;
  }
  const betriebe =
    freigabe.businessUnits.length > 0 ? freigabe.businessUnits.join(', ') : 'alle Betriebe';
  return `${kalendertag(freigabe.periodFrom)} bis ${kalendertag(freigabe.periodTo)}, ${betriebe}`;
}
