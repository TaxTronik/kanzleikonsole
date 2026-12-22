// =============================================================================
// GET /staff/pruefer/[grantId]/exporte/[exportId]: Exportarchiv für Prüfer (F6)
// Fachkatalog: FIBU-AKTEUR-001 (Konsole); im Dienst FIBU-AUDITOR-ACCESS-001,
// FIBU-EXPORT-GOBD-001
//
// Nur lesend (GET). Prüfkette und Auslieferung: ../../../_lib/datei.ts.
// =============================================================================

import type { NextRequest } from 'next/server';
import { prueferDateiAntwort } from '../../../_lib/datei';

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ grantId: string; exportId: string }> },
) {
  const { grantId, exportId } = await params;
  return prueferDateiAntwort(request, { grantId, id: exportId, quelle: 'exporte' });
}
