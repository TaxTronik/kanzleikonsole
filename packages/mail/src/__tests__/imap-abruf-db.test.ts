// =============================================================================
// Fachkatalog: MAIL-INBOX-001, ACCESS-TENANT-RLS-001
//
// Postfachabruf Ende zu Ende: echter imapflow-/mailparser-Code gegen einen
// lokalen TLS-IMAP-Server (imap-attrappe.ts), Speicherung in PostgreSQL über
// die App-Rolle. Attrappen sind nur Virenscanner, Objektspeicher und die
// Microsoft-Anmeldung.
//
// Belegt:
//   - NUL- und Steuerzeichen in Betreff, Absender, Empfänger, Text und
//     Anhangsname halten den Abruf nicht an; dauerhafte Datenfehler einer
//     Nachricht sperren nur diese.
//   - Eine abreißende Verbindung beendet nur den Lauf; eine Nachricht, die der
//     Server nicht ausliefert, hält das Postfach höchstens 24 Stunden an.
//   - Ein Rückstand wird mit begrenzten Kopfdatenabrufen in einem Lauf
//     abgearbeitet; das Zeitbudget beendet den Lauf nach einem vollen Stapel.
//   - Reine HTML-Mails erscheinen als Text, Kürzungen sind gekennzeichnet.
//   - Abgelehnte Anmeldungen pausieren das Postfach, vorübergehende Störungen
//     des Anbieters nicht.
//
// Wie CI: DATABASE_URL ist die Owner-Rolle (nur Fixtures), DATABASE_APP_URL
// die App-Rolle. Nur mit ausdrücklichem Opt-in.
// =============================================================================

import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type * as Imapflow from 'imapflow';

const enabled = process.env['MAIL_IMAP_DB_TEST'] === '1' || process.env['DB_TESTS'] === '1';
if (!enabled && process.env['CI'] === 'true') {
  throw new Error(
    'MAIL_IMAP_DB_TEST=1 oder DB_TESTS=1 fehlt: in CI wird keine DB-Suite übersprungen.',
  );
}
if (enabled) {
  for (const name of ['DATABASE_URL', 'DATABASE_APP_URL']) {
    const url = new URL(process.env[name] ?? '');
    if (!['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) {
      throw new Error(`MAIL_IMAP_DB_TEST requires a loopback PostgreSQL ${name}.`);
    }
  }
}

const h = vi.hoisted(() => ({
  port: 0,
  abgelegt: [] as string[],
  scan: 'CLEAN' as 'CLEAN' | 'ERROR',
  /** Läuft zwischen dem Lesen des Profils und der Anmeldung. */
  vorAnmeldung: null as (() => Promise<unknown>) | null,
}));

vi.mock('@taxtronik/storage', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@taxtronik/storage')>()),
  scanBytes: async () => h.scan,
  putObjectBytes: async (_bucket: string, key: string) => {
    h.abgelegt.push(key);
  },
}));
// Exchange Online hat einen festen Host; nur der Verbindungsweg führt zur Attrappe.
vi.mock('imapflow', async (importOriginal) => {
  const actual = await importOriginal<typeof Imapflow>();
  class ImapFlow extends actual.ImapFlow {
    constructor(options: Imapflow.ImapFlowOptions) {
      super(
        options.host === 'outlook.office365.com'
          ? { ...options, host: '127.0.0.1', port: h.port }
          : options,
      );
    }
    override async connect() {
      await h.vorAnmeldung?.();
      return super.connect();
    }
  }
  return { ...actual, ImapFlow };
});
vi.mock('@azure/msal-node', () => ({
  ConfidentialClientApplication: class {
    getTokenCache() {
      return { getAllAccounts: async () => [{ homeAccountId: 'anna' }] };
    }
    async acquireTokenSilent() {
      return { accessToken: 'attrappen-token' };
    }
  },
}));

import { prismaOwner as owner } from '@taxtronik/db';
import { mitAdminVerbindung } from '@taxtronik/db/testing/admin-verbindung';
import { encryptSecret, SECRET_SLOTS, secretSlotContext } from '@taxtronik/crypto';
import { pollMailbox } from '../imap';
import { starteImapAttrappe, type ImapAttrappe } from './imap-attrappe';

const describeDb = enabled ? describe : describe.skip;

const NUL = String.fromCharCode(0);
/** Steuerzeichen außer Tabulator und Zeilenumbrüchen. */
const NICHT_DRUCKBAR = /[^\P{Cc}\t\n\r]/u;

/** Kodiertes Wort (RFC 2047), wie es Mailprogramme für Sonderzeichen senden. */
function wort(text: string): string {
  return `=?utf-8?B?${Buffer.from(text, 'utf8').toString('base64')}?=`;
}

function mail(
  uid: number,
  opts: {
    betreff?: string;
    kopf?: string[];
    typ?: string;
    text?: string | Buffer;
  } = {},
) {
  const betreff = opts.betreff ?? `Nachricht ${uid}`;
  const kopf = opts.kopf ?? [
    'From: Anna Muster <anna@example.test>',
    'To: Kanzlei <kanzlei@example.test>',
  ];
  return {
    uid,
    betreff,
    quelle: Buffer.concat([
      Buffer.from(
        [
          ...kopf,
          `Subject: ${betreff}`,
          'MIME-Version: 1.0',
          `Content-Type: ${opts.typ ?? 'text/plain; charset=utf-8'}`,
          '',
          '',
        ].join('\r\n'),
      ),
      Buffer.isBuffer(opts.text) ? opts.text : Buffer.from(opts.text ?? `Text ${uid}`, 'utf8'),
    ]),
  };
}

describeDb('Postfachabruf gegen IMAP-Attrappe und PostgreSQL (MAIL-INBOX-001)', () => {
  let server: ImapAttrappe;
  let tenantId: string;

  beforeAll(async () => {
    server = await starteImapAttrappe();
    h.port = server.port;
    const suffix = randomUUID();
    tenantId = (
      await owner.tenant.create({ data: { slug: `imap-${suffix}`, name: `IMAP ${suffix}` } })
    ).id;
    await owner.tenantSetting.create({
      data: { tenantId, key: 'modules', value: { smartMailbox: true } },
    });
  });
  afterAll(async () => {
    await server.schliessen();
  });
  beforeEach(() => {
    server.zuruecksetzen();
    h.abgelegt = [];
    h.scan = 'CLEAN';
    h.vorAnmeldung = null;
  });

  async function postfach(provider: 'IMAP' | 'MICROSOFT365' = 'IMAP'): Promise<string> {
    const id = randomUUID();
    const microsoft = provider === 'MICROSOFT365';
    await owner.inboundMailbox.create({
      data: {
        id,
        tenantId,
        name: 'Prüfpostfach',
        provider,
        host: microsoft ? 'outlook.office365.com' : '127.0.0.1',
        port: microsoft ? 993 : server.port,
        username: 'kanzlei@example.test',
        secretEnc: encryptSecret(
          'attrappe',
          secretSlotContext(SECRET_SLOTS.mailboxSecret, { tenantId, rowId: id }),
        ),
        entraTenantId: microsoft ? randomUUID() : null,
        entraClientId: microsoft ? randomUUID() : null,
        enabled: true,
      },
    });
    return id;
  }
  const lesePostfach = (id: string) => owner.inboundMailbox.findUniqueOrThrow({ where: { id } });
  /** Datiert den ersten Empfangsversuch einer Nachricht um mehr als 24 Stunden zurück. */
  const seitGestern = (mailboxId: string, uid: number) =>
    owner.inboundMessage.updateMany({
      where: { mailboxId, uid },
      data: { receivedAt: new Date(Date.now() - 25 * 60 * 60_000) },
    });
  const leseNachrichten = (mailboxId: string) =>
    owner.inboundMessage.findMany({
      where: { mailboxId },
      orderBy: { uid: 'asc' },
      include: { attachments: true },
    });

  describe('Inhalte, die PostgreSQL nicht speichern kann', () => {
    it('importiert eine Mail mit NUL-Zeichen in jedem Feld zwischen zwei normalen Mails', async () => {
      const grenze = 'grenze-1';
      const pdf = Buffer.from('%PDF-1.7 kein echtes PDF').toString('base64');
      server.mails = [
        mail(1),
        mail(2, {
          betreff: wort(`Be${NUL}leg`),
          kopf: [
            `From: ${wort(`Anna${NUL} Muster`)} <anna@example.test>`,
            `To: ${wort(`Kanz${NUL}lei`)} <kanzlei@example.test>`,
          ],
          typ: `multipart/mixed; boundary="${grenze}"`,
          text: [
            `--${grenze}`,
            'Content-Type: text/plain; charset=utf-8',
            'Content-Transfer-Encoding: base64',
            '',
            Buffer.from(`Zeile eins${NUL}\r\nZeile\tzwei`).toString('base64'),
            `--${grenze}`,
            'Content-Type: application/pdf',
            `Content-Disposition: attachment; filename="${wort(`Rech${NUL}nung.pdf`)}"`,
            'Content-Transfer-Encoding: base64',
            '',
            pdf,
            `--${grenze}--`,
            '',
          ].join('\r\n'),
        }),
        mail(3),
      ];
      const id = await postfach();
      await pollMailbox(tenantId, id);

      expect(await lesePostfach(id)).toMatchObject({ lastUid: 3, lastError: null, enabled: true });
      const [erste, zweite, dritte] = await leseNachrichten(id);
      expect(erste).toMatchObject({ uid: 1, status: 'COMPLETE', bodyText: 'Text 1' });
      expect(zweite).toMatchObject({ uid: 2, status: 'COMPLETE' });
      expect(dritte).toMatchObject({ uid: 3, status: 'COMPLETE', bodyText: 'Text 3' });
      const anhang = zweite!.attachments[0]!;
      for (const [feld, wert, erwartet] of [
        ['Betreff', zweite!.subject, /Be\s?leg/],
        ['Absender', zweite!.sender, /Anna\s+Muster.*anna@example\.test/],
        ['Empfänger', zweite!.recipients, /Kanz\s?lei.*kanzlei@example\.test/],
        ['Text', zweite!.bodyText, /^Zeile eins\r?\nZeile\tzwei$/],
        ['Anhangsname', anhang.filename, /Rech\s?nung\.pdf/],
      ] as const) {
        expect(wert, feld).toMatch(erwartet);
        expect(wert, feld).not.toMatch(NICHT_DRUCKBAR);
      }
    });

    it('importiert UTF-16-Text, der als iso-8859-1 angegeben ist', async () => {
      server.mails = [
        mail(1, {
          typ: 'text/plain; charset=iso-8859-1',
          text: Buffer.from('Guten Tag', 'utf16le'),
        }),
        mail(2),
      ];
      const id = await postfach();
      await pollMailbox(tenantId, id);
      expect(await lesePostfach(id)).toMatchObject({ lastUid: 2, lastError: null });
      expect((await leseNachrichten(id)).map((m) => [m.status, m.bodyText])).toEqual([
        ['COMPLETE', 'Guten Tag'],
        ['COMPLETE', 'Text 2'],
      ]);
    });

    it('sperrt nur die Nachricht, deren Daten PostgreSQL dauerhaft ablehnt', async () => {
      // Stellvertretend für jeden künftigen Datenfehler (SQLSTATE-Klasse 22):
      // die Datenbank lehnt genau diesen Text bei jedem Lauf ab.
      const kennung = `ablehnen-${randomUUID()}`;
      const name = `imap_test_${randomUUID().replaceAll('-', '')}`;
      // Anlegen und Entfernen als Migrationsnutzer: Die Owner-Rolle darf im Schema
      // public nichts anlegen.
      await mitAdminVerbindung(async (admin) => {
        await admin.$executeRawUnsafe(
          `CREATE FUNCTION public.${name}() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
             IF NEW.body_text = '${kennung}' THEN
               RAISE EXCEPTION 'Testdatenfehler' USING ERRCODE = '22021';
             END IF;
             RETURN NEW; END $$`,
        );
        await admin.$executeRawUnsafe(
          `CREATE TRIGGER ${name} BEFORE UPDATE ON inbound_message
             FOR EACH ROW EXECUTE FUNCTION public.${name}()`,
        );
      });
      try {
        server.mails = [mail(1), mail(2, { text: kennung }), mail(3)];
        const id = await postfach();
        await pollMailbox(tenantId, id);
        expect(await lesePostfach(id)).toMatchObject({
          lastUid: 3,
          lastError: null,
          enabled: true,
        });
        const nachrichten = await leseNachrichten(id);
        expect(nachrichten.map((m) => m.status)).toEqual(['COMPLETE', 'BLOCKED', 'COMPLETE']);
        expect(nachrichten[1]!.bodyText).toMatch(/nicht gespeichert werden/);
      } finally {
        await mitAdminVerbindung(async (admin) => {
          await admin.$executeRawUnsafe(`DROP TRIGGER ${name} ON inbound_message`);
          await admin.$executeRawUnsafe(`DROP FUNCTION public.${name}()`);
        });
      }
    });

    it('hält bei einem Scannerausfall weiter an der Nachricht an', async () => {
      const grenze = 'grenze-2';
      const { PDFDocument } = await import('pdf-lib');
      const pdf = await PDFDocument.create();
      pdf.addPage();
      const bytes = Buffer.from(await pdf.save()).toString('base64');
      server.mails = [
        mail(1, {
          typ: `multipart/mixed; boundary="${grenze}"`,
          text: [
            `--${grenze}`,
            'Content-Type: application/pdf',
            'Content-Disposition: attachment; filename="beleg.pdf"',
            'Content-Transfer-Encoding: base64',
            '',
            bytes,
            `--${grenze}--`,
            '',
          ].join('\r\n'),
        }),
        mail(2),
      ];
      const id = await postfach();
      h.scan = 'ERROR';
      await pollMailbox(tenantId, id);
      expect(await lesePostfach(id)).toMatchObject({ lastUid: 0, enabled: true });
      expect((await leseNachrichten(id)).map((m) => m.status)).toEqual(['PENDING']);
      h.scan = 'CLEAN';
      await pollMailbox(tenantId, id);
      expect(await lesePostfach(id)).toMatchObject({ lastUid: 2, lastError: null });
      expect((await leseNachrichten(id))[0]!.attachments[0]!.status).toBe('CLEAN');
      expect(h.abgelegt).toHaveLength(1);
    });
  });

  describe('Rückstand', () => {
    const rueckstand = (anzahl: number) => Array.from({ length: anzahl }, (_, i) => mail(i + 1));
    /** Größe der UID-Menge jedes Kopfdatenabrufs; `*` ist unbegrenzt. */
    const kopfabrufe = () =>
      server.befehle
        .filter((befehl) => /^UID FETCH .*ENVELOPE/i.test(befehl))
        .map((befehl) => {
          const menge = befehl.split(' ')[2]!;
          return menge.split(',').reduce((summe, teil) => {
            const [von, bis] = teil.split(':');
            return summe + (bis === '*' ? Infinity : Number(bis ?? von) - Number(von) + 1);
          }, 0);
        });

    it('arbeitet 100 Mails in einem Lauf ab und lädt jeden Kopfdatensatz einmal', async () => {
      server.mails = rueckstand(100);
      const id = await postfach();
      await pollMailbox(tenantId, id);
      expect(await lesePostfach(id)).toMatchObject({ lastUid: 100, lastError: null });
      expect(await owner.inboundMessage.count({ where: { mailboxId: id } })).toBe(100);
      expect(server.kopfzeilen).toBe(100);
      expect(kopfabrufe()).toEqual(Array.from({ length: 10 }, () => 10));
      expect(server.befehle.filter((befehl) => befehl.startsWith('UID SEARCH'))).toHaveLength(1);
    });

    it('beendet den Lauf bei erschöpftem Zeitbudget nach einem Stapel und setzt fort', async () => {
      server.mails = rueckstand(25);
      const id = await postfach();
      await pollMailbox(tenantId, id, { budgetMs: 0 });
      expect(await lesePostfach(id)).toMatchObject({ lastUid: 10, lastError: null });
      expect(server.kopfzeilen).toBe(10);
      await pollMailbox(tenantId, id, { budgetMs: 0 });
      expect(await lesePostfach(id)).toMatchObject({ lastUid: 20 });
      expect(server.kopfzeilen).toBe(20);
      await pollMailbox(tenantId, id);
      expect(await lesePostfach(id)).toMatchObject({ lastUid: 25 });
      expect(await owner.inboundMessage.count({ where: { mailboxId: id } })).toBe(25);
      expect(server.kopfzeilen).toBe(25);
    });

    it('holt ohne neue Nachrichten keine Kopfdaten', async () => {
      server.mails = rueckstand(2);
      const id = await postfach();
      await pollMailbox(tenantId, id);
      server.befehle = [];
      server.kopfzeilen = 0;
      await pollMailbox(tenantId, id);
      expect(kopfabrufe()).toEqual([]);
      expect(server.kopfzeilen).toBe(0);
      expect(await lesePostfach(id)).toMatchObject({ lastUid: 2, lastError: null });
    });
  });

  describe('Störungen beim Laden einer Nachricht', () => {
    const inhalt = (uid: number) => new RegExp(`^UID FETCH ${uid} .*BODY`);

    it('meldet den Abbruch am Postfach, beendet nicht den Prozess und setzt danach fort', async () => {
      // Ohne Empfänger wirft imapflow das Fehlerereignis; im Worker endet dann der Prozess.
      server.mails = [mail(1), mail(2), mail(3)];
      server.stoerung = (befehl) => (inhalt(2).test(befehl) ? 'TRENNEN' : null);
      const id = await postfach();
      await pollMailbox(tenantId, id);
      expect(await lesePostfach(id)).toMatchObject({
        lastUid: 1,
        lastError: expect.stringMatching(/^Abruf fehlgeschlagen/),
        enabled: true,
        claimedUntil: null,
      });
      server.stoerung = () => null;
      await pollMailbox(tenantId, id);
      expect(await lesePostfach(id)).toMatchObject({ lastUid: 3, lastError: null });
      expect((await leseNachrichten(id)).map((m) => m.status)).toEqual([
        'COMPLETE',
        'COMPLETE',
        'COMPLETE',
      ]);
    });

    it.each([
      ['der Server den Inhalt verweigert', 'NO', mail(2)],
      ['der Server keinen Inhalt hat', null, { ...mail(2), quelle: Buffer.alloc(0) }],
    ] as const)('sperrt nach 24 Stunden nur die Nachricht, wenn %s', async (_fall, art, zweite) => {
      server.mails = [mail(1), zweite, mail(3)];
      server.stoerung = (befehl) => (inhalt(2).test(befehl) ? art : null);
      const id = await postfach();
      await pollMailbox(tenantId, id);
      expect(await lesePostfach(id)).toMatchObject({
        lastUid: 1,
        lastError: expect.stringMatching(/^Abruf fehlgeschlagen/),
      });
      expect((await leseNachrichten(id)).map((m) => m.status)).toEqual(['COMPLETE', 'PENDING']);

      await seitGestern(id, 2);
      await pollMailbox(tenantId, id);
      expect(await lesePostfach(id)).toMatchObject({ lastUid: 3, lastError: null });
      const nachrichten = await leseNachrichten(id);
      expect(nachrichten.map((m) => m.status)).toEqual(['COMPLETE', 'BLOCKED', 'COMPLETE']);
      expect(nachrichten[1]!.bodyText).toMatch(/liefert diese Nachricht nicht aus/);
    });

    it('sperrt auch eine lange offene Nachricht nicht, wenn die Verbindung abreißt', async () => {
      server.mails = [mail(1), mail(2)];
      server.stoerung = (befehl) => (inhalt(1).test(befehl) ? 'TRENNEN' : null);
      const id = await postfach();
      await pollMailbox(tenantId, id);
      await seitGestern(id, 1);
      await pollMailbox(tenantId, id);
      expect(await lesePostfach(id)).toMatchObject({ lastUid: 0, enabled: true });
      expect((await leseNachrichten(id)).map((m) => m.status)).toEqual(['PENDING']);
    });
  });

  describe('Textanzeige', () => {
    it('speichert eine reine HTML-Mail als lesbaren Text ohne Markup', async () => {
      server.mails = [
        mail(1, {
          typ: 'text/html; charset=utf-8',
          text: '<html><head><style>p{color:red}</style></head><body><p>Bescheid vom <b>3. März</b></p><script>alert(1)</script><p>Frist beachten</p></body></html>',
        }),
      ];
      const id = await postfach();
      await pollMailbox(tenantId, id);
      const [nachricht] = await leseNachrichten(id);
      expect(nachricht).toMatchObject({ status: 'COMPLETE', bodyTruncated: false });
      expect(nachricht!.bodyText).toContain('Bescheid vom 3. März');
      expect(nachricht!.bodyText).toContain('Frist beachten');
      expect(nachricht!.bodyText).not.toMatch(/<|alert|color:red/);
    });

    /** Mehrteilige Nachricht aus fertigen Teilen (Kopfzeilen, Leerzeile, Inhalt). */
    const mehrteilig = (art: string, teile: string[]) => ({
      typ: `multipart/${art}; boundary="grenze-${art}"`,
      text: [
        ...teile.map((teil) => `--grenze-${art}\r\n${teil}\r\n`),
        `--grenze-${art}--\r\n`,
      ].join(''),
    });
    const html = (inhalt: string) => `Content-Type: text/html; charset=utf-8\r\n\r\n${inhalt}`;
    const text = (inhalt: string) => `Content-Type: text/plain; charset=utf-8\r\n\r\n${inhalt}`;

    it('zeigt HTML auch neben Anhängen, leeren und kurzen Textteilen', async () => {
      const anhang =
        'Content-Type: application/pdf\r\nContent-Disposition: attachment; filename="a.pdf"\r\n\r\n%PDF-defekt';
      server.mails = [
        mail(1, mehrteilig('mixed', [html('<p>Bescheid anbei</p>'), anhang])),
        mail(2, mehrteilig('alternative', [text(''), html('<p>Nur im HTML</p>')])),
        mail(3, mehrteilig('mixed', [html('<p>Haupttext</p>'), text('Fußzeile des Gateways')])),
        mail(4, mehrteilig('alternative', [text('Klartext'), html('<p>Doppelt</p>')])),
      ];
      const id = await postfach();
      await pollMailbox(tenantId, id);
      expect(await lesePostfach(id)).toMatchObject({ lastUid: 4, lastError: null });
      const texte = (await leseNachrichten(id)).map((m) => {
        expect(m).toMatchObject({ status: 'COMPLETE', bodyTruncated: false });
        return m.bodyText.trim();
      });
      expect(texte).toEqual([
        'Bescheid anbei',
        'Nur im HTML',
        expect.stringMatching(/^Haupttext\s+Fußzeile des Gateways$/),
        'Klartext',
      ]);
    });

    it('wandelt übergroßes HTML nicht um und kennzeichnet den Eingang als unvollständig', async () => {
      server.mails = [
        mail(1, { typ: 'text/html; charset=utf-8', text: '<p>Absatz</p>'.repeat(90_000) }),
        mail(2),
      ];
      const id = await postfach();
      await pollMailbox(tenantId, id);
      expect(await lesePostfach(id)).toMatchObject({ lastUid: 2, lastError: null });
      expect((await leseNachrichten(id))[0]).toMatchObject({
        status: 'COMPLETE',
        bodyText: '',
        bodyTruncated: true,
      });
    });

    it('kennzeichnet einen gekürzten Text und zerreißt dabei kein Zeichen', async () => {
      const laenge = 20_000;
      server.mails = [
        mail(1, { text: 'a'.repeat(30_000) }),
        // Das Emoji liegt genau auf der Kürzungsgrenze (zwei UTF-16-Einheiten).
        mail(2, { text: 'b'.repeat(laenge - 1) + '\u{1F600}' + 'c'.repeat(10) }),
        mail(3, { text: 'd'.repeat(100) }),
      ];
      const id = await postfach();
      await pollMailbox(tenantId, id);
      expect(await lesePostfach(id)).toMatchObject({ lastUid: 3, lastError: null });
      const nachrichten = await leseNachrichten(id);
      expect(nachrichten.map((m) => m.bodyTruncated)).toEqual([true, true, false]);
      expect(nachrichten[0]!.bodyText).toBe('a'.repeat(laenge));
      expect(nachrichten[1]!.bodyText).toBe('b'.repeat(laenge - 1));
    });
  });

  describe('abgelehnte Anmeldung', () => {
    const anmeldungen = () =>
      server.befehle.filter((befehl) => /^(LOGIN|AUTHENTICATE)/.test(befehl)).length;

    it('pausiert ein IMAP-Postfach nach der ersten Ablehnung und nennt die Zugangsdaten', async () => {
      server.anmeldung = { code: 'AUTHENTICATIONFAILED' };
      const id = await postfach();
      await pollMailbox(tenantId, id);
      await pollMailbox(tenantId, id);
      expect(anmeldungen()).toBe(1);
      const zustand = await lesePostfach(id);
      expect(zustand.enabled).toBe(false);
      expect(zustand.lastError).toMatch(/Anmeldung.*abgelehnt.*Zugangsdaten.*prüfen/);
    });

    it('pausiert ein Microsoft-Postfach und verlangt die erneute Verbindung', async () => {
      server.faehigkeiten = 'IMAP4rev1 SASL-IR AUTH=XOAUTH2';
      server.anmeldung = { code: 'AUTHENTICATIONFAILED' };
      const id = await postfach('MICROSOFT365');
      await pollMailbox(tenantId, id);
      await pollMailbox(tenantId, id);
      expect(anmeldungen()).toBe(1);
      expect(await lesePostfach(id)).toMatchObject({
        enabled: false,
        lastError: 'Microsoft-Verbindung erneuern.',
      });
    });

    it.each(['IMAP', 'MICROSOFT365'] as const)(
      'lässt ein Postfach (%s) bei einer vorübergehenden Störung des Anbieters aktiv',
      async (provider) => {
        server.faehigkeiten = 'IMAP4rev1 SASL-IR AUTH=XOAUTH2';
        server.anmeldung = { code: 'UNAVAILABLE' };
        const id = await postfach(provider);
        await pollMailbox(tenantId, id);
        expect(await lesePostfach(id)).toMatchObject({ enabled: true, lastUid: 0 });
        server.anmeldung = 'OK';
        server.mails = [mail(1)];
        await pollMailbox(tenantId, id);
        expect(await lesePostfach(id)).toMatchObject({ lastUid: 1, lastError: null });
      },
    );

    it('pausiert nicht wegen eines Kennworts, das während des Laufs ersetzt wurde', async () => {
      const id = await postfach();
      server.anmeldung = { code: 'AUTHENTICATIONFAILED' };
      const neu = encryptSecret(
        'neues-kennwort',
        secretSlotContext(SECRET_SLOTS.mailboxSecret, { tenantId, rowId: id }),
      );
      h.vorAnmeldung = () =>
        owner.inboundMailbox.update({ where: { id }, data: { secretEnc: neu, lastError: null } });
      await pollMailbox(tenantId, id);
      expect(await lesePostfach(id)).toMatchObject({
        enabled: true,
        lastError: null,
        claimedUntil: null,
      });
    });
  });
});
