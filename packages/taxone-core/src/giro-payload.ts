// Der Inhalt des GiroCodes, ohne die QR-Bibliothek: Die PDF zeichnet ihn
// (pdf/girocode.ts), und die E-Mail zur Rechnung fragt, ob es ihn gibt
// (monthly-service.ts). Fachregel TX1-MON-003 (docs/fachregeln.md).

import { isValidIban, normalizeIban } from './iban';
import type { Cents } from './money';

export interface GiroCodeInput {
  /** Kontoinhaber, höchstens 70 Zeichen. */
  name: string;
  iban: string;
  bic?: string | undefined;
  amountCents: Cents;
  /** Verwendungszweck, höchstens 140 Zeichen. */
  reference: string;
}

/**
 * Der Inhalt des Codes. `null`, wenn sich daraus keine Überweisung bilden
 * lässt: ohne gültige IBAN, ohne Namen oder ohne positiven Betrag. Stimmt die
 * Prüfziffer der IBAN nicht, entsteht kein Code: Die Banking-App lehnte ihn ab.
 */
export function giroCodePayload(input: GiroCodeInput): string | null {
  const iban = normalizeIban(input.iban);
  const name = input.name.replace(/\s+/g, ' ').trim().slice(0, 70);
  if (!isValidIban(iban) || !name) return null;
  if (
    !Number.isSafeInteger(input.amountCents) ||
    input.amountCents <= 0 ||
    input.amountCents > 99_999_999_999
  ) {
    return null;
  }
  const amount = `EUR${Math.floor(input.amountCents / 100)}.${String(input.amountCents % 100).padStart(2, '0')}`;
  const bic = (input.bic ?? '').replace(/\s/g, '').toUpperCase();
  return [
    'BCD', // Kennung
    '002', // Fassung: Die BIC darf fehlen.
    '1', // Zeichensatz UTF-8
    'SCT', // SEPA-Überweisung
    /^[A-Z0-9]{8}([A-Z0-9]{3})?$/.test(bic) ? bic : '',
    name,
    iban,
    amount,
    '', // Zweck-Kennzeichen
    '', // strukturierte Referenz
    input.reference.replace(/\s+/g, ' ').trim().slice(0, 140),
  ].join('\n');
}

/** Der Inhalt des Codes auf einer Rechnung: immer ihr voller Betrag. `null`, wenn sie keinen trägt. */
export const invoiceGiroCode = ({
  seller,
  number,
  grossCents,
}: {
  seller: { name: string; ownerName?: string; iban?: string; bic?: string };
  number: string;
  grossCents: Cents;
}): string | null =>
  seller.iban
    ? giroCodePayload({
        name: seller.ownerName || seller.name,
        iban: seller.iban,
        bic: seller.bic,
        amountCents: grossCents,
        reference: number,
      })
    : null;
