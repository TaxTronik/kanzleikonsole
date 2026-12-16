// PDF-Ausgabe (nur serverseitig). Die Host-Anwendung lädt die Schriftdateien
// und übergibt sie; der Kern selbst greift nicht auf das Dateisystem zu.

import type { DocumentRenderer } from '../service';
import { readEmbeddedXml } from './embedded';
import { renderDocumentPdf, type PdfFonts } from './render';
import { renderServiceRecordPdf } from './record';
import { renderTravelStatementPdf } from './travel';

export { renderDocumentPdf, type PdfFonts, type RenderDesign } from './render';
export { renderTravelStatementPdf } from './travel';
export { srgbIccProfile } from './icc';
// ZUGFeRD-Einbettung und PDF/A-3-Kennzeichnung auch für PDFs, die eine
// Host-Anwendung selbst zeichnet (Rechnungen der Konsole, TX1-ERE-003).
export { attachInvoiceXml, finalizePdfA, type PdfMeta } from './facturx';
export { readEmbeddedXml, type EmbeddedFile } from './embedded';
export { foreignPdfWithinLimits, InflateBudget, MAX_INFLATE_BYTES } from './guard';
export {
  FOREIGN_PDF_RESOURCE_LIMITS,
  FOREIGN_PDF_START_TIMEOUT_MS,
  FOREIGN_PDF_TIMEOUT_MS,
  foreignPdfPagesWithin,
  isolateForeignPdf,
  serveForeignPdfJob,
  type ForeignPdfJob,
  type ForeignPdfReader,
} from './foreign';

export function createPdfRenderer(
  loadFonts: () => Promise<PdfFonts> | PdfFonts,
  now: () => Date = () => new Date(),
  /** `producer`: Name des Programms in den Angaben der Datei; ohne Angabe der Standardname. */
  options: { producer?: string } = {},
): DocumentRenderer {
  const { producer } = options;
  let fonts: Promise<PdfFonts> | null = null;
  return {
    async render(data, xml, design) {
      fonts ??= Promise.resolve(loadFonts());
      return renderDocumentPdf(data, xml, await fonts, now(), design ?? null, producer);
    },
    async renderServiceRecord(record) {
      fonts ??= Promise.resolve(loadFonts());
      return renderServiceRecordPdf(record, await fonts, now(), producer);
    },
    async renderTravelStatement(statement) {
      fonts ??= Promise.resolve(loadFonts());
      return renderTravelStatementPdf(statement, await fonts, now(), producer);
    },
    readEmbeddedXml,
  };
}
