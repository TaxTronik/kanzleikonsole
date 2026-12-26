// =============================================================================
// Rückmeldungen der Buchungswerkbank: Hinweise zu einer gespeicherten Buchung
// und Buchungen, an denen Einreichen oder Festschreiben scheitert
// Fachkatalog: FIBU-DIENST-001; im Dienst FIBU-TAX-FACT-001, FIBU-TAX-KEY-001
// (ungeprüfte Entwürfe)
//
// `taxWarnings` sind Hinweise einer erfolgreichen Antwort und zur Anzeige
// bestimmt (FP-S2-N05), anders als `meldung` eines Fehlers. Fehler zeigen nur
// feste Texte: `buchungen` liefert server/fibu/zustand.ts je Buchungs-ID
// (FP-V2-N01); hier kommen Belegnummer und Datum aus dem Stapel dazu. Nennt ein
// Konflikt (409 STATUS_UNPASSEND) seine Ursache, gilt deren fester Text; ohne sie
// (älterer Dienst) zählen die Texte unten die möglichen Ursachen des Schritts auf.
// =============================================================================

import {
  ABGABE_ART,
  kalendertag,
  RECHNUNGSANGABE,
  text,
  voranmeldungszeitraum,
  type BuchungSicht,
} from '@taxtronik/fibu-contract/anzeige';
import type { UngueltigGrund } from '@taxtronik/fibu-contract';
import type { ActionResult } from '@/server/actions/types';
import type { FibuFehlschlag } from '@/server/fibu/zustand';
import type { FibuFeedback } from '../../../_components/feedback-store';
import { fibuHref } from '../../../_components/pfade';
import { actionErrorText } from '../../../_components/use-fibu-action';
import type { Erfassungskopf } from './euer-wirkung';

/** Mehr Zeilen helfen nicht: Danach ist der Stapel ohnehin einzeln durchzugehen. */
const MAX_BETROFFENE = 20;

/** Pflichtangabe als Bezeichnung; das Leistungsdatum steht nicht unter den Rechnungsangaben. */
function angabe(feld: string): string {
  return feld === 'serviceDate' ? 'Leistungsdatum' : text(RECHNUNGSANGABE, feld);
}

/** Erfolg mit den Hinweisen des Dienstes; mit Hinweis als Warnung hervorgehoben. */
export function gebuchtMeldung(
  erfolg: string,
  ergebnis: {
    readonly taxWarnings?: readonly { readonly code: string; readonly message: string }[];
    readonly missingRequiredFields?: readonly string[];
  },
): FibuFeedback {
  const hinweise = ergebnis.taxWarnings ?? [];
  const fehlend = ergebnis.missingRequiredFields ?? [];
  // Zuerst, was das Festschreiben verhindert.
  const zeilen = [
    ...hinweise.filter((hinweis) => hinweis.code === 'POSTING_BLOCKED'),
    ...hinweise.filter((hinweis) => hinweis.code !== 'POSTING_BLOCKED'),
  ].map((hinweis) => hinweis.message);
  if (fehlend.length > 0) {
    zeilen.push(`Für Freigabe und Festschreiben fehlt noch: ${fehlend.map(angabe).join(', ')}.`);
  }
  return zeilen.length === 0
    ? { tone: 'success', text: erfolg }
    : { tone: 'warning', text: [erfolg, ...new Set(zeilen)].join('\n') };
}

const nennt = (ergebnis: ActionResult, grund: UngueltigGrund): boolean =>
  (ergebnis as FibuFehlschlag).gruende?.includes(grund) ?? false;

/**
 * `ZUSTAND_UNPASSEND` heißt beim Erfassen: Konten und EÜR-Wirkung passen nicht zusammen.
 * Welches Konto es ist, nennt fibu nur in `meldung`.
 */
export function manuellFehlerText(
  ergebnis: ActionResult,
  euerRule: Erfassungskopf['euerRule'],
): string {
  if (!nennt(ergebnis, 'ZUSTAND_UNPASSEND')) return actionErrorText(ergebnis);
  return euerRule === 'NON_CASH_RECOGNIZED'
    ? 'Die Konten passen nicht zur gewählten Art des Vorgangs. Bei Privatnutzung und Entnahmen steht das Privatkonto im Soll und im Haben das Konto genau dieser Art, etwa der Privatanteil der Fahrzeugnutzung, mit seiner Umsatzsteuer. Bei einer privat bezahlten Ausgabe stehen Aufwand und Vorsteuer im Soll und die Einlage aus privaten Mitteln im Haben. Bank, Kasse, Anlagekonten und AfA gehören nicht dazu. Bei Bewirtung gehören abziehbarer und nicht abziehbarer Teil auf getrennte Konten.'
    : 'Konten und EÜR-Wirkung passen nicht zusammen. Erlös-, Aufwands-, Bank- und Kassenkonten brauchen die EÜR-Wirkung „zum Zahlungstag“ mit dem Zahlungstag. Privatnutzung, Entnahmen und privat bezahlte Ausgaben brauchen „unbar, angesetzt“. AfA buchen Sie am Anlagegut. Bei Bewirtung gehören abziehbarer und nicht abziehbarer Teil auf getrennte Konten. Einige Konten sind für die EÜR gesperrt, etwa Forderungen und Verbindlichkeiten: Buchen Sie die Zahlung dann direkt auf das Erlös- oder Aufwandskonto.';
}

export function afaFehlerText(ergebnis: ActionResult): string {
  return nennt(ergebnis, 'ZUSTAND_UNPASSEND')
    ? 'Das Konto im Soll ist kein AfA-Konto, oder das Konto im Haben ist kein Anlagekonto. Bitte wählen Sie das Abschreibungskonto und das Konto, auf dem die Anschaffung gebucht ist.'
    : actionErrorText(ergebnis);
}

/** `BUCHUNG_UNGUELTIG` ohne Buchungs-ID: häufige Ursachen statt der betroffenen Buchung. */
const BUCHUNG_UNGENANNT =
  'Mindestens eine Buchung des Stapels erfüllt die fachlichen Voraussetzungen nicht; welche, ist nicht bekannt. Bitte prüfen Sie vor allem Buchungen auf diesen Konten: Bewirtung (abziehbarer und nicht abziehbarer Teil gehören auf getrennte Konten), AfA (nur am Anlagegut buchen), Privatnutzung und Entnahmen (nur als manuelle Buchung mit der EÜR-Wirkung „unbar, angesetzt“), Forderungen und Verbindlichkeiten (Zahlungen direkt auf das Erlös- oder Aufwandskonto buchen), Anlagekonten (Zugänge höchstens bis zu den Anschaffungskosten) und Privatkonten.';

/**
 * Fehlertext samt betroffenen Buchungen mit Belegnummer und Datum. Den Grund je Buchung
 * nennt eine Zeile nur, wenn ihn nicht schon die Meldung darüber nennt.
 */
export function stapelFehlerText(
  ergebnis: ActionResult,
  buchungen: readonly Pick<BuchungSicht, 'id' | 'reference' | 'postingDate'>[],
): string {
  const gruende = (ergebnis as FibuFehlschlag).buchungen ?? {};
  const betroffen = buchungen.filter((buchung) => Object.hasOwn(gruende, buchung.id));
  if (betroffen.length === 0) {
    return nennt(ergebnis, 'BUCHUNG_UNGUELTIG') ? BUCHUNG_UNGENANNT : actionErrorText(ergebnis);
  }
  const meldung = actionErrorText(ergebnis);
  const zeilen = betroffen.slice(0, MAX_BETROFFENE).map((buchung) => {
    const zeile = `${buchung.reference} vom ${kalendertag(buchung.postingDate)}`;
    const eigene = gruende[buchung.id]!.filter((grund) => grund !== meldung);
    return eigene.length === 0 ? zeile : `${zeile}: ${eigene.join(' ')}`;
  });
  const weitere = betroffen.length - zeilen.length;
  return [
    meldung,
    'Betroffene Buchungen:',
    ...zeilen,
    ...(weitere > 0 ? [`und ${String(weitere)} weitere`] : []),
  ].join('\n');
}

/** Geprüfte oder abgegebene Voranmeldung, deren Zeitraum das Festschreiben ändert. */
interface UeberholteVoranmeldung {
  readonly snapshotId: string;
  readonly period: string;
  readonly status: 'REVIEWED' | 'SUBMITTED';
}

/**
 * Erfolg des Festschreibens. Eine geprüfte oder abgegebene Voranmeldung sperrt ihren
 * Zeitraum nicht; ändern die Buchungen eine (`outdatedReturns`), führt je ein Link zu
 * ihrer Neuberechnung.
 */
export function festgeschriebenMeldung(
  clientId: string,
  ergebnis: {
    readonly journalNumbers: number;
    readonly taxFactCount: number;
    readonly selfApproved: boolean;
    readonly outdatedReturns?: readonly UeberholteVoranmeldung[] | undefined;
  },
): FibuFeedback {
  const saetze = [
    `Der Stapel ist festgeschrieben: ${ergebnis.journalNumbers} Journalnummer(n), ${ergebnis.taxFactCount} Steuerfakt(en).`,
    ...(ergebnis.selfApproved ? ['Die Selbstfreigabe der Leitung ist protokolliert.'] : []),
  ];
  const ueberholt = ergebnis.outdatedReturns ?? [];
  if (ueberholt.length === 0) return { tone: 'success', text: saetze.join(' ') };
  saetze.push(
    ueberholt.length === 1
      ? 'Eine Voranmeldung ist damit überholt und neu zu berechnen:'
      : `${String(ueberholt.length)} Voranmeldungen sind damit überholt und neu zu berechnen:`,
  );
  return {
    tone: 'warning',
    text: saetze.join(' '),
    links: ueberholt.map(({ snapshotId, period, status }) => ({
      label: `${voranmeldungszeitraum(period)} (${status === 'SUBMITTED' ? 'abgegeben' : 'geprüft'}) neu berechnen`,
      href: fibuHref(clientId, `steuern/voranmeldung/${encodeURIComponent(snapshotId)}`),
    })),
  };
}

/** Zeitraum einer Berichtigung als Text, etwa „OSS-Meldung 4. Quartal 2025“. */
export function berichtigungszeitraum(schluessel: string): string {
  const [art = '', zeitraum = ''] = schluessel.split(':');
  const name = art === 'LOCKED_TAX_YEAR' ? 'Gesperrtes Jahr' : text(ABGABE_ART, art);
  return `${name} ${voranmeldungszeitraum(zeitraum)}`;
}

/** Belegnummern der Stornos, zu denen in diesem Stapel keine Neubuchung steht. */
export function stornosOhneNeubuchung(
  buchungen: readonly Pick<BuchungSicht, 'reference' | 'reversalOfId' | 'correctionOfId'>[],
): readonly string[] {
  const neuGebucht = new Set(buchungen.map((buchung) => buchung.correctionOfId));
  return buchungen
    .filter(({ reversalOfId }) => reversalOfId !== null && !neuGebucht.has(reversalOfId))
    .map((storno) => storno.reference);
}

const NICHT_FESTSCHREIBBAR =
  'Der Stapel lässt sich so nicht festschreiben. Entweder ist er inzwischen festgeschrieben, ein Storno zu einer enthaltenen Neubuchung ist es noch nicht, oder der Beginn des Wirtschaftsjahres passt nicht zu dem des Betriebs. Laden Sie die Seite neu, und prüfen Sie Stornostapel und Einstellungen des Betriebs.';
const NICHT_ZURUECKSTELLBAR =
  'Die Transaktion lässt sich nicht zurückstellen: Sie ist inzwischen gebucht oder gehört zu einem bestätigten Geldtransit. Bitte laden Sie die Seite neu.';
const STAPEL_NICHT_LOESCHBAR =
  'Der Stapel lässt sich nicht löschen: Er ist kein Entwurf mehr, enthält inzwischen Buchungen, oder das Gegenstück eines Geldtransits ist schon festgeschrieben. Bitte laden Sie die Seite neu.';

/** STATUS_UNPASSEND ohne Ursache; mit Ursache nennt schon die Meldung den Grund. */
const unpassendOhneUrsache = (ergebnis: ActionResult): boolean => {
  const { konflikt, ursache } = ergebnis as FibuFehlschlag;
  return konflikt === 'STATUS_UNPASSEND' && ursache === undefined;
};

/** Ablehnung des Festschreibens; eine nötige Berichtigung nennt ihre Zeiträume. */
export function festschreibFehlerText(
  ergebnis: ActionResult,
  buchungen: readonly Pick<BuchungSicht, 'id' | 'reference' | 'postingDate'>[],
): string {
  if (unpassendOhneUrsache(ergebnis)) return NICHT_FESTSCHREIBBAR;
  const zeitraeume = (ergebnis as FibuFehlschlag).conflictKeys ?? [];
  if (zeitraeume.length === 0) return stapelFehlerText(ergebnis, buchungen);
  return `Geprüfte oder abgegebene Zeiträume sind betroffen: ${zeitraeume.map(berichtigungszeitraum).join(', ')}. Vor dem Festschreiben bestätigt die Leitung die Berichtigung.`;
}

export function auslagernFehlerText(ergebnis: ActionResult): string {
  return unpassendOhneUrsache(ergebnis) ? NICHT_ZURUECKSTELLBAR : actionErrorText(ergebnis);
}

export function stapelLoeschFehlerText(ergebnis: ActionResult): string {
  return unpassendOhneUrsache(ergebnis) ? STAPEL_NICHT_LOESCHBAR : actionErrorText(ergebnis);
}

/** Ein Stornoentwurf bleibt, solange eine Neubuchung auf ihn baut. */
export function loeschFehlerText(
  ergebnis: ActionResult,
  buchung: Pick<BuchungSicht, 'reversalOfId'>,
  buchungen: readonly Pick<BuchungSicht, 'reference' | 'correctionOfId'>[],
): string {
  const wegenNeubuchung =
    unpassendOhneUrsache(ergebnis) ||
    (ergebnis as FibuFehlschlag).ursache === 'STORNO_HAT_NEUBUCHUNG';
  if (!wegenNeubuchung || buchung.reversalOfId === null) return actionErrorText(ergebnis);
  const neubuchung = buchungen.find((eintrag) => eintrag.correctionOfId === buchung.reversalOfId);
  return neubuchung
    ? `Zu diesem Storno gibt es die Neubuchung ${neubuchung.reference}. Löschen Sie zuerst die Neubuchung, danach das Storno.`
    : 'Zu diesem Storno gibt es schon eine Neubuchung in einem anderen Stapel, oder der Stapel wurde inzwischen festgeschrieben. Löschen Sie zuerst die Neubuchung, danach das Storno.';
}
