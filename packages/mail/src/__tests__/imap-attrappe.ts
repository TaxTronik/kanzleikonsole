// Minimaler IMAP-Server (TLS) für die Abruftests: genau die Befehle, die der
// echte imapflow-Client im Postfachabruf sendet. Lauscht auf einem freien Port
// von 127.0.0.1 und protokolliert Befehle und übertragene Kopfdaten.
// Fachkatalog: MAIL-INBOX-001

import type { AddressInfo, Socket } from 'node:net';
import * as tls from 'node:tls';
import { einmalZertifikat, vertraueZertifikat } from './einmal-zertifikat';

export interface AttrappenMail {
  uid: number;
  quelle: Buffer;
  /** Betreff des Umschlags, wie ihn der Server liefert (kodiertes Wort erlaubt). */
  betreff: string;
}

/** Antwort auf einen gestörten Befehl: TCP-Verbindung getrennt (RST) oder NO. */
export type Stoerung = 'TRENNEN' | 'NO';

/** Antwort auf LOGIN/AUTHENTICATE: angenommen oder NO mit Antwortcode. */
export type AnmeldeAntwort = 'OK' | { code: string };

export interface ImapAttrappe {
  port: number;
  mails: AttrappenMail[];
  anmeldung: AnmeldeAntwort;
  /** Angekündigte Fähigkeiten; für Microsoft wird AUTH=XOAUTH2 gebraucht. */
  faehigkeiten: string;
  /** Alle empfangenen Befehle ohne Tag; Zugangsdaten sind ersetzt. */
  befehle: string[];
  /** Anzahl gelieferter Kopfdatensätze (ENVELOPE-Zeilen). */
  kopfzeilen: number;
  /** Störung statt der Antwort auf einen Befehl; `null` antwortet normal. */
  stoerung: (befehl: string) => Stoerung | null;
  zuruecksetzen: () => void;
  schliessen: () => Promise<void>;
}

/** Treffer einer UID-Menge; `n:*` schließt wie in RFC 9051 die größte UID ein. */
function treffer(mails: AttrappenMail[], menge: string): AttrappenMail[] {
  const groesste = Math.max(0, ...mails.map((mail) => mail.uid));
  const zahl = (wert: string) => (wert === '*' ? groesste : Number(wert));
  const bereiche = menge.split(',').map((teil) => {
    const [von, bis] = teil.split(':');
    const a = zahl(von!);
    const b = zahl(bis ?? von!);
    return [Math.min(a, b), Math.max(a, b)] as const;
  });
  return mails.filter((mail) => bereiche.some(([a, b]) => mail.uid >= a && mail.uid <= b));
}

function literal(bytes: Buffer): Buffer {
  return Buffer.concat([Buffer.from(`{${bytes.length}}\r\n`), bytes]);
}

function fetchAntwort(
  attrappe: ImapAttrappe,
  mail: AttrappenMail,
  nummer: number,
  felder: string,
): Buffer {
  const teile: Buffer[] = [Buffer.from(`UID ${mail.uid}`)];
  if (felder.includes('ENVELOPE')) {
    attrappe.kopfzeilen += 1;
    const adresse = '(("Anna Muster" NIL "anna" "example.test"))';
    const kopf = Buffer.from(mail.betreff, 'utf8');
    teile.push(
      Buffer.concat([
        Buffer.from('ENVELOPE (NIL '),
        literal(kopf),
        Buffer.from(` ${adresse} ${adresse} ${adresse} ${adresse} NIL NIL NIL NIL)`),
      ]),
    );
  }
  if (felder.includes('RFC822.SIZE')) teile.push(Buffer.from(`RFC822.SIZE ${mail.quelle.length}`));
  const abschnitt = /BODY\.PEEK\[\]<(\d+)\.(\d+)>/.exec(felder);
  if (abschnitt) {
    const start = Number(abschnitt[1]);
    teile.push(
      Buffer.concat([
        Buffer.from(`BODY[]<${start}> `),
        literal(mail.quelle.subarray(start, start + Number(abschnitt[2]))),
      ]),
    );
  }
  const inhalt = teile.flatMap((teil, index) => (index === 0 ? [teil] : [Buffer.from(' '), teil]));
  return Buffer.concat([Buffer.from(`* ${nummer} FETCH (`), ...inhalt, Buffer.from(')\r\n')]);
}

/** Antwort auf UID SEARCH und UID FETCH; `null` bei anderen Unterbefehlen. */
function uidAntwort(attrappe: ImapAttrappe, rest: string[]): Buffer[] | null {
  const unterbefehl = rest[0]?.toUpperCase();
  if (unterbefehl === 'SEARCH') {
    const menge = /UID ([\d:*,]+)/.exec(rest.slice(1).join(' '))?.[1] ?? '1:*';
    const uids = treffer(attrappe.mails, menge).map((mail) => ` ${mail.uid}`);
    return [Buffer.from(`* SEARCH${uids.join('')}\r\n`)];
  }
  if (unterbefehl === 'FETCH') {
    const felder = rest.slice(2).join(' ');
    return treffer(attrappe.mails, rest[1]!).map((mail) =>
      fetchAntwort(attrappe, mail, attrappe.mails.indexOf(mail) + 1, felder),
    );
  }
  return null;
}

function antworte(
  attrappe: ImapAttrappe,
  socket: tls.TLSSocket,
  zeile: string,
  trenne: () => void,
): void {
  const [tag, befehl = '', ...rest] = zeile.split(' ');
  const name = befehl.toUpperCase();
  const argumente = rest.join(' ');
  const anmeldung = name === 'LOGIN' || name === 'AUTHENTICATE';
  attrappe.befehle.push(anmeldung ? `${name} ***` : `${name} ${argumente}`.trim());
  const ende = (status: string) => socket.write(`${tag} ${status}\r\n`);
  const stoerung = attrappe.stoerung(attrappe.befehle.at(-1)!);
  if (stoerung === 'TRENNEN') trenne();
  if (stoerung === 'NO') ende('NO [SERVERBUG] nicht lieferbar');
  if (stoerung) return;
  if (anmeldung) {
    ende(
      attrappe.anmeldung === 'OK'
        ? 'OK angemeldet'
        : `NO [${attrappe.anmeldung.code}] Anmeldung abgelehnt`,
    );
    return;
  }
  if (name === 'CAPABILITY') {
    socket.write(`* CAPABILITY ${attrappe.faehigkeiten}\r\n`);
    ende('OK');
    return;
  }
  if (name === 'SELECT' || name === 'EXAMINE') {
    const naechste = Math.max(0, ...attrappe.mails.map((mail) => mail.uid)) + 1;
    socket.write(
      `* ${attrappe.mails.length} EXISTS\r\n* 0 RECENT\r\n` +
        `* OK [UIDVALIDITY 7] stabil\r\n* OK [UIDNEXT ${naechste}] erwartet\r\n`,
    );
    ende('OK [READ-ONLY] geöffnet');
    return;
  }
  if (name === 'LIST' || name === 'LSUB') {
    socket.write(`* ${name} (\\HasNoChildren) "/" INBOX\r\n`);
    ende('OK');
    return;
  }
  const uid = name === 'UID' ? uidAntwort(attrappe, rest) : null;
  if (uid) {
    for (const teil of uid) socket.write(teil);
    ende('OK');
    return;
  }
  if (name === 'LOGOUT') {
    socket.write('* BYE\r\n');
    ende('OK');
    socket.end();
    return;
  }
  ende(name === 'NOOP' || name === 'CLOSE' ? 'OK' : 'BAD unbekannt');
}

/** Startet die Attrappe; ihr Zertifikat wird im Testprozess als CA ergänzt. */
export async function starteImapAttrappe(): Promise<ImapAttrappe> {
  const zertifikat = einmalZertifikat();
  vertraueZertifikat(zertifikat);
  const offen = new Set<tls.TLSSocket>();
  /** TCP-Sockets nach Gegenstelle: Nur sie lassen sich mit RST trennen. */
  const tcp = new Map<number, Socket>();
  const server = tls.createServer(zertifikat, (socket) => {
    offen.add(socket);
    const verbindung = tcp.get(socket.remotePort!);
    let puffer = '';
    socket.on('close', () => offen.delete(socket));
    socket.on('error', () => socket.destroy());
    socket.on('data', (daten) => {
      puffer += daten.toString('latin1');
      for (let ende = puffer.indexOf('\r\n'); ende >= 0; ende = puffer.indexOf('\r\n')) {
        const zeile = puffer.slice(0, ende);
        puffer = puffer.slice(ende + 2);
        antworte(attrappe, socket, zeile, () => void verbindung?.resetAndDestroy());
      }
    });
    socket.write('* OK bereit\r\n');
  });
  server.on('connection', (socket: Socket) => {
    const port = socket.remotePort!;
    tcp.set(port, socket);
    socket.on('close', () => tcp.delete(port));
  });
  const attrappe: ImapAttrappe = {
    port: 0,
    mails: [],
    anmeldung: 'OK',
    faehigkeiten: 'IMAP4rev1',
    befehle: [],
    kopfzeilen: 0,
    stoerung: () => null,
    zuruecksetzen: () => {
      attrappe.mails = [];
      attrappe.anmeldung = 'OK';
      attrappe.faehigkeiten = 'IMAP4rev1';
      attrappe.befehle = [];
      attrappe.kopfzeilen = 0;
      attrappe.stoerung = () => null;
    },
    schliessen: async () => {
      for (const socket of offen) socket.destroy();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve());
  });
  attrappe.port = (server.address() as AddressInfo).port;
  return attrappe;
}
