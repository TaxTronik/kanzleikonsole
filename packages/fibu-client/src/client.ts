// =============================================================================
// FibuClient — signierter Transport zu fibu (F5, ADR 0001 §3 des fibu-Repos;
// Muster @taxtronik/tcms-client).
//
// Reiner Transport: keine Geschäftslogik, kein DB-Zugriff, keine Logs. Wer
// handelt, welche Rechte, welcher Mandantenbezug und welche erneute Anmeldung
// bestätigt werden, entscheidet der Aufrufer (Web-App bzw. Worker) aus der
// serverseitig geprüften Sitzung. Adressiert wird nur über das Endpunktregister
// des Vertrags (`ENDPUNKTE` in @taxtronik/fibu-contract); ein Objekt, das nicht
// im Register steht, wird nicht gesendet. Je Aufruf:
//   1. Lokale Vorprüfungen, die der Dienst ohnehin erzwingt (Verteidigung in
//      der Tiefe, kein Ersatz): Akteursart laut Register, Pfadparameter mit
//      `paramsSchema`, Bindung `cli`/`pfg` an den Pfad (`pruefeBindung`),
//      Query- und Body-Schema, Body-Art und -Größe.
//   2. Target (Pfad + Query) genau einmal bauen (ziel.ts), Body genau einmal
//      serialisieren bzw. kopieren; über genau diese Bytes `bodySha256`.
//   3. Akteursbestätigung mit `signiereAkteur` (frisches jti, iat jetzt,
//      Lebensdauer ≤ 60 s, req = Methode, Target, Body-Hash) im Header
//      `x-fibu-akteur`, Dienst-Token als `Authorization: Bearer`.
//   4. fetch mit `redirect: 'error'`, Zeitlimit (Aufruf vor Registereintrag vor
//      Vorgabe des Clients, FP-A4-02; es gilt für alle Versuche zusammen);
//      geprüft wird, dass `pathname + search` der gesendeten URL dem signierten
//      Target entspricht.
//   5. Antwort mit Größenlimit (Aufruf vor Registereintrag vor Standard) gegen den
//      Vertrag (antwort.ts).
// Wiederholt wird nur GET bei Transportfehler oder 503, mit neuer Bestätigung
// je Versuch (der Dienst nimmt jedes jti nur einmal an); POST/PUT/PATCH/DELETE
// nie. Ein Schutzschalter (schutzschalter.ts) pausiert Aufrufe eines Mandanten,
// auf die der Dienst nicht antwortet, und bei einem Ausfall alle.
//
// Der private Schlüssel liegt nur als KeyObject vor und wird nie serialisiert,
// geloggt oder in Fehler übernommen; ebenso das Token.
//
// Akteursarten: Ein Client bestätigt nur die Arten, mit denen er gebaut wurde –
// Standard sind Personen (`KANZLEI`, `MANDANT`, `PRUEFER`). Den Systemakteur
// bestätigt nur ein Client mit ausdrücklich `['SYSTEM']`, und der dann keine
// Person (wie beim Tax-CMS, ADR 0001 §3.4).
// =============================================================================

import { randomBytes, KeyObject } from 'node:crypto';
import { withRetry, type RetryOptions } from '@taxtronik/http-utils/resilience';
import {
  AKTEUR_ARTEN,
  AKTEUR_AUDIENCE,
  AKTEUR_HEADER,
  AKTEUR_ISSUER,
  AkteurClaimsSchema,
  AkteurHeaderSchema,
  ENDPUNKT_LISTE,
  ENDPUNKTE,
  HealthAntwortSchema,
  bodySha256,
  fehlerSchemaFuer,
  parseJsonStrikt,
  pruefeBindung,
  signiereAkteur,
  type AkteurArt,
  type AkteurClaims,
  type Endpunkt,
  type EndpunktMethode,
} from '@taxtronik/fibu-contract';
import { z } from 'zod';
import {
  verarbeiteAntwort,
  verarbeiteDateiAntwort,
  type FibuDatei,
  type FibuErgebnis,
} from './antwort';
import { FibuFehler, FibuNichtVerfuegbar, FibuProtokollFehler, FibuUngueltig } from './fehler';
import { Schutzschalter } from './schutzschalter';
import { baueZiel, type FibuQuery } from './ziel';

/** Verbindungsangaben; den Schlüssel liest der Aufrufer mit `parsePrivatenSchluessel`. */
export interface FibuVerbindung {
  /** Basis-URL nur aus Schema, Host und Port (z. B. `http://fibu-api:3300`). */
  url: string;
  serviceToken: string;
  actorKeyId: string;
  actorPrivateKey: KeyObject;
}

/** Angaben zum Akteur; iss/aud/iat/exp/jti/req ergänzt der Client. */
export type FibuAkteurAngaben = Omit<AkteurClaims, 'iss' | 'aud' | 'iat' | 'exp' | 'jti' | 'req'>;

/** Eingaben eines Aufrufs; Typen folgen aus den Schemas des Eintrags, soweit das Register sie trägt. */
export interface FibuEingabe<E extends Endpunkt = Endpunkt> {
  params: z.input<E['paramsSchema']>;
  query?: FibuQuery;
  /** JSON-Body (`bodyArt: 'json'`). */
  body?: unknown;
  /** Rohe Bytes (`bodyArt: 'datei'`), gesendet als `application/octet-stream`. */
  datei?: Uint8Array;
  akteur: FibuAkteurAngaben;
  /** Vor dem Zeitlimit des Endpunkts im Register und der Vorgabe des Clients; für alle Versuche. */
  zeitlimitMs?: number;
  /** Vor der Antwortgröße des Endpunkts im Register und dem Standard der Antwortart. */
  maxAntwortBytes?: number;
}

export type FetchImpl = (url: string, init: RequestInit) => Promise<Response>;

export type FibuHealth = z.output<typeof HealthAntwortSchema>;

export interface FibuClientOptionen {
  config: FibuVerbindung;
  /** Test-/DI-Override; Standard: globales fetch. */
  fetchImpl?: FetchImpl;
  /** Zeitquelle für iat/exp (Tests). */
  uhr?: () => Date;
  schutzschalter?: Schutzschalter;
  /** Wiederholung nur für GET bei Transportfehler/503. */
  wiederholung?: RetryOptions;
  /** Zeitlimit eines Aufrufs für Endpunkte ohne eigenes im Register (Standard 10 s). */
  zeitlimitMs?: number;
  /** Lebensdauer einer Bestätigung in Sekunden (1–60; der Vertrag erlaubt bis 120). */
  lebensdauerS?: number;
  /**
   * Akteursarten, die dieser Client bestätigt. Standard: `PERSONEN_AKTEURE`.
   * `['SYSTEM']` steht nur allein – ein Client bestätigt entweder Personen oder
   * den Systemakteur, nie beides.
   */
  akteurArten?: readonly AkteurArt[];
}

/** Standard: Kanzleipersonen, Mandantenkontakte und Prüferkonten, kein Systemakteur. */
export const PERSONEN_AKTEURE: readonly AkteurArt[] = Object.freeze([
  'KANZLEI',
  'MANDANT',
  'PRUEFER',
]);
/** Nur der Systemakteur (Worker der kanzleikonsole: Belege, Abholung). */
export const NUR_SYSTEMAKTEUR: readonly AkteurArt[] = Object.freeze(['SYSTEM']);

/** Standard für JSON; größere Antworten erlaubt nur das Register (`antwortMaxBytes`). */
export const STANDARD_MAX_ANTWORT_BYTES = 8 * 1024 * 1024;
/** Obergrenze je Antwort; zugleich Standard für Datei-Antworten. */
export const OBERGRENZE_ANTWORT_BYTES = 64 * 1024 * 1024;
export const STANDARD_ZEITLIMIT_MS = 10_000;
const HEALTH_ZEITLIMIT_MS = 3_000;
const MAX_ZEITLIMIT_MS = 120_000;
const STANDARD_LEBENSDAUER_S = 30;
const MAX_LEBENSDAUER_S = 60;
const STANDARD_WIEDERHOLUNG: RetryOptions = { retries: 2, baseDelayMs: 200 };
/** Bleibt weniger, lohnt keine Wiederholung: Die Pause davor dauert schon bis 400 ms. */
const MINDESTREST_MS = 500;
const SYSTEM_CODE = /^[A-Z][A-Z0-9_]{1,39}$/;
const LEER = new Uint8Array(0);

function ganzzahlIn(wert: number, min: number, max: number): boolean {
  return Number.isSafeInteger(wert) && wert >= min && wert <= max;
}

function lokal(feld: string, grund: string): FibuUngueltig {
  return new FibuUngueltig({ [feld]: [grund] }, { lokal: true });
}

/** Akteursarten eines Clients prüfen (fail closed beim Bau, wie `pruefeAkteure` im Vertrag). */
function akteurArtenAus(wert: readonly AkteurArt[] | undefined): readonly AkteurArt[] {
  const arten: readonly unknown[] = wert ?? PERSONEN_AKTEURE;
  if (!Array.isArray(arten) || arten.length === 0) {
    throw new Error('FibuClient: mindestens eine Akteursart');
  }
  for (const art of arten) {
    if (!(AKTEUR_ARTEN as readonly unknown[]).includes(art)) {
      throw new Error('FibuClient: unbekannte Akteursart');
    }
  }
  if (new Set(arten).size !== arten.length) throw new Error('FibuClient: Akteursart doppelt');
  if (arten.includes('SYSTEM') && arten.length !== 1) {
    throw new Error('FibuClient: SYSTEM nur allein');
  }
  return Object.freeze([...(arten as AkteurArt[])]);
}

/** Basis-URL prüfen: http(s), nur Schema, Host und Port. */
function originAus(url: string): string {
  let basis: URL;
  try {
    basis = new URL(url);
  } catch {
    throw new Error('FibuClient: url ist keine URL');
  }
  if (basis.protocol !== 'http:' && basis.protocol !== 'https:') {
    throw new Error('FibuClient: url muss http(s) verwenden');
  }
  if (basis.origin !== url.replace(/\/$/, '')) {
    throw new Error('FibuClient: url darf nur Schema, Host und Port enthalten');
  }
  return basis.origin;
}

function pruefeZugang(config: FibuVerbindung): void {
  if (typeof config.serviceToken !== 'string' || config.serviceToken.length === 0) {
    throw new Error('FibuClient: Dienst-Token fehlt');
  }
  if (!AkteurHeaderSchema.shape.kid.safeParse(config.actorKeyId).success) {
    throw new Error('FibuClient: kid ungültig');
  }
  const schluessel = config.actorPrivateKey;
  if (
    !(schluessel instanceof KeyObject) ||
    schluessel.type !== 'private' ||
    schluessel.asymmetricKeyType !== 'ed25519'
  ) {
    throw new Error('FibuClient: Schlüssel ist kein privater Ed25519-Schlüssel');
  }
}

/** Felder einer zod-Prüfung der eigenen Eingabe (Meldungen von zod, keine Werte). */
function felderAus(praefix: string, error: z.ZodError): Record<string, string[]> {
  const felder: Record<string, string[]> = {};
  for (const issue of error.issues.slice(0, 20)) {
    const pfad = [praefix, ...issue.path.map(String)].join('.');
    (felder[pfad] ??= []).push(issue.message.slice(0, 300));
  }
  return felder;
}

function systemCode(error: unknown): string | null {
  const cause = (error as { cause?: { code?: unknown } } | null)?.cause;
  const code = cause?.code ?? (error as { code?: unknown } | null)?.code;
  return typeof code === 'string' && SYSTEM_CODE.test(code) ? code : null;
}

function istRedirect(error: unknown): boolean {
  const cause = (error as { cause?: { message?: unknown } } | null)?.cause;
  return cause?.message === 'unexpected redirect';
}

/** Nur GET, nur Transportfehler oder 503 (Wiederholung ohne Seiteneffekt). */
function wiederholbar(methode: EndpunktMethode) {
  return (error: unknown): boolean =>
    methode === 'GET' &&
    error instanceof FibuNichtVerfuegbar &&
    (error.grund === 'TRANSPORT' || (error.grund === 'STATUS' && error.status === 503));
}

/**
 * Wofür der Schutzschalter zählt: der Mandant aus Pfad oder Query, sonst die
 * Prüferfreigabe, sonst die Kanzlei (Arbeitsliste, Abholung).
 */
function schalterKennung(
  params: Readonly<Record<string, string>>,
  query: FibuQuery | undefined,
  akteur: FibuAkteurAngaben,
): string {
  return params['mandantId'] ?? String(query?.['mandantId'] ?? akteur.pfg ?? akteur.tnt);
}

/** Endpunkt aus dem Register, mit Bestätigung, passender Antwortart und für diese Akteursart. */
function pruefeEndpunkt(
  endpunkt: Endpunkt,
  art: Endpunkt['antwortArt'],
  akteur: FibuAkteurAngaben | undefined,
): void {
  if (!ENDPUNKT_LISTE.includes(endpunkt)) throw lokal('endpunkt', 'nicht im Register des Vertrags');
  if (!endpunkt.akteur) throw lokal('endpunkt', 'ohne Akteur nur über health()');
  if (endpunkt.antwortArt !== art) {
    throw lokal(
      'endpunkt',
      art === 'json' ? 'liefert eine Datei: holeDatei()' : 'liefert JSON: rufe()',
    );
  }
  if (akteur === undefined || !endpunkt.akteure.includes(akteur.knd)) {
    throw lokal('akteur.knd', 'Akteursart auf diesem Endpunkt nicht zugelassen');
  }
}

/** Pfadparameter streng prüfen und als Zeichenketten weitergeben. */
function pfadParameter(endpunkt: Endpunkt, params: unknown): Record<string, string> {
  const geprueft = endpunkt.paramsSchema.safeParse(params);
  if (!geprueft.success || geprueft.data === null || typeof geprueft.data !== 'object') {
    throw lokal('params', 'passen nicht zum Endpunkt');
  }
  const werte: Record<string, string> = {};
  for (const [name, wert] of Object.entries(geprueft.data as Record<string, unknown>)) {
    if (typeof wert !== 'string') throw lokal(`params.${name}`, 'muss Text sein');
    werte[name] = wert;
  }
  return werte;
}

/**
 * Bindung wie im Dienst (`pruefeBindung` des Vertrags): `cli.id` gleich
 * `:mandantId`, `pfg` gleich `:freigabeId`. Ohne passende Bindung antwortete
 * der Dienst 404; die Anfrage wird gar nicht erst gesendet.
 */
function pruefeBindungLokal(
  endpunkt: Endpunkt,
  akteur: FibuAkteurAngaben,
  params: Readonly<Record<string, string>>,
): void {
  if (pruefeBindung(endpunkt, akteur, params) === 'ok') return;
  if (endpunkt.mandantenbezogen && akteur.cli?.id !== params['mandantId']) {
    throw lokal('akteur.cli', 'passt nicht zum Mandantenpfad');
  }
  throw lokal('akteur.pfg', 'passt nicht zur Prüferfreigabe des Pfads');
}

function pruefeQuery(endpunkt: Endpunkt, query: FibuQuery | undefined): void {
  const gesetzt = Object.fromEntries(
    Object.entries(query ?? {}).filter(([, wert]) => wert !== undefined),
  );
  if (!endpunkt.querySchema) {
    if (Object.keys(gesetzt).length > 0) throw lokal('query', 'Endpunkt hat keine Query');
    return;
  }
  const ergebnis = endpunkt.querySchema.safeParse(gesetzt);
  if (!ergebnis.success) {
    throw new FibuUngueltig(felderAus('query', ergebnis.error), { lokal: true });
  }
}

interface Koerper {
  bytes: Uint8Array<ArrayBuffer> | null;
  inhaltstyp: 'application/json' | 'application/octet-stream' | null;
}

/**
 * JSON-Body genau einmal serialisieren; geprüft wird, was gesendet wird: die
 * Bytes, streng gelesen (wie der Dienst sie liest), gegen das Body-Schema.
 */
function jsonKoerper(endpunkt: Endpunkt, body: unknown): Koerper {
  let json: string | undefined;
  try {
    json = JSON.stringify(body);
  } catch {
    throw lokal('body', 'nicht als JSON serialisierbar');
  }
  if (json === undefined) throw lokal('body', 'nicht als JSON serialisierbar');
  // JSON.stringify liefert wohlgeformtes Unicode (einzelne Surrogate als \u-Escape).
  const bytes = new TextEncoder().encode(json);
  if (bytes.byteLength > endpunkt.maxBodyBytes) {
    throw lokal('body', `größer als ${endpunkt.maxBodyBytes} Bytes`);
  }
  const gelesen = parseJsonStrikt(bytes);
  if (!gelesen.ok) throw lokal('body', 'kein strenges JSON (doppelter Schlüssel oder __proto__)');
  const ergebnis = endpunkt.bodySchema?.safeParse(gelesen.wert);
  if (ergebnis && !ergebnis.success) {
    throw new FibuUngueltig(felderAus('body', ergebnis.error), { lokal: true });
  }
  return { bytes, inhaltstyp: 'application/json' };
}

/** Datei-Body als Kopie: Hash und gesendete Bytes sind dieselben, auch wenn der Aufrufer später ändert. */
function dateiKoerper(endpunkt: Endpunkt, datei: unknown): Koerper {
  if (!(datei instanceof Uint8Array)) throw lokal('datei', 'fehlt (Bytes erwartet)');
  if (datei.byteLength > endpunkt.maxBodyBytes) {
    throw lokal('datei', `größer als ${endpunkt.maxBodyBytes} Bytes`);
  }
  return { bytes: new Uint8Array(datei), inhaltstyp: 'application/octet-stream' };
}

/** Body nach der Art des Eintrags (`bodyArt`): keiner, JSON oder Datei. */
function koerperAus(endpunkt: Endpunkt, eingabe: FibuEingabe): Koerper {
  const art = endpunkt.bodyArt;
  if (art !== 'datei' && eingabe.datei !== undefined) {
    throw lokal('datei', 'Endpunkt nimmt keine Datei');
  }
  if (art !== 'json' && eingabe.body !== undefined) {
    throw lokal('body', 'Endpunkt hat keinen JSON-Body');
  }
  if (art === 'json' && eingabe.body === undefined) throw lokal('body', 'fehlt');
  if (art === 'json') return jsonKoerper(endpunkt, eingabe.body);
  if (art === 'datei') return dateiKoerper(endpunkt, eingabe.datei);
  return { bytes: null, inhaltstyp: null };
}

/** Steuerung des Lesens einer Antwort durch `#sende`. */
interface Lesen {
  signal: AbortSignal;
  abbrechen: () => void;
}

interface Senden<T> {
  methode: EndpunktMethode;
  target: string;
  koerper: Koerper;
  bestaetigung: string | null;
  zeitlimitMs: number;
  verarbeite: (res: Response, lesen: Lesen) => Promise<T>;
}

/** Ein vorbereiteter Aufruf: geprüft, Target gebaut, Body serialisiert. */
interface Vorbereitet {
  endpunkt: Endpunkt;
  akteur: FibuAkteurAngaben;
  /** Siehe `schalterKennung`. */
  kennung: string;
  target: string;
  koerper: Koerper;
  hash: string;
  zeitlimitMs: number;
  maxBytes: number;
}

export class FibuClient {
  readonly #origin: string;
  readonly #token: string;
  readonly #kid: string;
  readonly #schluessel: KeyObject;
  readonly #fetch: FetchImpl;
  readonly #uhr: () => Date;
  readonly #schutzschalter: Schutzschalter;
  readonly #wiederholung: RetryOptions;
  readonly #zeitlimitMs: number;
  readonly #lebensdauerS: number;
  readonly #akteurArten: readonly AkteurArt[];

  constructor(opts: FibuClientOptionen) {
    const { config } = opts;
    this.#origin = originAus(config.url);
    pruefeZugang(config);
    const lebensdauerS = opts.lebensdauerS ?? STANDARD_LEBENSDAUER_S;
    if (!ganzzahlIn(lebensdauerS, 1, MAX_LEBENSDAUER_S)) {
      throw new Error(`FibuClient: Lebensdauer muss 1–${MAX_LEBENSDAUER_S} s betragen`);
    }
    const zeitlimitMs = opts.zeitlimitMs ?? STANDARD_ZEITLIMIT_MS;
    if (!ganzzahlIn(zeitlimitMs, 1, MAX_ZEITLIMIT_MS)) {
      throw new Error('FibuClient: Zeitlimit ungültig');
    }
    this.#token = config.serviceToken;
    this.#kid = config.actorKeyId;
    this.#schluessel = config.actorPrivateKey;
    this.#fetch = opts.fetchImpl ?? ((url, init) => fetch(url, init));
    this.#uhr = opts.uhr ?? (() => new Date());
    this.#schutzschalter = opts.schutzschalter ?? new Schutzschalter();
    this.#wiederholung = opts.wiederholung ?? STANDARD_WIEDERHOLUNG;
    this.#zeitlimitMs = zeitlimitMs;
    this.#lebensdauerS = lebensdauerS;
    this.#akteurArten = akteurArtenAus(opts.akteurArten);
  }

  /** Kein Schlüssel- oder Tokenmaterial in Logs, falls jemand den Client ausgibt. */
  toJSON(): { origin: string; kid: string } {
    return { origin: this.#origin, kid: this.#kid };
  }

  /**
   * Ruft einen JSON-Endpunkt des Registers auf, z. B.
   * `client.rufe(ENDPUNKTE.stapelLesen, { params: { mandantId, stapelId }, akteur })`.
   * Wirft ausschließlich `FibuFehler`-Unterklassen.
   */
  async rufe<E extends Endpunkt>(
    endpunkt: E,
    eingabe: FibuEingabe<NoInfer<E>>,
  ): Promise<FibuErgebnis<z.output<E['antwortSchema']>>> {
    const v = this.#bereite(endpunkt, eingabe, 'json');
    const fehlerSchema = fehlerSchemaFuer(endpunkt);
    return this.#mitWiederholung(v, (res, lesen) =>
      verarbeiteAntwort(res, {
        schema: endpunkt.antwortSchema as E['antwortSchema'],
        fehlerSchema,
        erfolgStatus: endpunkt.erfolgStatus,
        maxBytes: v.maxBytes,
        ...lesen,
      }),
    );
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
    const v = this.#bereite(endpunkt, eingabe, 'datei');
    const fehlerSchema = fehlerSchemaFuer(endpunkt);
    return this.#mitWiederholung(v, (res, lesen) =>
      verarbeiteDateiAntwort(res, {
        schema: endpunkt.antwortSchema,
        fehlerSchema,
        erfolgStatus: endpunkt.erfolgStatus,
        maxBytes: v.maxBytes,
        ...lesen,
      }),
    );
  }

  /** `GET /v1/health` mit Dienst-Token, ohne Akteur, ohne Wiederholung und ohne Schutzschalter. */
  async health(opts: { zeitlimitMs?: number } = {}): Promise<FibuErgebnis<FibuHealth>> {
    const health = ENDPUNKTE.health;
    return this.#sende({
      methode: health.methode,
      target: health.pfad,
      koerper: { bytes: null, inhaltstyp: null },
      bestaetigung: null,
      zeitlimitMs: this.#zeitlimit(opts.zeitlimitMs ?? HEALTH_ZEITLIMIT_MS),
      verarbeite: (res, lesen) =>
        verarbeiteAntwort(res, {
          // Dasselbe Schema wie `health.antwortSchema`, aber mit seinem Typ.
          schema: HealthAntwortSchema,
          fehlerSchema: fehlerSchemaFuer(health),
          erfolgStatus: health.erfolgStatus,
          maxBytes: 64 * 1024,
          ...lesen,
        }),
    });
  }

  /** Lokale Prüfungen, Target und Body; ein Fehler hier ist lokal, nichts wird gesendet. */
  #bereite(endpunkt: Endpunkt, eingabe: FibuEingabe, art: Endpunkt['antwortArt']): Vorbereitet {
    pruefeEndpunkt(endpunkt, art, eingabe?.akteur);
    const params = pfadParameter(endpunkt, eingabe.params);
    pruefeBindungLokal(endpunkt, eingabe.akteur, params);
    pruefeQuery(endpunkt, eingabe.query);
    const koerper = koerperAus(endpunkt, eingabe);
    const target = baueZiel(endpunkt.pfad, params, eingabe.query);
    const hash = bodySha256(koerper.bytes ?? LEER);
    // Angaben einmal vorab prüfen: ein Fehler hier ist lokal, nicht des Dienstes.
    this.#claims(eingabe.akteur, endpunkt.methode, target, hash);
    return {
      endpunkt,
      akteur: eingabe.akteur,
      kennung: schalterKennung(params, eingabe.query, eingabe.akteur),
      target,
      koerper,
      hash,
      zeitlimitMs: this.#zeitlimit(eingabe.zeitlimitMs ?? endpunkt.zeitlimitMs ?? undefined),
      maxBytes: this.#maxBytes(
        eingabe.maxAntwortBytes,
        art === 'datei'
          ? OBERGRENZE_ANTWORT_BYTES
          : (endpunkt.antwortMaxBytes ?? STANDARD_MAX_ANTWORT_BYTES),
      ),
    };
  }

  async #mitWiederholung<T>(
    v: Vorbereitet,
    verarbeite: (res: Response, lesen: Lesen) => Promise<T>,
  ): Promise<T> {
    const methode = v.endpunkt.methode;
    // Alle Versuche teilen sich das Zeitlimit. Sonst wartete eine Seite nach einem späten
    // 503 noch zweimal so lange, und nginx bräche sie ab.
    const ende = performance.now() + v.zeitlimitMs;
    const rest = () => ende - performance.now();
    return this.#schutzschalter.ausfuehren(v.kennung, () =>
      withRetry(
        // Je Versuch eine neue Bestätigung (neues jti, neues iat).
        () =>
          this.#sende({
            methode,
            target: v.target,
            koerper: v.koerper,
            bestaetigung: signiereAkteur(this.#claims(v.akteur, methode, v.target, v.hash), {
              kid: this.#kid,
              privateKey: this.#schluessel,
            }),
            zeitlimitMs: Math.max(1, Math.ceil(rest())),
            verarbeite,
          }),
        this.#wiederholung,
        // Nur GET bei Transportfehler/503; POST/PUT/PATCH/DELETE nie.
        (fehler) => rest() > MINDESTREST_MS && wiederholbar(methode)(fehler),
      ),
    );
  }

  #claims(akteur: FibuAkteurAngaben, m: EndpunktMethode, p: string, b: string): AkteurClaims {
    // Nur die Arten, mit denen dieser Client gebaut wurde (vor jeder Signatur).
    if (!this.#akteurArten.includes(akteur.knd)) {
      throw lokal('akteur.knd', 'Akteursart für diesen Client nicht zugelassen');
    }
    const jetzt = Math.floor(this.#uhr().getTime() / 1000);
    const claims = {
      ...akteur,
      iss: AKTEUR_ISSUER,
      aud: AKTEUR_AUDIENCE,
      iat: jetzt,
      exp: jetzt + this.#lebensdauerS,
      jti: randomBytes(24).toString('base64url'),
      req: { m, p, b },
    };
    const geprueft = AkteurClaimsSchema.safeParse(claims);
    if (!geprueft.success) {
      // Pfade der Abweichung ohne Werte (Namen, IDs bleiben draußen).
      throw new FibuUngueltig(
        { akteur: geprueft.error.issues.slice(0, 10).map((i) => i.path.join('.') || '_') },
        { lokal: true },
      );
    }
    return geprueft.data;
  }

  #zeitlimit(wert: number | undefined): number {
    const ms = wert ?? this.#zeitlimitMs;
    if (!ganzzahlIn(ms, 1, MAX_ZEITLIMIT_MS)) throw lokal('zeitlimitMs', 'ungültig');
    return ms;
  }

  #maxBytes(wert: number | undefined, standard: number): number {
    const max = wert ?? standard;
    if (!ganzzahlIn(max, 1, OBERGRENZE_ANTWORT_BYTES)) throw lokal('maxAntwortBytes', 'ungültig');
    return max;
  }

  async #sende<T>(s: Senden<T>): Promise<T> {
    const url = new URL(s.target, this.#origin);
    // Gesendetes Target = signiertes Target, byte-genau (`req.p`).
    if (url.origin !== this.#origin || `${url.pathname}${url.search}` !== s.target) {
      throw new FibuProtokollFehler('ANFRAGE');
    }
    const headers = new Headers({
      accept: 'application/json',
      authorization: `Bearer ${this.#token}`,
    });
    if (s.bestaetigung !== null) headers.set(AKTEUR_HEADER, s.bestaetigung);
    if (s.koerper.inhaltstyp !== null) headers.set('content-type', s.koerper.inhaltstyp);

    const steuerung = new AbortController();
    let zeitlimitAbgelaufen = false;
    const timer = setTimeout(() => {
      zeitlimitAbgelaufen = true;
      steuerung.abort();
    }, s.zeitlimitMs);
    try {
      let res: Response;
      try {
        res = await this.#fetch(url.href, {
          method: s.methode,
          headers,
          body: s.koerper.bytes ?? undefined,
          redirect: 'error',
          cache: 'no-store',
          signal: steuerung.signal,
        });
      } catch (error) {
        if (zeitlimitAbgelaufen) throw new FibuNichtVerfuegbar('ZEITLIMIT');
        if (istRedirect(error)) throw new FibuProtokollFehler('REDIRECT');
        throw new FibuNichtVerfuegbar('TRANSPORT', { systemCode: systemCode(error) });
      }
      try {
        return await s.verarbeite(res, {
          signal: steuerung.signal,
          abbrechen: () => steuerung.abort(),
        });
      } catch (error) {
        if (error instanceof FibuFehler) {
          if (zeitlimitAbgelaufen && !(error instanceof FibuProtokollFehler)) {
            throw new FibuNichtVerfuegbar('ZEITLIMIT', { status: res.status });
          }
          throw error;
        }
        // Lesefehler des Stroms (Verbindung abgerissen) ohne Inhalt weitergeben.
        if (zeitlimitAbgelaufen) throw new FibuNichtVerfuegbar('ZEITLIMIT', { status: res.status });
        throw new FibuNichtVerfuegbar('TRANSPORT', {
          status: res.status,
          systemCode: systemCode(error),
        });
      }
    } finally {
      clearTimeout(timer);
    }
  }
}
