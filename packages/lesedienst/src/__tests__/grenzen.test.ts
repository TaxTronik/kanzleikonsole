// Grenzen und Störungen, geprüft mit einem Leser, der sich vorsätzlich falsch verhält.
import { createServer, request, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { buffer } from 'node:stream/consumers';
import { PDFDocument } from 'pdf-lib';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { starteLesedienst, type Lesedienst, type LesedienstOptionen } from '../dienst/dienst';
import {
  LesedienstFehler,
  lesePdfText,
  leseTabelle,
  pruefeLesedienst,
  zaehlePdfSeiten,
} from '../index';
import { entpacke, packe } from '../protokoll';

const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
const aufraeumen: Array<() => Promise<unknown>> = [];

async function starte(optionen: LesedienstOptionen = {}): Promise<Lesedienst> {
  const dienst = await starteLesedienst({
    leser: new URL('./leser-attrappe.mjs', import.meta.url),
    host: '127.0.0.1',
    port: 0,
    log,
    ...optionen,
  });
  aufraeumen.push(dienst.schliesse);
  vi.stubEnv('LESEDIENST_URL', dienst.url);
  return dienst;
}

/** Gegenstelle, die auf jede Anfrage dasselbe antwortet. */
async function gegenstelle(status: number, antwort: Buffer): Promise<void> {
  const server: Server = createServer((req, res) => {
    req.resume();
    req.once('end', () => res.writeHead(status).end(antwort));
  });
  await new Promise<void>((bereit) => server.listen(0, '127.0.0.1', bereit));
  aufraeumen.push(() => new Promise((fertig) => server.close(fertig)));
  vi.stubEnv('LESEDIENST_URL', `http://127.0.0.1:${(server.address() as AddressInfo).port}`);
}

const fehler = (lauf: Promise<unknown>) =>
  lauf.then(
    () => expect.unreachable('gelesen'),
    (e: unknown) => e as LesedienstFehler,
  );
const verhalte = (name: string) => zaehlePdfSeiten(Buffer.from(name));

beforeAll(() => vi.stubEnv('GEHEIMNIS', 'steht im Dienst'));
beforeEach(() => vi.clearAllMocks());
afterEach(async () => {
  for (const schliesse of aufraeumen.splice(0)) await schliesse();
});

describe('Leserprozess', () => {
  it('sieht keine Umgebungsvariablen', async () => {
    vi.stubEnv('GEHEIMNIS', 'steht im Dienst');
    const { url } = await starte();
    const antwort = await fetch(`${url}/lesen/pdf-seiten`, { method: 'POST', body: 'umgebung' });
    expect(await antwort.json()).toEqual({});
  });

  it.each([
    ['schleife', { fristMs: 500 }, 'Das Lesen dauerte zu lange.'],
    ['puffer', { speicherMb: 200 }, 'Das Lesen braucht zu viel Speicher.'],
    ['heap', { heapMb: 32 }, 'Das Lesen braucht zu viel Speicher.'],
    ['schwall', { antwort: 1024 * 1024 }, 'Sie enthält zu viele Daten.'],
  ])('endet an seiner Grenze: %s', async (verhalten, grenze, detail) => {
    await starte({ grenzen: { 'pdf-seiten': grenze } });
    expect(await fehler(verhalte(verhalten))).toMatchObject({
      grund: 'zu-umfangreich',
      urteil: true,
      message: `Die Datei ist zu umfangreich. ${detail}`,
    });
  });

  it('ohne Ergebnis ist kein Urteil über die Datei', async () => {
    await starte();
    expect(await fehler(verhalte('abbruch'))).toMatchObject({ grund: 'gestoert', urteil: false });
    expect(log.error).toHaveBeenCalledWith(
      expect.objectContaining({ auftrag: 'pdf-seiten', ausgang: 'gestoert' }),
      'Leserprozess ohne Ergebnis',
    );
    expect(await fehler(verhalte('unsinn'))).toMatchObject({ grund: 'gestoert', urteil: false });
  });

  it.each(['absturz', 'schweigen'])('gilt als Urteil über die Datei: %s', async (verhalten) => {
    await starte();
    expect(await fehler(verhalte(verhalten))).toMatchObject({ grund: 'unlesbar', urteil: true });
  });

  it('gilt auch bei einem Fehler neben dem Auftrag als Urteil über die Datei', async () => {
    await starte({ leser: new URL('./leser-spaetfehler.ts', import.meta.url) });
    const pdf = await PDFDocument.create();
    pdf.addPage();
    expect(await fehler(zaehlePdfSeiten(await pdf.save()))).toMatchObject({
      grund: 'unlesbar',
      urteil: true,
    });
  });

  it('verhindert den Start des Dienstes, wenn ein Parser fehlt', async () => {
    const leser = new URL('./gibt-es-nicht.mjs', import.meta.url);
    await expect(starte({ leser })).rejects.toThrow('[lesedienst] Selbstprobe: gestoert');
  });
});

describe('Plätze', () => {
  it('liest zwei Dateien zugleich, lässt acht warten und weist weitere ab', async () => {
    await starte({ grenzen: { 'pdf-seiten': { fristMs: 1_500 } } });
    const beginn = performance.now();
    const laeufe = Array.from({ length: 11 }, () =>
      fehler(verhalte('schleife')).then(({ grund }) => ({ grund, ms: performance.now() - beginn })),
    );
    const ergebnisse = await Promise.all(laeufe);
    const mit = (grund: string) => ergebnisse.filter((e) => e.grund === grund);
    expect(mit('ausgelastet')).toHaveLength(1);
    expect(mit('ausgelastet')[0]!.ms).toBeLessThan(1_500);
    expect(mit('zu-umfangreich')).toHaveLength(10);
    // Fünf Paare nacheinander zu je 1,5 s
    expect(Math.max(...ergebnisse.map((e) => e.ms))).toBeGreaterThan(7_000);
  });

  it('hält einem zweiten Netz einen Platz frei, wenn das erste alle seine belegt', async () => {
    const { url } = await starte({ host: '0.0.0.0' });
    const fertig = new AbortController();
    const portal = Array.from({ length: 30 }, () =>
      fetch(`${url}/lesen/pdf-seiten`, {
        method: 'POST',
        body: 'schleife',
        signal: fertig.signal,
      }).catch(() => null),
    );
    // Zwei lesen, acht warten, zwanzig weist der Dienst ab.
    await vi.waitFor(() => expect(log.warn).toHaveBeenCalledTimes(20), 10_000);
    const kanzlei = await fetch(`${url.replace('127.0.0.1', '127.0.0.2')}/lesen/pdf-seiten`, {
      method: 'POST',
      body: 'umgebung',
      signal: AbortSignal.timeout(5_000),
    });
    expect(await kanzlei.json()).toEqual({});
    fertig.abort();
    await Promise.all(portal);
  });

  it('nimmt eine abgewiesene Datei erst ganz an, damit die Absage den Aufrufer erreicht', async () => {
    const { url } = await starte();
    const ziel = `${url}/lesen/pdf-seiten`;
    const fertig = new AbortController();
    // Die elfte Anfrage weist der Dienst ab: Dann sind Plätze und Warteschlange voll.
    const belegt = Array.from({ length: 11 }, () =>
      fetch(ziel, { method: 'POST', body: 'schleife', signal: fertig.signal }).catch(() => null),
    );
    await vi.waitFor(() => expect(log.warn).toHaveBeenCalled(), 10_000);
    vi.clearAllMocks();
    const datei = Buffer.alloc(1024 * 1024);
    const anfrage = request(ziel, {
      method: 'POST',
      agent: false,
      headers: { 'content-length': datei.length },
    });
    const beantwortet = vi.fn();
    const antwort = new Promise<Buffer>((gelesen, gescheitert) => {
      anfrage.once('error', gescheitert);
      anfrage.once('response', (res) => {
        beantwortet();
        buffer(res).then(gelesen, gescheitert);
      });
    });
    anfrage.write(datei.subarray(0, 1000));
    await vi.waitFor(() => expect(log.warn).toHaveBeenCalled(), 10_000);
    await new Promise((weiter) => setTimeout(weiter, 100));
    expect(beantwortet).not.toHaveBeenCalled();
    anfrage.end(datei.subarray(1000));
    expect(entpacke(await antwort).kopf).toEqual({ ablehnung: { grund: 'ausgelastet' } });
    fertig.abort();
    await Promise.all(belegt);
  });

  it('beendet den Leser, wenn der Aufrufer nicht mehr wartet', async () => {
    const { url } = await starte();
    const abbruch = new AbortController();
    const anfrage = fetch(`${url}/lesen/pdf-seiten`, {
      method: 'POST',
      body: 'schleife',
      signal: abbruch.signal,
    });
    setTimeout(() => abbruch.abort(), 500);
    await expect(anfrage).rejects.toThrow();
    await vi.waitFor(() =>
      expect(log.info).toHaveBeenCalledWith(
        expect.objectContaining({ ausgang: 'verlassen' }),
        'Datei bearbeitet',
      ),
    );
  });
});

describe('Anfragen', () => {
  it('nimmt nur bekannte Aufträge bis zur Größengrenze an', async () => {
    const { url } = await starte({ grenzen: { 'pdf-seiten': { eingabe: 10 } } });
    const status = async (pfad: string, init?: RequestInit) =>
      (await fetch(url + pfad, init)).status;
    expect(await status('/bereit')).toBe(200);
    expect(await status('/')).toBe(404);
    expect(await status('/lesen/pdf-seiten')).toBe(404);
    expect(await status('/lesen/constructor', { method: 'POST', body: 'x' })).toBe(404);
    expect(await status('/lesen/pdf-seiten', { method: 'POST', body: 'x'.repeat(11) })).toBe(413);
  });

  it('schickt eine zu große Datei gar nicht erst ab', async () => {
    vi.stubEnv('LESEDIENST_URL', 'http://127.0.0.1:1');
    expect(await fehler(leseTabelle(Buffer.alloc(27 * 1024 * 1024)))).toMatchObject({
      grund: 'zu-umfangreich',
    });
  });
});

/** Rahmen mit frei gewähltem Inhalt des Kopfs, ohne Bytes für Teile. */
function rahmen(inhalt: object): Buffer {
  const json = Buffer.from(JSON.stringify(inhalt));
  const laenge = Buffer.alloc(4);
  laenge.writeUInt32BE(json.length);
  return Buffer.concat([laenge, json]);
}

/** Gültiger Rahmen, mit Leerraum über die erlaubte Antwortlänge gebracht. */
function ueberlang(): Buffer {
  const [, json] = packe({ ergebnis: { seiten: 3 } });
  const kopf = Buffer.concat([json!, Buffer.alloc(2 * 1024 * 1024, ' ')]);
  const laenge = Buffer.alloc(4);
  laenge.writeUInt32BE(kopf.length);
  return Buffer.concat([laenge, kopf]);
}

describe('Antworten des Dienstes gelten als fremd', () => {
  const gestoert = { grund: 'gestoert', urteil: false };

  it.each<[string, Buffer]>([
    ['leer', Buffer.alloc(0)],
    ['kein Rahmen', Buffer.from('<html>')],
    ['Kopf länger als die Antwort', Buffer.from([0x7f, 0, 0, 0, 1])],
    ['unbekannter Kopf', Buffer.concat(packe({ seiten: 3 }))],
    ['zusätzliches Feld', Buffer.concat(packe({ ergebnis: { seiten: 3, pfad: '/etc' } }))],
    ['negative Seitenzahl', Buffer.concat(packe({ ergebnis: { seiten: -1 } }))],
    ['Text statt Zahl', Buffer.concat(packe({ ergebnis: { seiten: '3' } }))],
    [
      'überlange Meldung',
      Buffer.concat(packe({ ablehnung: { grund: 'unlesbar', detail: 'x'.repeat(301) } })),
    ],
    ['überzählige Bytes', Buffer.concat([...packe({ ergebnis: { seiten: 3 } }), Buffer.from('x')])],
    ['ohne Teillängen', rahmen({ kopf: { ergebnis: { seiten: 3 } } })],
    ['negative Teillänge', rahmen({ kopf: { ergebnis: { seiten: 3 } }, teile: [1, -1] })],
    ['zu viele Teile', rahmen({ kopf: { ergebnis: { seiten: 3 } }, teile: Array(51).fill(0) })],
    ['gültig, aber zu lang', ueberlang()],
  ])('verwirft: %s', async (_fall, antwort) => {
    await gegenstelle(200, antwort);
    expect(await fehler(zaehlePdfSeiten(Buffer.from('x')))).toMatchObject(gestoert);
  });

  it('verwirft Fehlerstatus und fehlende Teile', async () => {
    await gegenstelle(500, Buffer.concat(packe({ ergebnis: { seiten: 3 } })));
    expect(await fehler(zaehlePdfSeiten(Buffer.from('x')))).toMatchObject(gestoert);
    await gegenstelle(200, Buffer.concat(packe({ ergebnis: {} })));
    expect(await fehler(lesePdfText(Buffer.from('x')))).toMatchObject(gestoert);
  });

  it('meldet einen ausgefallenen Dienst, statt selbst zu lesen', async () => {
    vi.stubEnv('LESEDIENST_URL', 'http://127.0.0.1:1');
    expect(await fehler(zaehlePdfSeiten(Buffer.from('x')))).toMatchObject({
      ...gestoert,
      message:
        'Der Lesedienst ist gestört oder nicht erreichbar. Die Datei wurde nicht gelesen. Bitte später erneut versuchen.',
    });
    await expect(pruefeLesedienst(1_000)).rejects.toThrow();
  });
});

it('Rahmen: Teile kommen unverändert und in ihrer Reihenfolge an', () => {
  const teile = [Buffer.from('eins'), Buffer.alloc(0), Buffer.from([0, 255])];
  expect(entpacke(Buffer.concat(packe({ a: 1 }, teile)))).toEqual({ kopf: { a: 1 }, teile });
});
