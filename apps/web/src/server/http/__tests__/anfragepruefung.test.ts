// Eine einzelne Anfrage ohne Anmeldung hielt den ganzen Prozess an: Next und React lesen
// Adresse, Formular und Action-Argumente vor jedem eigenen Code, teils mit quadratischem
// Aufwand. Die Prüfung steht deshalb vor Next.
import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import http from 'node:http';
import { Socket, type AddressInfo } from 'node:net';
import { dirname, join } from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  FORMULARGRENZEN,
  GROSSE_FRIST_MS,
  MAX_BYTES_OHNE_SKRIPT,
  MAX_COOKIES,
  MAX_GROSSE_ZUGLEICH,
  MAX_JSON_EINTRAEGE,
  MAX_SUCHPARAMETER,
  MAX_TEILE_MIT_DATEI,
} from '@/lib/anfragegrenzen';
import { PROXY_BODY_LIMIT_BYTES } from '@/lib/upload-limits.mjs';
import { hoechstumfang, mitAnfragepruefung, pruefeInhalt, pruefeKopf } from '../anfragepruefung';

const T = '----WebKitFormBoundary0123456789abcdef';
const MULTIPART = { 'content-type': `multipart/form-data; boundary=${T}` };
const AUFRUF = { 'next-action': 'a'.repeat(42) };

const teil = (name: string, wert = '', datei?: string) =>
  `--${T}\r\nContent-Disposition: form-data; name="${name}"` +
  (datei === undefined ? '' : `; filename="${datei}"\r\nContent-Type: application/octet-stream`) +
  `\r\n\r\n${wert}\r\n`;
const formular = (...teile: string[]) => Buffer.from(`${teile.join('')}--${T}--\r\n`);
const viele = (anzahl: number, eins: (i: number) => string) =>
  Array.from({ length: anzahl }, (_, i) => eins(i));

describe('Adresse und Cookies', () => {
  it('lässt gewöhnliche Anfragen durch', () => {
    expect(pruefeKopf('/staff/clients?seite=2&suche=Muster', { cookie: 'a=1; b=2' })).toBeNull();
    expect(pruefeKopf('/', {})).toBeNull();
  });

  it('begrenzt die Zahl der Suchparameter und Cookies', () => {
    expect(pruefeKopf(`/x?${'a&'.repeat(MAX_SUCHPARAMETER - 1)}a`, {})).toBeNull();
    expect(pruefeKopf(`/x?${'a&'.repeat(MAX_SUCHPARAMETER)}a`, {})).toBe(414);
    expect(pruefeKopf('/x', { cookie: 'a=;'.repeat(MAX_COOKIES - 1) })).toBeNull();
    expect(pruefeKopf('/x', { cookie: 'a=;'.repeat(MAX_COOKIES) })).toBe(431);
  });
});

describe('Formulare', () => {
  it('lässt durch, was Browser senden', async () => {
    const daten = new FormData();
    daten.append('answer.name "in" [0]', 'Größe\r\nzwei Zeilen');
    daten.append('datei', new File(['%PDF-1.4'], 'Beleg „März“.pdf', { type: 'application/pdf' }));
    const anfrage = new Request('http://x', { method: 'POST', body: daten });
    const kopf = { 'content-type': anfrage.headers.get('content-type')! };
    const inhalt = Buffer.from(await anfrage.arrayBuffer());
    expect(pruefeInhalt(kopf, inhalt)).toBeNull();
    expect(pruefeInhalt({ ...kopf, ...AUFRUF }, inhalt)).toBeNull();
    // Ein leeres Dateifeld; Node ließe hier den Dateinamen weg.
    expect(pruefeInhalt(MULTIPART, formular(teil('leer', '', '')))).toBeNull();
    expect(pruefeInhalt(MULTIPART, formular())).toBeNull();
  });

  it('begrenzt die Zahl der Felder', () => {
    const felder = (n: number) => formular(...viele(n, (i) => teil(`f${i}`)));
    expect(pruefeInhalt(MULTIPART, felder(FORMULARGRENZEN.felder))).toBeNull();
    expect(pruefeInhalt(MULTIPART, felder(FORMULARGRENZEN.felder + 1))).toBe(413);
  });

  // 2 MB aus Feldern mit langen Namen hielten Portal und Kanzlei je Anfrage rund 340 ms an.
  it('zählt lange Feldnamen wie weitere Felder, Dateinamen nicht', () => {
    const felder = (anzahl: number, laenge: number) =>
      formular(...viele(anzahl, (i) => teil(`${i}`.padEnd(laenge, 'n'))));
    for (const kopf of [MULTIPART, { ...MULTIPART, ...AUFRUF }]) {
      expect(pruefeInhalt(kopf, felder(FORMULARGRENZEN.felder, 63))).toBeNull();
      expect(pruefeInhalt(kopf, felder(FORMULARGRENZEN.felder / 2, 64))).toBeNull();
      expect(pruefeInhalt(kopf, felder(FORMULARGRENZEN.felder / 2 + 1, 64))).toBe(413);
      expect(pruefeInhalt(kopf, felder(2_400, 760))).toBe(413);
    }
    const dateien = viele(MAX_TEILE_MIT_DATEI, (i) => teil(`f${i}`, 'x', 'n'.repeat(750)));
    expect(pruefeInhalt(MULTIPART, formular(...dateien))).toBeNull();
  });

  it('begrenzt Formulare mit Dateien enger; leere Dateifelder zählen mit, die Leser legen sie an', () => {
    const mitDatei = (n: number, name: string) =>
      formular(...viele(n - 2, (i) => teil(`f${i}`)), teil('d', '', name), teil('g'));
    for (const name of ['a.pdf', '']) {
      expect(pruefeInhalt(MULTIPART, mitDatei(MAX_TEILE_MIT_DATEI, name))).toBeNull();
      expect(pruefeInhalt(MULTIPART, mitDatei(MAX_TEILE_MIT_DATEI + 1, name))).toBe(413);
    }
  });

  it('begrenzt den Text, nicht die Datei', () => {
    const gross = 'x'.repeat(FORMULARGRENZEN.zeichen);
    expect(pruefeInhalt(MULTIPART, formular(teil('datei', gross, 'a.pdf')))).toBeNull();
    expect(pruefeInhalt(MULTIPART, formular(teil('text', gross)))).toBe(413);
  });

  const zuVieleObjekte = `[${'{},'.repeat(MAX_JSON_EINTRAEGE / 2)}{}]`;

  it('begrenzt JSON dort, wo React es liest', () => {
    const mit = (name: string) => formular(teil(name, zuVieleObjekte));
    // Aufruf aus dem Browser: alles außer den Feldern übergebener Formulare.
    expect(pruefeInhalt({ ...MULTIPART, ...AUFRUF }, mit('0'))).toBe(413);
    expect(pruefeInhalt({ ...MULTIPART, ...AUFRUF }, mit('0x1'))).toBe(413);
    expect(pruefeInhalt({ ...MULTIPART, ...AUFRUF }, mit('_1_nachweis'))).toBeNull();
    // Formular ohne JavaScript: gebundene Argumente.
    expect(pruefeInhalt(MULTIPART, mit('$ACTION_1:0'))).toBe(413);
    expect(pruefeInhalt(MULTIPART, mit('nachweis'))).toBeNull();
  });

  it('teilt die Grenze zwischen Feldern und JSON-Einträgen auf', () => {
    const aufruf = (felder: number, eintraege: number) =>
      formular(
        ...viele(felder - 1, (i) => teil(`_1_${i}`)),
        teil('0', `[${'0,'.repeat(eintraege - 1)}0]`),
      );
    const kopf = { ...MULTIPART, ...AUFRUF };
    const [felder, eintraege] = [FORMULARGRENZEN.felder / 2, MAX_JSON_EINTRAEGE / 2];
    expect(pruefeInhalt(kopf, aufruf(felder, eintraege))).toBeNull();
    expect(pruefeInhalt(kopf, aufruf(felder + 1, eintraege))).toBe(413);
    expect(pruefeInhalt(kopf, aufruf(felder, eintraege + 1))).toBe(413);
  });

  it('nimmt nur die Schreibweise der Browser an', () => {
    const inhalt = formular(teil('a', '1'));
    const alsText = inhalt.toString();
    const ohne = (typ: string) => pruefeInhalt({ 'content-type': typ }, inhalt);
    expect(ohne(`multipart/form-data; boundary="${T}"`)).toBeNull();
    expect(ohne('multipart/form-data')).toBe(400);
    // Kürzere sendet kein Browser; die Suche danach dauert länger.
    const mit = (zeile: string) =>
      pruefeInhalt(
        { 'content-type': `multipart/form-data; boundary=${zeile}` },
        Buffer.from(alsText.replaceAll(T, zeile)),
      );
    expect(mit('-'.repeat(27) + '123')).toBeNull();
    expect(mit('-'.repeat(27) + '12')).toBe(400);
    expect(ohne(`multipart/form-data; boundary=x; boundary=${T}`)).toBe(400);
    expect(ohne(`multipart/mixed; boundary=${T}`)).toBe(400);
    expect(ohne(`Multipart/Form-Data; boundary=${T}`)).toBe(400);
    for (const falsch of [
      `Vorspann\r\n${alsText}`,
      `${alsText}Nachspann`,
      alsText.replace('form-data; name="a"', 'form-data; name="a"; name="b"'),
      alsText.replace('name="a"', 'name="0"; xfilename="a"'),
      alsText.replace('name="a"', 'name="a\\"; filename="x"'),
      alsText.replace('name="a"', 'name="a"\r\nContent-Transfer-Encoding: base64'),
      // Ohne Dateinamen ist der Teil für Busboy ein Textfeld, mit dem Zeichensatz seines Typs.
      alsText.replace('name="a"', 'name="a"\r\nContent-Type: text/plain'),
      alsText.replace('name="a"', 'name="a"; filename=""'),
      alsText.replace('name="a"', `name="${'a'.repeat(8_192)}"`),
      // Undici ließe das BOM weg, Busboy nicht.
      alsText.replace('name="a"', 'name="\uFEFFa"'),
      alsText.replace('name="a"', 'name="a"; FILENAME=""\r\nContent-Type: text/plain'),
      alsText.slice(0, -4),
    ]) {
      expect(pruefeInhalt(MULTIPART, Buffer.from(falsch)), falsch).toBe(400);
    }
  });

  it('begrenzt auch Formulare in der Adressschreibweise', () => {
    const typ = { 'content-type': 'application/x-www-form-urlencoded' };
    const felder = (n: number) => Buffer.from('a&'.repeat(n - 1) + 'a');
    expect(pruefeInhalt(typ, felder(FORMULARGRENZEN.felder))).toBeNull();
    expect(pruefeInhalt(typ, felder(FORMULARGRENZEN.felder + 1))).toBe(413);
  });
});

describe('JSON', () => {
  const text = { ...AUFRUF, 'content-type': 'text/plain;charset=UTF-8' };

  const liste = (n: number, wert: string) => Buffer.from(`[${Array(n).fill(wert).join(',')}]`);

  it.each([
    ['0', 1],
    ['{}', 2],
    ['"Muster, [Beispiel] {Probe}"', 2],
    // Verweise zählen mit jedem Zeichen, `$$` steht für ein gewöhnliches `$`.
    ['"$0:x"', 6],
    ['"\\u00240:x"', 10],
    ['"$$0:x"', 2],
  ])('zählt %s als %i', (wert, zaehlt) => {
    const hoechstens = Math.floor(MAX_JSON_EINTRAEGE / zaehlt);
    expect(pruefeInhalt(text, liste(hoechstens, wert))).toBeNull();
    expect(pruefeInhalt(text, liste(hoechstens + 1, wert))).toBe(413);
  });

  it('erkennt, wo ein Text endet', () => {
    const zuViele = ','.repeat(MAX_JSON_EINTRAEGE + 1);
    expect(pruefeInhalt(text, Buffer.from(`["${zuViele}"]`))).toBeNull();
    expect(pruefeInhalt(text, Buffer.from(`["\\"${zuViele}"]`))).toBeNull();
    expect(pruefeInhalt(text, Buffer.from(`["\\\\"${zuViele}]`))).toBe(413);
  });

  it('begrenzt den Pfad eines einzigen Verweises', () => {
    const pfad = (n: number) => Buffer.from(`["$1${':a'.repeat(n)}"]`);
    expect(pruefeInhalt(text, pfad(MAX_JSON_EINTRAEGE / 2 - 2))).toBeNull();
    expect(pruefeInhalt(text, pfad(MAX_JSON_EINTRAEGE / 2))).toBe(413);
  });
});

it('begrenzt den Umfang: ohne Dateien eng, Uploads weit, Formulare ohne JavaScript dazwischen', () => {
  const upload = { ...MULTIPART, ...AUFRUF };
  expect(hoechstumfang('/portal/login', upload)).toBe(PROXY_BODY_LIMIT_BYTES);
  for (const pfad of ['/portal/login', '/api/../portal/login', '/api/portal/documents/x/commit']) {
    expect(hoechstumfang(pfad, MULTIPART), pfad).toBe(MAX_BYTES_OHNE_SKRIPT);
  }
  for (const kopf of [{}, AUFRUF, { 'content-type': 'application/json' }]) {
    expect(hoechstumfang('/api/x', kopf)).toBe(FORMULARGRENZEN.zeichen);
  }
});

it('nimmt an jeder Route, die Dateien liest, so große an wie sie', () => {
  const api = join(import.meta.dirname, '../../../app/api');
  const routen = readdirSync(api, { recursive: true, encoding: 'utf8' })
    .filter((datei) => datei.endsWith('route.ts'))
    .filter((datei) =>
      /parseMultipartUpload|\.formData\(/.test(readFileSync(join(api, datei), 'utf8')),
    )
    .map(
      (datei) =>
        `/api/${dirname(datei)
          .replaceAll('\\', '/')
          .replace(/\[\w+\]/g, randomUUID())}`,
    );
  expect(routen.length).toBeGreaterThan(4);
  for (const pfad of routen) {
    expect(hoechstumfang(pfad, MULTIPART), pfad).toBe(PROXY_BODY_LIMIT_BYTES);
  }
});

describe('vor dem Server', () => {
  let server: http.Server;
  let port = 0;
  const empfangen: string[] = [];

  beforeAll(async () => {
    server = http.createServer(
      mitAnfragepruefung((anfrage, antwort) => {
        empfangen.push(anfrage.url ?? '');
        const stuecke: Buffer[] = [];
        anfrage.on('data', (stueck: Buffer) => stuecke.push(stueck));
        anfrage.on('end', () => {
          // Die Prüfung setzt eine eigene Trennzeile ein; der Vergleich hier gilt dem übrigen Inhalt.
          const zeile = anfrage.headers['content-type']?.split('boundary=')[1];
          const inhalt = Buffer.concat(stuecke).toString();
          antwort.end(zeile ? inhalt.replaceAll(zeile, T) : inhalt);
        });
      }),
    );
    await new Promise<void>((fertig) => server.listen(0, '127.0.0.1', fertig));
    port = (server.address() as AddressInfo).port;
  });
  afterAll(() => new Promise((fertig) => server.close(fertig)));

  const agent = new http.Agent({ keepAlive: true, maxSockets: 1 });
  afterAll(() => agent.destroy());
  const sende = (
    pfad: string,
    kopf: http.OutgoingHttpHeaders = {},
    stuecke: readonly (string | Buffer)[] = [],
  ) =>
    new Promise<{ status: number; text: string }>((fertig, fehler) => {
      const methode = stuecke.length > 0 ? 'POST' : 'GET';
      const anfrage = http.request(
        { host: '127.0.0.1', port, path: pfad, method: methode, headers: kopf, agent },
        (antwort) => {
          let text = '';
          antwort.setEncoding('utf8').on('data', (stueck: string) => (text += stueck));
          antwort.on('end', () => fertig({ status: antwort.statusCode ?? 0, text }));
        },
      );
      anfrage.on('error', fehler);
      for (const stueck of stuecke) anfrage.write(stueck);
      anfrage.end();
    });

  it('reicht den Inhalt vollständig weiter, auch in Stücken und nacheinander', async () => {
    const inhalt = formular(teil('a', 'Wert'));
    const stuecke = [...inhalt].map((byte) => Buffer.from([byte]));
    expect(await sende('/stuecke', MULTIPART, stuecke)).toEqual({
      status: 200,
      text: inhalt.toString(),
    });
    const laenge = { ...MULTIPART, 'content-length': inhalt.length };
    expect((await sende('/laenge', laenge, [inhalt])).text).toBe(inhalt.toString());
    expect(await sende('/ohne')).toEqual({ status: 200, text: '' });
    expect(empfangen.slice(-3)).toEqual(['/stuecke', '/laenge', '/ohne']);
  });

  // Hier gibt es keine Trennzeile zu ersetzen; der Versuch warf im HTTP-Parser, und die Antwort blieb aus.
  it('reicht auch ein gestückelt angekündigtes Formular ohne jeden Inhalt weiter', async () => {
    expect(await sende('/leer', MULTIPART, [''])).toEqual({ status: 200, text: '' });
  });

  it('reicht auch einen großen Inhalt unverändert weiter', async () => {
    const inhalt = formular(teil('datei', '0123456789'.repeat(256 * 1024), 'a.pdf'));
    expect((await sende('/gross', MULTIPART, [inhalt])).text === inhalt.toString()).toBe(true);
  });

  it('lehnt ab, ohne den Server zu fragen', async () => {
    const vorher = empfangen.length;
    const inhalt = formular(...viele(FORMULARGRENZEN.felder + 1, (i) => teil(`f${i}`)));
    const zuViele = await sende('/felder', MULTIPART, [inhalt]);
    expect(zuViele.status).toBe(413);
    expect(zuViele.text).toBe('Die Anfrage ist zu groß.');
    expect((await sende(`/x?${'a&'.repeat(MAX_SUCHPARAMETER)}`)).status).toBe(414);
    expect((await sende('/x', { cookie: 'a=;'.repeat(MAX_COOKIES) })).status).toBe(431);
    expect(empfangen).toHaveLength(vorher);
  });

  it('lehnt GET und HEAD mit Inhalt ab: Next liest ihn nicht und hielte ihn bis zur letzten Zeile', async () => {
    const vorher = empfangen.length;
    const { status } = await new Promise<{ status?: number }>((fertig, fehler) => {
      const anfrage = http.request(
        { host: '127.0.0.1', port, path: '/x', method: 'GET', headers: { 'content-length': 1 } },
        (antwort) => fertig({ status: antwort.resume().statusCode }),
      );
      anfrage.on('error', fehler).end('x');
    });
    expect(status).toBe(400);
    expect(empfangen).toHaveLength(vorher);
  });

  it('bricht einen zu großen Inhalt ab, angekündigt oder nicht', async () => {
    const vorher = empfangen.length;
    for (const kopf of [{}, MULTIPART, { ...MULTIPART, ...AUFRUF }]) {
      const hoechstens = hoechstumfang('/x', kopf);
      const zuGross = { ...kopf, 'content-length': hoechstens + 1 };
      const angekuendigt = sende('/x', zuGross, ['x']).catch(() => ({ status: 0 }));
      expect([0, 413]).toContain((await angekuendigt).status);
      const haelfte = Buffer.alloc(hoechstens / 2 + 1);
      const gestueckelt = sende('/x', kopf, [haelfte, haelfte]).catch(() => ({ status: 0 }));
      expect([0, 413]).toContain((await gestueckelt).status);
    }
    expect(empfangen).toHaveLength(vorher);
  });

  it('übersteht einen Abbruch mitten im Inhalt', async () => {
    const vorher = empfangen.length;
    const anfrage = http.request({
      host: '127.0.0.1',
      port,
      path: '/abbruch',
      method: 'POST',
      headers: { ...MULTIPART, 'content-length': 1000 },
    });
    anfrage.on('error', () => undefined);
    anfrage.write('--');
    await new Promise((fertig) => setTimeout(fertig, 50));
    anfrage.destroy();
    expect((await sende('/danach')).status).toBe(200);
    expect(empfangen.slice(vorher)).toEqual(['/danach']);
  });
});

// Node nimmt je Durchlauf der Ereignisschleife eine neue Verbindung an. Beginnen darin alle
// bereiten Anfragen, warten neue Verbindungen auf deren gesamte Rechenzeit, und das je Verbindung.
it('beginnt je Durchlauf der Ereignisschleife eine Anfrage und keine, deren Absender auflegte', async () => {
  const begonnen: string[] = [];
  const nimmAn = mitAnfragepruefung(({ url }) => void begonnen.push(url!));
  const [, zweite] = ['/a', '/b', '/c', '/d'].map((url) => {
    const anfrage = Object.assign(new http.IncomingMessage(new Socket()), { method: 'GET', url });
    nimmAn(anfrage, new http.ServerResponse(anfrage));
    return anfrage;
  });
  zweite!.destroy();
  const jeDurchlauf: string[] = [begonnen.join('')];
  while (jeDurchlauf.length < 5) {
    await new Promise((weiter) => setImmediate(weiter));
    jeDurchlauf.push(begonnen.join(''));
  }
  expect(jeDurchlauf).toEqual(['', '/a', '/a', '/a/c', '/a/c/d']);
});

describe('Uploads nacheinander', () => {
  const GROSS = formular(teil('datei', 'x'.repeat(FORMULARGRENZEN.zeichen), 'a.pdf'));
  const KLEIN = formular(teil('a', '1'));
  let server: http.Server;
  /** Antworten, die der Empfänger noch nicht gegeben hat, je Pfad. */
  let wartend: Map<string, http.ServerResponse>;
  let verbindungen: Socket[];

  beforeEach(async () => {
    wartend = new Map();
    verbindungen = [];
    server = http.createServer(
      mitAnfragepruefung((anfrage, antwort) => {
        anfrage.resume().on('end', () => wartend.set(anfrage.url!, antwort));
      }),
    );
    server.on('connection', (verbindung) => verbindungen.push(verbindung));
    await new Promise<void>((bereit) => server.listen(0, '127.0.0.1', bereit));
  });
  afterEach(async () => {
    vi.restoreAllMocks();
    server.closeAllConnections();
    await new Promise((zu) => server.close(zu));
  });

  function sende(path: string, inhalt: Buffer, typ = MULTIPART['content-type'], von = '127.0.0.2') {
    const { port } = server.address() as AddressInfo;
    const anfrage = http.request({
      ...{ host: '127.0.0.1', port, path, method: 'POST', agent: false, localAddress: von },
      headers: { 'content-type': typ, 'content-length': inhalt.length },
    });
    anfrage.on('error', () => undefined).end(inhalt);
    return anfrage;
  }
  const angekommen = (...pfade: string[]) =>
    vi.waitFor(() => expect([...wartend.keys()].sort()).toEqual(pfade.sort()));
  /** Belegt alle Plätze und stellt einen weiteren Upload an. */
  async function belegt() {
    const erste = viele(MAX_GROSSE_ZUGLEICH, (i) => `/${i}`);
    for (const pfad of erste) sende(pfad, GROSS);
    await angekommen(...erste);
    const naechste = sende('/naechste', GROSS);
    // Kleine Anfragen und JSON jeder Größe kommen vorbei; danach steht fest, dass der Upload wartet.
    sende('/klein', KLEIN);
    sende('/json', Buffer.alloc(FORMULARGRENZEN.zeichen, 'x'), 'application/json');
    await angekommen(...erste, '/klein', '/json');
    return { erste, naechste, alle: [...erste, '/klein', '/json'] };
  }

  it('gibt den Platz mit dem Beginn der Antwort weiter, nicht erst mit ihrem Ende', async () => {
    const { alle } = await belegt();
    wartend.get('/0')!.write('Anfang');
    await angekommen(...alle, '/naechste');
  });

  // Der Reverse Proxy begrenzt nur, was ein einzelner Absender zugleich hochlädt.
  it('liest einen wartenden Upload nicht ein', async () => {
    const { alle } = await belegt();
    const gelesen = () => verbindungen.map(({ bytesRead }) => bytesRead);
    expect(gelesen().filter((bytes) => bytes > 0 && bytes < GROSS.length / 2)).toHaveLength(2);
    wartend.get('/0')!.end('fertig');
    await angekommen(...alle, '/naechste');
    expect(gelesen().filter((bytes) => bytes > 0 && bytes < GROSS.length / 2)).toHaveLength(1);
  });

  it('gibt ihn auch nach einem Abbruch weiter, und wer beim Warten auflegt, bekommt keinen', async () => {
    const { alle, naechste } = await belegt();
    const danach = sende('/danach', GROSS);
    naechste.destroy();
    danach.on('response', () => undefined);
    await new Promise((weiter) => setTimeout(weiter, 50));
    wartend.get('/0')!.destroy();
    await angekommen(...alle, '/danach');
  });

  it('wartet auf eine Anfrage, die ein hängender Dienst aufhält, nicht länger als die Frist', async () => {
    const fristen: (() => void)[] = [];
    const echt = globalThis.setTimeout;
    vi.spyOn(globalThis, 'setTimeout').mockImplementation(((tue: () => void, ms?: number) => {
      if (ms === GROSSE_FRIST_MS) fristen.push(tue);
      return echt(tue, ms);
    }) as typeof setTimeout);
    const { alle } = await belegt();
    expect(fristen).toHaveLength(MAX_GROSSE_ZUGLEICH);
    fristen[0]!();
    await angekommen(...alle, '/naechste');
  });

  it('lässt Next eine Action im eigenen Prozess weitergeben, auch wenn alle Plätze belegt sind', async () => {
    const { alle } = await belegt();
    sende('/weitergegeben', GROSS, undefined, '127.0.0.1');
    await angekommen(...alle, '/weitergegeben');
  });

  it('gibt jeden Platz genau einmal zurück', async () => {
    const { alle } = await belegt();
    wartend.get('/0')!.end('fertig');
    await angekommen(...alle, '/naechste');
    // Antwort, Ende und Schließen derselben Anfrage zählen einmal: Der nächste muss warten.
    sende('/vierte', GROSS);
    sende('/klein2', KLEIN);
    await angekommen(...alle, '/naechste', '/klein2');
  });
});
