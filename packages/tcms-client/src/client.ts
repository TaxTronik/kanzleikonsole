// =============================================================================
// TcmsClient — signierter Transport zum Tax-CMS (ADR 0001 §3/§7 des TCMS-Repos).
//
// Ablauf eines Aufrufs, Prüfungen und Grenzen stehen im gemeinsamen Client
// (@taxtronik/http-utils/dienst-client); hier steht nur, was das Tax-CMS von
// anderen Diensten unterscheidet. Endpunkte, Pfade und Schemas kommen aus dem
// Register des Vertrags (`ENDPUNKTE`).
//
// Den Systemakteur bestätigt nur ein Client mit `NUR_SYSTEMAKTEUR`; das baut
// allein der Zustell-Worker (apps/worker/src/tcms/dienst.ts). Der Client der
// Web-App kann ihn damit auch nicht aus Versehen signieren (ADR 0001 §3.4).
// =============================================================================

import {
  DienstClient,
  type DienstClientOptionen,
  type DienstEingabe,
  type DienstErgebnis,
  type DienstProfil,
} from '@taxtronik/http-utils/dienst-client';
import {
  AKTEUR_ARTEN,
  AKTEUR_AUDIENCE,
  AKTEUR_HEADER,
  AKTEUR_ISSUER,
  AkteurClaimsSchema,
  AkteurHeaderSchema,
  AnfrageBindungSchema,
  ENDPUNKT_LISTE,
  ENDPUNKTE,
  FEHLER_STATUS,
  FehlerSchema,
  MAX_BODY_BYTES,
  bodySha256,
  fehlerSchemaFuer,
  parseJsonStrikt,
  signiereAkteur,
  type AkteurArt,
  type AkteurClaims,
  type Endpunkt,
  type HealthAntwortSchema,
} from '@taxtronik/tcms-contract';
import vertragsstand from '@taxtronik/tcms-contract/vertragsstand';
import type { z } from 'zod';
import { TCMS_FEHLER } from './fehler';

/** Angaben zur handelnden Person; iss/aud/iat/exp/jti/req ergänzt der Client. */
export type TcmsAkteurAngaben = Omit<AkteurClaims, 'iss' | 'aud' | 'iat' | 'exp' | 'jti' | 'req'>;

export type TcmsClientOptionen = DienstClientOptionen<AkteurArt>;
export type TcmsErgebnis<T> = DienstErgebnis<T>;

/** Kanzleipersonen und Mandantenkontakte, kein Systemakteur. */
export const PERSONEN_AKTEURE: readonly AkteurArt[] = Object.freeze(['KANZLEI', 'MANDANT']);

export type TcmsEingabe<E extends Endpunkt = Endpunkt> = DienstEingabe<E, TcmsAkteurAngaben>;

export const TCMS_PROFIL: DienstProfil<Endpunkt, TcmsAkteurAngaben> = {
  client: 'TcmsClient',
  fehler: TCMS_FEHLER,
  issuer: AKTEUR_ISSUER,
  audience: AKTEUR_AUDIENCE,
  akteurHeader: AKTEUR_HEADER,
  akteurArten: AKTEUR_ARTEN,
  kidSchema: AkteurHeaderSchema.shape.kid,
  claimsSchema: AkteurClaimsSchema,
  signiere: (claims, schluessel) => signiereAkteur(claims as AkteurClaims, schluessel),
  bodySha256,
  maxZiel: AnfrageBindungSchema.shape.p.maxLength ?? 2048,
  register: ENDPUNKT_LISTE,
  health: ENDPUNKTE.health,
  fehlerSchemaFuer,
  // ADR 0001 §3.3: ohne passendes `cli` antwortete der Dienst 404.
  abweichendeBindung: (endpunkt, akteur, params) =>
    endpunkt.mandantenbezogen && akteur.cli?.id !== params['mandantId'] ? 'cli' : null,
  fehlerSchema: FehlerSchema,
  fehlerStatus: FEHLER_STATUS,
  jsonStrikt: parseJsonStrikt,
  maxBodyBytes: MAX_BODY_BYTES,
  vertragsstand,
};

export class TcmsClient extends DienstClient<
  Endpunkt,
  TcmsAkteurAngaben,
  z.output<typeof HealthAntwortSchema>
> {
  constructor(opts: TcmsClientOptionen, profil = TCMS_PROFIL) {
    super(profil, opts);
  }
}
