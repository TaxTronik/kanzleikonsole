// =============================================================================
// Muss diese Rechnung eine E-Rechnung sein?
//
// Fachregel TX1-ERE-001 (docs/fachregeln.md), Quellen: § 14 Abs. 1 und 2 UStG,
// § 27 Abs. 38 UStG, § 33 und § 34a UStDV. Status: Entwurf, fachlich nicht
// freigegeben.
//
// taxone stellt jede Rechnung als ZUGFeRD-Datei aus (lesbares PDF mit
// eingebetteter XML). Damit ist das Format in jedem Fall richtig; diese
// Funktion entscheidet nichts, sie erklärt nur, ob die strukturierte Form im
// Einzelfall Pflicht ist.
// =============================================================================

import type { IsoDate } from '../dates';
import type { Cents } from '../money';
import type { CustomerKind, DocumentLine } from '../types';

export interface ObligationInput {
  customerKind: CustomerKind;
  customerCountryIso: string;
  /** Tag, an dem der Umsatz ausgeführt wurde (Leistungsdatum bzw. Ende des Zeitraums). */
  serviceDate: IsoDate;
  grossCents: Cents;
  lines: ReadonlyArray<Pick<DocumentLine, 'vat'>>;
  smallBusiness: boolean;
  priorYearRevenueOver800k: boolean;
}

export interface Obligation {
  /** Pflicht nach § 14 UStG; Vorgaben einer Behörde stehen nur in `reason`. */
  required: boolean;
  ruleId: string;
  /** Ein Satz für die Oberfläche. */
  reason: string;
}

const SMALL_AMOUNT_LIMIT_CENTS = 25_000;

export function eInvoiceObligation(input: ObligationInput): Obligation {
  const no = (ruleId: string, reason: string): Obligation => ({ required: false, ruleId, reason });

  if (input.customerKind === 'private') {
    return no('TX1-ERE-001-B2C', 'Privatkunde: Eine E-Rechnung ist nicht vorgeschrieben.');
  }
  if (input.customerCountryIso !== 'DE') {
    return no(
      'TX1-ERE-001-AUSLAND',
      'Kunde im Ausland: Die deutsche E-Rechnungspflicht gilt hier nicht.',
    );
  }
  // Behörden: Was sie verlangen, steht in ihrem Auftrag oder Bescheid. Die
  // Ausnahmen und Übergangsregeln unten werden hier nicht als Auskunft gegeben;
  // welche Vorgaben gelten, ist offen (TX1-ERE-001).
  if (input.customerKind === 'public') {
    return no(
      'TX1-ERE-001-BEHOERDE',
      'Behörde: Hier können eigene Vorgaben gelten. Sie stehen im Auftrag oder Bescheid.',
    );
  }
  if (input.smallBusiness) {
    return no(
      'TX1-ERE-001-KU',
      'Kleinunternehmer müssen keine E-Rechnung ausstellen (§ 34a UStDV).',
    );
  }
  if (Math.abs(input.grossCents) <= SMALL_AMOUNT_LIMIT_CENTS) {
    return no(
      'TX1-ERE-001-KLEINBETRAG',
      'Kleinbetrag bis 250 €: Eine E-Rechnung ist nicht vorgeschrieben (§ 33 UStDV).',
    );
  }
  const allExempt8to29 =
    input.lines.length > 0 &&
    input.lines.every(
      (line) =>
        line.vat.kind === 'exempt' &&
        line.vat.ustg4No !== undefined &&
        line.vat.ustg4No >= 8 &&
        line.vat.ustg4No <= 29,
    );
  if (allExempt8to29) {
    return no(
      'TX1-ERE-001-STEUERFREI',
      'Steuerfreie Leistung nach § 4 Nr. 8 bis 29 UStG: Eine E-Rechnung ist nicht vorgeschrieben.',
    );
  }
  if (input.serviceDate <= '2026-12-31') {
    return no(
      'TX1-ERE-001-UEBERGANG-2026',
      'Leistung bis Ende 2026: Die Übergangsregel erlaubt noch andere Rechnungsformen.',
    );
  }
  if (input.serviceDate <= '2027-12-31' && !input.priorYearRevenueOver800k) {
    return no(
      'TX1-ERE-001-UEBERGANG-2027',
      'Leistung in 2027 und Vorjahresumsatz bis 800.000 €: Die E-Rechnung ist noch nicht Pflicht.',
    );
  }
  return {
    required: true,
    ruleId: 'TX1-ERE-001-PFLICHT',
    reason: 'Firmenkunde im Inland: Hier ist die E-Rechnung Pflicht.',
  };
}
