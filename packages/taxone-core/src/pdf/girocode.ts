// =============================================================================
// GiroCode: der QR-Code auf der Rechnung, den Banking-Apps als Überweisung
// einlesen (EPC-QR-Code für SEPA-Überweisungen). Empfänger, IBAN, Betrag und
// die Rechnungsnummer als Verwendungszweck stehen dann schon in der App.
//
// Die Rechnungsnummer im Verwendungszweck ist zugleich das, woran der
// Abgleich mit dem Kontoauszug eine Zahlung eindeutig erkennt (../bank.ts).
//
// Fachregel TX1-MON-003 (docs/fachregeln.md).
// =============================================================================

import QRCode from 'qrcode';
import { isValidIban, normalizeIban } from '../iban';
import type { Cents } from '../money';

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

export interface QrMatrix {
  size: number;
  dark(row: number, column: number): boolean;
}

/** Das Muster des Codes. `null`, wenn der Inhalt nicht hineinpasst. */
export function qrMatrix(payload: string): QrMatrix | null {
  try {
    const { modules } = QRCode.create(payload, { errorCorrectionLevel: 'M' });
    return { size: modules.size, dark: (row, column) => modules.get(row, column) === 1 };
  } catch {
    return null;
  }
}
