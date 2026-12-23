// =============================================================================
// Beginnmonat eines Betriebs und seine Wirtschaftsjahre (FP-G1-N01)
// Fachkatalog: FIBU-DIENST-001; im Dienst FIBU-UNIT-001 (ungeprüfter Entwurf)
//
// Der Beginnmonat steht am Betrieb. Ändert ihn die Kanzlei, ziehen die
// Wirtschaftsjahre mit, solange zum Betrieb nichts erfasst ist. Danach nimmt fibu nur
// noch den Monat eines vorhandenen Jahres an. Beginnt ein Jahr in einem anderen Monat
// als der Betrieb, lehnt fibu Festschreiben und Sperre ab, bis der Monat passt.
// =============================================================================

import { kalendertag, MONATE } from '@taxtronik/fibu-contract/anzeige';
import Link from 'next/link';
import { betreuungHref } from '@/server/fibu/taxone/pfade';

interface Jahr {
  readonly year: number;
  readonly startsOn: string;
}

const monatVon = (jahr: Jahr) => Number(jahr.startsOn.slice(5, 7));

/** Das Jahr beginnt in einem anderen Monat, als am Betrieb eingestellt ist. */
export function beginnWeichtAb(jahr: Jahr, betrieb: { fiscalYearStartMonth: number }): boolean {
  return monatVon(jahr) !== betrieb.fiscalYearStartMonth;
}

/** Statt des Sperrformulars: was vor der Sperre einzustellen ist. */
export function BeginnmonatAbweichung({
  clientId,
  jahr,
  betrieb,
}: {
  clientId: string;
  jahr: Jahr;
  betrieb: { name: string; fiscalYearStartMonth: number };
}) {
  return (
    <p className="max-w-sm text-xs text-secondary">
      Das Jahr {jahr.year} beginnt am {kalendertag(jahr.startsOn)}, eingestellt ist für{' '}
      {betrieb.name} aber {MONATE[betrieb.fiscalYearStartMonth - 1]}. Zum Festschreiben und Sperren
      stellen Sie den Beginn auf {MONATE[monatVon(jahr) - 1]}:{' '}
      <Link className="underline" href={betreuungHref(clientId)}>
        Betrieb bearbeiten
      </Link>
    </p>
  );
}

/** Was eine Änderung des Beginnmonats bewirkt, über den Betrieben der Betreuung. */
export function BeginnmonatErklaerung() {
  return (
    <p className="alert-info" role="note">
      Den Beginn des Wirtschaftsjahres können Sie ändern, solange zum Betrieb noch nichts erfasst
      ist. Angelegte Wirtschaftsjahre ziehen dann mit; ein Rumpfwirtschaftsjahr behält sein Ende.
      Danach nimmt die Finanzbuchführung nur noch den Beginnmonat eines vorhandenen
      Wirtschaftsjahres an.
    </p>
  );
}
