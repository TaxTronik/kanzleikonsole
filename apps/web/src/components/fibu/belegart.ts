/** Belegart in Kanzleisprache; der Dienst nennt den Dokumenttyp nur als Code. */
const BELEGARTEN: Readonly<Record<string, string>> = {
  PDF_OR_ZUGFERD: 'PDF',
  E_INVOICE_XML: 'E-Rechnung (XML)',
  IMAGE_OR_OTHER: 'Bild oder andere Datei',
  BANK_STATEMENT: 'Kontoauszug',
  TAXONE_INBOUND: 'Eingangsrechnung',
  TAXONE_ISSUED: 'Ausgangsrechnung',
};

/** Gleich auf der Belegseite der Kanzlei und in der Prüferansicht. */
export function belegartText(documentType: string): string {
  return BELEGARTEN[documentType] ?? 'Sonstiger Beleg';
}
