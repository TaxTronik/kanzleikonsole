// =============================================================================
// Antwort von fibu lesen und prüfen (F5, Muster @taxtronik/tcms-client).
//
// - 3xx: Fehler (fetch läuft mit `redirect: 'error'`; ein Mock ohne Redirect-
//   Logik landet hier).
// - 502/503/504: Dienst nicht verfügbar, Körper wird verworfen. Nur bei 503 wird er
//   vorher gelesen (höchstens `MAX_AUSFALL_BYTES`): Der Umschlag mit `ZEITLIMIT` kommt
//   von fibu selbst und sagt, dass nichts geändert ist; dann trägt der Fehler diesen
//   Code. Ein 503 eines Proxys oder ein anderer Inhalt bleibt ohne Code.
// - Erfolg nur mit dem Status, den der Endpunkt im Register nennt
//   (`erfolgStatus`); jeder andere 2xx ist ein Protokollfehler.
// - JSON-Antworten: nur `application/json` (optional `; charset=utf-8`),
//   Größe hart begrenzt (`Content-Length` vorab, danach gestreamt), strenges
//   JSON des Vertrags (UTF-8 fatal, keine doppelten Schlüssel, kein
//   `__proto__`), dann Umschlag und Daten mit zod.
// - Datei-Antworten (`antwortArt: 'datei'`): Metadaten als base64url-JSON im
//   Header `x-fibu-datei` (`DateiKopfSchema`), geprüft bevor der Körper gelesen
//   wird; danach müssen Länge und SHA-256 des Körpers zu den Metadaten passen.
// - Fehlerumschlag über das Fehlerschema des Endpunkts (`fehlerSchemaFuer`):
//   Status und Code müssen zusammenpassen; ein 403 bzw. 409 trägt genau einen
//   Grund, den der Endpunkt nennt, sonst Protokollfehler.
// Kein Rohkörper und kein Header-Wert verlässt dieses Modul, auch nicht in
// Fehlermeldungen.
// =============================================================================

import { createHash } from 'node:crypto';
import {
  FEHLER_STATUS,
  FehlerSchema,
  parseJsonObjektStrikt,
  parseJsonStrikt,
  type Fehler,
} from '@taxtronik/fibu-contract';
import {
  DATEI_KOPF_HEADER,
  type DateiKopfSchema,
} from '@taxtronik/fibu-contract/bereiche/gemeinsam';
import { z } from 'zod';
import {
  FibuKonflikt,
  FibuNichtAuthentifiziert,
  FibuNichtBerechtigt,
  FibuNichtGefunden,
  FibuNichtVerfuegbar,
  FibuProtokollFehler,
  FibuUngueltig,
  type FibuFehler,
  type FibuFehlerDetails,
} from './fehler';

const JSON_TYP = /^application\/json(?:\s*;\s*charset=utf-8)?$/i;
const REQUEST_ID = /^[A-Za-z0-9-]{1,64}$/;
const DEZIMAL = /^(?:0|[1-9][0-9]{0,15})$/;
const PFAD_SEGMENT = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/;
const BASE64URL = /^[A-Za-z0-9_-]+$/;
const MAX_PFADE = 10;
/** Obergrenze des Datei-Headers in Zeichen (Metadaten sind klein). */
const MAX_DATEI_KOPF_ZEICHEN = 4096;
/** Obergrenze des Fehlerumschlags eines 503 in Bytes (Code und kurze Meldung). */
const MAX_AUSFALL_BYTES = 16_384;

const ErfolgUmschlag = z.object({ ok: z.literal(true), daten: z.unknown() }).strict();
const FehlerUmschlag = z.object({ ok: z.literal(false), fehler: FehlerSchema }).strict();

export interface FibuErgebnis<T> {
  daten: T;
  status: number;
  /** `x-request-id` der Antwort (vom Dienst erzeugt). */
  requestId: string | null;
}

export type DateiKopf = z.output<typeof DateiKopfSchema>;

/** Datei-Antwort: geprüfte Metadaten und die Bytes, deren Länge und SHA-256 dazu passen. */
export interface FibuDatei {
  kopf: DateiKopf;
  bytes: Uint8Array;
}

export interface AntwortOptionen<S extends z.ZodType> {
  /** Schema von `daten` bzw. der Datei-Metadaten (`DateiKopfSchema`). */
  schema: S;
  /** Fehlerschema des Endpunkts (`fehlerSchemaFuer`); ohne Angabe nur `FehlerSchema`. */
  fehlerSchema?: z.ZodType | undefined;
  /** Erfolgsstatus des Endpunkts (Register: `erfolgStatus`). */
  erfolgStatus: number;
  maxBytes: number;
  signal: AbortSignal;
  abbrechen: () => void;
}

export function leseRequestId(headers: Headers): string | null {
  const wert = headers.get('x-request-id');
  return wert !== null && REQUEST_ID.test(wert) ? wert : null;
}

async function verwerfe(res: Response): Promise<void> {
  await res.body?.cancel().catch(() => undefined);
}

/** Zusammenfügen der gelesenen Teile in genau einen Puffer. */
function verbinde(teile: readonly Uint8Array[], laenge: number): Uint8Array {
  const koerper = new Uint8Array(laenge);
  let pos = 0;
  for (const teil of teile) {
    koerper.set(teil, pos);
    pos += teil.byteLength;
  }
  return koerper;
}

/**
 * Liest den Körper mit hartem Limit. `abbrechen` beendet die Anfrage (Socket),
 * `signal` meldet ein abgelaufenes Zeitlimit auch während des Lesens.
 */
async function leseKoerper(
  res: Response,
  opts: Pick<AntwortOptionen<z.ZodType>, 'maxBytes' | 'signal' | 'abbrechen'>,
  details: FibuFehlerDetails,
): Promise<Uint8Array> {
  const angegeben = res.headers.get('content-length');
  if (angegeben !== null && (!DEZIMAL.test(angegeben) || Number(angegeben) > opts.maxBytes)) {
    opts.abbrechen();
    await verwerfe(res);
    throw new FibuProtokollFehler(
      DEZIMAL.test(angegeben) ? 'ANTWORT_ZU_GROSS' : 'UMSCHLAG',
      details,
    );
  }
  if (res.body === null) return new Uint8Array(0);
  const leser = res.body.getReader();
  const beiAbbruch = () => {
    leser.cancel().catch(() => undefined);
  };
  opts.signal.addEventListener('abort', beiAbbruch, { once: true });
  const teile: Uint8Array[] = [];
  let gelesen = 0;
  try {
    for (;;) {
      const { done, value } = await leser.read();
      if (done) break;
      gelesen += value.byteLength;
      if (gelesen > opts.maxBytes) {
        opts.abbrechen();
        await leser.cancel().catch(() => undefined);
        throw new FibuProtokollFehler('ANTWORT_ZU_GROSS', details);
      }
      teile.push(value);
    }
  } finally {
    opts.signal.removeEventListener('abort', beiAbbruch);
  }
  if (opts.signal.aborted) throw new FibuNichtVerfuegbar('ZEITLIMIT', details);
  return verbinde(teile, gelesen);
}

/** Abweichungspfade ohne Inhalte: nur Bezeichner und Indizes, sonst `*`. */
function pfadeAus(error: z.ZodError, wurzel: string): string[] {
  return error.issues
    .slice(0, MAX_PFADE)
    .map((issue) =>
      [wurzel, ...issue.path]
        .map((teil) =>
          typeof teil === 'number' || (typeof teil === 'string' && PFAD_SEGMENT.test(teil))
            ? String(teil)
            : '*',
        )
        .join('.'),
    );
}

function fehlerAusUmschlag(fehler: Fehler, details: FibuFehlerDetails): FibuFehler {
  const mit: FibuFehlerDetails = { ...details, code: fehler.code, meldung: fehler.meldung ?? null };
  switch (fehler.code) {
    case 'UNGUELTIG':
      return new FibuUngueltig(fehler.felder ?? {}, mit);
    case 'NICHT_AUTHENTIFIZIERT':
      return new FibuNichtAuthentifiziert(mit);
    case 'NICHT_BERECHTIGT':
      // Der Vertrag erzwingt `grund` genau hier (FehlerSchema); ohne Grund kein 403.
      return new FibuNichtBerechtigt({ ...mit, grund: fehler.grund ?? null });
    case 'NICHT_GEFUNDEN':
      return new FibuNichtGefunden(mit);
    case 'KONFLIKT':
      return new FibuKonflikt({
        ...mit,
        konflikt: fehler.konflikt ?? null,
        felder: fehler.felder,
      });
    case 'INTERN':
      return new FibuNichtVerfuegbar('INTERN', mit);
    default:
      // METHODE_NICHT_ERLAUBT, ZU_GROSS: Fehler des Clients, nicht der Fachlogik.
      return new FibuProtokollFehler('STATUS', mit);
  }
}

/** Liest einen JSON-Körper nach Content-Type, Größe und strengem JSON. */
async function leseJson(
  res: Response,
  opts: AntwortOptionen<z.ZodType>,
  details: FibuFehlerDetails,
): Promise<unknown> {
  if (!JSON_TYP.test(res.headers.get('content-type') ?? '')) {
    opts.abbrechen();
    await verwerfe(res);
    throw new FibuProtokollFehler('CONTENT_TYPE', details);
  }
  const json = parseJsonStrikt(await leseKoerper(res, opts, details));
  if (!json.ok) throw new FibuProtokollFehler('JSON', details);
  return json.wert;
}

/** Ist dieses 503 das Zeitlimit des Dienstes? Jeder Zweifel heißt nein. */
async function istZeitlimitDesDienstes(
  res: Response,
  opts: AntwortOptionen<z.ZodType>,
  details: FibuFehlerDetails,
): Promise<boolean> {
  try {
    const umschlag = FehlerUmschlag.safeParse(
      await leseJson(res, { ...opts, maxBytes: MAX_AUSFALL_BYTES }, details),
    );
    return umschlag.success && umschlag.data.fehler.code === 'ZEITLIMIT';
  } catch {
    return false;
  }
}

/** Redirect und Ausfallstatus vor jeder Auswertung; wirft oder kehrt zurück. */
async function pruefeStatusklasse(
  res: Response,
  opts: AntwortOptionen<z.ZodType>,
  details: FibuFehlerDetails,
): Promise<void> {
  if (res.status >= 300 && res.status < 400) {
    await verwerfe(res);
    throw new FibuProtokollFehler('REDIRECT', details);
  }
  if (res.status === 503 && (await istZeitlimitDesDienstes(res, opts, details))) {
    throw new FibuNichtVerfuegbar('STATUS', { ...details, code: 'ZEITLIMIT' });
  }
  if (res.status === 502 || res.status === 503 || res.status === 504) {
    await verwerfe(res);
    throw new FibuNichtVerfuegbar('STATUS', details);
  }
}

/** Fehlerantwort (alles außer Erfolg): Umschlag, Status, Schema des Endpunkts. */
async function wirfFehlerAntwort(
  res: Response,
  opts: AntwortOptionen<z.ZodType>,
  details: FibuFehlerDetails,
): Promise<never> {
  if (res.status >= 200 && res.status < 300) {
    // Anderer Erfolgsstatus als im Register: Vertragsbruch, Inhalt bleibt ungelesen.
    opts.abbrechen();
    await verwerfe(res);
    throw new FibuProtokollFehler('STATUS', details);
  }
  const umschlag = FehlerUmschlag.safeParse(await leseJson(res, opts, details));
  if (!umschlag.success || FEHLER_STATUS[umschlag.data.fehler.code] !== res.status) {
    throw new FibuProtokollFehler(umschlag.success ? 'STATUS' : 'UMSCHLAG', details);
  }
  if (opts.fehlerSchema) {
    const geprueft = opts.fehlerSchema.safeParse(umschlag.data.fehler);
    if (!geprueft.success) {
      throw new FibuProtokollFehler('SCHEMA', {
        ...details,
        code: umschlag.data.fehler.code,
        pfade: pfadeAus(geprueft.error, 'fehler'),
      });
    }
  }
  throw fehlerAusUmschlag(umschlag.data.fehler, details);
}

function details(res: Response): FibuFehlerDetails {
  return { status: res.status, requestId: leseRequestId(res.headers) };
}

/** Prüft eine JSON-Antwort vollständig und liefert die Daten oder wirft einen FibuFehler. */
export async function verarbeiteAntwort<S extends z.ZodType>(
  res: Response,
  opts: AntwortOptionen<S>,
): Promise<FibuErgebnis<z.output<S>>> {
  const d = details(res);
  await pruefeStatusklasse(res, opts, d);
  if (res.status !== opts.erfolgStatus) return wirfFehlerAntwort(res, opts, d);
  const umschlag = ErfolgUmschlag.safeParse(await leseJson(res, opts, d));
  if (!umschlag.success) throw new FibuProtokollFehler('UMSCHLAG', d);
  const daten = opts.schema.safeParse(umschlag.data.daten);
  if (!daten.success) {
    throw new FibuProtokollFehler('SCHEMA', { ...d, pfade: pfadeAus(daten.error, 'daten') });
  }
  return { daten: daten.data, status: res.status, requestId: d.requestId ?? null };
}

/** base64url ohne Padding, kanonisch (Rundreise byte-gleich), sonst `null`. */
function base64urlStrikt(text: string): Buffer | null {
  if (text.length === 0 || text.length % 4 === 1 || !BASE64URL.test(text)) return null;
  const bytes = Buffer.from(text, 'base64url');
  return bytes.toString('base64url') === text ? bytes : null;
}

/** Metadaten aus `x-fibu-datei`; wirft `DATEI_KOPF` ohne Header-Wert in der Meldung. */
function leseDateiKopf(headers: Headers, schema: z.ZodType, d: FibuFehlerDetails): DateiKopf {
  const roh = headers.get(DATEI_KOPF_HEADER);
  const bytes = roh !== null && roh.length <= MAX_DATEI_KOPF_ZEICHEN ? base64urlStrikt(roh) : null;
  const objekt = bytes ? parseJsonObjektStrikt(bytes) : null;
  if (!objekt) throw new FibuProtokollFehler('DATEI_KOPF', d);
  const kopf = schema.safeParse(objekt);
  if (!kopf.success) {
    throw new FibuProtokollFehler('DATEI_KOPF', { ...d, pfade: pfadeAus(kopf.error, 'kopf') });
  }
  return kopf.data as DateiKopf;
}

/**
 * Prüft eine Datei-Antwort: Metadaten vor dem Lesen, dann Körper mit Limit,
 * Länge und SHA-256. Fehlerantworten wie bei JSON.
 */
export async function verarbeiteDateiAntwort(
  res: Response,
  opts: AntwortOptionen<z.ZodType>,
): Promise<FibuErgebnis<FibuDatei>> {
  const d = details(res);
  await pruefeStatusklasse(res, opts, d);
  if (res.status !== opts.erfolgStatus) return wirfFehlerAntwort(res, opts, d);
  let kopf: DateiKopf;
  try {
    kopf = leseDateiKopf(res.headers, opts.schema, d);
    if (kopf.bytes > opts.maxBytes) throw new FibuProtokollFehler('ANTWORT_ZU_GROSS', d);
  } catch (error) {
    opts.abbrechen();
    await verwerfe(res);
    throw error;
  }
  const bytes = await leseKoerper(res, opts, d);
  const hash = createHash('sha256').update(bytes).digest('hex');
  if (bytes.byteLength !== kopf.bytes || hash !== kopf.sha256) {
    throw new FibuProtokollFehler('DATEI_INHALT', d);
  }
  return { daten: { kopf, bytes }, status: res.status, requestId: d.requestId ?? null };
}
