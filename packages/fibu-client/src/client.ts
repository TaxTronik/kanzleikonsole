// =============================================================================
// FibuClient — signierter Transport zu fibu (F5, ADR 0001 §3 des fibu-Repos).
//
// Ablauf eines Aufrufs, Prüfungen und Grenzen stehen im gemeinsamen Client
// (@taxtronik/http-utils/dienst-client); hier steht nur, was fibu von anderen
// Diensten unterscheidet: Vertrag, Prüferkonten und Datei-Antworten (datei.ts).
// Body-Art und Größen, Zeitlimit und Antwortgröße nennt das Register.
//
// Den Systemakteur bestätigt nur ein Client mit `NUR_SYSTEMAKTEUR` (Worker:
// Belege, Abholung), nie einer für Personen.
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
  pruefeBindung,
  signiereAkteur,
  type AkteurArt,
  type AkteurClaims,
  type Endpunkt,
  type HealthAntwortSchema,
} from '@taxtronik/fibu-contract';
import vertragsstand from '@taxtronik/fibu-contract/vertragsstand';
import type { z } from 'zod';
import { verarbeiteDateiAntwort, type FibuDatei } from './datei';
import { FIBU_FEHLER } from './fehler';

/** Angaben zum Akteur; iss/aud/iat/exp/jti/req ergänzt der Client. */
export type FibuAkteurAngaben = Omit<AkteurClaims, 'iss' | 'aud' | 'iat' | 'exp' | 'jti' | 'req'>;

export type FibuClientOptionen = DienstClientOptionen<AkteurArt>;
export type FibuEingabe<E extends Endpunkt = Endpunkt> = DienstEingabe<E, FibuAkteurAngaben>;
export type FibuErgebnis<T> = DienstErgebnis<T>;

/** Kanzleipersonen, Mandantenkontakte und Prüferkonten, kein Systemakteur. */
export const PERSONEN_AKTEURE: readonly AkteurArt[] = Object.freeze([
  'KANZLEI',
  'MANDANT',
  'PRUEFER',
]);

export const FIBU_PROFIL: DienstProfil<Endpunkt, FibuAkteurAngaben> = {
  client: 'FibuClient',
  fehler: FIBU_FEHLER,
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
  // Wie im Dienst (`pruefeBindung` des Vertrags): `cli.id` gleich `:mandantId`, `pfg` gleich
  // `:freigabeId`. Ohne passende Bindung antwortete er 404.
  abweichendeBindung(endpunkt, akteur, params) {
    if (pruefeBindung(endpunkt, akteur, params) === 'ok') return null;
    return endpunkt.mandantenbezogen && akteur.cli?.id !== params['mandantId'] ? 'cli' : 'pfg';
  },
  fehlerSchema: FehlerSchema,
  fehlerStatus: FEHLER_STATUS,
  jsonStrikt: parseJsonStrikt,
  maxBodyBytes: MAX_BODY_BYTES,
  vertragsstand,
};

export class FibuClient extends DienstClient<
  Endpunkt,
  FibuAkteurAngaben,
  z.output<typeof HealthAntwortSchema>
> {
  constructor(opts: FibuClientOptionen) {
    super(FIBU_PROFIL, opts);
  }

  /**
   * Holt eine Datei über einen Endpunkt mit `antwortArt: 'datei'` (z. B.
   * `ENDPUNKTE.abholungDateiLesen`): Metadaten aus `x-fibu-datei`, Bytes mit
   * geprüfter Länge und SHA-256. Standardgrenze 64 MiB.
   */
  async holeDatei<E extends Endpunkt>(
    endpunkt: E,
    eingabe: FibuEingabe<NoInfer<E>>,
  ): Promise<FibuErgebnis<FibuDatei>> {
    return this.rufeMit(endpunkt, eingabe, 'datei', verarbeiteDateiAntwort);
  }
}
