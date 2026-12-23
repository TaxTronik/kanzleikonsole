// =============================================================================
// Rückmeldung einer Befüllung: was übernommen wurde und was nicht
// Fachkatalog: FIBU-DIENST-001; im Dienst FIBU-UNIT-001, FIBU-SOURCE-IMPORT-001
// (ungeprüfte Entwürfe)
//
// fibu nennt beim Anlegen und Befüllen, was es nicht übernommen hat. Ohne Hinweis
// fehlten diese Transaktionen in Büchern und Meldungen, ohne dass es jemand merkt.
// =============================================================================

import type { ActionResult } from '@/server/actions/types';
import type { FibuFehlschlag } from '@/server/fibu/zustand';
import { fmtNumber } from '@/lib/fmt';
import type { FibuFeedback } from '../_components/feedback-store';
import { transaktionen } from '../_components/free-transactions';
import { actionErrorText } from '../_components/use-fibu-action';

interface Befuellung {
  readonly assignedWorkItems: number;
  readonly skippedUnassigned?: number | undefined;
  readonly remaining?: number | undefined;
  readonly transfersWithPostedLeg?: number | undefined;
}

/** Was offen bleibt, je mit dem nächsten Schritt. */
function offeneHinweise({
  skippedUnassigned = 0,
  remaining = 0,
  transfersWithPostedLeg = 0,
}: Befuellung): string[] {
  return [
    ...(remaining > 0
      ? [
          `${fmtNumber(remaining)} weitere passen nicht in diesen Stapel. Schreiben Sie ihn fest und legen Sie danach einen Nachtragsstapel desselben Zeitraums an.`,
        ]
      : []),
    ...(skippedUnassigned > 0
      ? [
          `${transaktionen(skippedUnassigned)} ohne Betrieb nicht übernommen, weil es mehrere Betriebe gibt. Übernehmen lassen sie sich im geöffneten Stapel.`,
        ]
      : []),
    ...(transfersWithPostedLeg > 0
      ? [
          `Bei ${fmtNumber(transfersWithPostedLeg)} Geldtransit${transfersWithPostedLeg === 1 ? '' : 's'} ist die andere Seite schon festgeschrieben. Buchen Sie die offene Seite von Hand gegen das Transitkonto.`,
        ]
      : []),
  ];
}

export const nichtAllesUebernommen = (ergebnis: Befuellung) => offeneHinweise(ergebnis).length > 0;

/** Rückmeldung mit Hinweisen als Warnung. */
export function befuellungsMeldung(einleitung: string, ergebnis: Befuellung): FibuFeedback {
  const hinweise = offeneHinweise(ergebnis);
  return {
    tone: hinweise.length > 0 ? 'warning' : 'success',
    text: [einleitung, ...hinweise].join('\n'),
  };
}

/** Ein offener automatischer Stapel desselben Zeitraums sperrt einen zweiten. */
export function anlageFehlerText(ergebnis: ActionResult): string {
  return (ergebnis as FibuFehlschlag).konflikt === 'BEREITS_VORHANDEN'
    ? 'Für diesen Zeitraum gibt es schon einen offenen Stapel. Öffnen Sie ihn und wählen Sie „Daten ergänzen“, oder schreiben Sie ihn zuerst fest.'
    : actionErrorText(ergebnis);
}
