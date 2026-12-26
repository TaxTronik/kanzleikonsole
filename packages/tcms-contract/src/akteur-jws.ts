// =============================================================================
// Akteursbestätigung als kompakte JWS mit Ed25519, unabhängig vom Dienst
// (ADR 0001, Abschnitt 3.2).
//
// Dieses Modul kennt weder die Claims noch `typ`, Issuer oder Audience eines
// Dienstes. Es signiert und prüft über ein Profil (`akteurProfil`): `typ` im
// Header, strenges Claims-Schema und Grenzen. Das Tax-CMS bindet sein Profil in
// `signatur.ts`; andere Dienste (fibu) übernehmen diese Datei als vendorte
// Kopie und binden ihr eigenes. Deshalb importiert sie nur `node:crypto`, zod
// und `./json`, nie `./akteur` oder ein anderes Modul dieses Pakets.
//
// Ausschließlich `node:crypto`, kein allgemeiner JWT-Parser. Prüfreihenfolge
// (ADR §3.2): Größe → Struktur → kid → Signatur → Claims strikt → Zeitfenster
// → req. Die jti-Einmaligkeit prüft der Dienst erst nach erfolgreicher Prüfung
// (braucht Speicher). Der Payload wird erst nach der Signaturprüfung als JSON
// gelesen: Vor der Signatur verarbeitet der Dienst nur den kurzen Header.
//
// `PruefGrund` ist ausschließlich für das Server-Log bestimmt. Der Aufrufer
// erhält bei jedem Grund dieselbe Antwort (401 NICHT_AUTHENTIFIZIERT).
// =============================================================================

import {
  createHash,
  createPrivateKey,
  createPublicKey,
  KeyObject,
  sign,
  verify,
} from 'node:crypto';
import { z } from 'zod';
import { parseJsonObjektStrikt } from './json';

/** base64url ohne Padding, Länge in Zeichen. */
export function base64urlSchema(min: number, max: number) {
  return z
    .string()
    .min(min)
    .max(max)
    .regex(/^[A-Za-z0-9_-]+$/);
}

/** Schlüsselkennung im Header und in der Schlüsselliste. */
export const KidSchema = z
  .string()
  .min(1)
  .max(64)
  .regex(/^[A-Za-z0-9._-]+$/);

/** Header der Bestätigung: nur `alg`, der `typ` des Profils und `kid`. */
export function akteurHeaderSchema<T extends string>(typ: T) {
  return z
    .object({
      alg: z.literal('EdDSA'),
      typ: z.literal(typ),
      kid: KidSchema,
    })
    .strict();
}

export const AnfrageBindungSchema = z
  .object({
    /** HTTP-Methode in Großbuchstaben. */
    m: z.enum(['GET', 'POST', 'PUT', 'PATCH', 'DELETE']),
    /** Pfad inklusive Query, wie der Dienst ihn empfängt (z. B. `/v1/mandanten/…?stand=2026-10-16`). */
    p: z.string().min(1).max(2048).startsWith('/'),
    /** base64url(SHA-256(Body)); bei leerem Body der Hash des leeren Strings. */
    b: base64urlSchema(43, 43),
  })
  .strict();

export type AnfrageBindung = z.infer<typeof AnfrageBindungSchema>;

/** Was jedes Claims-Schema eines Profils mindestens liefern muss. */
export interface AkteurClaimsBasis {
  iat: number;
  exp: number;
  req: AnfrageBindung;
}

/** Angaben eines Dienstes für `akteurProfil`. */
export interface AkteurProfilAngaben<C extends AkteurClaimsBasis> {
  /** `typ` im Header, z. B. `tcms-akteur+jwt`. */
  typ: string;
  /** Strenges Claims-Schema des Dienstes (unbekannte Felder abgewiesen). */
  claimsSchema: z.ZodType<C>;
  /** Höchste Größe des kompakten Tokens in Bytes. */
  maxBytes: number;
  /** Erlaubte Abweichung von `iat` in die Zukunft, in Sekunden. */
  maxVorlaufS: number;
}

/** Geprüftes, eingefrorenes Profil; nur über `akteurProfil` erzeugen. */
export interface AkteurProfil<C extends AkteurClaimsBasis>
  extends Readonly<AkteurProfilAngaben<C>> {
  readonly headerSchema: ReturnType<typeof akteurHeaderSchema<string>>;
}

const TYP_MUSTER = /^[a-z][a-z0-9-]{0,40}\+jwt$/;

/**
 * Prüft und friert das Profil eines Dienstes ein. Wirft bei einem `typ`, der
 * nicht die Form `<name>+jwt` hat, und bei Grenzen außerhalb sinnvoller
 * Bereiche (`maxBytes` 256 bis 65 536, `maxVorlaufS` 0 bis 300): Ein
 * fehlerhaftes Profil fällt beim Laden auf, nicht erst bei einer Anfrage.
 */
export function akteurProfil<C extends AkteurClaimsBasis>(
  angaben: AkteurProfilAngaben<C>,
): AkteurProfil<C> {
  if (typeof angaben.typ !== 'string' || !TYP_MUSTER.test(angaben.typ)) {
    throw new Error('Akteursprofil: typ hat nicht die Form <name>+jwt');
  }
  if (!Number.isInteger(angaben.maxBytes) || angaben.maxBytes < 256 || angaben.maxBytes > 65536) {
    throw new Error('Akteursprofil: maxBytes außerhalb 256 bis 65536');
  }
  if (
    !Number.isInteger(angaben.maxVorlaufS) ||
    angaben.maxVorlaufS < 0 ||
    angaben.maxVorlaufS > 300
  ) {
    throw new Error('Akteursprofil: maxVorlaufS außerhalb 0 bis 300');
  }
  if (typeof angaben.claimsSchema?.safeParse !== 'function') {
    throw new Error('Akteursprofil: claimsSchema ist kein zod-Schema');
  }
  return Object.freeze({
    typ: angaben.typ,
    claimsSchema: angaben.claimsSchema,
    maxBytes: angaben.maxBytes,
    maxVorlaufS: angaben.maxVorlaufS,
    headerSchema: akteurHeaderSchema(angaben.typ),
  });
}

/** Feste Gründe einer abgewiesenen Akteursbestätigung (nur für das Server-Log). */
export const PRUEF_GRUENDE = [
  /** fehlt, leer oder größer als `maxBytes` des Profils */
  'GROESSE',
  /** nicht drei Teile, base64url ungültig oder nicht kanonisch, Header kein JSON-Objekt, doppelte Schlüssel oder `__proto__`, Signatur nicht 64 Bytes */
  'STRUKTUR',
  /** Header verletzt das Schema (alg, typ, kid, Zusatzfelder) */
  'HEADER',
  'KID_UNBEKANNT',
  /** hinterlegter Schlüssel ist kein öffentlicher Ed25519-Schlüssel */
  'SCHLUESSEL_TYP',
  'SIGNATUR',
  /** Payload kein gültiges UTF-8-JSON-Objekt, doppelte Schlüssel oder `__proto__` */
  'PAYLOAD',
  /** Claims verletzen das strikte Schema */
  'CLAIMS',
  /** übergebene Uhrzeit ungültig */
  'UHR',
  'ABGELAUFEN',
  'IAT_ZUKUNFT',
  'REQ_METHODE',
  'REQ_PFAD',
  'REQ_BODY',
] as const;

export type PruefGrund = (typeof PRUEF_GRUENDE)[number];

export type ProfilPruefErgebnis<C> = { ok: true; claims: C } | { ok: false; grund: PruefGrund };

/** Die tatsächlich empfangene Anfrage, gegen die `req` geprüft wird. */
export interface AnfrageMerkmale {
  /** HTTP-Methode wie empfangen (ohne Umwandlung). */
  methode: string;
  /** Roher Pfad inklusive Query wie empfangen (ohne Normalisierung). */
  pfad: string;
  /** `bodySha256` des rohen Bodys. */
  bodySha256: string;
}

export interface PruefOptionen {
  schluessel: ReadonlyMap<string, KeyObject>;
  jetzt: Date;
  anfrage: AnfrageMerkmale;
}

const BASE64URL = /^[A-Za-z0-9_-]+$/;
const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;
const ED25519_SIGNATUR_BYTES = 64;

/** base64url(SHA-256(bytes)), 43 Zeichen ohne Padding. */
export function bodySha256(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('base64url');
}

/**
 * Signiert Claims als kompakte JWS nach dem Profil. Wirft bei ungültigen
 * Claims, ungültigem kid, einem Schlüssel, der kein privater Ed25519-Schlüssel
 * ist, oder einem Ergebnis über `maxBytes` – die kanzleikonsole soll nie ein
 * Token erzeugen, das der Dienst abweisen müsste.
 */
export function signiereMitProfil<C extends AkteurClaimsBasis>(
  profil: AkteurProfil<C>,
  claims: C,
  schluessel: { kid: string; privateKey: KeyObject },
): string {
  if (!istEd25519(schluessel.privateKey, 'private')) {
    throw new Error('Akteursbestätigung: Schlüssel ist kein privater Ed25519-Schlüssel');
  }
  const header = profil.headerSchema.parse({ alg: 'EdDSA', typ: profil.typ, kid: schluessel.kid });
  const daten = profil.claimsSchema.parse(claims);
  const h = Buffer.from(JSON.stringify(header), 'utf8').toString('base64url');
  const p = Buffer.from(JSON.stringify(daten), 'utf8').toString('base64url');
  const s = sign(null, Buffer.from(`${h}.${p}`, 'ascii'), schluessel.privateKey).toString(
    'base64url',
  );
  const token = `${h}.${p}.${s}`;
  if (token.length > profil.maxBytes) {
    throw new Error(`Akteursbestätigung: größer als ${groesse(profil.maxBytes)}`);
  }
  return token;
}

/** Prüft eine Akteursbestätigung nach dem Profil gegen Schlüssel, Uhr und Anfrage (ADR §3.2). */
export function pruefeMitProfil<C extends AkteurClaimsBasis>(
  profil: AkteurProfil<C>,
  token: string,
  opts: PruefOptionen,
): ProfilPruefErgebnis<C> {
  // 1. Größe – vor jeder weiteren Verarbeitung. Gültige Tokens sind reines
  //    ASCII, daher genügt die Zeichenzahl als obere Schranke der Bytes.
  if (typeof token !== 'string' || token.length === 0 || token.length > profil.maxBytes) {
    return abgewiesen('GROESSE');
  }

  // 2. Struktur: drei kanonische base64url-Teile, Header als JSON-Objekt.
  const teile = token.split('.');
  if (teile.length !== 3) return abgewiesen('STRUKTUR');
  const [hText, pText, sText] = teile as [string, string, string];
  const hBytes = base64urlStrikt(hText);
  const pBytes = base64urlStrikt(pText);
  const sBytes = base64urlStrikt(sText);
  if (!hBytes || !pBytes || !sBytes || sBytes.length !== ED25519_SIGNATUR_BYTES) {
    return abgewiesen('STRUKTUR');
  }
  const headerRoh = parseJsonObjektStrikt(hBytes);
  if (!headerRoh) return abgewiesen('STRUKTUR');
  const header = profil.headerSchema.safeParse(headerRoh);
  if (!header.success) return abgewiesen('HEADER');

  // 3. kid bekannt; Schlüsseltyp erneut prüfen (fail closed, auch wenn die
  //    Map nicht aus `parseSchluesselListe` stammt).
  const schluessel = opts.schluessel.get(header.data.kid);
  if (!schluessel) return abgewiesen('KID_UNBEKANNT');
  if (!istEd25519(schluessel, 'public')) return abgewiesen('SCHLUESSEL_TYP');

  // 4. Signatur über die empfangenen Zeichen `header.payload`.
  let signaturGueltig = false;
  try {
    signaturGueltig = verify(null, Buffer.from(`${hText}.${pText}`, 'ascii'), schluessel, sBytes);
  } catch {
    signaturGueltig = false;
  }
  if (!signaturGueltig) return abgewiesen('SIGNATUR');

  // 5. Claims strikt (zod, unbekannte Felder abgewiesen).
  const payloadRoh = parseJsonObjektStrikt(pBytes);
  if (!payloadRoh) return abgewiesen('PAYLOAD');
  const geparst = profil.claimsSchema.safeParse(payloadRoh);
  if (!geparst.success) return abgewiesen('CLAIMS');
  const claims = geparst.data;

  // 6. Zeitfenster. Eine ungültige Uhr ließe jeden Vergleich mit NaN
  //    durchfallen, daher ausdrücklich abweisen.
  const jetztMs = opts.jetzt instanceof Date ? opts.jetzt.getTime() : Number.NaN;
  if (!Number.isFinite(jetztMs)) return abgewiesen('UHR');
  if (claims.exp * 1000 <= jetztMs) return abgewiesen('ABGELAUFEN');
  if (claims.iat * 1000 > jetztMs + profil.maxVorlaufS * 1000) return abgewiesen('IAT_ZUKUNFT');

  // 7. Bindung an genau diese Anfrage, byte-genau ohne Normalisierung.
  if (claims.req.m !== opts.anfrage.methode) return abgewiesen('REQ_METHODE');
  if (claims.req.p !== opts.anfrage.pfad) return abgewiesen('REQ_PFAD');
  if (claims.req.b !== opts.anfrage.bodySha256) return abgewiesen('REQ_BODY');

  return { ok: true, claims };
}

/**
 * Liest die Liste öffentlicher Schlüssel (im Tax-CMS `TCMS_ACTOR_PUBLIC_KEYS`):
 * `kid=<base64 SPKI-DER>`, kommagetrennt. Wirft bei leerer Liste, leeren
 * Einträgen, ungültigem kid, doppeltem kid oder Schlüssel, nicht kanonischem
 * base64 und jedem Schlüssel außer Ed25519. Fehlermeldungen nennen nur die
 * Position, nie kid oder Schlüsselmaterial: Steht versehentlich
 * Schlüsselmaterial an der Stelle des kid, darf es nicht im Start-Log landen.
 */
export function parseSchluesselListe(env: string): Map<string, KeyObject> {
  if (typeof env !== 'string' || env.trim() === '') {
    throw new Error('Schlüsselliste: leer');
  }
  const ergebnis = new Map<string, KeyObject>();
  const material = new Set<string>();
  env.split(',').forEach((roh, index) => {
    const nr = index + 1;
    const eintrag = roh.trim();
    if (eintrag === '') throw new Error(`Schlüsselliste: Eintrag ${nr} ist leer`);
    const trenner = eintrag.indexOf('=');
    if (trenner <= 0) throw new Error(`Schlüsselliste: Eintrag ${nr} hat nicht die Form kid=…`);
    const kid = eintrag.slice(0, trenner);
    if (!KidSchema.safeParse(kid).success) {
      throw new Error(`Schlüsselliste: Eintrag ${nr} hat einen ungültigen kid`);
    }
    if (ergebnis.has(kid)) throw new Error(`Schlüsselliste: Eintrag ${nr} hat einen doppelten kid`);
    const der = base64Strikt(eintrag.slice(trenner + 1));
    if (!der) throw new Error(`Schlüsselliste: Eintrag ${nr} ist kein kanonisches base64`);
    let schluessel: KeyObject;
    try {
      schluessel = createPublicKey({ key: der, format: 'der', type: 'spki' });
    } catch {
      throw new Error(`Schlüsselliste: Eintrag ${nr} ist kein öffentlicher Schlüssel (SPKI-DER)`);
    }
    if (!istEd25519(schluessel, 'public')) {
      throw new Error(`Schlüsselliste: Eintrag ${nr} ist kein Ed25519-Schlüssel`);
    }
    // Rundreise: genau die kanonische SPKI-Kodierung, keine angehängten Bytes.
    if (!schluessel.export({ format: 'der', type: 'spki' }).equals(der)) {
      throw new Error(`Schlüsselliste: Eintrag ${nr} ist keine kanonische SPKI-Kodierung`);
    }
    const fingerabdruck = der.toString('base64');
    if (material.has(fingerabdruck)) {
      throw new Error(
        `Schlüsselliste: Schlüssel von Eintrag ${nr} ist bereits unter anderem kid gelistet`,
      );
    }
    material.add(fingerabdruck);
    ergebnis.set(kid, schluessel);
  });
  return ergebnis;
}

/**
 * Liest den privaten Schlüssel der kanzleikonsole (PKCS8-DER, base64; im
 * Tax-CMS ausgegeben von `pnpm akteur:schluessel`). Wirft ohne
 * Schlüsselmaterial in der Meldung, wenn es kein privater Ed25519-Schlüssel ist.
 */
export function parsePrivatenSchluessel(base64Pkcs8: string): KeyObject {
  const der = typeof base64Pkcs8 === 'string' ? base64Strikt(base64Pkcs8.trim()) : null;
  if (!der) throw new Error('Privater Schlüssel: kein kanonisches base64');
  let schluessel: KeyObject;
  try {
    schluessel = createPrivateKey({ key: der, format: 'der', type: 'pkcs8' });
  } catch {
    throw new Error('Privater Schlüssel: kein PKCS8-DER');
  }
  if (!istEd25519(schluessel, 'private')) {
    throw new Error('Privater Schlüssel: kein Ed25519-Schlüssel');
  }
  return schluessel;
}

// -----------------------------------------------------------------------------
// Hilfsfunktionen
// -----------------------------------------------------------------------------

function abgewiesen(grund: PruefGrund): { ok: false; grund: PruefGrund } {
  return { ok: false, grund };
}

/** `4096` → `4 KiB`, sonst Bytes. */
function groesse(bytes: number): string {
  return bytes % 1024 === 0 ? `${bytes / 1024} KiB` : `${bytes} Bytes`;
}

function istEd25519(schluessel: unknown, typ: 'public' | 'private'): schluessel is KeyObject {
  return (
    schluessel instanceof KeyObject &&
    schluessel.type === typ &&
    schluessel.asymmetricKeyType === 'ed25519'
  );
}

/**
 * base64url ohne Padding und ohne fremde Zeichen. `Buffer.from` ist tolerant
 * (ignoriert Fremdzeichen, akzeptiert gesetzte Restbits); deshalb muss die
 * Rundreise byte-gleich sein. Sonst gäbe es mehrere Schreibweisen derselben
 * Signatur.
 */
function base64urlStrikt(text: string): Buffer | null {
  if (text.length === 0 || text.length % 4 === 1 || !BASE64URL.test(text)) return null;
  const bytes = Buffer.from(text, 'base64url');
  return bytes.toString('base64url') === text ? bytes : null;
}

/** Standard-base64 mit Padding, kanonisch (Rundreise byte-gleich). */
function base64Strikt(text: string): Buffer | null {
  if (text.length === 0 || text.length % 4 !== 0 || !BASE64.test(text)) return null;
  const bytes = Buffer.from(text, 'base64');
  return bytes.toString('base64') === text ? bytes : null;
}
