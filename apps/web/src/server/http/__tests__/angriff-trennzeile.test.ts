// Busboy sucht das Ende eines Teils mit Boyer-Moore-Horspool. Besteht der Inhalt aus dem
// vorletzten Zeichen der Trennzeile, rückt die Suche je Schritt nur um ein Byte vor. Pausen beim
// Weitergeben helfen nicht: Next legt den Inhalt in einen eigenen Strom und liest ihn danach am
// Stück. Eine Server-Aktion von 26 MB hielt Portal und Kanzlei damit ohne Anmeldung jedes Mal
// 300 bis 590 ms an, mit gewöhnlichem Inhalt 85 bis 99 ms. Die Prüfung setzt deshalb eine eigene
// Trennzeile ein, die der Absender nicht kennt.
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { createRequire } from 'node:module';
import { Transform, type Writable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { getCloneableBody } from 'next/dist/server/body-streams';
import { afterEach, describe, expect, it } from 'vitest';
import { mitAnfragepruefung, pruefeInhalt, tauscheTrennzeile } from '../anfragepruefung';

const LAENGE = 25 * 1024 * 1024;

let server: http.Server | undefined;
afterEach(() => {
  server?.closeAllConnections();
  server?.close();
});

const busboy = createRequire(import.meta.url)('next/dist/compiled/busboy') as (
  angaben: object,
) => Writable;

/** Liest wie Next (action-handler.js): Inhalt vorhalten, dann durch die Größenprüfung in Busboy. */
async function lies(anfrage: http.IncomingMessage): Promise<void> {
  const inhalt = getCloneableBody(anfrage, 64 * 1024 * 1024);
  const kopie = inhalt.cloneBodyStream();
  await inhalt.finalize();
  const leser = busboy({ defParamCharset: 'utf8', headers: anfrage.headers });
  leser.on('file', (_name: string, datei: NodeJS.ReadableStream) => datei.resume());
  const groesse = new Transform({ transform: (stueck, _art, weiter) => weiter(null, stueck) });
  await pipeline(kopie, groesse, leser);
}

const DATEI =
  'Content-Disposition: form-data; name="_1_datei"; filename="a.pdf"\r\n' +
  'Content-Type: application/pdf\r\n\r\n';

/** Längste Pause der Ereignisschleife, während eine Anfrage geprüft und gelesen wird. */
async function pause(
  trennzeile: string,
  fuellung: string,
  status = 200,
  kopf = DATEI,
): Promise<number> {
  server = http.createServer(
    mitAnfragepruefung((anfrage, antwort) => {
      void lies(anfrage).then(() => antwort.end('gelesen'));
    }),
  );
  await new Promise<void>((bereit) => server!.listen(0, '127.0.0.1', bereit));
  const { port } = server.address() as AddressInfo;
  const inhalt = Buffer.concat([
    Buffer.from(`--${trennzeile}\r\n${kopf}`),
    Buffer.alloc(LAENGE, fuellung),
    Buffer.from(`\r\n--${trennzeile}--\r\n`),
  ]);
  let laengste = 0;
  let zuletzt = performance.now();
  const uhr = setInterval(() => {
    laengste = Math.max(laengste, performance.now() - zuletzt);
    zuletzt = performance.now();
  }, 1);
  const erhalten = await new Promise<number>((fertig, fehler) => {
    http
      .request(
        {
          ...{ host: '127.0.0.1', port, method: 'POST', agent: false },
          headers: {
            'next-action': 'a'.repeat(42),
            'content-type': `multipart/form-data; boundary=${trennzeile}`,
            'content-length': inhalt.length,
          },
        },
        (antwort) => antwort.resume().on('end', () => fertig(antwort.statusCode!)),
      )
      .on('error', fehler)
      .end(inhalt);
  });
  clearInterval(uhr);
  server.close();
  expect(erhalten).toBe(status);
  return laengste;
}

const CHROME = '----WebKitFormBoundary0123456789abcdef';
/** Der jeweils kürzeste von drei Läufen: Last auf dem Rechner verlängert, nie verkürzt. */
const kuerzeste = async (...angaben: Parameters<typeof pause>) =>
  Math.min(await pause(...angaben), await pause(...angaben), await pause(...angaben));

describe('Angriff: Inhalt, der der Trennzeile ähnelt', () => {
  it.each<[string, ...Parameters<typeof pause>]>([
    ['Trennzeile wie von Chrome, vorletztes Zeichen', CHROME, 'e'],
    ['Trennzeile und Inhalt aus demselben Zeichen', 'a'.repeat(70), 'a'],
    // Am Stück brauchte schon die Suche der Prüfung dafür 170 ms.
    [
      'Trennzeile, die sich fast wiederholt',
      `${'b'.repeat(29)}a${'b'.repeat(6)}ab`,
      `\r${'b'.repeat(35)}ab`,
    ],
    ['Teilkopf ohne Ende', CHROME, '\r', 400, 'Content-Disposition: form-data; name="x"'],
  ])(
    '%s: hält den Prozess nicht länger an als gewöhnlicher Inhalt',
    async (_, ...angaben) => {
      await pause(CHROME, 'x'); // warm
      const gewoehnlich = await kuerzeste(CHROME, 'x');
      expect(await kuerzeste(...angaben)).toBeLessThan(2 * gewoehnlich + 20);
    },
    60_000,
  );
});

describe('Ausgetauschte Trennzeile', () => {
  const formular = (dateien: readonly Buffer[]) =>
    Buffer.concat([
      ...dateien.flatMap((datei) => [
        Buffer.from(`--${CHROME}\r\n${DATEI}`),
        datei,
        Buffer.from('\r\n'),
      ]),
      Buffer.from(`--${CHROME}--\r\n`),
    ]);

  async function mitBusboy(typ: string, inhalt: Buffer): Promise<Buffer[]> {
    const dateien: Buffer[][] = [];
    const leser = busboy({ headers: { 'content-type': typ } });
    leser.on('file', (_name: string, datei: NodeJS.ReadableStream) => {
      const stuecke: Buffer[] = [];
      dateien.push(stuecke);
      datei.on('data', (stueck: Buffer) => stuecke.push(stueck));
    });
    await pipeline([inhalt], leser);
    return dateien.map((stuecke) => Buffer.concat(stuecke));
  }

  async function mitUndici(typ: string, inhalt: Buffer): Promise<Buffer[]> {
    const angaben = { headers: { 'content-type': typ } };
    const daten = await new Response(new Uint8Array(inhalt), angaben).formData();
    const dateien = daten.getAll('_1_datei') as File[];
    return Promise.all(dateien.map(async (datei) => Buffer.from(await datei.arrayBuffer())));
  }

  it.each([`boundary=${CHROME}`, `boundary="${CHROME}"`])(
    'lässt Dateien Byte für Byte gleich, auch mit der alten Trennzeile darin (%s)',
    async (angabe) => {
      const dateien = [
        Buffer.from(`${CHROME}\n--${CHROME}--\r\n${CHROME}\r\n-${CHROME}`),
        Buffer.from(Array.from({ length: 70_000 }, (_, i) => (i * 31) % 256)),
        Buffer.from('\r\n'),
        Buffer.alloc(0),
      ];
      const kopf = { 'content-type': `multipart/form-data; ${angabe}` };
      const inhalt = formular(dateien);
      expect(pruefeInhalt(kopf, inhalt)).toBeNull();
      const laenge = inhalt.length;
      tauscheTrennzeile(kopf, inhalt);
      expect(inhalt).toHaveLength(laenge);
      expect(await mitBusboy(kopf['content-type'], inhalt)).toEqual(dateien);
      expect(await mitUndici(kopf['content-type'], inhalt)).toEqual(dateien);
      // Next reicht manche Aufrufe an den eigenen Prozess weiter; dort läuft die Prüfung noch einmal.
      expect(pruefeInhalt(kopf, inhalt)).toBeNull();
    },
  );

  it('ist jedes Mal eine andere und endet auf ein Zeichen, das im Inhalt selten ist', () => {
    const zeilen = Array.from({ length: 50 }, () => {
      const kopf = { 'content-type': `multipart/form-data; boundary=${CHROME}` };
      const buchstaben = Buffer.alloc(
        1024 * 1024,
        'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ012345678',
      );
      tauscheTrennzeile(kopf, formular([buchstaben]));
      return kopf['content-type'].split('boundary=')[1]!;
    });
    expect(new Set(zeilen.map((zeile) => zeile.slice(0, 12))).size).toBe(50);
    for (const zeile of zeilen) expect(zeile.slice(12)).toBe('9'.repeat(CHROME.length - 12));
  });
});
