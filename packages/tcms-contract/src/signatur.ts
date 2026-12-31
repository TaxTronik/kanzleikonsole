// =============================================================================
// Signieren und Prüfen der Akteursbestätigung des Tax-CMS (ADR 0001, Abschnitt 3.2).
//
// Gemeinsamer Code für beide Seiten: Die kanzleikonsole signiert mit
// `signiereAkteur`, der Dienst prüft mit `pruefeAkteur`. Beide binden nur das
// Profil des Tax-CMS (`TCMS_AKTEUR_PROFIL`: `typ`, Claims-Schema, Akteursarten
// und Grenzen aus `akteur.ts`) an das dienstunabhängige Modul `akteur-jws.ts`. Dort stehen
// Prüfreihenfolge, Prüfgründe, Schlüssellisten und alle Hilfen; dieses Modul
// gibt sie unverändert weiter.
// =============================================================================

import type { KeyObject } from 'node:crypto';
import {
  AKTEUR_ARTEN,
  AKTEUR_MAX_BYTES,
  AKTEUR_MAX_VORLAUF_S,
  AKTEUR_TYP,
  ARTEN_NUR_ALLEIN,
  AkteurClaimsSchema,
  type AkteurClaims,
} from './akteur';
import {
  akteurProfil,
  pruefeMitProfil,
  signiereMitProfil,
  type ProfilPruefErgebnis,
  type PruefOptionen,
} from './akteur-jws';

export * from './akteur-jws';

/** Profil der Akteursbestätigung des Tax-CMS. */
export const TCMS_AKTEUR_PROFIL = akteurProfil<AkteurClaims>({
  typ: AKTEUR_TYP,
  claimsSchema: AkteurClaimsSchema,
  arten: AKTEUR_ARTEN,
  artenNurAllein: ARTEN_NUR_ALLEIN,
  maxBytes: AKTEUR_MAX_BYTES,
  maxVorlaufS: AKTEUR_MAX_VORLAUF_S,
});

export type PruefErgebnis = ProfilPruefErgebnis<AkteurClaims>;

/**
 * Signiert Claims als kompakte JWS. Wirft bei ungültigen Claims, ungültigem
 * kid, einem Schlüssel, der kein privater Ed25519-Schlüssel ist, oder einem
 * Ergebnis über 4 KiB – die kanzleikonsole soll nie ein Token erzeugen, das
 * der Dienst abweisen müsste.
 */
export function signiereAkteur(
  claims: AkteurClaims,
  schluessel: { kid: string; privateKey: KeyObject },
): string {
  return signiereMitProfil(TCMS_AKTEUR_PROFIL, claims, schluessel);
}

/** Prüft eine Akteursbestätigung gegen Schlüssel, Uhr und Anfrage (ADR §3.2). */
export function pruefeAkteur(token: string, opts: PruefOptionen): PruefErgebnis {
  return pruefeMitProfil(TCMS_AKTEUR_PROFIL, token, opts);
}
