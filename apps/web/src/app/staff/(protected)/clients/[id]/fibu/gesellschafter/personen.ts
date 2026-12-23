// =============================================================================
// Gesellschafter bzw. Inhaber: Vorgabe des Kürzels und Texte der Ablehnungen (C1)
// Fachkatalog: im Dienst FIBU-EUER-001 (ungeprüfter Entwurf)
//
// Ein Konflikt (409) nennt nur seinen Grund; was er beim Berichtigen oder beim
// Austritt heißt und was zu tun ist, sagen die Texte hier. Der Text des Dienstes
// bleibt im Dienst.
// =============================================================================

import type { ActionResult } from '@/server/actions/types';
import type { FibuFehlschlag } from '@/server/fibu/zustand';
import { actionErrorText } from '../_components/use-fibu-action';

/** Nächstes freies Kürzel aus Ziffern: „01“, „02“ …; andere Kürzel zählen nicht mit. */
export function naechstesKuerzel(vergeben: readonly string[]): string {
  const nummern = vergeben.filter((code) => /^\d{1,6}$/.test(code)).map(Number);
  return String(Math.max(0, ...nummern) + 1).padStart(2, '0');
}

export const KUERZEL_VERGEBEN = 'Dieses Kürzel ist schon vergeben. Bitte wählen Sie ein anderes.';
const STEHT_FEST =
  'Kürzel, Name und Beginn stehen inzwischen fest: Eine Buchung nennt die Person, oder ihr Austritt ist eingetragen. Bitte laden Sie die Seite neu.';
const AUSTRITT_UNMOEGLICH =
  'Der Austritt lässt sich zu diesem Tag nicht eintragen: Eine spätere Buchung nennt die Person, oder ihr Austritt ist schon eingetragen. Wählen Sie den Tag der letzten Buchung oder einen späteren.';

const BESCHRIFTUNG = { validFrom: 'Beteiligt ab', validTo: 'Letzter Tag der Beteiligung' } as const;

export const kuerzelVergeben = (result: ActionResult): boolean =>
  (result as FibuFehlschlag).konflikt === 'BEREITS_VORHANDEN';

export function personFehlerText(result: ActionResult): string {
  if (kuerzelVergeben(result)) return KUERZEL_VERGEBEN;
  return (result as FibuFehlschlag).konflikt === 'STATUS_UNPASSEND'
    ? STEHT_FEST
    : actionErrorText(result, BESCHRIFTUNG);
}

export function austrittFehlerText(result: ActionResult): string {
  return (result as FibuFehlschlag).konflikt === 'STATUS_UNPASSEND'
    ? AUSTRITT_UNMOEGLICH
    : actionErrorText(result, BESCHRIFTUNG);
}
