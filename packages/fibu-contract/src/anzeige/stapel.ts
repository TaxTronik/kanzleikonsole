// =============================================================================
// Anzeige: Sperrgründe beim Festschreiben und Neubuchung nach Storno (F6)
// Fachkatalog: FIBU-POST-FOUREYES-001, FIBU-POST-BALANCE-001,
// FIBU-POST-IMMUTABLE-001 (ungeprüfte Entwürfe)
//
// Was die Werkbank der Konsole vor dem Festschreiben anzeigt und wie sie eine
// Neubuchung aus einem Storno vorbelegt. Die Regeln selbst prüft der Dienst
// beim Festschreiben (`buchen/uebergang.ts`) und beim Storno (`buchen/storno.ts`);
// hier stehen sie als Vorprüfung neben ihnen, damit die Konsole sie nicht
// nachbaut. Quellstand: `postingBlocker` und `correctionPrefill` der
// Profi-Oberfläche (Konsole feat/fibu-modul @ 76ca3380).
// =============================================================================

import type { z } from 'zod';
import type { StapelDetailAntwortSchema } from '../bereiche/buchen';
import type { UngueltigFelder, UngueltigGrund } from '../fehler';

type StapelDetail = z.output<typeof StapelDetailAntwortSchema>;
type Buchung = StapelDetail['entries'][number];

export type FestschreibSperre =
  | 'FESTGESCHRIEBEN'
  | 'RECHT_FEHLT'
  | 'LEER'
  | 'OFFENE_TRANSAKTIONEN'
  | 'VIER_AUGEN'
  | 'NUR_LEITUNG';

export const FESTSCHREIB_SPERRE: Readonly<Record<FestschreibSperre, string>> = {
  FESTGESCHRIEBEN: 'Der Stapel ist festgeschrieben.',
  RECHT_FEHLT: 'Festschreiben verlangt das Recht „Festschreiben“.',
  LEER: 'Ein leerer Stapel kann nicht festgeschrieben werden.',
  OFFENE_TRANSAKTIONEN: 'Alle Transaktionen müssen gebucht sein.',
  VIER_AUGEN:
    'Vier-Augen-Prinzip: Festschreiben muss eine andere Person als die erfassende bzw. einreichende.',
  NUR_LEITUNG: 'Nur die Leitung schreibt einen Entwurf ohne Prüfung direkt fest.',
};

/**
 * Warum der Stapel für diese Person gerade nicht festgeschrieben werden kann;
 * `null`, wenn die Vorprüfung nichts findet. `rechte` und `leitung` wie in der
 * Akteursbestätigung (`rechte`, `ltg`).
 */
export function festschreibSperre(
  detail: {
    readonly batch: Pick<StapelDetail['batch'], 'status' | 'entryCount' | 'openWorkItems'>;
    readonly fourEyes: Pick<StapelDetail['fourEyes'], 'allowed'>;
  },
  person: { readonly rechte: readonly string[]; readonly leitung: boolean },
): FestschreibSperre | null {
  const { batch, fourEyes } = detail;
  if (batch.status === 'POSTED') return 'FESTGESCHRIEBEN';
  if (!person.rechte.includes('festschreiben')) return 'RECHT_FEHLT';
  if (batch.entryCount === 0) return 'LEER';
  if (batch.openWorkItems > 0) return 'OFFENE_TRANSAKTIONEN';
  if (!fourEyes.allowed) return 'VIER_AUGEN';
  if (batch.status === 'DRAFT' && !person.leitung) return 'NUR_LEITUNG';
  return null;
}

/** Vorbelegung einer Neubuchung nach Storno. */
export interface Neubuchung {
  readonly reference: string;
  readonly postingDate: string;
  readonly documentDate: string;
  /** Leistungsdatum des Originals; steuerwirksame Buchungen brauchen es (FIBU-TAX-FACT-001). */
  readonly serviceDate: string | null;
  readonly description: string;
  /** Zahlungstag übernehmen, wenn das Storno EÜR-wirksam zum Zahlungstag war. */
  readonly paymentDate: string | null;
}

/**
 * Neubuchung aus einem Storno: die Belegnummer ohne das Kennzeichen, das der Dienst
 * beim Storno setzt (`ST-<Belegnummer>`), und der Text des Originals. Aus dem Text
 * des Stornos (`Storno: <Text> – <Grund>`) lässt er sich nicht herauslösen: Text
 * und Grund können selbst „ – “ enthalten, und lange Texte sind gekürzt (NP-30).
 */
export function neubuchungNachStorno(
  storno: Pick<
    Buchung,
    | 'reference'
    | 'description'
    | 'reversalOfDescription'
    | 'postingDate'
    | 'documentDate'
    | 'serviceDate'
    | 'euerRecognitionRule'
    | 'paymentDate'
  >,
): Neubuchung {
  const beleg = storno.reference.replace(/^ST-/, '');
  const text = storno.reversalOfDescription ?? storno.description;
  return {
    reference: `${beleg}-N`.slice(0, 100),
    postingDate: storno.postingDate,
    documentDate: storno.documentDate,
    serviceDate: storno.serviceDate,
    description: `Neubuchung: ${text}`.slice(0, 500),
    paymentDate:
      storno.euerRecognitionRule === 'REGULAR_CASH_DATE' && storno.paymentDate
        ? storno.paymentDate
        : null,
  };
}

/**
 * Buchungen, an denen das Einreichen oder Festschreiben scheitert, mit ihren
 * Prüfcodes (`buchungen.<Buchungs-ID>` in `felder`, FP-V2-N01), in der
 * Reihenfolge des Stapels. Damit zeigt die Oberfläche Belegnummer und Datum,
 * statt nur zu melden, dass der Stapel nicht geht.
 */
export function betroffeneBuchungen<T extends { readonly id: string }>(
  felder: UngueltigFelder,
  buchungen: readonly T[],
): { readonly buchung: T; readonly gruende: readonly UngueltigGrund[] }[] {
  return buchungen.flatMap((buchung) => {
    const gruende = felder[`buchungen.${buchung.id}`];
    return gruende === undefined ? [] : [{ buchung, gruende }];
  });
}
