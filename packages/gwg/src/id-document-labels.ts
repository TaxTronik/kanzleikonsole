import type { GwgIdDocumentType } from '@prisma/client';

/**
 * Bezeichnungen der Nachweisarten in Kanzleioberfläche, Benachrichtigungen und
 * Anforderungen. Nur Typimport, damit Client-Komponenten sie laden können.
 */
export const GWG_ID_DOCUMENT_TYPE_LABELS: Readonly<Record<GwgIdDocumentType, string>> = {
  PERSONALAUSWEIS: 'Personalausweis',
  REISEPASS: 'Reisepass',
  HANDELSREGISTERAUSZUG: 'Handelsregisterauszug',
  GESELLSCHAFTSVERTRAG: 'Gesellschaftsvertrag',
  VOLLMACHT: 'Vollmacht',
  TRANSPARENZREGISTER_AUSZUG: 'Transparenzregister-Auszug',
  SONSTIGES: 'Sonstiges',
};
