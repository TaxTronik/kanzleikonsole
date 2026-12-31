// Fachkatalog: DOC-UPLOAD-JOURNAL-001, DOC-VERSION-IMMUTABILITY-001
//
// Auslieferbar ist eine Dokumentversion erst mit abgeschlossener, sauberer Virenprüfung.
// Ohne Abhängigkeiten, damit Web und Worker dieselbe Regel verwenden.

type Pruefstand = { scanStatus: string; scanCompletedAt: Date | null };

export function isDocumentVersionReady(version: Pruefstand | null | undefined): boolean {
  return version?.scanStatus === 'CLEAN' && version.scanCompletedAt != null;
}

/**
 * Für Leser, die den Grund nennen oder später erneut versuchen: Entweder läuft die Prüfung
 * noch (PENDING oder CLEAN ohne Abschluss), oder die Version wurde nicht freigegeben
 * (infiziert, Scannerfehler, jeder andere Status).
 */
export type DocumentVersionReadiness = 'ready' | 'scan_pending' | 'scan_rejected';

export function documentVersionReadiness(version: Pruefstand): DocumentVersionReadiness {
  if (isDocumentVersionReady(version)) return 'ready';
  if (version.scanStatus === 'PENDING' || version.scanStatus === 'CLEAN') return 'scan_pending';
  return 'scan_rejected';
}

/** Prisma-Auswahl der Fassungen eines Dokuments für den Prüfstand: Die neueste zählt. */
export const NEUESTE_FASSUNG = {
  orderBy: { versionNo: 'desc' },
  take: 1,
  select: { scanStatus: true, scanCompletedAt: true },
} as const;
