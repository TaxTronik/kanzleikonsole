// Sobald die Antwort beginnt, braucht den Inhalt niemand mehr. Die Prüfung hielt ihn, solange es
// die Anfrage gab, also bis der Empfänger die Antwort abgeholt hatte. 500 Abrufe einer großen
// Datei mit je 1 MB Inhalt, die niemand liest, beendeten so das Portal (1 GB) durch Traefik
// hindurch, von einem Absender aus. Bei Uploads hielt ihn auch die Warteschlange.
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';
import { afterEach, expect, it, vi } from 'vitest';
import { mitAnfragepruefung } from '../anfragepruefung';

const MIB = 1024 * 1024;
const T = '----WebKitFormBoundary0123456789abcdef';
const UPLOAD = Buffer.concat([
  Buffer.from(`--${T}\r\nContent-Disposition: form-data; name="datei"; filename="a.pdf"\r\n\r\n`),
  Buffer.alloc(4 * MIB),
  Buffer.from(`\r\n--${T}--\r\n`),
]);

let server: http.Server | undefined;
afterEach(() => {
  server?.closeAllConnections();
  server?.close();
});

it.each([
  ['Text', 60, 'text/plain', Buffer.alloc(MIB - 1, 0x61)],
  ['Upload', 20, `multipart/form-data; boundary=${T}`, UPLOAD],
])(
  'hält vom Inhalt nach Beginn der Antwort höchstens ein Viertel: %s',
  async (_, anzahl, typ, inhalt) => {
    setFlagsFromString('--expose_gc');
    const raeumeAuf = runInNewContext('gc') as () => void;
    // Wie eine Datei an einen Empfänger, der nicht liest: Kopfzeilen ja, Ende nie.
    server = http.createServer(
      mitAnfragepruefung((anfrage, antwort) => {
        anfrage.resume().on('end', () => antwort.writeHead(200).write('x'));
      }),
    );
    await new Promise<void>((bereit) => server!.listen(0, '127.0.0.1', bereit));
    const { port } = server.address() as AddressInfo;
    const lies = () => {
      raeumeAuf();
      return process.memoryUsage().arrayBuffers;
    };
    const vorher = lies();
    await Promise.all(
      Array.from({ length: anzahl }, () => {
        const anfrage = http.request({
          // Von einer fremden Adresse: Uploads aus dem eigenen Prozess warten nicht.
          ...{ host: '127.0.0.1', port, agent: false, localAddress: '127.0.0.2' },
          headers: { 'content-type': typ, 'content-length': inhalt.length },
        });
        const antwort = new Promise((beginnt) => anfrage.once('response', beginnt));
        anfrage.on('error', () => {});
        anfrage.end(inhalt);
        return antwort;
      }),
    );
    // V8 gibt Puffer erst nach dem Aufräumen im Hintergrund frei; die erste Messung zählt sie noch.
    await vi.waitFor(
      () => expect((lies() - vorher) / MIB).toBeLessThanOrEqual((anzahl * inhalt.length) / 4 / MIB),
      { timeout: 3_000, interval: 50 },
    );
  },
);
