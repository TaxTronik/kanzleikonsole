// =============================================================================
// Ablehnungen zu Anlagegütern: was sie bei diesem Schritt heißen (C2, C4)
// Fachkatalog: im Dienst FIBU-AFA-001, FIBU-PERIOD-LOCK-001 (ungeprüfte Entwürfe)
//
// Nennt ein Konflikt (409 STATUS_UNPASSEND) seine Ursache, gilt deren fester Text
// (`ursache-texte.ts`). Ohne sie hat derselbe Grund je Schritt eine andere Ursache und
// einen anderen Ausweg; die Texte hier nennen beides. Der Text des Dienstes bleibt im
// Dienst, Feldfehler haben ihre Texte in `ungueltig-texte.ts`.
// =============================================================================

import type { ActionResult } from '@/server/actions/types';
import type { FibuFehlschlag } from '@/server/fibu/zustand';
import { feldfehlerVon, type FieldErrors } from '../_components/feld';
import { actionErrorText } from '../_components/use-fibu-action';
import { berichtigungszeitraum } from '../buchungen/[batchId]/_workbench/rueckmeldung';
import { INZWISCHEN_GEAENDERT } from './anlage-angaben';

export type AnlageVorgang = 'anlegen' | 'aendern' | 'loeschen' | 'abgang' | 'widerruf';

export const INVENTARNUMMER_VERGEBEN =
  'Diese Inventarnummer ist in diesem Betrieb schon vergeben. Bitte wählen Sie eine andere.';

const GEBUCHTE_AFA =
  'Dadurch änderte sich AfA, die schon gebucht ist. Stornieren Sie zuerst die AfA-Buchung oder löschen Sie ihren Entwurf.';

/** Was `STATUS_UNPASSEND` ohne genannte Ursache beim jeweiligen Schritt heißt. */
const UNPASSEND: Readonly<Record<AnlageVorgang, string>> = {
  anlegen:
    'Der Ursprungsbeleg ist schon als Aufwand gebucht; mit AfA wäre er doppelt abgezogen. Stornieren Sie zuerst diese Buchung. Beim Sammelposten kann auch schon AfA des Jahres gebucht sein; dann ist zuerst eine AfA-Buchung des Sammelpostens zu stornieren.',
  aendern: `${GEBUCHTE_AFA} Andere Gründe: Der Ursprungsbeleg ist schon als Aufwand gebucht, oder Sie wechseln in den oder aus dem Sammelposten, obwohl Buchungen das Anlagegut nennen.`,
  loeschen:
    'Buchungen nennen das Anlagegut. Löschen Sie zuerst Entwürfe und stornieren Sie festgeschriebene Buchungen. Ist das Anlagegut tatsächlich ausgeschieden, erfassen Sie stattdessen den Abgang. Beim Sammelposten darf außerdem seine AfA noch nicht gebucht sein.',
  abgang: `Der Abgang ist so nicht möglich. ${GEBUCHTE_AFA}`,
  widerruf: `Der Widerruf ist so nicht möglich. ${GEBUCHTE_AFA}`,
};

const GESPERRT: Readonly<Record<AnlageVorgang, string>> = {
  anlegen:
    'Die AfA beginnt in einem gesperrten Wirtschaftsjahr. Geben Sie unten die AfA früherer Jahre mit dem Ende dieses Wirtschaftsjahres als Stichtag an; der Plan beginnt dann danach.',
  aendern:
    'Die Änderung berührt AfA in einem gesperrten Wirtschaftsjahr und ist deshalb nicht möglich. Angaben ohne Wirkung auf dieses Jahr lassen sich weiter ändern.',
  loeschen:
    'Die AfA dieses Anlageguts liegt auch in einem gesperrten Wirtschaftsjahr. Es lässt sich deshalb nicht mehr entfernen.',
  abgang:
    'Der Abgang berührt ein gesperrtes Wirtschaftsjahr. Bitte prüfen Sie den Tag des Abgangs.',
  widerruf:
    'Der Abgang wirkt in einem gesperrten Wirtschaftsjahr und lässt sich deshalb nicht mehr widerrufen.',
};

const GEPRUEFTE_EUER =
  'Die Änderung betrifft ein Jahr, dessen EÜR schon geprüft oder abgegeben ist.';
export const BERICHTIGUNG_BEGRUENDEN = `${GEPRUEFTE_EUER} Bitte begründen Sie die Berichtigung und bestätigen Sie sie mit einer erneuten Anmeldung.`;
export const BERICHTIGUNG_NUR_LEITUNG = `${GEPRUEFTE_EUER} Das kann nur die Leitung der Kanzlei: Sie begründet die Berichtigung und meldet sich dazu erneut an.`;

/** Felder, die in diesen Formularen anders heißen als sonst (`feldnamen.ts`). */
const BESCHRIFTUNG: Readonly<Record<string, string>> = {
  name: 'Bezeichnung',
  evidence: 'Nachweis',
  kind: 'Art des Abgangs',
  'openingDepreciation.until': 'Abgezogen bis',
  'openingDepreciation.amount': 'Bis dahin abgezogene AfA',
  'openingDepreciation.evidence': 'Nachweis der früheren AfA',
};

const konfliktVon = (result: ActionResult) => (result as FibuFehlschlag).konflikt;

/** Zeiträume, die der Dienst zur nötigen Berichtigung nennt. */
function betroffen(result: ActionResult): string {
  const schluessel = (result as FibuFehlschlag).conflictKeys ?? [];
  return schluessel.length === 0
    ? ''
    : ` Betroffen: ${schluessel.map(berichtigungszeitraum).join(', ')}.`;
}

const AUSGESCHIEDEN =
  'Ist das Anlagegut tatsächlich ausgeschieden, erfassen Sie stattdessen den Abgang.';

/** Beim Ändern sperren Buchungen nur diesen Wechsel; ein Storno ist sonst nicht nötig. */
const NUR_SAMMELPOSTENWECHSEL =
  'Das betrifft nur den Wechsel in den oder aus dem Sammelposten. Behalten Sie die bisherige Abschreibungsmethode bei, ist dafür kein Storno nötig.';

/** Was die Ursache beim jeweiligen Schritt zusätzlich heißt. */
const ZUSATZ_ANLAGE_GEBUCHT: Readonly<Partial<Record<AnlageVorgang, string>>> = {
  aendern: NUR_SAMMELPOSTENWECHSEL,
  loeschen: AUSGESCHIEDEN,
};

function unpassendText(vorgang: AnlageVorgang, result: ActionResult): string {
  const { ursache } = result as FibuFehlschlag;
  if (ursache === undefined) return UNPASSEND[vorgang];
  const text = actionErrorText(result);
  const zusatz = ursache === 'ANLAGE_GEBUCHT' ? ZUSATZ_ANLAGE_GEBUCHT[vorgang] : undefined;
  return zusatz === undefined ? text : `${text} ${zusatz}`;
}

/** Fehlertext eines Schritts; `leitung`: Die Person darf eine Berichtigung begründen. */
export function anlageFehlerText(
  vorgang: AnlageVorgang,
  leitung: boolean,
): (result: ActionResult) => string {
  return (result) => {
    switch (konfliktVon(result)) {
      case 'BEREITS_VORHANDEN':
        return INVENTARNUMMER_VERGEBEN;
      case 'STATUS_UNPASSEND':
        return unpassendText(vorgang, result);
      case 'ZEITRAUM_GESPERRT':
        return GESPERRT[vorgang];
      case 'ZWISCHENZEITLICH_GEAENDERT':
        return vorgang === 'aendern' ? INZWISCHEN_GEAENDERT : actionErrorText(result);
      case 'BERICHTIGUNG_NOETIG':
        return `${leitung ? BERICHTIGUNG_BEGRUENDEN : BERICHTIGUNG_NUR_LEITUNG}${betroffen(result)}`;
      default:
        return actionErrorText(result, BESCHRIFTUNG);
    }
  };
}

/** Fehler am Feld; eine vergebene Inventarnummer meldet fibu als Konflikt ohne Feld. */
export function anlageFeldfehler(result: ActionResult): FieldErrors {
  return konfliktVon(result) === 'BEREITS_VORHANDEN'
    ? { inventoryNumber: [INVENTARNUMMER_VERGEBEN] }
    : feldfehlerVon(result);
}
