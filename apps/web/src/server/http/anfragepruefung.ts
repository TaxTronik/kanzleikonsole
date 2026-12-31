// Prüft jede Anfrage, bevor Next sie liest: Umfang der Adresse, der Kopfzeilen und des Inhalts
// (lib/anfragegrenzen.ts). start.ts setzt die Prüfung vor den Server.
//
// Next beginnt mit einer Anfrage erst, wenn ihr Inhalt vollständig vorliegt und die Prüfung
// bestanden hat. Next selbst hält den Inhalt ebenfalls ganz vor, bevor eine Seite, Route
// oder Action läuft (proxyClientMaxBodySize).
import { randomBytes } from 'node:crypto';
import type {
  IncomingHttpHeaders,
  IncomingMessage,
  RequestListener,
  ServerResponse,
} from 'node:http';
import {
  FORMULARGRENZEN,
  GROSSE_FRIST_MS,
  MAX_BYTES_OHNE_SKRIPT,
  MAX_COOKIES,
  MAX_GROSSE_ZUGLEICH,
  MAX_JSON_EINTRAEGE,
  MAX_SUCHPARAMETER,
  MAX_TEILE_MIT_DATEI,
  MAX_USER_AGENT,
  UPLOADROUTEN,
} from '../../lib/anfragegrenzen';
import { PROXY_BODY_LIMIT_BYTES } from '../../lib/upload-limits.mjs';

// Als Text wie die Ablehnungen des Reverse-Proxys: Für beide zeigen die Uploadfelder ihre
// eigene Meldung zum Status.
const MELDUNGEN = {
  400: 'Die Anfrage ist nicht lesbar.',
  413: 'Die Anfrage ist zu groß.',
  414: 'Die Adresse hat zu viele Parameter.',
  431: 'Die Kopfzeilen der Anfrage sind zu umfangreich.',
} as const;
type Ablehnungsstatus = keyof typeof MELDUNGEN;
/** Antwortstatus einer abgelehnten Anfrage; `null` heißt annehmen. */
type Ablehnung = Ablehnungsstatus | null;

function anzahl(text: string, zeichen: string): number {
  let treffer = 0;
  for (let i = text.indexOf(zeichen); i >= 0; i = text.indexOf(zeichen, i + 1)) treffer++;
  return treffer;
}

export function pruefeKopf(url: string, kopf: IncomingHttpHeaders): Ablehnung {
  if (anzahl(url, '&') >= MAX_SUCHPARAMETER) return 414;
  const { cookie = '', 'user-agent': programm = '' } = kopf;
  return anzahl(cookie, ';') >= MAX_COOKIES || programm.length > MAX_USER_AGENT ? 431 : null;
}

/**
 * Zählt jeden Text und außerhalb von Texten `,`, `[` und `{`: Jedes Element, jedes Feld und jede
 * Verschachtelung braucht eines davon. Ein Text mit `$` am Anfang, auch als `\u0024`, ist für React
 * ein Verweis; er kostet je Glied seines Pfads, darin zählt jedes Zeichen. `$$` steht für ein
 * gewöhnliches `$`. Hört auf, sobald die Grenze überschritten ist.
 */
function jsonEintraege(inhalt: Buffer): number {
  let eintraege = 0;
  let imText = false;
  let imVerweis = false;
  for (let i = 0; i < inhalt.length && eintraege <= MAX_JSON_EINTRAEGE; i++) {
    const zeichen = inhalt[i]!;
    if (zeichen === 0x22) {
      imText = !imText;
      if (!imText) continue;
      eintraege++;
      imVerweis = /^(?:\$[^$]|\\u)/.test(inhalt.toString('latin1', i + 1, i + 3));
    } else if (imText) {
      if (imVerweis) eintraege++;
      if (zeichen === 0x5c) i++;
    } else if (zeichen === 0x2c || zeichen === 0x5b || zeichen === 0x7b) eintraege++;
  }
  return eintraege;
}

// Nur die Schreibweise der Browser. Zwei Leser (Busboy und Undici) lesen Multipart; was sie
// verschieden verstehen könnten, kommt nicht an ihnen an. Ein Textfeld hat keinen Inhaltstyp:
// Busboy übersetzte es sonst mit dessen Zeichensatz, und gezählt wären andere Zeichen. Ein leeres
// Dateifeld ist nur mit diesem Typ für beide eine Datei. Feldnamen sind ASCII: Ein BOM davor läse
// nur Busboy mit. Die kürzeste Trennzeile sendeten ältere Firefox: 27 Striche und drei Zufallszahlen.
const MULTIPART = /^multipart\/form-data; ?boundary=("?)([\w'()+,./:=?-]{30,70})\1$/;
const MAX_TEILKOPF = 8_192;
/**
 * Beide Leser gehen Feldnamen Zeichen für Zeichen durch, gerade nach einem Neustart langsam: 2.400
 * Felder mit je 800 Zeichen im Kopf hielten den Prozess rund 340 ms an. So viele Zeichen eines Namens
 * zählen deshalb wie ein weiteres Feld.
 */
const NAMENSZEICHEN_JE_FELD = 64;
const TEILKOPF =
  /^\r\ncontent-disposition: form-data; name="([ !#-[\]-~]*)"(; filename=(?:""\r\ncontent-type: application\/octet-stream|"[^"\r\n]+"(?:\r\ncontent-type: [^\r\n]*)?))?$/i;

/**
 * Teile, die React als JSON liest: im Aufruf aus dem Browser alles außer den Feldern
 * übergebener Formulare (`_1_name`), im Formular ohne JavaScript die Felder `$ACTION_…`.
 */
function liestReact(name: string, istAufruf: boolean): boolean {
  return istAufruf ? !/^_[0-9a-f]+_/.test(name) : name.startsWith('$ACTION_');
}

/**
 * Sucht die Trennzeilen in einem Inhalt, der noch wächst; jeder Aufruf setzt dort fort, wo der letzte
 * aufhörte. In 26 MB am Stück dauerte die Suche bis zu 170 ms, wenn Trennzeile und Inhalt dafür
 * gemacht sind.
 */
function trennzeilensuche(kopf: IncomingHttpHeaders): (inhalt: Buffer) => number[] {
  const trennzeile = MULTIPART.exec(kopf['content-type'] ?? '')?.[2];
  const trenner = Buffer.from(`\r\n--${trennzeile}`);
  const stellen: number[] = [];
  let ab = 0;
  return (inhalt) => {
    // Eine Stelle über der Grenze genügt für die Ablehnung.
    while (trennzeile && stellen.length <= FORMULARGRENZEN.felder) {
      const stelle = inhalt.indexOf(trenner, ab);
      if (stelle < 0) {
        ab = Math.max(ab, inhalt.length - trenner.length + 1);
        break;
      }
      stellen.push(stelle);
      ab = stelle + trenner.length;
    }
    return stellen;
  };
}

function pruefeMultipart(
  inhalt: Buffer,
  trennzeile: string,
  stellen: readonly number[],
  istAufruf: boolean,
): Ablehnung {
  let teile = 0;
  let hoechstens = FORMULARGRENZEN.felder;
  let text = 0;
  let eintraege = 0;
  let namen = 0;
  // Die erste Trennzeile steht am Anfang, ohne Zeilenumbruch davor.
  let ab = 2 + trennzeile.length;
  if (inhalt.toString('latin1', 0, ab) !== `--${trennzeile}`) return 400;
  for (const ende of stellen) {
    teile++;
    const anfang = inhalt.subarray(ab, Math.min(ende, ab + MAX_TEILKOPF));
    const kopfEnde = anfang.indexOf('\r\n\r\n');
    const kopf = kopfEnde < 0 ? null : TEILKOPF.exec(anfang.toString('latin1', 0, kopfEnde));
    if (!kopf) return 400;
    text += kopfEnde;
    if (kopf[2] === undefined) {
      namen += Math.floor(kopf[1]!.length / NAMENSZEICHEN_JE_FELD);
      const wert = inhalt.subarray(ab + kopfEnde + 4, ende);
      text += wert.length;
      if (text <= FORMULARGRENZEN.zeichen && liestReact(kopf[1]!, istAufruf)) {
        eintraege += jsonEintraege(wert);
      }
    } else hoechstens = MAX_TEILE_MIT_DATEI;
    // Ein Feld kostet so viel wie acht Einträge; beide Grenzen zusammen auszuschöpfen geht nicht.
    const anteil =
      teile / hoechstens + namen / FORMULARGRENZEN.felder + eintraege / MAX_JSON_EINTRAEGE;
    if (anteil > 1 || text > FORMULARGRENZEN.zeichen) return 413;
    ab = ende + 4 + trennzeile.length;
  }
  return /^--(?:\r\n)?$/.test(inhalt.toString('latin1', ab, ab + 5)) ? null : 400;
}

const ZIFFERN_UND_BUCHSTABEN = Buffer.from(
  '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz',
);

/**
 * Setzt in Kopf und Inhalt eine gleich lange Trennzeile ein, die der Absender nicht kennt. Die Leser
 * springen beim Suchen je Schritt so weit, wie das Zeichen des Inhalts vom Ende der Trennzeile
 * entfernt ist. Mit dem vorletzten Zeichen gefüllt hielten 26 MB den Prozess bis zu 590 ms an. Die
 * neue Trennzeile endet deshalb auf lauter gleiche Zeichen, und zwar das seltenste einer Stichprobe
 * des Inhalts; die zwölf Zufallszeichen davor kann niemand in einer Datei vorwegnehmen.
 */
export function tauscheTrennzeile(
  kopf: IncomingHttpHeaders,
  inhalt: Buffer,
  stellen: readonly number[] = trennzeilensuche(kopf)(inhalt),
): void {
  const alte = MULTIPART.exec(kopf['content-type'] ?? '')?.[2];
  if (!alte || inhalt.length === 0) return;
  const gesehen = new Uint32Array(256);
  for (let i = 0; i < 1024; i++) gesehen[inhalt[Math.floor(Math.random() * inhalt.length)]!]!++;
  const selten = ZIFFERN_UND_BUCHSTABEN.reduce((a, b) => (gesehen[b]! < gesehen[a]! ? b : a));
  const neu = randomBytes(9).toString('base64url').padEnd(alte.length, String.fromCharCode(selten));
  kopf['content-type'] = `multipart/form-data; boundary=${neu}`;
  for (const stelle of [-2, ...stellen]) inhalt.write(neu, stelle + 4, 'latin1');
}

function istMultipart(kopf: IncomingHttpHeaders): boolean {
  return /^\s*multipart\//i.test(kopf['content-type'] ?? '');
}

/** So viel Inhalt darf eine Anfrage mit diesem Kopf höchstens haben. */
export function hoechstumfang(url: string, kopf: IncomingHttpHeaders): number {
  if (!istMultipart(kopf)) return FORMULARGRENZEN.zeichen;
  const mitSkript = kopf['next-action'] !== undefined || UPLOADROUTEN.test(url);
  return mitSkript ? PROXY_BODY_LIMIT_BYTES : MAX_BYTES_OHNE_SKRIPT;
}

export function pruefeInhalt(
  kopf: IncomingHttpHeaders,
  inhalt: Buffer,
  stellen: readonly number[] = trennzeilensuche(kopf)(inhalt),
): Ablehnung {
  if (inhalt.length === 0) return null;
  const typ = kopf['content-type'] ?? '';
  if (istMultipart(kopf)) {
    const trennzeile = MULTIPART.exec(typ)?.[2];
    if (!trennzeile) return 400;
    return pruefeMultipart(inhalt, trennzeile, stellen, kopf['next-action'] !== undefined);
  }
  const istFormular = /^\s*application\/x-www-form-urlencoded/i.test(typ);
  if (istFormular && anzahl(inhalt.toString('latin1'), '&') >= FORMULARGRENZEN.felder) return 413;
  // Für jeden Inhaltstyp, denn die Empfänger lesen ihn verschieden: Next hält nur die genaue
  // Schreibweise für ein Formular und liest sonst JSON, `request.json()` beachtet den Typ nicht.
  // Browser kodieren `,`, `[` und `{` in Formularen, ein echtes trifft die Grenze nie.
  return jsonEintraege(inhalt) <= MAX_JSON_EINTRAEGE ? null : 413;
}

function lehneAb(antwort: ServerResponse, status: Ablehnungsstatus): void {
  antwort.writeHead(status, {
    'content-type': 'text/plain; charset=utf-8',
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
    connection: 'close',
  });
  antwort.end(MELDUNGEN[status]);
}

/** So viel Neues muss da sein, bevor die Suche nach den Trennzeilen fortfährt. */
const SUCHE_AB = 64 * 1024;

/**
 * Hält die Anfrage an, bis ihr Inhalt vollständig und geprüft ist. Der HTTP-Parser legt jedes
 * Stück mit `push` in die Anfrage und beendet sie mit `push(null)`; hier landen die Stücke
 * zuerst in einem Puffer und erst nach der Prüfung in der Anfrage. Gibt `push` `false` zurück,
 * liest Node von dieser Verbindung nicht weiter, bis die zurückgegebene Funktion aufgerufen ist.
 */
function sammle(
  anfrage: IncomingMessage,
  grenze: number,
  gleich: boolean,
  fertig: (ablehnung: Ablehnung) => void,
): () => void {
  // Speicher verbraucht nur, was schon beschrieben ist.
  let puffer = Buffer.allocUnsafeSlow(grenze);
  const lies = anfrage._read;
  const suche = trennzeilensuche(anfrage.headers);
  let laenge = 0;
  let gesucht = 0;
  let weiter = gleich;
  anfrage.push = (stueck: Buffer | null) => {
    if (stueck !== null && laenge + stueck.length <= grenze) {
      laenge += stueck.copy(puffer, laenge);
      if (laenge - gesucht >= SUCHE_AB) {
        gesucht = laenge;
        suche(puffer.subarray(0, laenge));
      }
      return weiter;
    }
    const inhalt = puffer.subarray(0, laenge);
    // Die Funktion unten gibt es so lange wie die Antwort; den Inhalt hielte sie sonst fest.
    puffer = Buffer.alloc(0);
    const stellen = suche(inhalt);
    const ablehnung = stueck === null ? pruefeInhalt(anfrage.headers, inhalt, stellen) : 413;
    // Was nach einer Ablehnung noch kommt, verfällt.
    if (ablehnung === null) {
      tauscheTrennzeile(anfrage.headers, inhalt, stellen);
      Reflect.deleteProperty(anfrage, 'push');
      anfrage.push(inhalt);
      anfrage.push(null);
    } else anfrage.push = () => true;
    fertig(ablehnung);
    return true;
  };
  return () => {
    weiter = true;
    lies.call(anfrage, 0);
  };
}

let grosse = 0;
const wartende: (() => void)[] = [];

/**
 * Uploads liest der Prozess nur wenige zugleich (MAX_GROSSE_ZUGLEICH); die übrigen liegen so lange
 * beim Reverse Proxy. Der Platz wird frei, sobald die Antwort beginnt: Dass der Inhalt gelesen
 * ist, genügt nicht, die Kopien liegen dann noch in der Route. Nach GROSSE_FRIST_MS gibt ihn auch
 * eine Anfrage ab, die auf einen hängenden Dienst wartet.
 */
function nacheinander(antwort: ServerResponse, los: () => void): void {
  const beginne = () => {
    grosse++;
    const gibFrei = () => {
      if (!frist) return;
      clearTimeout(frist);
      frist = undefined;
      grosse--;
      wartende.shift()?.();
    };
    let frist: NodeJS.Timeout | undefined = setTimeout(gibFrei, GROSSE_FRIST_MS);
    const { writeHead } = antwort;
    antwort.writeHead = ((...angaben: Parameters<typeof writeHead>) => {
      gibFrei();
      return writeHead.apply(antwort, angaben);
    }) as typeof writeHead;
    antwort.once('close', gibFrei);
    // Wer beim Warten aufgelegt hat, bekommt keinen Platz.
    if (antwort.destroyed) gibFrei();
    else los();
  };
  if (grosse < MAX_GROSSE_ZUGLEICH) beginne();
  else wartende.push(beginne);
}

function istEigene({ socket }: IncomingMessage): boolean {
  return socket.remoteAddress === socket.localAddress;
}

const anstehend: { anfrage: IncomingMessage; beginne: () => void }[] = [];

function beginneNaechste(): void {
  const { anfrage, beginne } = anstehend.shift()!;
  if (anstehend.length > 0) setImmediate(beginneNaechste);
  // An der Anfrage selbst steht ein Abbruch erst einen Durchlauf später.
  if (!anfrage.socket.destroyed) beginne();
}

/**
 * Beginnt je Durchlauf der Ereignisschleife eine Anfrage, in der Reihenfolge ihrer Ankunft. Node
 * nimmt je Durchlauf nur eine neue Verbindung an: Kämen alle bereiten Anfragen in einem Durchlauf
 * dran, wartete jede neue Verbindung so viele Durchläufe, wie andere vor ihr stehen. Wer
 * inzwischen aufgelegt hat, kostet nichts mehr.
 */
function derReiheNach(anfrage: IncomingMessage, beginne: () => void): void {
  if (anstehend.push({ anfrage, beginne }) === 1) setImmediate(beginneNaechste);
}

/** Setzt die Prüfung vor den Empfänger eines HTTP-Servers. */
export function mitAnfragepruefung(empfaenger: RequestListener): RequestListener {
  return (anfrage, antwort) => {
    const { method, url = '', headers } = anfrage;
    const laenge = Number(headers['content-length'] ?? 0);
    const ohneInhalt = headers['transfer-encoding'] === undefined && laenge === 0;
    let ablehnung = pruefeKopf(url, headers);
    const hoechstens = hoechstumfang(url, headers);
    if (laenge > hoechstens) ablehnung ??= 413;
    // Kein Browser sendet hier einen Inhalt, und Next liest ihn nicht: Er bliebe liegen, bis die
    // Antwort abgeholt ist.
    if (!ohneInhalt && (method === 'GET' || method === 'HEAD')) ablehnung ??= 400;
    if (ablehnung !== null) return lehneAb(antwort, ablehnung);
    const beginne = () => empfaenger(anfrage, antwort);
    if (ohneInhalt) return derReiheNach(anfrage, beginne);
    const grenze = laenge || hoechstens;
    // Eine Action, die zu einer anderen Seite gehört, ruft Next im eigenen Prozess noch einmal
    // auf. Den Platz hat dann schon die äußere Anfrage; die innere wartete auf ihn.
    const gleich = grenze <= FORMULARGRENZEN.zeichen || istEigene(anfrage);
    const lies = sammle(anfrage, grenze, gleich, (status) => {
      if (status !== null) lehneAb(antwort, status);
      else if (gleich) derReiheNach(anfrage, beginne);
      // Wer beim Warten auflegte, fällt erst auf, wenn hinter dem Inhalt weitergelesen ist.
      else setImmediate(derReiheNach, anfrage, beginne);
    });
    if (!gleich) nacheinander(antwort, lies);
  };
}
