// =============================================================================
// Neubuchung nach Storno: Vorgaben aus dem Storno
// Fachkatalog: FIBU-POST-IMMUTABLE-001, FIBU-TAX-KEY-001 (ungeprüfte Entwürfe)
//
// Kopf: Belegnummer ohne das Kennzeichen des Stornos, dazu Text (`reversalOfDescription`)
// und Leistungsdatum des Originals (`neubuchungNachStorno`; Quellstand
// `correctionPrefill`). Die Zeilen bleiben leer, das Original steht zum Vergleich
// daneben und lässt sich samt Steuer übernehmen: Wer die Zeilen neu tippt, vergisst
// sonst leicht den Steuerschlüssel, und der Betrag fehlte in der Voranmeldung (A1).
// =============================================================================

import {
  centAus,
  leereZeile,
  neubuchungNachStorno,
  prozentAusSatz,
  type BuchungSicht,
  type Buchungszeile,
} from '@taxtronik/fibu-contract/anzeige';
import type { Erfassungskopf } from './euer-wirkung';
import type { Buchungskatalog } from './typen';

export interface ManualPrefill {
  readonly header: Partial<Erfassungskopf>;
  /** Storno, dessen Original neu gebucht wird. */
  readonly correctionOf?: BuchungSicht;
  /** Belegnummer des Originals (das Storno trägt `ST-<Belegnummer>`). */
  readonly originalReference?: string;
  /** Zeilen des Originals (aus dem Storno mit getauschten Seiten). */
  readonly originalLines?: readonly Buchungszeile[];
  /** Rechnungsangaben des Originals; sie gehören zur Steuer der Zeilen. */
  readonly originalInvoiceFields?: Readonly<Record<string, string>>;
}

const eingabe = (betrag: string) => (centAus(betrag) === 0 ? '' : betrag.replace('.', ','));

/**
 * `taxCode` einer gespeicherten Zeile ist der Steuerschlüssel oder, ohne Schlüssel,
 * der Code der Regel. Der Satz des Bestimmungslands steht nur an der Komponente.
 */
function steuerangabe(
  zeile: BuchungSicht['lines'][number],
  satz: string | undefined,
  catalog: Buchungskatalog,
): Partial<Buchungszeile> {
  const code = zeile.taxCode;
  if (code === null) return {};
  const angabe = satz ? { taxRate: prozentAusSatz(satz) } : {};
  return catalog.taxKeys.some((schluessel) => schluessel.code === code)
    ? { taxCode: code, ...angabe }
    : { taxRuleCode: code, ...angabe };
}

/**
 * Satz des Bestimmungslands je Zeilen-ID. Ein Konto kann mehrere Sätze tragen (zwei
 * Länder in einer Buchung), und den Bezug von Komponente zu Zeile nennt fibu nicht:
 * Es zählen Konto, Steuer, Seite und Nettobetrag, bei Gleichstand die Reihenfolge, und
 * jede Komponente nur einmal. Passt keine, bleibt der Satz offen; fibu verlangt ihn
 * dann, statt dass ein falscher gebucht wird.
 */
function saetzeDerZeilen(storno: BuchungSicht): ReadonlyMap<string, string> {
  const offen = [...storno.components];
  const saetze = new Map<string, string>();
  for (const zeile of storno.lines) {
    const soll = centAus(zeile.debit) !== 0;
    const betrag = centAus(soll ? zeile.debit : zeile.credit);
    const stelle = offen.findIndex(
      (komponente) =>
        komponente.accountCode === zeile.accountCode &&
        (komponente.taxKeyCode ?? komponente.taxRuleCode) === zeile.taxCode &&
        komponente.side === (soll ? 'DEBIT' : 'CREDIT') &&
        centAus(komponente.netAmount) === betrag,
    );
    if (stelle === -1) continue;
    const [komponente] = offen.splice(stelle, 1);
    if (komponente?.taxRate) saetze.set(zeile.id, komponente.taxRate);
  }
  return saetze;
}

/** Art, Tag und Nachweis eines unbar angesetzten Originals nennt fibu nicht; sie bleiben leer. */
function euerWirkung(storno: BuchungSicht, paymentDate: string | null | undefined) {
  if (storno.euerRecognitionRule === 'NON_CASH_RECOGNIZED') {
    return { euerRule: 'NON_CASH_RECOGNIZED' as const };
  }
  return paymentDate ? { euerRule: 'PAYMENT' as const, paymentDate } : {};
}

export function correctionPrefill(storno: BuchungSicht, catalog: Buchungskatalog): ManualPrefill {
  const neu = neubuchungNachStorno(storno);
  const saetze = saetzeDerZeilen(storno);
  return {
    header: {
      reference: neu.reference,
      postingDate: neu.postingDate,
      documentDate: neu.documentDate,
      ...(neu.serviceDate ? { serviceDate: neu.serviceDate } : {}),
      description: neu.description,
      ...euerWirkung(storno, neu.paymentDate),
    },
    correctionOf: storno,
    originalReference: storno.reference.replace(/^ST-/, ''),
    originalInvoiceFields: Object.assign(
      {},
      ...storno.components.map((komponente) => komponente.invoiceFields),
    ) as Record<string, string>,
    originalLines: storno.lines.map((zeile) => ({
      ...leereZeile(),
      accountCode: zeile.accountCode,
      debit: eingabe(zeile.credit),
      credit: eingabe(zeile.debit),
      ...steuerangabe(zeile, saetze.get(zeile.id), catalog),
      ...(zeile.shareholderId ? { shareholderId: zeile.shareholderId } : {}),
      ...(zeile.assetId ? { assetId: zeile.assetId } : {}),
    })),
  };
}
