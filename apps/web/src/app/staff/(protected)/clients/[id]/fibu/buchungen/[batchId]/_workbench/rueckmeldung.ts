// =============================================================================
// Rückmeldungen der Buchungswerkbank: Hinweise zu einer gespeicherten Buchung
// und Buchungen, an denen Einreichen oder Festschreiben scheitert
// Fachkatalog: FIBU-DIENST-001; im Dienst FIBU-TAX-FACT-001, FIBU-TAX-KEY-001
// (ungeprüfte Entwürfe)
//
// `taxWarnings` sind Hinweise einer erfolgreichen Antwort und zur Anzeige
// bestimmt (FP-S2-N05), anders als `meldung` eines Fehlers. Fehler zeigen nur
// feste Texte: `buchungen` liefert server/fibu/zustand.ts je Buchungs-ID
// (FP-V2-N01); hier kommen Belegnummer und Datum aus dem Stapel dazu.
// =============================================================================

import {
  kalendertag,
  RECHNUNGSANGABE,
  text,
  type BuchungSicht,
} from '@taxtronik/fibu-contract/anzeige';
import type { ActionResult } from '@/server/actions/types';
import type { FibuFehlschlag } from '@/server/fibu/zustand';
import type { FibuFeedback } from '../../../_components/feedback-store';
import { actionErrorText } from '../../../_components/use-fibu-action';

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

/** Fehlertext samt betroffenen Buchungen mit Belegnummer und Datum. */
export function stapelFehlerText(
  ergebnis: ActionResult,
  buchungen: readonly Pick<BuchungSicht, 'id' | 'reference' | 'postingDate'>[],
): string {
  const gruende = (ergebnis as FibuFehlschlag).buchungen ?? {};
  const betroffen = buchungen.filter((buchung) => Object.hasOwn(gruende, buchung.id));
  if (betroffen.length === 0) return actionErrorText(ergebnis);
  const zeilen = betroffen
    .slice(0, MAX_BETROFFENE)
    .map(
      (buchung) =>
        `${buchung.reference} vom ${kalendertag(buchung.postingDate)}: ${gruende[buchung.id]!.join(' ')}`,
    );
  const weitere = betroffen.length - zeilen.length;
  return [
    actionErrorText(ergebnis),
    'Betroffene Buchungen:',
    ...zeilen,
    ...(weitere > 0 ? [`und ${String(weitere)} weitere`] : []),
  ].join('\n');
}
