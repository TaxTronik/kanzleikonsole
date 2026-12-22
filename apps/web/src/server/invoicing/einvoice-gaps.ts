import type { InvoiceFormat } from '@taxtronik/db';

/**
 * INV-ARCHIVE-EINVOICE-001: Angaben, ohne die Prüfprogramme die E-Rechnung
 * abweisen (KoSIT: PEPPOL-EN16931-R010 für BT-49, BR-CO-26 für BT-31). Die
 * Oberfläche nennt sie vor dem Versand; den Versand sperren sie nicht.
 */
export function eInvoiceGaps(
  invoice: { format: InvoiceFormat; client: { invoiceEmail: string | null } },
  seller: { vatId: string | null },
): string[] {
  if (invoice.format === 'PDF') return [];
  const gaps: string[] = [];
  // Die elektronische Adresse des Empfängers verlangt nur die XRechnung.
  if (invoice.format === 'XRECHNUNG' && !invoice.client.invoiceEmail) {
    gaps.push('Rechnungs-E-Mail des Mandanten (Mandantenakte → Stammdaten)');
  }
  if (!seller.vatId) gaps.push('USt-IdNr. der Kanzlei (Einstellungen → Kanzlei-Stammdaten)');
  return gaps;
}
