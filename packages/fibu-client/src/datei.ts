// =============================================================================
// Datei-Antworten von fibu (`antwortArt: 'datei'`): Metadaten als base64url-JSON
// im Header `x-fibu-datei` (`DateiKopfSchema`), geprüft bevor der Körper gelesen
// wird; danach müssen Länge und SHA-256 des Körpers zu den Metadaten passen.
// Fehlerantworten wie bei JSON.
// =============================================================================

import {
  antwortDetails,
  leseKoerper,
  pfadeAus,
  verlangeErfolg,
  verwerfe,
  type AntwortOptionen,
  type DienstErgebnis,
  type DienstFehlerDetails,
  type Schema,
} from '@taxtronik/http-utils/dienst-client';
import { parseJsonObjektStrikt } from '@taxtronik/fibu-contract';
import {
  DATEI_KOPF_HEADER,
  type DateiKopfSchema,
} from '@taxtronik/fibu-contract/bereiche/gemeinsam';
import type { z } from 'zod';
import { FIBU_FEHLER } from './fehler';

const { ProtokollFehler } = FIBU_FEHLER;
const BASE64URL = /^[A-Za-z0-9_-]+$/;
/** Obergrenze des Datei-Headers in Zeichen (Metadaten sind klein). */
const MAX_DATEI_KOPF_ZEICHEN = 4096;

export type DateiKopf = z.output<typeof DateiKopfSchema>;

/** Datei-Antwort: geprüfte Metadaten und die Bytes, deren Länge und SHA-256 dazu passen. */
export interface FibuDatei {
  kopf: DateiKopf;
  bytes: Uint8Array;
}

/** base64url ohne Padding, kanonisch (Rundreise byte-gleich), sonst `null`. */
function base64urlStrikt(text: string): Buffer | null {
  if (text.length === 0 || text.length % 4 === 1 || !BASE64URL.test(text)) return null;
  const bytes = Buffer.from(text, 'base64url');
  return bytes.toString('base64url') === text ? bytes : null;
}

/** Metadaten aus `x-fibu-datei`; wirft `DATEI_KOPF` ohne Header-Wert in der Meldung. */
function leseDateiKopf(headers: Headers, schema: Schema, d: DienstFehlerDetails): DateiKopf {
  const roh = headers.get(DATEI_KOPF_HEADER);
  const bytes = roh !== null && roh.length <= MAX_DATEI_KOPF_ZEICHEN ? base64urlStrikt(roh) : null;
  const objekt = bytes ? parseJsonObjektStrikt(bytes) : null;
  if (!objekt) throw fehler('DATEI_KOPF', d);
  const kopf = schema.safeParse(objekt);
  if (!kopf.success) throw fehler('DATEI_KOPF', d, pfadeAus(kopf.error.issues, 'kopf'));
  return kopf.data as DateiKopf;
}

function fehler(
  grund: 'DATEI_KOPF' | 'DATEI_INHALT' | 'ANTWORT_ZU_GROSS',
  d: DienstFehlerDetails,
  pfade: string[] = [],
) {
  return new ProtokollFehler(grund, { status: d.status, requestId: d.requestId, pfade });
}

/** Prüft eine Datei-Antwort: Metadaten vor dem Lesen, dann Körper mit Limit, Länge und SHA-256. */
export async function verarbeiteDateiAntwort(
  res: Response,
  opts: AntwortOptionen,
): Promise<DienstErgebnis<FibuDatei>> {
  const d = antwortDetails(res);
  await verlangeErfolg(res, opts, d);
  let kopf: DateiKopf;
  try {
    kopf = leseDateiKopf(res.headers, opts.schema, d);
    if (kopf.bytes > opts.maxBytes) throw fehler('ANTWORT_ZU_GROSS', d);
  } catch (error) {
    opts.abbrechen();
    await verwerfe(res);
    throw error;
  }
  const bytes = await leseKoerper(res, opts, d);
  // Außerhalb der Ereignisschleife: `createHash` hielte den Prozess je 25 MB rund 80 ms an.
  const digest = await crypto.subtle.digest('SHA-256', bytes as Uint8Array<ArrayBuffer>);
  const hash = Buffer.from(digest).toString('hex');
  if (bytes.byteLength !== kopf.bytes || hash !== kopf.sha256) throw fehler('DATEI_INHALT', d);
  return { daten: { kopf, bytes }, status: res.status, requestId: d.requestId ?? null };
}
