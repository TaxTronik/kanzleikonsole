// =============================================================================
// GET /staff/pruefer/[grantId]/exporte/[dokumentId]: Exportarchiv für Prüfer (F6)
// Fachkatalog: FIBU-AKTEUR-001 (Konsole); im Dienst FIBU-AUDITOR-ACCESS-001,
// FIBU-EXPORT-GOBD-001
//
// Nur lesend (GET). Prüfkette und Auslieferung: ../../../_lib/datei.ts.
// =============================================================================

import type { NextRequest } from 'next/server';
import { prueferDateiAntwort } from '../../../_lib/datei';

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ grantId: string; dokumentId: string }> },
) {
  const { grantId, dokumentId } = await params;
  return prueferDateiAntwort(request, { grantId, dokumentId, quelle: 'exporte' });
}
