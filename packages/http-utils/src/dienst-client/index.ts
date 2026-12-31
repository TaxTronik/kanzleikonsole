// =============================================================================
// Gemeinsamer Client der angebundenen Dienste (Tax-CMS und fibu).
//
// Reiner Transport: keine Geschäftslogik, kein DB-Zugriff, keine Logs. Wer
// handelt und welche Rechte bestätigt werden, entscheidet der Aufrufer aus der
// serverseitig geprüften Sitzung. Adressiert wird nur über das Endpunktregister
// des Vertrags; ein Objekt, das nicht darin steht, wird nicht gesendet.
// Je Aufruf:
//   1. Lokale Vorprüfungen, die der Dienst ohnehin erzwingt (Verteidigung in
//      der Tiefe, kein Ersatz): Akteursart laut Register, Pfadparameter,
//      Bindung des Akteurs an den Pfad, Query- und Body-Schema, Body-Größe.
//   2. Target (Pfad + Query) genau einmal bauen (ziel.ts), Body genau einmal
//      serialisieren bzw. kopieren; über genau diese Bytes der Hash.
//   3. Akteursbestätigung (frisches jti, iat jetzt, Lebensdauer ≤ 60 s, req =
//      Methode, Target, Body-Hash) im Header des Dienstes, Dienst-Token als
//      `Authorization: Bearer`.
//   4. fetch mit `redirect: 'error'` und einem Zeitlimit für alle Versuche
//      zusammen; geprüft wird, dass `pathname + search` der gesendeten URL dem
//      signierten Target entspricht.
//   5. Antwort mit Größenlimit gegen den Vertrag (antwort.ts).
// Wiederholt wird nur GET bei Transportfehler oder 503, mit neuer Bestätigung
// je Versuch (der Dienst nimmt jedes jti nur einmal an); POST/PUT/PATCH/DELETE
// nie. Ein Schutzschalter pausiert Aufrufe eines Mandanten, auf die der Dienst
// nicht antwortet, und bei einem Ausfall alle.
//
// 401: Der Dienst antwortet mit `Connection: close`, bei ungültigem Token auch,
// bevor er den Body gelesen hat. Wird der Body dabei abgeschnitten, kommt statt
// der 401 ein Transportfehler an. Beides wird bei POST nie wiederholt, und jeder
// Antwortkörper wird gelesen oder verworfen, damit keine Verbindung hängen bleibt.
//
// Der private Schlüssel liegt nur als KeyObject vor und wird nie serialisiert,
// geloggt oder in Fehler übernommen; ebenso das Token.
//
// Was die Dienste unterscheidet, steht im Profil und hat keinen Vorgabewert:
// Verwechselt ein neues Profil Empfänger oder Header, soll das auffallen. Auch
// die Akteursarten nennt jeder Client selbst. Er bestätigt Personen oder den
// Systemakteur, nie beides.
// =============================================================================

import { KeyObject, randomBytes } from 'node:crypto';
import {
  MandantenSchutzschalter,
  type MandantenSchutzschalterOptionen,
} from '../mandanten-schutzschalter';
import { CircuitOpenError, withRetry, type RetryOptions } from '../resilience';
import { verarbeiteAntwort, type AntwortOptionen, type Umschlagregeln } from './antwort';
import { lokal, type Fehlerklassen } from './fehler';
import type {
  Abweichung,
  Ausgang,
  DienstAkteur,
  DienstEingabe,
  DienstEndpunkt,
  DienstErgebnis,
  DienstMethode,
  DienstQuery,
  Schema,
  Vertragsabgleich,
  Vertragsstand,
} from './typen';
import { baueZiel, type Zielregeln } from './ziel';

export * from './antwort';
export * from './fehler';
export * from './typen';
export * from './ziel';

/** Verbindungsangaben; den Schlüssel liest der Aufrufer aus der Konfiguration. */
export interface DienstVerbindung {
  /** Basis-URL nur aus Schema, Host und Port (z. B. `http://fibu-api:3300`). */
  url: string;
  serviceToken: string;
  actorKeyId: string;
  actorPrivateKey: KeyObject;
}

/** Ungeprüfte Bestätigung; `claimsSchema` prüft sie vor der Signatur. */
export interface Bestaetigung extends DienstAkteur {
  iss: string;
  aud: string;
  iat: number;
  exp: number;
  jti: string;
  req: { m: DienstMethode; p: string; b: string };
}

/** Alles, was einen Dienst vom anderen unterscheidet (Kopf). */
export interface DienstProfil<
  E extends DienstEndpunkt = DienstEndpunkt,
  A extends DienstAkteur = DienstAkteur,
>
  extends Umschlagregeln, Zielregeln {
  /** Name des Clients in Meldungen über eine falsche Konfiguration. */
  readonly client: string;
  readonly issuer: string;
  readonly audience: string;
  readonly akteurHeader: string;
  /** Alle Akteursarten, die der Vertrag kennt. */
  readonly akteurArten: readonly A['knd'][];
  readonly kidSchema: Schema;
  readonly claimsSchema: Schema;
  signiere(bestaetigung: Bestaetigung, schluessel: { kid: string; privateKey: KeyObject }): string;
  bodySha256(bytes: Uint8Array): string;
  /** Endpunktregister des Vertrags und sein Eintrag für `GET /v1/health`. */
  readonly register: readonly E[];
  readonly health: E;
  fehlerSchemaFuer(endpunkt: E): Schema;
  /** Feld des Akteurs, das nicht zum Pfad passt (`cli`, `pfg`), oder `null`. */
  abweichendeBindung(
    endpunkt: E,
    akteur: A,
    params: Readonly<Record<string, string>>,
  ): string | null;
  /** Größter JSON-Body, wenn der Endpunkt keine Grenze nennt. */
  readonly maxBodyBytes: number;
  readonly vertragsstand: Vertragsstand;
}

export type FetchImpl = (url: string, init: RequestInit) => Promise<Response>;

export interface DienstClientOptionen<Art extends string> {
  config: DienstVerbindung;
  /** Akteursarten, die dieser Client bestätigt; `['SYSTEM']` steht nur allein. */
  akteurArten: readonly Art[];
  /** Test-/DI-Override; Standard: globales fetch. */
  fetchImpl?: FetchImpl;
  /** Zeitquelle für iat/exp (Tests). */
  uhr?: () => Date;
  schutzschalter?: Pick<MandantenSchutzschalterOptionen, 'schwelle' | 'pauseMs' | 'jetzt'>;
  /** Wiederholung nur für GET bei Transportfehler/503. */
  wiederholung?: RetryOptions;
  /** Zeitlimit eines Aufrufs für Endpunkte ohne eigenes im Register (Standard 10 s). */
  zeitlimitMs?: number;
  /** Lebensdauer einer Bestätigung in Sekunden (1–60). */
  lebensdauerS?: number;
}

/**
 * Aktiv ist ein Dienst für einen Tenant nur mit Modulschalter UND Bereitstellung
 * (`…_DEPLOYMENT` != disabled, sonst ist `config` null). Web und Worker wenden dieselbe
 * Regel an; den Schalter liest der Aufrufer.
 */
export function istDienstAktiv(modulAn: boolean, config: object | null): boolean {
  return modulAn === true && config !== null;
}

/** Nur der Systemakteur (Worker der Konsole). */
export const NUR_SYSTEMAKTEUR = Object.freeze(['SYSTEM'] as const);

/** Standard für JSON; größere Antworten erlaubt nur das Register (`antwortMaxBytes`). */
export const STANDARD_MAX_ANTWORT_BYTES = 8 * 1024 * 1024;
/** Obergrenze je Antwort; zugleich Standard für Datei-Antworten. */
export const OBERGRENZE_ANTWORT_BYTES = 64 * 1024 * 1024;
export const STANDARD_ZEITLIMIT_MS = 10_000;
const HEALTH_ZEITLIMIT_MS = 3_000;
const HEALTH_MAX_BYTES = 64 * 1024;
const MAX_ZEITLIMIT_MS = 120_000;
const STANDARD_LEBENSDAUER_S = 30;
const MAX_LEBENSDAUER_S = 60;
const STANDARD_WIEDERHOLUNG: RetryOptions = { retries: 2, baseDelayMs: 200 };
/** Bleibt weniger, lohnt keine Wiederholung: Die Pause davor dauert schon bis 400 ms. */
const MINDESTREST_MS = 500;
const SYSTEM_CODE = /^[A-Z][A-Z0-9_]{1,39}$/;

function ganzzahlIn(wert: number, min: number, max: number): boolean {
  return Number.isSafeInteger(wert) && wert >= min && wert <= max;
}

/** Prüft die Verbindungsangaben und liefert den Origin; Meldungen ohne Werte. */
function originAus(config: DienstVerbindung, kidSchema: Schema): string {
  const { url, serviceToken, actorPrivateKey: schluessel } = config;
  let basis: URL;
  try {
    basis = new URL(url);
  } catch {
    throw new Error('url ist keine URL');
  }
  if (basis.protocol !== 'http:' && basis.protocol !== 'https:') {
    throw new Error('url muss http(s) verwenden');
  }
  if (basis.origin !== url.replace(/\/$/, '')) {
    throw new Error('url darf nur Schema, Host und Port enthalten');
  }
  if (typeof serviceToken !== 'string' || serviceToken.length === 0) {
    throw new Error('Dienst-Token fehlt');
  }
  if (!kidSchema.safeParse(config.actorKeyId).success) throw new Error('kid ungültig');
  if (
    !(schluessel instanceof KeyObject) ||
    schluessel.type !== 'private' ||
    schluessel.asymmetricKeyType !== 'ed25519'
  ) {
    throw new Error('Schlüssel ist kein privater Ed25519-Schlüssel');
  }
  return basis.origin;
}

/** Akteursarten eines Clients prüfen (fail closed beim Bau, wie `pruefeAkteure` im Vertrag). */
function pruefeAkteurArten<Art extends string>(arten: readonly Art[], bekannt: readonly Art[]) {
  if (!Array.isArray(arten) || arten.length === 0) throw new Error('mindestens eine Akteursart');
  if (arten.some((art) => !bekannt.includes(art))) throw new Error('unbekannte Akteursart');
  if (new Set(arten).size !== arten.length) throw new Error('Akteursart doppelt');
  if (arten.length !== 1 && (arten as readonly string[]).includes('SYSTEM')) {
    throw new Error('SYSTEM nur allein');
  }
  return Object.freeze([...arten]) as readonly Art[];
}

/** Felder einer Prüfung der eigenen Eingabe (Meldungen des Schemas, keine Werte). */
function felderAus(praefix: string, abweichungen: readonly Abweichung[]) {
  const felder: Record<string, string[]> = {};
  for (const { path, message } of abweichungen.slice(0, 20)) {
    (felder[[praefix, ...path.map(String)].join('.')] ??= []).push(message.slice(0, 300));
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

/** Schutzschalter mit den Fehlerarten eines Dienstes: nach fünf Fehlern 30 Sekunden Pause. */
export function dienstSchutzschalter(
  { NichtVerfuegbar }: Fehlerklassen,
  opts: Pick<MandantenSchutzschalterOptionen, 'schwelle' | 'pauseMs' | 'jetzt'> = {},
): MandantenSchutzschalter {
  // Ein 500 oder ein Vertragsbruch hält niemanden auf: Der Dienst hat geantwortet.
  const haeltAuf = (e: unknown) => e instanceof NichtVerfuegbar && e.grund !== 'INTERN';
  return new MandantenSchutzschalter({
    haeltAuf,
    // Transport, Zeitlimit oder ein Proxy ohne Dienst dahinter (502, 504); 503 sagt er selbst.
    ohneAntwort: (e) => haeltAuf(e) && (e as { status?: unknown }).status !== 503,
    ...opts,
  });
}

/** Welche Seite ist älter? Ein Dienst ohne Feld stammt aus der Zeit vor dem Vertragsstand. */
function gleicheAb(kopie: Vertragsstand, daten: unknown): Vertragsabgleich {
  const stand = (daten as { vertragsstand?: unknown } | null)?.vertragsstand;
  if (stand === kopie.stand) return 'GLEICH';
  const bekannt = typeof stand !== 'string' || kopie.fruehere.includes(stand);
  return bekannt ? 'DIENST_AELTER' : 'KONSOLE_AELTER';
}

/** Eingaben ohne die Typen des Endpunkts; geprüft wird zur Laufzeit gegen seine Schemas. */
interface Rohangaben<A> {
  params: unknown;
  query?: unknown;
  body?: unknown;
  datei?: Uint8Array;
  akteur: A;
  zeitlimitMs?: number;
  maxAntwortBytes?: number;
}

interface Koerper {
  bytes: Uint8Array<ArrayBuffer> | null;
  inhaltstyp: 'application/json' | 'application/octet-stream' | null;
}
const OHNE_KOERPER: Koerper = { bytes: null, inhaltstyp: null };

/** Ein vorbereiteter Aufruf: geprüft, Target gebaut, Body serialisiert. */
interface Vorbereitet<A> {
  methode: DienstMethode;
  target: string;
  koerper: Koerper;
  hash: string;
  akteur: A;
  /** Wofür der Schutzschalter zählt. */
  kennung: string;
  zeitlimitMs: number;
  antwort: Omit<AntwortOptionen, 'signal' | 'abbrechen'>;
}

interface Senden<T> extends Pick<
  Vorbereitet<unknown>,
  'methode' | 'target' | 'koerper' | 'zeitlimitMs' | 'antwort'
> {
  bestaetigung: string | null;
  lese: (res: Response, opts: AntwortOptionen) => Promise<T>;
}

/** `E` und `A`: Endpunkte und Akteursangaben des Vertrags, `H`: Daten von `/v1/health`. */
export class DienstClient<E extends DienstEndpunkt, A extends DienstAkteur, H> {
  readonly #profil: DienstProfil<E, A>;
  readonly #origin: string;
  readonly #token: string;
  readonly #kid: string;
  readonly #schluessel: KeyObject;
  readonly #fetch: FetchImpl;
  readonly #uhr: () => Date;
  readonly #schutzschalter: MandantenSchutzschalter;
  readonly #wiederholung: RetryOptions;
  readonly #zeitlimitMs: number;
  readonly #lebensdauerS: number;
  readonly #akteurArten: readonly A['knd'][];

  constructor(profil: DienstProfil<E, A>, opts: DienstClientOptionen<A['knd']>) {
    const { config, zeitlimitMs = STANDARD_ZEITLIMIT_MS } = opts;
    const { lebensdauerS = STANDARD_LEBENSDAUER_S } = opts;
    try {
      this.#origin = originAus(config, profil.kidSchema);
      this.#akteurArten = pruefeAkteurArten(opts.akteurArten, profil.akteurArten);
      if (!ganzzahlIn(lebensdauerS, 1, MAX_LEBENSDAUER_S)) {
        throw new Error(`Lebensdauer muss 1–${MAX_LEBENSDAUER_S} s betragen`);
      }
      if (!ganzzahlIn(zeitlimitMs, 1, MAX_ZEITLIMIT_MS)) throw new Error('Zeitlimit ungültig');
    } catch (error) {
      throw new Error(`${profil.client}: ${(error as Error).message}`, { cause: error });
    }
    this.#profil = profil;
    this.#token = config.serviceToken;
    this.#kid = config.actorKeyId;
    this.#schluessel = config.actorPrivateKey;
    this.#fetch = opts.fetchImpl ?? ((url, init) => fetch(url, init));
    this.#uhr = opts.uhr ?? (() => new Date());
    this.#schutzschalter = dienstSchutzschalter(profil.fehler, opts.schutzschalter);
    this.#wiederholung = opts.wiederholung ?? STANDARD_WIEDERHOLUNG;
    this.#zeitlimitMs = zeitlimitMs;
    this.#lebensdauerS = lebensdauerS;
  }

  /** Kein Schlüssel- oder Tokenmaterial in Logs, falls jemand den Client ausgibt. */
  toJSON(): { origin: string; kid: string } {
    return { origin: this.#origin, kid: this.#kid };
  }

  /**
   * Ruft einen JSON-Endpunkt des Registers auf, z. B.
   * `client.rufe(ENDPUNKTE.stapelLesen, { params: { mandantId, stapelId }, akteur })`.
   * Wirft ausschließlich die Fehlerklassen des Profils.
   */
  async rufe<X extends E>(
    endpunkt: X,
    eingabe: DienstEingabe<NoInfer<X>, A>,
  ): Promise<DienstErgebnis<Ausgang<X['antwortSchema']>>> {
    return this.rufeMit(endpunkt, eingabe, 'json', verarbeiteAntwort) as never;
  }

  /**
   * `GET /v1/health` mit Dienst-Token, ohne Akteur, ohne Wiederholung und ohne
   * Schutzschalter. `vertrag` vergleicht den Vertragsstand des Dienstes mit der
   * Kopie der Konsole. Passt die Antwort nicht zum Vertrag und die Stände sind
   * verschieden, nennt der Protokollfehler statt `SCHEMA` die ältere Seite.
   */
  async health(
    opts: { zeitlimitMs?: number } = {},
  ): Promise<DienstErgebnis<H> & { vertrag: Vertragsabgleich }> {
    const { fehler, health, vertragsstand } = this.#profil;
    const { antwortSchema } = health;
    let vertrag: Vertragsabgleich = 'GLEICH';
    try {
      const ergebnis = await this.#sende({
        methode: health.methode,
        target: health.pfad,
        koerper: OHNE_KOERPER,
        bestaetigung: null,
        zeitlimitMs: this.#zeitlimit(opts.zeitlimitMs ?? HEALTH_ZEITLIMIT_MS),
        antwort: {
          ...this.#antwortRegeln(health, HEALTH_MAX_BYTES),
          schema: {
            '~standard': antwortSchema['~standard'],
            safeParse: (daten) => {
              vertrag = gleicheAb(vertragsstand, daten);
              return antwortSchema.safeParse(daten);
            },
          },
        },
        lese: verarbeiteAntwort,
      });
      return { ...(ergebnis as DienstErgebnis<H>), vertrag };
    } catch (error) {
      if (vertrag === 'GLEICH' || !(error instanceof fehler.ProtokollFehler)) throw error;
      const { status, requestId, pfade } = error;
      throw new fehler.ProtokollFehler(vertrag, { status, requestId, pfade });
    }
  }

  /** Wie `rufe` mit eigener Auswertung der Antwort (Datei-Endpunkte). */
  protected async rufeMit<T>(
    endpunkt: E,
    eingabe: Rohangaben<A>,
    art: 'json' | 'datei',
    lese: Senden<T>['lese'],
  ): Promise<T> {
    const v = this.#bereite(endpunkt, eingabe, art);
    const { fehler, signiere } = this.#profil;
    // Alle Versuche teilen sich das Zeitlimit. Sonst wartete eine Seite nach einem späten
    // 503 noch zweimal so lange, und nginx bräche sie ab.
    const ende = performance.now() + v.zeitlimitMs;
    const rest = () => ende - performance.now();
    const wiederholbar = (e: unknown) =>
      v.methode === 'GET' &&
      e instanceof fehler.NichtVerfuegbar &&
      (e.grund === 'TRANSPORT' || (e.grund === 'STATUS' && e.status === 503));
    const versuch = () =>
      this.#sende({
        ...v,
        zeitlimitMs: Math.max(1, Math.ceil(rest())),
        // Je Versuch eine neue Bestätigung (neues jti, neues iat).
        bestaetigung: signiere(this.#bestaetigung(v), {
          kid: this.#kid,
          privateKey: this.#schluessel,
        }),
        lese,
      });
    try {
      return await this.#schutzschalter.ausfuehren(v.kennung, () =>
        withRetry(versuch, this.#wiederholung, (e) => rest() > MINDESTREST_MS && wiederholbar(e)),
      );
    } catch (error) {
      if (error instanceof CircuitOpenError) throw new fehler.NichtVerfuegbar('BREAKER');
      throw error;
    }
  }

  #lokal(feld: string, grund: string): Error {
    return lokal(this.#profil.fehler, feld, grund);
  }

  #antwortRegeln(endpunkt: E, maxBytes: number): Vorbereitet<A>['antwort'] {
    return {
      regeln: this.#profil,
      schema: endpunkt.antwortSchema,
      fehlerSchema: this.#profil.fehlerSchemaFuer(endpunkt),
      erfolgStatus: endpunkt.erfolgStatus,
      maxBytes,
    };
  }

  /** Lokale Prüfungen, Target und Body; ein Fehler hier ist lokal, nichts wird gesendet. */
  #bereite(endpunkt: E, eingabe: Rohangaben<A>, art: 'json' | 'datei'): Vorbereitet<A> {
    const { akteur } = eingabe;
    const query = (eingabe.query ?? {}) as DienstQuery;
    this.#pruefeEndpunkt(endpunkt, art, akteur);
    const params = this.#pfadParameter(endpunkt, eingabe.params);
    const abweichung = this.#profil.abweichendeBindung(endpunkt, akteur, params);
    if (abweichung) throw this.#lokal(`akteur.${abweichung}`, 'passt nicht zum Pfad');
    this.#pruefeQuery(endpunkt, query);
    const koerper = this.#koerper(endpunkt, eingabe);
    const standard =
      art === 'datei'
        ? OBERGRENZE_ANTWORT_BYTES
        : (endpunkt.antwortMaxBytes ?? STANDARD_MAX_ANTWORT_BYTES);
    const maxBytes = eingabe.maxAntwortBytes ?? standard;
    if (!ganzzahlIn(maxBytes, 1, OBERGRENZE_ANTWORT_BYTES)) {
      throw this.#lokal('maxAntwortBytes', 'ungültig');
    }
    const vorbereitet = {
      methode: endpunkt.methode,
      target: baueZiel(this.#profil, endpunkt.pfad, params, query),
      koerper,
      hash: this.#profil.bodySha256(koerper.bytes ?? new Uint8Array(0)),
      akteur,
      kennung:
        params['mandantId'] ?? query['mandantId'] ?? akteur.cli?.id ?? akteur.pfg ?? akteur.tnt,
      zeitlimitMs: this.#zeitlimit(
        eingabe.zeitlimitMs ?? endpunkt.zeitlimitMs ?? this.#zeitlimitMs,
      ),
      antwort: this.#antwortRegeln(endpunkt, maxBytes),
    };
    // Angaben einmal vorab prüfen: ein Fehler hier ist lokal, nicht des Dienstes.
    this.#bestaetigung(vorbereitet);
    return vorbereitet;
  }

  /** Endpunkt aus dem Register, mit Bestätigung, passender Antwortart und für diese Akteursart. */
  #pruefeEndpunkt(endpunkt: E, art: 'json' | 'datei', akteur: A | undefined): void {
    if (!this.#profil.register.includes(endpunkt)) {
      throw this.#lokal('endpunkt', 'nicht im Register des Vertrags');
    }
    if (!endpunkt.akteur) throw this.#lokal('endpunkt', 'ohne Akteur nur über health()');
    if ((endpunkt.antwortArt ?? 'json') !== art) {
      const grund = art === 'json' ? 'liefert eine Datei: holeDatei()' : 'liefert JSON: rufe()';
      throw this.#lokal('endpunkt', grund);
    }
    if (akteur === undefined || !endpunkt.akteure.includes(akteur.knd)) {
      throw this.#lokal('akteur.knd', 'Akteursart auf diesem Endpunkt nicht zugelassen');
    }
  }

  /** Pfadparameter streng prüfen und als Zeichenketten weitergeben. */
  #pfadParameter(endpunkt: E, params: unknown): Record<string, string> {
    const geprueft = endpunkt.paramsSchema.safeParse(params);
    if (!geprueft.success || geprueft.data === null || typeof geprueft.data !== 'object') {
      throw this.#lokal('params', 'passen nicht zum Endpunkt');
    }
    for (const [name, wert] of Object.entries(geprueft.data)) {
      if (typeof wert !== 'string') throw this.#lokal(`params.${name}`, 'muss Text sein');
    }
    return { ...(geprueft.data as Record<string, string>) };
  }

  #pruefeQuery(endpunkt: E, query: DienstQuery): void {
    const gesetzt = Object.entries(query).filter(([, wert]) => wert !== undefined);
    if (endpunkt.querySchema) {
      this.#pruefeEingabe('query', endpunkt.querySchema, Object.fromEntries(gesetzt));
    } else if (gesetzt.length > 0) {
      throw this.#lokal('query', 'Endpunkt hat keine Query');
    }
  }

  #pruefeEingabe(feld: string, schema: Schema, wert: unknown): void {
    const ergebnis = schema.safeParse(wert);
    if (ergebnis.success) return;
    const felder = felderAus(feld, ergebnis.error.issues);
    throw new this.#profil.fehler.Ungueltig(felder, { lokal: true });
  }

  /** Body nach der Art des Endpunkts: keiner, JSON oder Datei. */
  #koerper(endpunkt: E, { body, datei }: Rohangaben<A>): Koerper {
    const { bodyArt: art = endpunkt.bodySchema ? 'json' : null } = endpunkt;
    if (art !== 'datei' && datei !== undefined) {
      throw this.#lokal('datei', 'Endpunkt nimmt keine Datei');
    }
    if (art !== 'json' && body !== undefined) {
      throw this.#lokal('body', 'Endpunkt hat keinen JSON-Body');
    }
    if (art === null) return OHNE_KOERPER;
    const maxBytes = endpunkt.maxBodyBytes ?? this.#profil.maxBodyBytes;
    if (art === 'json') return this.#jsonKoerper(endpunkt, body, maxBytes);
    if (!(datei instanceof Uint8Array)) throw this.#lokal('datei', 'fehlt (Bytes erwartet)');
    if (datei.byteLength > maxBytes) throw this.#lokal('datei', `größer als ${maxBytes} Bytes`);
    // Kopie: Hash und gesendete Bytes sind dieselben, auch wenn der Aufrufer später ändert.
    return { bytes: new Uint8Array(datei), inhaltstyp: 'application/octet-stream' };
  }

  /**
   * JSON-Body genau einmal serialisieren; geprüft wird, was gesendet wird: die
   * Bytes, streng gelesen (wie der Dienst sie liest), gegen das Body-Schema.
   */
  #jsonKoerper(endpunkt: E, body: unknown, maxBytes: number): Koerper {
    if (body === undefined) throw this.#lokal('body', 'fehlt');
    let json: string | undefined;
    try {
      json = JSON.stringify(body);
    } catch {
      // Zyklen oder ein werfendes toJSON: wie „kein JSON“ unten.
    }
    if (json === undefined) throw this.#lokal('body', 'nicht als JSON serialisierbar');
    // JSON.stringify liefert wohlgeformtes Unicode (einzelne Surrogate als \u-Escape).
    const bytes = new TextEncoder().encode(json);
    if (bytes.byteLength > maxBytes) throw this.#lokal('body', `größer als ${maxBytes} Bytes`);
    const gelesen = this.#profil.jsonStrikt(bytes);
    if (!gelesen.ok) {
      throw this.#lokal('body', 'kein strenges JSON (doppelter Schlüssel oder __proto__)');
    }
    if (endpunkt.bodySchema) this.#pruefeEingabe('body', endpunkt.bodySchema, gelesen.wert);
    return { bytes, inhaltstyp: 'application/json' };
  }

  #bestaetigung(v: Pick<Vorbereitet<A>, 'akteur' | 'methode' | 'target' | 'hash'>): Bestaetigung {
    const { issuer, audience, claimsSchema, fehler } = this.#profil;
    // Nur die Arten, mit denen dieser Client gebaut wurde (vor jeder Signatur).
    if (!this.#akteurArten.includes(v.akteur.knd)) {
      throw this.#lokal('akteur.knd', 'Akteursart für diesen Client nicht zugelassen');
    }
    const jetzt = Math.floor(this.#uhr().getTime() / 1000);
    const geprueft = claimsSchema.safeParse({
      ...v.akteur,
      iss: issuer,
      aud: audience,
      iat: jetzt,
      exp: jetzt + this.#lebensdauerS,
      jti: randomBytes(24).toString('base64url'),
      req: { m: v.methode, p: v.target, b: v.hash },
    });
    if (geprueft.success) return geprueft.data as Bestaetigung;
    // Pfade der Abweichung ohne Werte (Namen, IDs bleiben draußen).
    const akteur = geprueft.error.issues.slice(0, 10).map((i) => i.path.join('.') || '_');
    throw new fehler.Ungueltig({ akteur }, { lokal: true });
  }

  #zeitlimit(ms: number): number {
    if (!ganzzahlIn(ms, 1, MAX_ZEITLIMIT_MS)) throw this.#lokal('zeitlimitMs', 'ungültig');
    return ms;
  }

  async #sende<T>(s: Senden<T>): Promise<T> {
    const { fehler, akteurHeader } = this.#profil;
    const url = new URL(s.target, this.#origin);
    // Gesendetes Target = signiertes Target, byte-genau (`req.p`).
    if (url.origin !== this.#origin || `${url.pathname}${url.search}` !== s.target) {
      throw new fehler.ProtokollFehler('ANFRAGE');
    }
    const headers = new Headers({
      accept: 'application/json',
      authorization: `Bearer ${this.#token}`,
    });
    if (s.bestaetigung !== null) headers.set(akteurHeader, s.bestaetigung);
    if (s.koerper.inhaltstyp !== null) headers.set('content-type', s.koerper.inhaltstyp);

    const steuerung = new AbortController();
    const abbrechen = () => steuerung.abort();
    let abgelaufen = false;
    const timer = setTimeout(() => {
      abgelaufen = true;
      abbrechen();
    }, s.zeitlimitMs);
    let status: number | null = null;
    try {
      const res = await this.#fetch(url.href, {
        method: s.methode,
        headers,
        body: s.koerper.bytes ?? undefined,
        redirect: 'error',
        cache: 'no-store',
        signal: steuerung.signal,
      });
      status = res.status;
      return await s.lese(res, { ...s.antwort, signal: steuerung.signal, abbrechen });
    } catch (error) {
      if (error instanceof fehler.ProtokollFehler) throw error;
      if (abgelaufen) throw new fehler.NichtVerfuegbar('ZEITLIMIT', { status });
      if (error instanceof fehler.Fehler) throw error;
      if (status === null && istRedirect(error)) throw new fehler.ProtokollFehler('REDIRECT');
      // Auch ein Lesefehler des Stroms (Verbindung abgerissen); ohne Inhalt weitergeben.
      throw new fehler.NichtVerfuegbar('TRANSPORT', { status, systemCode: systemCode(error) });
    } finally {
      clearTimeout(timer);
    }
  }
}
