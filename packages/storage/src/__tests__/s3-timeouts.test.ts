// Ein Object Store, der Verbindungen annimmt und nie antwortet, hielt die Sicherung vor
// dem ersten Dump für immer an: Ohne Angabe wartet das AWS-SDK unbegrenzt.
import { readdirSync, readFileSync } from 'node:fs';
import { createServer, type AddressInfo, type Server, type Socket } from 'node:net';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { setTimeout as sleep } from 'node:timers/promises';
import { GetObjectCommand, ListBucketsCommand, S3Client } from '@aws-sdk/client-s3';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { S3RequestHandler } from '../client';
import {
  ignoreReceiverPauses,
  S3_BACKUP_TIMEOUTS,
  S3_HINTERGRUND_TIMEOUTS,
  S3_TIMEOUTS,
} from '../s3-timeouts';

const ROOT = join(import.meta.dirname, '../../../..');
/** Begrenzt nur den Fehlerfall. */
const FRIST = { timeout: 15_000 };
const sockets = new Set<Socket>();
let server: Server | undefined;

async function s3Gegen(antwort: (socket: Socket) => void, limits: { socketTimeout: number }) {
  server = createServer((socket) => {
    sockets.add(socket.on('error', () => undefined));
    socket.once('data', () => antwort(socket));
  });
  await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', resolve));
  return new S3Client({
    endpoint: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    region: 'eu-central-1',
    credentials: { accessKeyId: 'test', secretAccessKey: 'test' },
    forcePathStyle: true,
    maxAttempts: 1,
    requestHandler: { ...S3_TIMEOUTS, ...limits },
  });
}

/**
 * Antwort mit großzügigem Limit, erst danach das kurze: Sonst bräche auf einem langsamen
 * Rechner schon das Warten auf die Antwort ab. Unter 6 s setzt das SDK das Limit sofort beim
 * Verbinden; darüber erst nach 3 s, und das kurze bliebe ohne Wirkung.
 */
async function antwortMitLimit(antwort: (socket: Socket) => void, socketTimeout: number) {
  const s3 = await s3Gegen(antwort, { socketTimeout: 5_000 });
  const { Body } = await s3.send(new GetObjectCommand({ Bucket: 'gobd', Key: 'dokument' }));
  const body = Body as Readable & { socket: Socket };
  // Das Limit aus der Konfiguration gilt auch nach dem Antwortkopf.
  expect(body.socket.timeout).toBe(5_000);
  body.socket.setTimeout(socketTimeout);
  return body.on('error', () => undefined);
}

afterEach(async () => {
  for (const socket of sockets) socket.destroy();
  sockets.clear();
  await new Promise((resolve) => (server ? server.close(resolve) : resolve(undefined)));
  server = undefined;
});

describe('Zeitlimits der S3-Verbindungen', () => {
  it('bricht ab, wenn der Object Store annimmt und nie antwortet', async () => {
    const s3 = await s3Gegen(() => undefined, { socketTimeout: 200 });
    const ergebnis = await s3.send(new ListBucketsCommand({})).then(
      () => 'beantwortet',
      (error: Error) => error.name,
    );
    expect(ergebnis).toBe('TimeoutError');
  });

  // Je Anfrage drei Versuche, je Upload zwei Anfragen: Ein Object Store, der stand, hielt den
  // Upload 198 Sekunden auf und mit ihm seinen Platz am Reverse Proxy.
  it('fragt nach einem abgelaufenen Zeitlimit kurz nicht mehr und danach wieder', async () => {
    let antwortet = false;
    const angefragt = vi.fn((socket: Socket) => {
      if (antwortet) socket.end('HTTP/1.1 200 OK\r\nContent-Length: 0\r\n\r\n');
    });
    const { config } = await s3Gegen(angefragt, { socketTimeout: 200 });
    const s3 = new S3Client({
      ...{ endpoint: config.endpoint!, region: config.region, credentials: config.credentials },
      forcePathStyle: true,
      requestHandler: new S3RequestHandler({ ...S3_TIMEOUTS, socketTimeout: 200 }),
    });
    const frage = () => s3.send(new GetObjectCommand({ Bucket: 'gobd', Key: 'dokument' }));

    await expect(frage()).rejects.toMatchObject({ name: 'TimeoutError' });
    await expect(frage()).rejects.toMatchObject({ name: 'TimeoutError' });
    expect(angefragt).toHaveBeenCalledTimes(1);

    // Nach der Pause sieht nur eine Anfrage nach, sonst hingen alle wieder zugleich.
    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 5_001);
    await Promise.all(
      [frage(), frage(), frage()].map((antwort) =>
        expect(antwort).rejects.toMatchObject({ name: 'TimeoutError' }),
      ),
    );
    expect(angefragt).toHaveBeenCalledTimes(2);

    antwortet = true;
    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 5_001);
    await expect(frage()).resolves.toBeDefined();
    await expect(Promise.all([frage(), frage()])).resolves.toHaveLength(2);
    vi.restoreAllMocks();
  });

  it('bricht auch eine Übertragung ab, die mittendrin stehen bleibt', async () => {
    const body = await antwortMitLimit(
      (socket) => socket.write('HTTP/1.1 200 OK\r\nContent-Length: 1000\r\n\r\nAnfang'),
      200,
    );
    const ergebnis = await body.toArray().then(
      () => 'vollständig',
      () => 'abgebrochen',
    );
    expect(ergebnis).toBe('abgebrochen');
  });

  // Ein angehaltener Download brach nach 30 Sekunden ab: Die Verbindung zum Object Store
  // ruht dann nur, weil der Empfänger nichts abnimmt.
  describe('beim Durchreichen an einen Empfänger', () => {
    const GROESSE = 16 * 1024 * 1024;
    const kopf = (groesse: number) => `HTTP/1.1 200 OK\r\nContent-Length: ${groesse}\r\n\r\n`;
    const vollstaendig =
      (groesse = GROESSE) =>
      (socket: Socket) => {
        socket.write(kopf(groesse));
        socket.write(Buffer.alloc(groesse));
      };
    const objekt = (antwort: (socket: Socket) => void) => antwortMitLimit(antwort, 300);
    async function rest(body: Readable): Promise<number | string> {
      let bytes = 0;
      try {
        for await (const chunk of body) bytes += (chunk as Buffer).byteLength;
        return bytes;
      } catch (error) {
        return (error as Error).name;
      }
    }

    it.each([
      ['überdauert eine Pause des Empfängers', { abnehmen: true, pauseLimit: 5_000 }, GROESSE],
      ['bricht nach einer zu langen Pause ab', { abnehmen: true, pauseLimit: 100 }, 'TimeoutError'],
      // HEAD-Anfragen und früh getrennte Browser lesen die Antwort nie: Nach 50 davon hatte
      // der Client keine freie Verbindung mehr, bis die Anwendung neu startete.
      // Das Pausenlimit liegt über FRIST: Es darf hier nicht gelten.
      [
        'gibt eine nie gelesene Antwort frei',
        { abnehmen: false, pauseLimit: 60_000 },
        'TimeoutError',
      ],
    ])('%s', async (_fall, { abnehmen, pauseLimit }, ergebnis) => {
      const body = await objekt(vollstaendig());
      const receiverTook = ignoreReceiverPauses(body, { socketTimeout: 300, pauseLimit });
      if (abnehmen) receiverTook();
      if (ergebnis === 'TimeoutError')
        await vi.waitFor(() => expect(body.destroyed).toBe(true), FRIST);
      else await sleep(1_500);
      expect(body.destroyed).toBe(ergebnis === 'TimeoutError');
      expect(await rest(body)).toBe(ergebnis);
    });

    // Kleinere Antworten sind schon ganz empfangen: Beim Ablauf schließt nur die Verbindung,
    // der Body meldet kein Ende, und der Zeitgeber hielt ihn bis zum Neustart im Speicher.
    // Ab welcher Größe das geschah, hing auch davon ab, ob ein Web-Stream davor puffert.
    it.each([
      [1, 'unmittelbar'],
      [400, 'unmittelbar'],
      [40, 'als Web-Stream'],
      [80, 'als Web-Stream'],
      [130, 'als Web-Stream'],
      [190, 'als Web-Stream'],
    ] as const)(
      'behält von einer nie gelesenen Antwort mit %i KB keinen Zeitgeber (%s)',
      async (kilobyte, weitergabe) => {
        const body = await objekt(vollstaendig(kilobyte * 1024));
        const setzen = vi.spyOn(globalThis, 'setInterval');
        const loeschen = vi.spyOn(globalThis, 'clearInterval');
        try {
          ignoreReceiverPauses(body, { socketTimeout: 300 });
          // So reicht streamVerifiedObject den Body weiter; niemand liest ihn.
          if (weitergabe === 'als Web-Stream') Readable.toWeb(body);
          const zeitgeber = setzen.mock.results[0]!.value as NodeJS.Timeout;
          await vi.waitFor(() => expect(loeschen).toHaveBeenCalledWith(zeitgeber), FRIST);
        } finally {
          setzen.mockRestore();
          loeschen.mockRestore();
        }
      },
    );

    it.each([1, 130, 400])(
      'liefert nach einer Pause auch eine Antwort mit %i KB vollständig',
      async (kilobyte) => {
        const body = await objekt(vollstaendig(kilobyte * 1024));
        ignoreReceiverPauses(body, { socketTimeout: 300, pauseLimit: 5_000 })();
        await sleep(1_500);
        expect(await rest(body)).toBe(kilobyte * 1024);
      },
    );

    it('bricht weiter ab, wenn der Object Store mitten im Objekt stehen bleibt', async () => {
      const body = await objekt((socket) => socket.write(`${kopf(GROESSE)}Anfang`));
      ignoreReceiverPauses(body, { socketTimeout: 300 })();
      // Der Empfänger hat alles abgeholt und wartet auf den Rest.
      expect(await rest(body)).toBe('TimeoutError');
    });
  });

  it('gelten für jeden S3-Client, den Produktivcode erzeugt', () => {
    const ohne: string[] = [];
    let gefunden = 0;
    for (const ordner of ['apps', 'packages', 'scripts']) {
      for (const datei of readdirSync(join(ROOT, ordner), { recursive: true, encoding: 'utf8' })) {
        if (/node_modules|\.next|__tests__|[\\/]dist[\\/]/.test(datei)) continue;
        if (!/\.(ts|tsx|mjs|js|sh)$/.test(datei)) continue;
        const quelle = readFileSync(join(ROOT, ordner, datei), 'utf8');
        for (const [aufruf] of quelle.matchAll(/new S3Client\(\{[\s\S]*?\n\s*\}\);/g)) {
          gefunden += 1;
          if (!/requestHandler:[\s\S]*?(TIMEOUTS|socketTimeout)/.test(aufruf)) ohne.push(datei);
        }
      }
    }
    expect(gefunden).toBeGreaterThanOrEqual(8);
    expect(ohne).toEqual([]);
    for (const limits of [S3_TIMEOUTS, S3_HINTERGRUND_TIMEOUTS, S3_BACKUP_TIMEOUTS])
      expect(Object.values(limits).every((limit) => limit > 0)).toBe(true);
  });
});
