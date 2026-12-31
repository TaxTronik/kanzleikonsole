// =============================================================================
// Seitenzahl einer PDF-Ausweisquelle (P-13)
//
// Die Prüfung eines Ausweisausschnitts braucht bei PDFs die Seitenzahl. Gezählt wird
//   • beim Upload einer GwG-PDF (gespeichert an der Dokumentversion) und
//   • für Altbestand ohne gespeicherten Wert vor der gesperrten Transaktion,
// beides im Lesedienst, wie im Nachtrag des Workers (Job pdf-page-count-backfill).
// =============================================================================

import { LesedienstFehler, zaehlePdfSeiten } from '@taxtronik/lesedienst';
import { log } from '@/server/logger';

const PDF_MAGIC = Buffer.from('%PDF-', 'latin1');

/**
 * Seitenzahl für eine neue Dokumentversion: nur bei GwG-Belegen, die als PDF
 * gemeldet oder erkannt sind; sonst `null` ohne Lesen. Ein Fehlschlag
 * verhindert den Upload nicht (`null`): Die Ausschnittsprüfung zählt dann wie
 * beim Altbestand vor ihrer Transaktion und lehnt eine unlesbare PDF ab.
 */
export async function identityPdfPageCountForUpload(input: {
  classification: string;
  mimeType: string;
  bytes: Buffer;
}): Promise<number | null> {
  if (input.classification !== 'GWG_EVIDENCE') return null;
  const looksLikePdf =
    input.mimeType === 'application/pdf' ||
    input.bytes.subarray(0, PDF_MAGIC.length).equals(PDF_MAGIC);
  if (!looksLikePdf) return null;
  try {
    return await zaehlePdfSeiten(input.bytes);
  } catch (error) {
    if (!(error instanceof LesedienstFehler)) throw error;
    if (!error.urteil) {
      log.error(
        { component: 'gwg-identity-pdf', grund: error.grund },
        'PDF-Seiten beim Upload nicht gezählt, der Nachtrag holt es nach',
      );
    }
    return null;
  }
}
