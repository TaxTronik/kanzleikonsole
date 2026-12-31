// Vergleicht die Anfrageprüfung mit den Lesern, die nach ihr kommen: Busboy und React für Aufrufe
// aus dem Browser, Undici und React für Formulare ohne JavaScript, Undici für Routen, so verdrahtet
// wie in next/dist/server/app-render/action-handler.js. Was die Prüfung annimmt, darf keiner von
// ihnen als mehr Felder, Dateien, Zeichen oder JSON-Einträge lesen, als die Grenzen erlauben. Mit der
// ausgetauschten Trennzeile lesen sie dieselben Werte wie mit der alten.
//
// Die Anfragen entstehen aus einem festen Startwert: gültige rund um die Grenzen und gezielt
// verstümmelte. Von Hand mit mehr Fällen: VERGLEICH_FAELLE=2000000 VERGLEICH_START=7 pnpm vitest
// run src/server/http/__tests__/anfrageleser-vergleich.test.ts
import { createRequire } from 'node:module';
import type { Readable } from 'node:stream';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { pruefeInhalt, tauscheTrennzeile } from '../anfragepruefung';

const GRENZEN = vi.hoisted(() => ({ felder: 6, zeichen: 420, mitDatei: 4, eintraege: 24 }));
vi.mock('@/lib/anfragegrenzen', () => ({
  FORMULARGRENZEN: { felder: GRENZEN.felder, zeichen: GRENZEN.zeichen },
  MAX_TEILE_MIT_DATEI: GRENZEN.mitDatei,
  MAX_JSON_EINTRAEGE: GRENZEN.eintraege,
}));

const ID = 'a'.repeat(42);
/** Eine vorhandene Aktion: Bei einer unbekannten liest React ihre gebundenen Werte nicht. */
const MODULE = { [ID]: { id: 'modul', name: 'aktion', chunks: [], async: false } };

const FAELLE = Number(process.env['VERGLEICH_FAELLE'] ?? 10_000);
const START = Number(process.env['VERGLEICH_START'] ?? 1);

// ─── Leser ──────────────────────────────────────────────────────────────────────────────────

interface Busboy {
  on(ereignis: string, tue: (name: string, wert: never) => void): Busboy;
  end(inhalt: Buffer): void;
}
interface React {
  decodeReply(inhalt: string, module: object): PromiseLike<unknown>;
  decodeReplyFromBusboy(leser: Busboy, module: object): PromiseLike<unknown>;
  decodeAction(formular: FormData, module: object): Promise<unknown> | null;
}

const lade = createRequire(import.meta.url);
const busboy = lade('next/dist/compiled/busboy') as (angaben: object) => Busboy;
let react: React;

/** Der Decoder verlangt das React der Server-Komponenten; Vitest löst `react` für den Browser auf. */
beforeAll(() => {
  const pfad = lade.resolve('next/dist/compiled/react-server-dom-turbopack/server.node');
  const eigen = createRequire(pfad);
  const ziel = eigen.resolve('react');
  const vorher = lade.cache[ziel];
  const server = lade.resolve('next/dist/compiled/react/react.react-server');
  lade(server);
  lade.cache[ziel] = lade.cache[server];
  react = lade(pfad) as React;
  if (vorher) lade.cache[ziel] = vorher;
  else delete lade.cache[ziel];
});

interface Gelesen {
  felder: number;
  dateien: number;
  zeichen: number;
  eintraege: number;
}

/** Zählt wie die Prüfung, aber am fertigen Wert: Texte und Glieder, Verweise mit ihrer Länge. */
function eintraege(wert: unknown): number {
  if (typeof wert === 'string') return 1 + (/^\$[^$]/.test(wert) ? wert.length : 0);
  if (typeof wert !== 'object' || wert === null) return 0;
  const glieder = Object.values(wert);
  const namen = Array.isArray(wert) ? 0 : glieder.length;
  const eigene = Math.max(1, glieder.length) + namen;
  return eigene + glieder.reduce<number>((n, x) => n + eintraege(x), 0);
}

const parse = JSON.parse;
/** Zählt, was React während `tue` als JSON liest. Fehler der Leser sind hier kein Befund. */
async function beiReact(gelesen: Gelesen, tue: () => PromiseLike<unknown> | null): Promise<void> {
  JSON.parse = (...angaben: Parameters<typeof parse>) => {
    const wert: unknown = parse(...angaben);
    gelesen.eintraege += eintraege(wert);
    return wert;
  };
  try {
    // Ein Verweis auf eine fehlende Zeile bleibt für immer offen.
    await Promise.race([tue(), new Promise((weiter) => setImmediate(weiter))]);
  } catch {
    // Unlesbar.
  } finally {
    JSON.parse = parse;
  }
}

const leer = (): Gelesen => ({ felder: 0, dateien: 0, zeichen: 0, eintraege: 0 });

async function liesAufruf(typ: string, inhalt: Buffer): Promise<Gelesen> {
  const gelesen = leer();
  if (!typ.startsWith('multipart/form-data')) {
    await beiReact(gelesen, () => react.decodeReply(inhalt.toString('utf-8'), MODULE));
    return gelesen;
  }
  let leser: Busboy;
  try {
    const limits = { fieldSize: 1e9 };
    leser = busboy({ defParamCharset: 'utf8', headers: { 'content-type': typ }, limits });
  } catch {
    return gelesen;
  }
  leser.on('field', (_, wert: string) => {
    gelesen.felder++;
    gelesen.zeichen += wert.length;
  });
  leser.on('file', () => {
    gelesen.felder++;
    gelesen.dateien++;
  });
  leser.on('error', () => undefined);
  await beiReact(gelesen, () => {
    const antwort = react.decodeReplyFromBusboy(leser, MODULE);
    leser.end(inhalt);
    return antwort;
  });
  return gelesen;
}

async function liesFormular(typ: string, inhalt: Buffer): Promise<Gelesen> {
  const gelesen = leer();
  const anfrage = {
    method: 'POST',
    headers: { 'content-type': typ },
    body: new Uint8Array(inhalt),
  };
  let formular: FormData;
  try {
    formular = await new Request('http://localhost', anfrage).formData();
  } catch {
    return gelesen;
  }
  for (const [, wert] of formular) {
    gelesen.felder++;
    if (typeof wert === 'string') gelesen.zeichen += wert.length;
    else gelesen.dateien++;
  }
  if (typ.startsWith('multipart/')) {
    await beiReact(gelesen, () => react.decodeAction(formular, MODULE));
  }
  return gelesen;
}

type Teile = [name: string, wert: string][];

async function teileMitBusboy(typ: string, inhalt: Buffer): Promise<Teile> {
  const teile: Teile = [];
  const leser = busboy({ defParamCharset: 'utf8', headers: { 'content-type': typ } });
  leser.on('field', (name, wert: string) => teile.push([name, wert]));
  leser.on('file', (name, datei: Readable) => {
    const teil: Teile[number] = [name, ''];
    teile.push(teil);
    datei.on('data', (stueck: Buffer) => (teil[1] += stueck.toString('latin1')));
  });
  const fertig = new Promise((ende, fehler) => leser.on('error', fehler).on('close', ende));
  leser.end(inhalt);
  await fertig;
  return teile;
}

async function teileMitUndici(typ: string, inhalt: Buffer): Promise<Teile> {
  const angaben = { headers: { 'content-type': typ } };
  const formular = await new Response(new Uint8Array(inhalt), angaben).formData();
  return Promise.all(
    [...formular].map(async ([name, wert]) =>
      typeof wert === 'string'
        ? [name, wert]
        : [name, Buffer.from(await wert.arrayBuffer()).toString('latin1')],
    ),
  );
}

// ─── Anfragen ───────────────────────────────────────────────────────────────────────────────

/** Mulberry32: klein, schnell und auf jedem Rechner gleich. */
function zufall(start: number) {
  let stand = start >>> 0;
  const zahl = (unter: number) => {
    stand = (stand + 0x6d2b79f5) >>> 0;
    let t = Math.imul(stand ^ (stand >>> 15), stand | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) % unter;
  };
  const eins = <T>(aus: readonly T[]): T => aus[zahl(aus.length)]!;
  return { zahl, eins, mit: (prozent: number) => zahl(100) < prozent };
}
type Zufall = ReturnType<typeof zufall>;

const NAMEN = [
  ...['0', '1', '2', '0x1', '_1_a', '_1_', '_1', 'a', '$ACTION_1:0', '$ACTION_1:1'],
  ...['\uFEFF0', '\uFEFF$ACTION_1:1', '\0$ACTION_1:1'],
];
/** Was die Leser zusammen lesen: Zeilen eines Aufrufs, eine Aktion mit gebundenen Werten. */
const GEFUEGE = [
  ['0'],
  ['0', '1'],
  ['0', '_1_a'],
  [`$ACTION_ID_${ID}`],
  ['$ACTION_REF_1', '$ACTION_1:0', '$ACTION_1:1'],
];
const WERTE = [
  ...['1', '"a"', '{}', '[]', '"\\\\"', '"$$a:b"', '"$1"', '"$K1"', '"$Q1"', '"$0:0"'],
  ...['"$1:a:a:a"', '"\\u0024@1"', '"$1\\u003aa"'],
];
const TYPEN = [
  'application/octet-stream',
  'application/pdf',
  'text/plain',
  'text/plain; charset=utf-16le',
  'Application/Octet-Stream',
  'application/octet-stream; charset=utf-16le',
];
const DATEINAMEN = ['', '', '', 'a.pdf', '/', ' ', '\\', 'a"b', 'ä.pdf', '%22'];

/** Wenige Glieder oder so viele, dass es auf das einzelne ankommt. */
function json(z: Zufall): string {
  const anzahl = z.mit(50) ? z.zahl(4) : GRENZEN.eintraege - 4 + z.zahl(8);
  const einfach = z.mit(50);
  const glieder = Array.from({ length: anzahl }, () => (einfach ? '1' : z.eins(WERTE)));
  if (z.mit(20)) return `{${glieder.map((wert, i) => `"${i}":${wert}`).join(',')}}`;
  if (z.mit(40)) glieder.unshift('"\\""');
  return `[${glieder.join(',')}]`;
}

function teil(z: Zufall, name: string, dateianteil: number): Buffer {
  let kopf = `Content-Disposition: form-data; name="${name}"`;
  const istDatei = z.mit(name.startsWith('$') ? 5 : dateianteil);
  if (istDatei) kopf += `; filename="${z.eins(DATEINAMEN)}"`;
  if (z.mit(istDatei ? 85 : 20)) kopf += `\r\nContent-Type: ${z.eins(TYPEN)}`;
  if (z.mit(8)) kopf = verdrehe(z, kopf);
  const wert = name === '$ACTION_1:0' ? `{"id":"${ID}","bound":"$@1"}` : json(z);
  const zeichensatz = kopf.includes('utf-16') ? 'utf16le' : 'utf8';
  return Buffer.concat([Buffer.from(`${kopf}\r\n\r\n`), Buffer.from(wert, zeichensatz)]);
}

/** Schreibweisen, die einer der Leser anders verstehen könnte als die Prüfung. */
function verdrehe(z: Zufall, kopf: string): string {
  return z.eins<() => string>([
    () => kopf.replace('filename=', 'FILENAME='),
    () => kopf.replace('filename=', 'filename*='),
    () => kopf.replace('filename="', "filename*=utf-8''"),
    () => kopf.replace('; filename', ';filename'),
    () => kopf.replace('; filename', ';\tfilename'),
    () => kopf.replace('; filename', '; x="; filename'),
    () => kopf.replace(/"$/, ''),
    () => kopf.replace(/filename="([^"]*)"/, 'filename=$1'),
    () => kopf.replace('name="', 'name="\\"'),
    () => kopf.replace('form-data', 'Form-Data'),
    () => kopf.replace('form-data', 'attachment'),
    () => kopf.replace('Content-Disposition:', 'Content-Disposition :'),
    () => kopf.replace('Content-Type:', 'Content-Type:\r\n '),
    () => kopf.replaceAll('\r\n', '\n'),
    () => `${kopf}\r\nContent-Disposition: form-data; name="0"`,
    () => `${kopf}\r\nContent-Type: text/plain; charset=utf-16le`,
    () => `${kopf}\r\nContent-Transfer-Encoding: base64`,
    () => `Content-Type: text/plain; charset=utf-16le\r\n${kopf}`,
    () => `X: 1\r\n${kopf}`,
  ])();
}

const GRENZE = '----Grenze0123456789abcdefghij';
function multipart(z: Zufall): { typ: string; inhalt: Buffer } {
  const typ = z.mit(94)
    ? z.eins([
        `multipart/form-data; boundary=${GRENZE}`,
        `multipart/form-data;boundary="${GRENZE}"`,
      ])
    : z.eins([
        `multipart/form-data; boundary=${GRENZE}; boundary=x`,
        `multipart/form-data; charset=utf-16le; boundary=${GRENZE}`,
        `Multipart/Form-Data; boundary=${GRENZE}`,
        ` multipart/form-data; boundary=${GRENZE}`,
        `multipart/form-data; boundary=--${GRENZE}`,
        `multipart/form-data`,
        `multipart/mixed; boundary=${GRENZE}`,
      ]);
  const weitere = z.zahl(z.mit(30) ? 8 : 2);
  const dateianteil = z.eins([10, 30, 95]);
  const namen = [...z.eins(GEFUEGE), ...Array.from({ length: weitere }, () => z.eins(NAMEN))];
  const stuecke = namen.flatMap((name, i) => [
    Buffer.from(`${i ? '\r\n' : ''}--${GRENZE}\r\n`),
    teil(z, name, dateianteil),
  ]);
  stuecke.push(Buffer.from(z.mit(97) ? `\r\n--${GRENZE}--\r\n` : `\r\n--${GRENZE}`));
  return { typ, inhalt: Buffer.concat(stuecke) };
}

function andere(z: Zufall): { typ: string; inhalt: Buffer } {
  const typ = z.eins([
    'text/plain;charset=UTF-8',
    'application/json',
    'application/x-www-form-urlencoded',
    'application/x-www-form-urlencoded; charset=utf-8',
    'Application/X-WWW-Form-Urlencoded',
    '',
  ]);
  if (z.mit(40)) {
    const paare = Array.from({ length: z.zahl(10) }, () =>
      z.eins(['a=1', 'b', '', '%26=&', ';c=1']),
    );
    return { typ, inhalt: Buffer.from(paare.join('&')) };
  }
  return { typ, inhalt: Buffer.from(json(z)) };
}

/** Ändert, streicht, verdoppelt oder verschiebt einige Bytes. */
function verstuemmle(z: Zufall, inhalt: Buffer): Buffer {
  let ergebnis = inhalt;
  for (let i = z.zahl(3); i >= 0 && ergebnis.length > 0; i--) {
    const ab = z.zahl(ergebnis.length);
    const bis = Math.min(ergebnis.length, ab + 1 + z.zahl(z.mit(20) ? 80 : 3));
    const [davor, mitte, danach] = [
      ergebnis.subarray(0, ab),
      ergebnis.subarray(ab, bis),
      ergebnis.subarray(bis),
    ];
    const neu = z.eins([
      [davor, danach],
      [davor, mitte, mitte, danach],
      [
        davor,
        Buffer.from(z.eins(['\r\n', '\n', '\r', '\0', '"', '\\', ';', ',', '--', 'ä'])),
        danach,
      ],
      [danach, mitte, davor],
    ]);
    ergebnis = Buffer.concat(neu);
  }
  return ergebnis;
}

// ─── Vergleich ──────────────────────────────────────────────────────────────────────────────

afterAll(() => {
  JSON.parse = parse;
});

it(
  'kein Leser sieht mehr, als die Prüfung erlaubt',
  async () => {
    const z = zufall(START);
    const summe = { angenommen: 0, felder: 0, dateien: 0, eintraege: 0 };
    for (let fall = 0; fall < FAELLE; fall++) {
      const gebaut = z.mit(80) ? multipart(z) : andere(z);
      const inhalt = z.mit(15) ? verstuemmle(z, gebaut.inhalt) : gebaut.inhalt;
      const istAufruf = z.mit(60);
      const kopf = { 'content-type': gebaut.typ, ...(istAufruf ? { 'next-action': ID } : {}) };
      if (pruefeInhalt(kopf, inhalt) !== null) continue;
      summe.angenommen++;
      const getauscht = { kopf: { ...kopf }, inhalt: Buffer.from(inhalt) };
      tauscheTrennzeile(getauscht.kopf, getauscht.inhalt);
      if (gebaut.typ.startsWith('multipart/')) {
        for (const lies of [teileMitBusboy, teileMitUndici]) {
          const teile = await lies(gebaut.typ, inhalt).catch(() => null);
          const danach = await lies(getauscht.kopf['content-type'], getauscht.inhalt).catch(
            () => null,
          );
          // Undici bricht ab, wenn die alte Trennzeile mitten in einer Zeile steht, danach nicht mehr.
          if (teile || lies === teileMitBusboy) {
            expect(danach, inhalt.toString('latin1')).toEqual(teile);
          }
        }
      }
      // Routen lesen auch, was wie ein Aufruf aussieht.
      const leser = istAufruf ? [liesAufruf, liesFormular] : [liesFormular];
      for (const lies of leser) {
        const gelesen = await lies(getauscht.kopf['content-type'], getauscht.inhalt);
        const { felder, dateien, zeichen, eintraege: anzahl } = gelesen;
        if (
          felder / (dateien > 0 ? GRENZEN.mitDatei : GRENZEN.felder) + anzahl / GRENZEN.eintraege >
            1 ||
          zeichen > GRENZEN.zeichen
        ) {
          const anfrage = { fall, leser: lies.name, kopf, inhalt: inhalt.toString('latin1') };
          expect.fail(`${JSON.stringify(gelesen)} aus ${JSON.stringify(anfrage, null, 1)}`);
        }
        summe.felder = Math.max(summe.felder, felder);
        summe.dateien = Math.max(summe.dateien, dateien);
        summe.eintraege = Math.max(summe.eintraege, anzahl);
      }
    }
    if (process.env['VERGLEICH_FAELLE']) console.log(FAELLE, 'Fälle:', JSON.stringify(summe));
    // Der Vergleich sagt nur etwas, wenn genug durchkommt und die Leser bis an die Grenzen lesen.
    expect(summe.angenommen).toBeGreaterThan(FAELLE / 5);
    expect(summe).toMatchObject({ felder: GRENZEN.felder, dateien: GRENZEN.mitDatei });
    expect(summe.eintraege).toBeGreaterThan(GRENZEN.eintraege - 3);
  },
  Math.max(20_000, FAELLE),
);
