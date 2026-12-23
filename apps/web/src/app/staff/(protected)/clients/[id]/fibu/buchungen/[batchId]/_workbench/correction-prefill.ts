// =============================================================================
// Neubuchung nach Storno: Vorgaben aus dem Storno
// Fachkatalog: FIBU-POST-IMMUTABLE-001, FIBU-TAX-KEY-001 (ungeprüfte Entwürfe)
//
// Kopf: Belegnummer und Text ohne die Kennzeichen, die fibu beim Storno setzt, dazu
// das Leistungsdatum des Originals (`neubuchungNachStorno`; Quellstand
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
  type Buchungskopf,
  type Buchungszeile,
} from '@taxtronik/fibu-contract/anzeige';
import type { Buchungskatalog } from './typen';

export interface ManualPrefill {
  readonly header: Partial<Buchungskopf>;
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
  storno: BuchungSicht,
  zeile: BuchungSicht['lines'][number],
  catalog: Buchungskatalog,
): Partial<Buchungszeile> {
  const code = zeile.taxCode;
  if (code === null) return {};
  if (catalog.taxKeys.some((schluessel) => schluessel.code === code)) return { taxCode: code };
  const satz = storno.components.find(
    (komponente) => komponente.accountCode === zeile.accountCode && komponente.taxRuleCode === code,
  )?.taxRate;
  return { taxRuleCode: code, ...(satz ? { taxRate: prozentAusSatz(satz) } : {}) };
}

export function correctionPrefill(storno: BuchungSicht, catalog: Buchungskatalog): ManualPrefill {
  const neu = neubuchungNachStorno(storno);
  return {
    header: {
      reference: neu.reference,
      postingDate: neu.postingDate,
      documentDate: neu.documentDate,
      ...(neu.serviceDate ? { serviceDate: neu.serviceDate } : {}),
      description: neu.description,
      ...(neu.paymentDate ? { euerRule: 'PAYMENT' as const, paymentDate: neu.paymentDate } : {}),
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
      ...steuerangabe(storno, zeile, catalog),
      ...(zeile.shareholderId ? { shareholderId: zeile.shareholderId } : {}),
      ...(zeile.assetId ? { assetId: zeile.assetId } : {}),
    })),
  };
}
