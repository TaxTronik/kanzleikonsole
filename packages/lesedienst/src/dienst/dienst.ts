// =============================================================================
// Lesedienst: liest fremde Dateien außerhalb von Web und Worker (docs/adr/0024)
//
// Dieser Prozess nimmt Anfragen an, vergibt Plätze und reicht die Bytes an einen
// eigenen Prozess je Datei weiter (prozess.ts). Er selbst wertet keine Datei aus
// und braucht weder Umgebungsvariablen noch Zugänge.
// =============================================================================

import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { Readable } from 'node:stream';
import { finished } from 'node:stream/promises';
import pino from 'pino';
import type { Ablehnung } from '../antworten';
import {
  AUFTRAEGE,
  istAuftrag,
  LESEDIENST_PORT,
  packe,
  WARTEZEIT_MS,
  type Auftrag,
  type Auftragsgrenzen,
} from '../protokoll';
import { liesImProzess, type Prozessergebnis } from './prozess';

/** Zwei Dateien zugleich; der Container fasst zweimal die größte Speichergrenze. */
const PLAETZE = 2;
/** Wartende halten nur ihre Verbindung, die Datei bleibt bis dahin beim Absender. */
const MAX_WARTENDE = 8;

export interface Lesedienst {
  url: string;
  schliesse(): Promise<void>;
}

export interface LesedienstOptionen {
  /** Einstieg der Leserprozesse; Vorgabe ist die Quelle neben dieser Datei. */
  leser?: URL;
  port?: number;
  host?: string;
  grenzen?: Partial<Record<Auftrag, Partial<Auftragsgrenzen>>>;
  log?: Pick<pino.Logger, 'info' | 'warn' | 'error'>;
}

const ABLEHNUNGEN: Record<Exclude<Prozessergebnis['ausgang'], 'fertig'>, Ablehnung> = {
  zeit: {
    grund: 'zu-umfangreich',
    detail: 'Die Datei ist zu umfangreich. Das Lesen dauerte zu lange.',
  },
  speicher: {
    grund: 'zu-umfangreich',
    detail: 'Die Datei ist zu umfangreich. Das Lesen braucht zu viel Speicher.',
  },
  antwort: {
    grund: 'zu-umfangreich',
    detail: 'Die Datei ist zu umfangreich. Sie enthält zu viele Daten.',
  },
  absturz: { grund: 'unlesbar' },
  gestoert: { grund: 'gestoert' },
  verlassen: { grund: 'gestoert' },
};

/** Plätze in der Reihenfolge der Anfragen. */
function platzvergabe() {
  let frei = PLAETZE;
  const wartende = new Set<() => void>();
  const gibFrei = () => {
    const [naechster] = wartende;
    if (naechster) naechster();
    else frei += 1;
  };
  /** Freigabe des Platzes oder `null`, wenn keiner frei wird. */
  return async (verlassen: AbortSignal): Promise<(() => void) | null> => {
    if (frei > 0) {
      frei -= 1;
      return gibFrei;
    }
    if (wartende.size >= MAX_WARTENDE) return null;
    return new Promise((fertig) => {
      const ende = (platz: (() => void) | null) => {
        clearTimeout(frist);
        verlassen.removeEventListener('abort', aufgeben);
        wartende.delete(bekommt);
        fertig(platz);
      };
      const bekommt = () => ende(gibFrei);
      const aufgeben = () => ende(null);
      const frist = setTimeout(aufgeben, WARTEZEIT_MS);
      verlassen.addEventListener('abort', aufgeben);
      wartende.add(bekommt);
    });
  };
}

function sende(res: ServerResponse, status: number, stuecke: readonly Buffer[]): void {
  res.writeHead(status, {
    'content-type': 'application/octet-stream',
    'content-length': stuecke.reduce((summe, stueck) => summe + stueck.length, 0),
    connection: 'close',
  });
  for (const stueck of stuecke) res.write(stueck);
  res.end();
}

export async function starteLesedienst(optionen: LesedienstOptionen = {}): Promise<Lesedienst> {
  const {
    leser = new URL('./leser.ts', import.meta.url),
    port = LESEDIENST_PORT,
    host = '0.0.0.0',
    log = pino({ base: { component: 'lesedienst' } }),
  } = optionen;
  const belegePlatz = platzvergabe();
  const laufende = new Set<Promise<unknown>>();

  // Nicht ladbare Parser fallen beim Start auf, nicht erst bei der ersten Datei.
  const probe = await liesImProzess(leser, 'selbstprobe', Readable.from([]), AUFTRAEGE.tabelle);
  if (probe.ausgang !== 'fertig') throw new Error(`[lesedienst] Selbstprobe: ${probe.ausgang}`);

  async function lies(auftrag: Auftrag, req: IncomingMessage, res: ServerResponse) {
    const grenzen = { ...AUFTRAEGE[auftrag], ...optionen.grenzen?.[auftrag] };
    const bytes = Number(req.headers['content-length'] ?? Number.NaN);
    if (!(bytes <= grenzen.eingabe)) return sende(res, 413, []);
    const verlassen = new AbortController();
    res.once('close', () => verlassen.abort());
    const beginn = performance.now();
    const gibFrei = await belegePlatz(verlassen.signal);
    if (!gibFrei) {
      log.warn({ auftrag, bytes }, 'Kein freier Platz, Datei abgewiesen');
      // Schlösse der Dienst die Verbindung mitten im Upload, verlöre der Absender die Antwort
      // und hielte den Dienst für gestört.
      await finished(req.resume()).catch(() => undefined);
      return sende(res, 200, packe({ ablehnung: { grund: 'ausgelastet' } }));
    }
    try {
      const ergebnis = await liesImProzess(leser, auftrag, req, grenzen, verlassen.signal);
      const dauerMs = Math.round(performance.now() - beginn);
      const zeile = { auftrag, bytes, dauerMs, ausgang: ergebnis.ausgang };
      const ohneErgebnis = ergebnis.ausgang === 'gestoert' || ergebnis.ausgang === 'absturz';
      if (ohneErgebnis) log.error(zeile, 'Leserprozess ohne Ergebnis');
      else log.info(zeile, 'Datei bearbeitet');
      sende(
        res,
        200,
        ergebnis.ausgang === 'fertig'
          ? [ergebnis.rahmen]
          : packe({ ablehnung: ABLEHNUNGEN[ergebnis.ausgang] }),
      );
    } finally {
      gibFrei();
    }
  }

  const server = createServer((req, res) => {
    if (req.method === 'GET' && req.url === '/bereit') return sende(res, 200, []);
    const auftrag = /^\/lesen\/([a-z-]+)$/.exec(req.url ?? '')?.[1] ?? '';
    if (req.method !== 'POST' || !istAuftrag(auftrag)) return sende(res, 404, []);
    const lauf = lies(auftrag, req, res)
      .catch((e: unknown) => {
        log.error({ auftrag, err: (e as Error).message }, 'Anfrage gescheitert');
        res.destroy();
      })
      .finally(() => laufende.delete(lauf));
    laufende.add(lauf);
    return undefined;
  });
  await new Promise<void>((bereit, fehler) => {
    server.once('error', fehler);
    server.listen(port, host, bereit);
  });
  const { port: offen } = server.address() as AddressInfo;
  log.info({ port: offen }, 'Lesedienst bereit');
  return {
    url: `http://127.0.0.1:${offen}`,
    async schliesse() {
      const zu = new Promise((fertig) => server.close(fertig));
      await Promise.all(laufende);
      await zu;
    },
  };
}
