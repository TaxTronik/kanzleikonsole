// Next sucht im User-Agent nach Suchmaschinen (html-bots.js, `[\w-]+-Google`). Die Suche rechnet
// quadratisch in der Länge und läuft je Anfrage mehrfach: 14.500 Zeichen, die Traefik durchlässt,
// hielten Portal und Kanzlei je Anfrage rund eine Sekunde an. Übliche Werte haben unter 500.
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, expect, it } from 'vitest';
import { mitAnfragepruefung } from '../anfragepruefung';

let server: http.Server | undefined;
afterEach(() => {
  server?.closeAllConnections();
  server?.close();
});

async function rufe(userAgent: string): Promise<{ status: number; anNext: number }> {
  let anNext = 0;
  server = http.createServer(
    mitAnfragepruefung((_anfrage, antwort) => {
      anNext++;
      antwort.end();
    }),
  );
  await new Promise<void>((bereit) => server!.listen(0, '127.0.0.1', bereit));
  const { port } = server.address() as AddressInfo;
  const status = await new Promise<number>((fertig, fehler) => {
    http
      .get({ host: '127.0.0.1', port, agent: false, headers: { 'user-agent': userAgent } }, (a) => {
        a.resume();
        fertig(a.statusCode!);
      })
      .on('error', fehler);
  });
  return { status, anNext };
}

it('lässt einen langen, aber üblichen User-Agent durch', async () => {
  expect(await rufe(`Mozilla/5.0 (Muster) ${'Beispiel/1.0 '.repeat(35)}`)).toEqual({
    status: 200,
    anNext: 1,
  });
});

it.each([14_500, 4_000])('gibt einen User-Agent mit %i Zeichen nicht an Next', async (laenge) => {
  const { status, anNext } = await rufe('a'.repeat(laenge));
  expect(anNext).toBe(0);
  expect(status).toBe(431);
});
