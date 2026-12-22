// SMTP-Server für die Versandtests: spielt einen vollständigen Dialog bis zur
// Annahme durch und bricht ihn auf Wunsch an genau einer Stelle ab. Lauscht auf
// einem freien Port von 127.0.0.1.
// Fachkatalog: MAIL-OUTBOX-001

import * as net from 'node:net';
import * as tls from 'node:tls';
import type { Zertifikat } from './einmal-zertifikat';

/** Stellen des Dialogs in ihrer Reihenfolge; TLS und STARTTLS je nach Betriebsart. */
export type SmtpStufe =
  | 'TLS'
  | 'BEGRUESSUNG'
  | 'EHLO'
  | 'STARTTLS'
  | 'STARTTLS_TLS'
  | 'AUTH'
  | 'MAIL'
  | 'RCPT'
  | 'DATA'
  | 'INHALT'
  | 'INHALTSENDE';

/** Verbindung schließen, hart trennen, nichts mehr senden oder diese Zeile antworten. */
export type SmtpVerhalten = 'SCHLIESSEN' | 'TRENNEN' | 'VERSTUMMEN' | { antwort: string };

export interface SmtpAttrappeOptionen {
  zertifikat: Zertifikat;
  /** TLS ab der ersten Zeile (Port 465); sonst STARTTLS. */
  implizitesTls: boolean;
  stufe?: SmtpStufe;
  verhalten?: SmtpVerhalten;
}

export interface SmtpAttrappe {
  port: number;
  /** Die gewünschte Störung ist eingetreten. */
  stoerungErreicht: boolean;
  /** Vollständig übertragene Nachrichten, ob bestätigt oder nicht. */
  uebertragen: number;
  schliessen: () => Promise<void>;
}

const BEFEHLE: Record<string, { stufe?: SmtpStufe; antwort: string }> = {
  STARTTLS: { stufe: 'STARTTLS', antwort: '220 bereit' },
  AUTH: { stufe: 'AUTH', antwort: '235 angemeldet' },
  MAIL: { stufe: 'MAIL', antwort: '250 ok' },
  RCPT: { stufe: 'RCPT', antwort: '250 ok' },
  DATA: { stufe: 'DATA', antwort: '354 weiter' },
  QUIT: { antwort: '221 Ende' },
};

/**
 * Trennt hart, sobald der Client die Verbindung gesehen hat. Ein RST direkt bei
 * der Annahme meldet Linux ihm als gescheiterten Verbindungsaufbau, Windows als
 * Abbruch danach.
 */
function trenne(tcp: net.Socket): void {
  setImmediate(() => setImmediate(() => tcp.resetAndDestroy()));
}

export async function starteSmtpAttrappe(opts: SmtpAttrappeOptionen): Promise<SmtpAttrappe> {
  const offen = new Set<net.Socket>();
  const attrappe: SmtpAttrappe = {
    port: 0,
    stoerungErreicht: false,
    uebertragen: 0,
    schliessen: async () => {
      for (const socket of offen) socket.destroy();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };

  const server = net.createServer((tcp) => {
    offen.add(tcp);
    tcp.on('close', () => offen.delete(tcp));
    tcp.on('error', () => undefined);

    /** Führt die Störung aus; `false`, wenn der Dialog hier normal weitergeht. */
    const gestoert = (stufe: SmtpStufe, leitung: net.Socket): boolean => {
      if (stufe !== opts.stufe || !opts.verhalten) return false;
      attrappe.stoerungErreicht = true;
      if (opts.verhalten === 'SCHLIESSEN') leitung.end();
      else if (opts.verhalten === 'TRENNEN') trenne(tcp);
      else if (opts.verhalten !== 'VERSTUMMEN') leitung.write(`${opts.verhalten.antwort}\r\n`);
      return true;
    };
    const verschluessele = (stufe: SmtpStufe, dialog: (leitung: net.Socket) => void) => {
      if (gestoert(stufe, tcp)) return;
      const leitung = new tls.TLSSocket(tcp, { isServer: true, ...opts.zertifikat });
      leitung.on('error', () => undefined);
      leitung.once('secure', () => dialog(leitung));
    };

    const bediene = (leitung: net.Socket, begruessen: boolean) => {
      const antworte = (zeile: string) => leitung.write(`${zeile}\r\n`);
      let puffer = '';
      let inhalt = false;
      const befehl = (zeile: string) => {
        const name = zeile.split(' ')[0]!.toUpperCase();
        if (name === 'EHLO') {
          if (gestoert('EHLO', leitung)) return;
          const verschluesselt = leitung instanceof tls.TLSSocket;
          antworte(`250-attrappe.test\r\n250 ${verschluesselt ? 'AUTH PLAIN' : 'STARTTLS'}`);
          return;
        }
        const eintrag = BEFEHLE[name];
        if (!eintrag) return void antworte('502 unbekannt');
        if (eintrag.stufe && gestoert(eintrag.stufe, leitung)) return;
        inhalt = name === 'DATA';
        antworte(eintrag.antwort);
        if (name === 'QUIT') leitung.end();
        if (name !== 'STARTTLS') return;
        leitung.removeAllListeners('data');
        verschluessele('STARTTLS_TLS', (sicher) => bediene(sicher, false));
      };
      leitung.on('data', (teil: Buffer) => {
        puffer += teil.toString('utf8');
        if (inhalt && gestoert('INHALT', leitung)) return;
        for (;;) {
          const trenner = inhalt ? '\r\n.\r\n' : '\r\n';
          const ende = puffer.indexOf(trenner);
          if (ende < 0) return;
          const abschnitt = puffer.slice(0, ende);
          puffer = puffer.slice(ende + trenner.length);
          if (!inhalt) {
            befehl(abschnitt);
            continue;
          }
          inhalt = false;
          attrappe.uebertragen += 1;
          if (!gestoert('INHALTSENDE', leitung)) antworte('250 angenommen');
        }
      });
      if (begruessen && !gestoert('BEGRUESSUNG', leitung)) antworte('220 attrappe.test ESMTP');
    };

    if (opts.implizitesTls) verschluessele('TLS', (sicher) => bediene(sicher, true));
    else bediene(tcp, true);
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve());
  });
  attrappe.port = (server.address() as net.AddressInfo).port;
  return attrappe;
}
