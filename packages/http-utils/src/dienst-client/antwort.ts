// =============================================================================
// Antwort eines Dienstes lesen und prüfen.
//
// - 3xx: Fehler (fetch läuft mit `redirect: 'error'`; ein Mock ohne Redirect-
//   Logik landet hier).
// - 502/503/504: Dienst nicht verfügbar, Körper wird verworfen. Nur bei 503 wird er
//   vorher gelesen (höchstens `MAX_AUSFALL_BYTES`): Der Umschlag mit `ZEITLIMIT` kommt
//   vom Dienst selbst und sagt, dass nichts geändert ist; dann trägt der Fehler diesen
//   Code. Ein 503 eines Proxys oder ein anderer Inhalt bleibt ohne Code.
// - Erfolg nur mit dem Status, den der Endpunkt im Register nennt
//   (`erfolgStatus`); jeder andere 2xx ist ein Protokollfehler.
// - JSON: nur `application/json` (optional `; charset=utf-8`), Größe hart begrenzt
//   (`Content-Length` vorab, danach gestreamt; der Rest wird nie gelesen), strenges
//   JSON des Vertrags (UTF-8 fatal, keine doppelten Schlüssel, kein `__proto__`),
//   dann Umschlag und Daten.
// - Fehlerumschlag über das Fehlerschema des Endpunkts (`fehlerSchemaFuer`):
//   Status und Code müssen zusammenpassen; Gründe eines 403 oder 409, die der
//   Endpunkt nicht nennt, sind ein Protokollfehler.
// Kein Rohkörper und kein Header-Wert verlässt dieses Modul, auch nicht in
// Fehlermeldungen.
// =============================================================================

import type { DienstFehlerDetails, Fehlerklassen } from './fehler';
import type { Abweichung, DienstErgebnis, Schema } from './typen';

const JSON_TYP = /^application\/json(?:\s*;\s*charset=utf-8)?$/i;
const REQUEST_ID = /^[A-Za-z0-9-]{1,64}$/;
const DEZIMAL = /^(?:0|[1-9][0-9]{0,15})$/;
const PFAD_SEGMENT = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/;
const MAX_PFADE = 10;
/** Obergrenze des Fehlerumschlags eines 503 in Bytes (Code und kurze Meldung). */
const MAX_AUSFALL_BYTES = 16_384;

/** Fehlerobjekt des Umschlags, wie `fehlerSchema` es zulässt. */
interface Dienstfehler {
  code: string;
  meldung?: string;
  felder?: Record<string, string[]>;
  grund?: string;
  konflikt?: string;
}

/** Was die Verträge zum Umschlag festlegen. */
export interface Umschlagregeln {
  readonly fehler: Fehlerklassen;
  /** `FehlerSchema` und `FEHLER_STATUS` des Vertrags. */
  readonly fehlerSchema: Schema;
  readonly fehlerStatus: Readonly<Record<string, number>>;
  jsonStrikt(bytes: Uint8Array): { ok: true; wert: unknown } | { ok: false };
}

export interface AntwortOptionen {
  regeln: Umschlagregeln;
  /** Schema von `daten` bzw. der Datei-Metadaten. */
  schema: Schema;
  /** Fehlerschema des Endpunkts (`fehlerSchemaFuer`). */
  fehlerSchema: Schema;
  erfolgStatus: number;
  maxBytes: number;
  signal: AbortSignal;
  /** Beendet die Anfrage (Socket). */
  abbrechen: () => void;
}

export function antwortDetails(res: Response): DienstFehlerDetails {
  const requestId = res.headers.get('x-request-id');
  return {
    status: res.status,
    requestId: requestId !== null && REQUEST_ID.test(requestId) ? requestId : null,
  };
}

export async function verwerfe(res: Response): Promise<void> {
  await res.body?.cancel().catch(() => undefined);
}

/** Liest den Körper mit hartem Limit; `signal` meldet ein abgelaufenes Zeitlimit auch dabei. */
export async function leseKoerper(
  res: Response,
  { regeln, maxBytes, signal, abbrechen }: AntwortOptionen,
  details: DienstFehlerDetails,
): Promise<Uint8Array> {
  const { fehler } = regeln;
  const angegeben = res.headers.get('content-length');
  if (angegeben !== null && (!DEZIMAL.test(angegeben) || Number(angegeben) > maxBytes)) {
    abbrechen();
    await verwerfe(res);
    const grund = DEZIMAL.test(angegeben) ? 'ANTWORT_ZU_GROSS' : 'UMSCHLAG';
    throw new fehler.ProtokollFehler(grund, details);
  }
  if (res.body === null) return new Uint8Array(0);
  const leser = res.body.getReader();
  const beiAbbruch = () => {
    leser.cancel().catch(() => undefined);
  };
  signal.addEventListener('abort', beiAbbruch, { once: true });
  const teile: Uint8Array[] = [];
  let gelesen = 0;
  try {
    for (;;) {
      const { done, value } = await leser.read();
      if (done) break;
      gelesen += value.byteLength;
      if (gelesen > maxBytes) {
        abbrechen();
        await leser.cancel().catch(() => undefined);
        throw new fehler.ProtokollFehler('ANTWORT_ZU_GROSS', details);
      }
      teile.push(value);
    }
  } finally {
    signal.removeEventListener('abort', beiAbbruch);
  }
  if (signal.aborted) throw new fehler.NichtVerfuegbar('ZEITLIMIT', details);
  const koerper = new Uint8Array(gelesen);
  let pos = 0;
  for (const teil of teile) {
    koerper.set(teil, pos);
    pos += teil.byteLength;
  }
  return koerper;
}

/** Abweichungspfade ohne Inhalte: nur Bezeichner und Indizes, sonst `*`. */
export function pfadeAus(abweichungen: readonly Abweichung[], wurzel: string): string[] {
  return abweichungen
    .slice(0, MAX_PFADE)
    .map(({ path }) =>
      [wurzel, ...path]
        .map((teil) =>
          typeof teil === 'number' || (typeof teil === 'string' && PFAD_SEGMENT.test(teil))
            ? String(teil)
            : '*',
        )
        .join('.'),
    );
}

/** Inhalt von `{ ok: true, daten }` bzw. `{ ok: false, fehler }`; mit weiteren Feldern keiner. */
function ausUmschlag(wert: unknown, ok: boolean, feld: 'daten' | 'fehler'): unknown {
  if (typeof wert !== 'object' || wert === null) return undefined;
  const umschlag = wert as Record<string, unknown>;
  const passt = umschlag['ok'] === ok && Object.keys(umschlag).sort().join() === `${feld},ok`;
  return passt ? umschlag[feld] : undefined;
}

function fehlerAusUmschlag(
  klassen: Fehlerklassen,
  fehler: Dienstfehler,
  details: DienstFehlerDetails,
): Error {
  const mit = { ...details, code: fehler.code, meldung: fehler.meldung ?? null };
  switch (fehler.code) {
    case 'UNGUELTIG':
      return new klassen.Ungueltig(fehler.felder ?? {}, mit);
    case 'NICHT_AUTHENTIFIZIERT':
      return new klassen.NichtAuthentifiziert(mit);
    case 'NICHT_BERECHTIGT':
      // Der Vertrag erzwingt `grund` genau hier (FehlerSchema); ohne Grund kein 403.
      return new klassen.NichtBerechtigt({ ...mit, grund: fehler.grund ?? null });
    case 'ZUGANG_NICHT_ZUGELASSEN':
      return new klassen.NichtZugelassen(mit);
    case 'NICHT_GEFUNDEN':
      return new klassen.NichtGefunden(mit);
    case 'KONFLIKT': {
      const { konflikt = null, felder } = fehler;
      return new klassen.Konflikt({ ...mit, konflikt, felder });
    }
    case 'INTERN':
      return new klassen.NichtVerfuegbar('INTERN', mit);
    default:
      // METHODE_NICHT_ERLAUBT, ZU_GROSS: Fehler des Clients, nicht der Fachlogik.
      return new klassen.ProtokollFehler('STATUS', mit);
  }
}

/** Liest einen JSON-Körper nach Content-Type, Größe und strengem JSON. */
async function leseJson(
  res: Response,
  opts: AntwortOptionen,
  details: DienstFehlerDetails,
): Promise<unknown> {
  const { fehler, jsonStrikt } = opts.regeln;
  if (!JSON_TYP.test(res.headers.get('content-type') ?? '')) {
    opts.abbrechen();
    await verwerfe(res);
    throw new fehler.ProtokollFehler('CONTENT_TYPE', details);
  }
  const json = jsonStrikt(await leseKoerper(res, opts, details));
  if (!json.ok) throw new fehler.ProtokollFehler('JSON', details);
  return json.wert;
}

function leseFehler(wert: unknown, regeln: Umschlagregeln): Dienstfehler | null {
  const geprueft = regeln.fehlerSchema.safeParse(ausUmschlag(wert, false, 'fehler'));
  return geprueft.success ? (geprueft.data as Dienstfehler) : null;
}

/** Ist dieses 503 das Zeitlimit des Dienstes? Jeder Zweifel heißt nein. */
async function istZeitlimitDesDienstes(
  res: Response,
  opts: AntwortOptionen,
  details: DienstFehlerDetails,
): Promise<boolean> {
  try {
    const wert = await leseJson(res, { ...opts, maxBytes: MAX_AUSFALL_BYTES }, details);
    return leseFehler(wert, opts.regeln)?.code === 'ZEITLIMIT';
  } catch {
    return false;
  }
}

/** Kehrt nur beim Erfolgsstatus des Endpunkts zurück; sonst wirft es den typisierten Fehler. */
export async function verlangeErfolg(
  res: Response,
  opts: AntwortOptionen,
  details: DienstFehlerDetails,
): Promise<void> {
  const { fehler, fehlerStatus } = opts.regeln;
  if (res.status === opts.erfolgStatus) return;
  if (res.status >= 300 && res.status < 400) {
    await verwerfe(res);
    throw new fehler.ProtokollFehler('REDIRECT', details);
  }
  if (res.status === 503 && (await istZeitlimitDesDienstes(res, opts, details))) {
    throw new fehler.NichtVerfuegbar('STATUS', { ...details, code: 'ZEITLIMIT' });
  }
  if (res.status === 502 || res.status === 503 || res.status === 504) {
    await verwerfe(res);
    throw new fehler.NichtVerfuegbar('STATUS', details);
  }
  if (res.status >= 200 && res.status < 300) {
    // Anderer Erfolgsstatus als im Register: Vertragsbruch, Inhalt bleibt ungelesen.
    opts.abbrechen();
    await verwerfe(res);
    throw new fehler.ProtokollFehler('STATUS', details);
  }
  const gemeldet = leseFehler(await leseJson(res, opts, details), opts.regeln);
  if (!gemeldet || fehlerStatus[gemeldet.code] !== res.status) {
    throw new fehler.ProtokollFehler(gemeldet ? 'STATUS' : 'UMSCHLAG', details);
  }
  const jeEndpunkt = opts.fehlerSchema.safeParse(gemeldet);
  if (!jeEndpunkt.success) {
    const pfade = pfadeAus(jeEndpunkt.error.issues, 'fehler');
    throw new fehler.ProtokollFehler('SCHEMA', { ...details, code: gemeldet.code, pfade });
  }
  throw fehlerAusUmschlag(fehler, gemeldet, details);
}

/** Prüft eine JSON-Antwort vollständig und liefert die Daten oder wirft den typisierten Fehler. */
export async function verarbeiteAntwort(
  res: Response,
  opts: AntwortOptionen,
): Promise<DienstErgebnis<unknown>> {
  const { fehler } = opts.regeln;
  const details = antwortDetails(res);
  await verlangeErfolg(res, opts, details);
  const inhalt = ausUmschlag(await leseJson(res, opts, details), true, 'daten');
  if (inhalt === undefined) throw new fehler.ProtokollFehler('UMSCHLAG', details);
  const daten = opts.schema.safeParse(inhalt);
  if (!daten.success) {
    const pfade = pfadeAus(daten.error.issues, 'daten');
    throw new fehler.ProtokollFehler('SCHEMA', { ...details, pfade });
  }
  return { daten: daten.data, status: res.status, requestId: details.requestId ?? null };
}
