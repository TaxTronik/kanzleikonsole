// =============================================================================
// Zeitgrenzen der Datenbanksicherung.
//
// Eigenes Modul ohne Importe: Web-Seiten und Routen brauchen nur die Werte. Der
// pg_dump-Runner (pg-tools.ts) zöge Dateizugriffe und Unterprozesse in den
// Request-Pfad und beim Web-Build den ganzen Quellbaum ins Standalone-Paket.
// =============================================================================

/** Ab diesem Alter gilt ein RUNNING-BackupRecord als verwaist (SIGKILL/OOM/Stromausfall). */
export const BACKUP_STALE_RUNNING_MS = 6 * 60 * 60 * 1000;

/**
 * Höchstalter der letzten erfolgreichen Sicherung bei täglichem Lauf; gilt für
 * den Alarm des Workers und die Warnung in der Verfahrensdokumentation.
 */
export const BACKUP_MAX_AGE_MS = 26 * 60 * 60 * 1000;
