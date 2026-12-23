// =============================================================================
// Angaben eines Umsatzsteuerjahres für Formular und Seiten (rein, ohne React)
// Fachkatalog: im Dienst FIBU-USTVA-001, FIBU-UNIT-001 (ungeprüfte Entwürfe)
//
// Die Vorjahressumme gilt nur für Monatszahler mit Dauerfristverlängerung; fibu
// nimmt sie sonst nicht an und nennt sie nur in `voranmeldungenLesen`.
// =============================================================================

import { betrag, text, VORANMELDUNG_TURNUS } from '@taxtronik/fibu-contract/anzeige';

export interface Umsatzsteuerjahr {
  readonly year: number;
  readonly filingMode: string;
  readonly durationExtension: boolean;
  readonly specialPrepaymentBase?: string | null | undefined;
  readonly specialPrepaymentBaseNote?: string | null | undefined;
}

type Turnusangaben = Pick<Umsatzsteuerjahr, 'filingMode' | 'durationExtension'>;

/** Nur dann gibt es eine Sondervorauszahlung (FIBU-USTVA-001). */
export function mitSondervorauszahlung(angaben: Turnusangaben): boolean {
  return angaben.filingMode === 'MONTHLY' && angaben.durationExtension;
}

/** „monatlich, mit Dauerfristverlängerung, Vorjahressumme 11.000,00 €“. */
export function umsatzsteuerjahrText(jahr: Omit<Umsatzsteuerjahr, 'year'>): string {
  return [
    text(VORANMELDUNG_TURNUS, jahr.filingMode),
    ...(jahr.durationExtension ? ['mit Dauerfristverlängerung'] : []),
    ...(jahr.specialPrepaymentBase ? [`Vorjahressumme ${betrag(jahr.specialPrepaymentBase)}`] : []),
  ].join(', ');
}
