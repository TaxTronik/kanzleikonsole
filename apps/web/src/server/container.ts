// =============================================================================
// Eintragen in die Prüfkette, für Kanzlei und Portal derselbe Dienst.
//
// Ohne Zeitstempeldienst: Anker und Siegel setzt der Worker, die Nachrechnung
// der Prüfseite hat ihren eigenen Dienst (audit-access/chain-service.ts).
// =============================================================================

import { AuditRecorder } from '@taxtronik/evidence/recorder';

export const evidenceService = new AuditRecorder();
