// =============================================================================
// Update-Manifest im Web-Prozess.
//
// Nur der Worker-Job `update-check` ruft den Update-Server auf und prüft das
// Manifest (P-21; Signatur, striktes Schema, Größen-/Zeitgrenzen in
// @taxtronik/config/update-manifest). Die Admin-Übersicht liest das gespeicherte
// Ergebnis.
// =============================================================================

export {
  evaluateStoredUpdateCheck,
  UPDATE_CHECK_RESULT_SETTING_KEY,
  type CheckResult,
  type StoredUpdateStatus,
  type UpdateManifest,
  type VersionEntry,
} from '@taxtronik/config/update-manifest';
