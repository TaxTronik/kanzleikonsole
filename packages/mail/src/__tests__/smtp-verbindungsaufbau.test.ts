// Fachkatalog: MAIL-OUTBOX-001, TAX-DEADLINE-AUTOREQUEST-001
//
// Kam keine Verbindung zum Mailserver zustande (Namensauflösung oder
// Verbindungsaufbau) oder scheiterte schon das Vorbereiten der Mail, ist sie
// nachweislich nicht übergeben: eindeutiger Fehlschlag, wiederholbar. Alles
// nach dem Verbindungsaufbau bleibt unklar. Versendet wird mit echtem
// nodemailer an lokale Ports; Attrappen sind nur Datenbank und Einstellungen.
import * as net from 'node:net';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({
  smtp: { host: '127.0.0.1', port: 0 },
  modus: 'APP',
  vorlage: vi.fn(),
  kontakte: vi.fn(),
}));

vi.mock('@taxtronik/db', () => ({
  withTenantContext: async (_ctx: unknown, fn: (tx: unknown) => unknown) =>
    fn({
      tenantSetting: {
        findUnique: async () => ({
          value: { ...m.smtp, secure: false, user: '', from: 'kanzlei@example.test' },
        }),
      },
    }),
  withSystemContext: async (_tenantId: string, fn: (tx: unknown) => unknown) =>
    fn({
      tenant: { findUnique: async () => ({ name: 'Muster Steuerberatung' }) },
      tenantSetting: { findUnique: async () => null },
      emailTemplate: { findFirst: m.vorlage },
      clientContact: { findMany: m.kontakte },
      client: { findFirst: async () => ({ name: 'Max Beispiel GmbH' }) },
    }),
}));
vi.mock('../dispatch-settings', () => ({ readMailDispatch: async () => ({ mode: m.modus }) }));
vi.mock('../logger', () => ({ mailLog: () => ({ error: vi.fn(), warn: vi.fn() }) }));

import { notifyClientContacts, sendTemplateMail } from '../dispatch';
import { keineSmtpVerbindung, versandVorSmtpAbgebrochen } from '../mail-fehler';
import { MailN8nEmitterMissingError, resetN8nEmitterForTests, setN8nEmitter } from '../n8n-emitter';

const mail = {
  tenantId: '11111111-1111-4111-8111-111111111111',
  slug: 'handover-ready',
  to: 'max@example.test',
  subjectSuffix: '',
  vars: { label: 'Belege' },
  fallback: { subject: 'Abholbereit', bodyMd: '{{label}}' },
};
const kontaktmail = {
  tenantId: mail.tenantId,
  clientId: '33333333-3333-4333-8333-333333333333',
  slug: 'request-opened',
  vars: {},
  fallback: { subject: 'Neu', bodyMd: 'Bitte Portal öffnen' },
};
const nichtErreichbar = {
  ok: false,
  sentViaTemplate: false,
  uncertainFailure: false,
  smtpUnreachable: true,
};

const server: net.Server[] = [];
async function lausche(verbunden: (socket: net.Socket) => void): Promise<number> {
  const s = net.createServer(verbunden);
  server.push(s);
  await new Promise<void>((resolve) => s.listen(0, '127.0.0.1', resolve));
  return (s.address() as net.AddressInfo).port;
}
const schliesse = (s: net.Server) =>
  new Promise<void>((resolve) => (s.listening ? s.close(() => resolve()) : resolve()));
/** Ein eben noch belegter, jetzt geschlossener Port. */
async function geschlossenerPort(): Promise<number> {
  const port = await lausche(() => undefined);
  await schliesse(server.at(-1)!);
  return port;
}
const fehlerVon = async (lauf: Promise<unknown>): Promise<unknown> =>
  lauf.then(
    () => null,
    (error: unknown) => error,
  );

beforeEach(() => {
  vi.clearAllMocks();
  m.smtp = { host: '127.0.0.1', port: 0 };
  m.modus = 'APP';
  m.vorlage.mockResolvedValue(null);
  resetN8nEmitterForTests();
});
afterEach(async () => {
  await Promise.all(server.splice(0).map(schliesse));
});

describe('Verbindungsaufbau gescheitert: eindeutig nicht versendet', () => {
  it('abgelehnte Verbindung', async () => {
    m.smtp.port = await geschlossenerPort();
    await expect(sendTemplateMail(mail)).resolves.toEqual(nichtErreichbar);
  });

  it('nicht auflösbarer Servername', async () => {
    m.smtp = { host: 'mailserver.invalid', port: 587 };
    await expect(sendTemplateMail(mail)).resolves.toEqual(nichtErreichbar);
  });

  it('Server mit mehreren Adressen, von denen keine antwortet', async () => {
    // Node fasst die Einzelversuche in einem AggregateError ohne eigenes `syscall` zusammen.
    const port = await geschlossenerPort();
    const fehler = await new Promise<Error>((resolve) => {
      net
        .connect({
          host: 'mail.example.test',
          port,
          autoSelectFamily: true,
          lookup: (_name, _optionen, fertig) =>
            fertig(null, [
              { address: '127.0.0.1', family: 4 },
              { address: '127.0.0.2', family: 4 },
            ]),
        })
        .once('error', resolve);
    });
    expect(fehler).toBeInstanceOf(AggregateError);
    expect(keineSmtpVerbindung(Object.assign(fehler, { code: 'ESOCKET' }))).toBe(true);
  });

  it('abgelaufene Frist nur beim Verbindungsaufbau, nicht im Dialog', () => {
    const frist = (timeoutType: string) =>
      Object.assign(new Error('Timeout'), { code: 'ETIMEDOUT', command: 'CONN', timeoutType });
    expect(keineSmtpVerbindung(frist('CONNECT_TIMEOUT'))).toBe(true);
    expect(keineSmtpVerbindung(frist('GREETING_TIMEOUT'))).toBe(false);
    expect(keineSmtpVerbindung(frist('SOCKET_TIMEOUT'))).toBe(false);
  });

  it('fasst Kontaktmails als eindeutigen Totalfehler zusammen', async () => {
    m.smtp.port = await geschlossenerPort();
    m.kontakte.mockResolvedValue([
      { fullName: 'Anna Muster', email: 'anna@example.test', clientId: kontaktmail.clientId },
      { fullName: 'Max Muster', email: 'max@example.test', clientId: kontaktmail.clientId },
    ]);
    await expect(notifyClientContacts(kontaktmail)).resolves.toEqual({
      ok: false,
      recipients: 0,
      attempted: 2,
      externalSideEffectOccurred: false,
      uncertainFailure: false,
      smtpUnreachable: true,
    });
  });
});

describe('Verbindung zustande gekommen: der Ausgang bleibt unklar', () => {
  it.each([
    ['Abbruch vor der Begrüßung', (socket: net.Socket) => void socket.destroy()],
    [
      'Abbruch im Dialog',
      (socket: net.Socket) => {
        socket.write('220 attrappe.test ESMTP\r\n');
        socket.once('data', () => socket.destroy());
      },
    ],
  ])('%s', async (_fall, verhalten) => {
    m.smtp.port = await lausche((socket) => {
      socket.on('error', () => undefined);
      verhalten(socket);
    });
    await expect(sendTemplateMail(mail)).resolves.toEqual({
      ok: false,
      sentViaTemplate: false,
      uncertainFailure: true,
    });
  });
});

describe('Ausnahmen vor dem SMTP-Kontakt', () => {
  it('kennzeichnet einen Fehler beim Lesen der Vorlage und erhält seine Klasse', async () => {
    const ursache = new TypeError('Verbindung zur Datenbank getrennt');
    m.vorlage.mockRejectedValue(ursache);
    const fehler = await fehlerVon(sendTemplateMail(mail));
    expect(fehler).toBe(ursache);
    expect(versandVorSmtpAbgebrochen(fehler)).toBe(true);
  });

  it('kennzeichnet den fehlenden n8n-Emitter in beiden Versandwegen', async () => {
    m.modus = 'BOTH';
    m.kontakte.mockResolvedValue([]);
    for (const lauf of [
      sendTemplateMail({ ...mail, n8nEvent: 'client.handover.ready' }),
      notifyClientContacts({ ...kontaktmail, n8nEvent: 'request.opened' }),
    ]) {
      const fehler = await fehlerVon(lauf);
      expect(fehler).toBeInstanceOf(MailN8nEmitterMissingError);
      expect(versandVorSmtpAbgebrochen(fehler)).toBe(true);
    }
  });

  it('kennzeichnet einen Fehler beim Lesen der Empfänger', async () => {
    m.kontakte.mockRejectedValue(new Error('Verbindung zur Datenbank getrennt'));
    expect(versandVorSmtpAbgebrochen(await fehlerVon(notifyClientContacts(kontaktmail)))).toBe(
      true,
    );
  });

  it('zählt einen gescheiterten Kontakt einzeln und lässt den übrigen Versand stehen', async () => {
    m.smtp.port = await geschlossenerPort();
    m.kontakte.mockResolvedValue([
      { fullName: 'Anna Muster', email: 'anna@example.test', clientId: kontaktmail.clientId },
      { fullName: 'Max Muster', email: 'max@example.test', clientId: kontaktmail.clientId },
    ]);
    m.vorlage.mockRejectedValueOnce(new Error('Verbindung zur Datenbank getrennt'));
    await expect(notifyClientContacts(kontaktmail)).resolves.toMatchObject({
      recipients: 0,
      attempted: 2,
      uncertainFailure: false,
    });
    expect(m.vorlage).toHaveBeenCalledTimes(2);
  });

  it('kennzeichnet einen n8n-Fehler nach dem Versandversuch nicht', async () => {
    m.modus = 'BOTH';
    m.smtp.port = await lausche((socket) => void socket.destroy());
    setN8nEmitter(async () => {
      throw new Error('Outbox nicht erreichbar');
    });
    const fehler = await fehlerVon(
      sendTemplateMail({ ...mail, n8nEvent: 'client.handover.ready' }),
    );
    expect(fehler).toBeInstanceOf(Error);
    expect(versandVorSmtpAbgebrochen(fehler)).toBe(false);
  });
});
