// =============================================================================
// Signieren und Prüfen der fibu-Akteursbestätigung (ADR 0001 §3.2)
// Fachkatalog: FIBU-POST-STEPUP-001, FIBU-PORTAL-001, FIBU-AUDITOR-ACCESS-001
// (ungeprüfte Entwürfe)
//
// Gemeinsamer Code für beide Seiten: Die Konsole signiert mit
// `signiereAkteur`, fibu prüft mit `pruefeAkteur`. Beide binden nur das Profil
// von fibu (`AKTEUR_PROFIL` in akteur.ts) an das dienstunabhängige Modul des
// Tax-CMS (vendort, `basis/akteur-jws.ts`). Dort stehen Prüfreihenfolge
// (Größe → Struktur → kid → Signatur → Claims strikt → Zeitfenster → req →
// Aufrufer und Akteursart des Schlüssels), Prüfgründe, Schlüssellisten und
// alle Hilfen; dieses Modul gibt sie unverändert weiter. Die jti-Einmaligkeit
// und die einmalige Annahme von `stp.gid` prüft der Dienst nach erfolgreicher
// Prüfung (F3b).
// =============================================================================

import type { KeyObject } from 'node:crypto';
import { AKTEUR_PROFIL, type AkteurClaims } from './akteur';
import {
  pruefeMitProfil,
  signiereMitProfil,
  type ProfilPruefErgebnis,
  type PruefOptionen,
} from './basis/akteur-jws';

export * from './basis/akteur-jws';

export type PruefErgebnis = ProfilPruefErgebnis<AkteurClaims>;

/**
 * Signiert Claims als kompakte JWS. Wirft bei ungültigen Claims, ungültigem
 * kid, einem Schlüssel, der kein privater Ed25519-Schlüssel ist, oder einem
 * Ergebnis über 4 KiB – die Konsole soll nie ein Token erzeugen, das fibu
 * abweisen müsste.
 */
export function signiereAkteur(
  claims: AkteurClaims,
  schluessel: { kid: string; privateKey: KeyObject },
): string {
  return signiereMitProfil(AKTEUR_PROFIL, claims, schluessel);
}

/**
 * Prüft eine Akteursbestätigung gegen Schlüssel, Aufrufer, Uhr und Anfrage.
 * Jeder Grund einer Abweisung ist nur für das Server-Log bestimmt; der Aufrufer
 * erhält bei jedem `PruefGrund` dieselbe Antwort (401 NICHT_AUTHENTIFIZIERT). Ist
 * die Signatur gültig, der Schlüssel aber nicht für diesen Aufrufer oder diese
 * Akteursart zugelassen (`ZugangGrund`), ist es 403 ZUGANG_NICHT_ZUGELASSEN.
 */
export function pruefeAkteur(token: string, opts: PruefOptionen): PruefErgebnis {
  return pruefeMitProfil(AKTEUR_PROFIL, token, opts);
}
