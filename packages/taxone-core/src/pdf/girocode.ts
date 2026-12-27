// =============================================================================
// GiroCode: der QR-Code auf der Rechnung, den Banking-Apps als Überweisung
// einlesen (EPC-QR-Code für SEPA-Überweisungen). Empfänger, IBAN, Betrag und
// die Rechnungsnummer als Verwendungszweck stehen dann schon in der App. Den
// Inhalt bildet ../giro-payload.ts, hier entsteht das Muster.
//
// Die Rechnungsnummer im Verwendungszweck ist zugleich das, woran der
// Abgleich mit dem Kontoauszug eine Zahlung eindeutig erkennt (../bank.ts).
//
// Fachregel TX1-MON-003 (docs/fachregeln.md).
// =============================================================================

import QRCode from 'qrcode';

export { giroCodePayload, invoiceGiroCode, type GiroCodeInput } from '../giro-payload';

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
