// Fachkatalog: FIBU-NACHWEIS-001
//
// Klassifikationen, die nie an fibu gebunden werden und in die ein gebundenes
// Dokument nie wechselt. Dieselbe Liste prüfen in der Datenbank
// app.guard_fibu_document_reference (Binden) und
// document_fibu_reference_scope_guard (Umklassifizieren); den Gleichstand für
// jede Klassifikation belegt __tests__/fibu-document-reference.test.ts
// (FP-A9-15).
//
// Ohne Laufzeitabhängigkeiten, damit Web und Worker dieselbe Liste verwenden
// (Import über @taxtronik/db/fibu-bindung).

import type { DocumentClassification } from '@prisma/client';

export const FIBU_BINDUNG_AUSGESCHLOSSEN = [
  'GWG_EVIDENCE',
  'PERSONNEL',
  'STAFF_PRIVATE',
] as const satisfies readonly DocumentClassification[];

/** Klassifikation, mit der ein Dokument nie an fibu gebunden ist. */
export function istFibuAusgeschlossen(klassifikation: string): boolean {
  return (FIBU_BINDUNG_AUSGESCHLOSSEN as readonly string[]).includes(klassifikation);
}
