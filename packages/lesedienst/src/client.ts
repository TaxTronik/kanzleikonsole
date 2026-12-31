// =============================================================================
// Zugriff von Web und Worker auf den Lesedienst (docs/adr/0024)
//
// Fällt der Dienst aus, gilt die Datei als nicht gelesen (LesedienstFehler).
// Einen Ersatz im eigenen Prozess gibt es bewusst nicht: Er brächte den Parser
// samt fremder Datei dorthin zurück, wo die Zugänge liegen.
// =============================================================================

import { request } from 'node:http';
import { getLesedienstUrl } from '@taxtronik/config/env-schema';
import { Antwortkopf, ERGEBNISSE, type Ablehnung, type Ergebnis } from './antworten';
import { LesedienstFehler } from './fehler';
import {
  AUFTRAEGE,
  BELEGTYPEN,
  entpacke,
  packe,
  WARTEZEIT_MS,
  type Auftrag,
  type Belegangaben,
} from './protokoll';
import type { XlsxValue } from './xlsx/read-xlsx';

/** Zuschlag für Übertragung und Start des Prozesses. */
const UEBERTRAGUNG_MS = 10_000;

interface Anfrage {
  pfad: string;
  method: 'GET' | 'POST';
  koerper?: readonly Buffer[];
  maxAntwort: number;
  fristMs: number;
}

/** Eigene Verbindung je Anfrage: Nach einem Neustart des Dienstes bleibt keine alte übrig. */
async function hole({ pfad, method, koerper = [], maxAntwort, fristMs }: Anfrage): Promise<Buffer> {
  const basis = getLesedienstUrl();
  return new Promise((fertig, fehler) => {
    const req = request(new URL(pfad, basis), {
      method,
      agent: false,
      signal: AbortSignal.timeout(fristMs),
      headers: { 'content-length': koerper.reduce((summe, stueck) => summe + stueck.length, 0) },
    });
    req.once('error', fehler);
    req.once('response', (res) => {
      const stuecke: Buffer[] = [];
      let laenge = 0;
      res.once('error', fehler);
      if (res.statusCode !== 200) return req.destroy(new Error(`HTTP ${res.statusCode}`));
      res.on('data', (stueck: Buffer) => {
        laenge += stueck.length;
        if (laenge > maxAntwort) req.destroy(new Error('Antwort zu lang'));
        else stuecke.push(stueck);
      });
      res.once('end', () => fertig(Buffer.concat(stuecke)));
      return undefined;
    });
    for (const stueck of koerper) req.write(stueck);
    req.end();
  });
}

async function frage<A extends Auftrag>(
  auftrag: A,
  dateien: readonly Uint8Array[],
  angaben: object = {},
): Promise<{ kopf: Ergebnis<A>; teile: Buffer[] }> {
  const { eingabe, antwort: maxAntwort, fristMs } = AUFTRAEGE[auftrag];
  const koerper = packe(angaben, dateien);
  if (koerper.reduce((summe, stueck) => summe + stueck.length, 0) > eingabe) {
    throw new LesedienstFehler('zu-umfangreich');
  }
  let ablehnung: Ablehnung;
  try {
    const rahmen = await hole({
      pfad: `/lesen/${auftrag}`,
      method: 'POST',
      koerper,
      maxAntwort,
      fristMs: WARTEZEIT_MS + fristMs + UEBERTRAGUNG_MS,
    });
    const { kopf, teile } = entpacke(rahmen);
    const antwort = Antwortkopf.parse(kopf);
    if ('ergebnis' in antwort) {
      return { kopf: ERGEBNISSE[auftrag].parse(antwort.ergebnis) as Ergebnis<A>, teile };
    }
    ablehnung = antwort.ablehnung;
  } catch (cause) {
    throw new LesedienstFehler('gestoert', undefined, { cause });
  }
  throw new LesedienstFehler(ablehnung.grund, ablehnung.detail);
}

/** Genau so viele Teile, wie der Auftrag liefert; sonst ist die Antwort nicht verwertbar. */
function erwarteTeile(teile: Buffer[], anzahl: number): Buffer[] {
  if (teile.length !== anzahl) throw new LesedienstFehler('gestoert');
  return teile;
}

/** Wirft, wenn der Dienst nicht antwortet. */
export async function pruefeLesedienst(fristMs: number): Promise<void> {
  await hole({ pfad: '/bereit', method: 'GET', maxAntwort: 0, fristMs });
}

export interface Tabellenzeile {
  /** Zeile des Blatts, ab 0 gezählt. */
  nr: number;
  zellen: XlsxValue[];
}

/** Erstes Blatt einer XLSX: Zeilen mit Inhalt in der ersten Spalte; `null` ohne Blatt. */
export async function leseTabelle(datei: Uint8Array): Promise<Tabellenzeile[] | null> {
  const { zeilen } = (await frage('tabelle', [datei])).kopf;
  if (!zeilen) return null;
  return zeilen.map(({ nr, zellen }) => ({
    nr,
    zellen: zellen.map((wert) =>
      wert !== null && typeof wert === 'object' ? new Date(wert.datum) : wert,
    ),
  }));
}

export async function lesePdfText(datei: Uint8Array): Promise<string> {
  return erwarteTeile((await frage('pdf-text', [datei])).teile, 1)[0]!.toString('utf8');
}

/** Bilder stehen als `<img>` ohne Inhalt im HTML. */
export async function leseDocxHtml(datei: Uint8Array): Promise<string> {
  return erwarteTeile((await frage('docx-html', [datei])).teile, 1)[0]!.toString('utf8');
}

export async function zaehlePdfSeiten(datei: Uint8Array): Promise<number> {
  return (await frage('pdf-seiten', [datei])).kopf.seiten;
}

/** Wirft `unlesbar`, wenn die PDF beschädigt, verschlüsselt oder leer ist. */
export async function pruefePdf(datei: Uint8Array): Promise<void> {
  await frage('pdf-pruefung', [datei]);
}

export function istBelegtyp(mime: string): mime is Belegangaben['mime'] {
  return (BELEGTYPEN as readonly string[]).includes(mime);
}

/** Originalbeleg mit angehängter Ergänzung als eine PDF. */
export async function fuegeBelegZusammen({
  original,
  ergaenzung,
  mime,
  zeitpunkt,
}: Belegangaben & { original: Uint8Array; ergaenzung: Uint8Array }): Promise<Buffer> {
  const { teile } = await frage('beleg', [original, ergaenzung], { mime, zeitpunkt });
  return erwarteTeile(teile, 1)[0]!;
}

export interface GeleseneNachricht {
  absender: string;
  empfaenger: string;
  text: string;
  /** Falsch, wenn Text der Nachricht fehlt. */
  vollstaendig: boolean;
  /** `null`: mehr Anhänge als MAX_ANHAENGE. */
  anhaenge: { name: string; inhalt: Buffer }[] | null;
}

/** Alle Texte stammen unverändert vom Absender der Mail. */
export async function leseNachricht(quelle: Uint8Array): Promise<GeleseneNachricht> {
  const { kopf, teile } = await frage('nachricht', [quelle]);
  const { anhaenge: namen, ...felder } = kopf;
  erwarteTeile(teile, namen?.length ?? 0);
  return {
    ...felder,
    anhaenge: namen?.map((name, i) => ({ name, inhalt: teile[i]! })) ?? null,
  };
}
