// TCMS Stufe 2: Transport des TCMS-Clients gegen lokale Testserver.
// Jede Sicherheitsregel (Signatur-/Pfad-/Body-Bindung, Größenlimit, Redirect,
// Wiederholung, Fehlerabbildung ohne Rohkörper) hat hier einen Fall, der ohne
// die Regel scheitert. Die Bestätigung prüft der Code des Dienstes
// (pruefeAkteur aus dem vendored Vertrag) gegen die rohe Anfrage.
import { generateKeyPairSync } from 'node:crypto';
import type { ServerResponse } from 'node:http';
import { inspect } from 'node:util';
import { MandantenListeSchema } from '@taxtronik/tcms-contract';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { DienstClient, NUR_SYSTEMAKTEUR } from '@taxtronik/http-utils/dienst-client';
import vertragsstand from '@taxtronik/tcms-contract/vertragsstand';
import { PERSONEN_AKTEURE, TCMS_PROFIL, TcmsClient, type TcmsAkteurAngaben } from '../client';
import {
  TcmsFehler,
  TcmsKonflikt,
  TcmsNichtAuthentifiziert,
  TcmsNichtBerechtigt,
  TcmsNichtGefunden,
  TcmsNichtVerfuegbar,
  TcmsNichtZugelassen,
  TcmsProtokollFehler,
  TcmsUngueltig,
} from '../fehler';
import {
  ProbeClient,
  clientOptionen,
  geschlossenerPort,
  json,
  neueSchluessel,
  payload,
  pruefeEmpfangen,
  starteServer,
  type Empfangen,
  type TestServer,
} from './testserver';

const TENANT = '7a1e0000-0000-4000-8000-00000000d3e0';
const PERSON = 'b1000000-0000-4000-8000-000000000001';
const MANDANT = 'a1000000-0000-4000-8000-000000004711';
const AKTEUR: TcmsAkteurAngaben = {
  tnt: TENANT,
  sub: PERSON,
  knd: 'KANZLEI',
  nam: 'StB Dr. Anna Muster',
  rol: { adm: true, bt: true },
  cli: { id: MANDANT, bt: true, hb: false },
};
const OHNE_CLI: TcmsAkteurAngaben = { ...AKTEUR, cli: undefined };
const Daten = z.object({ wert: z.number() }).strict();
const ok = (daten: unknown = { wert: 1 }) => ({ ok: true, daten });

const server: TestServer[] = [];
async function mitServer(...args: Parameters<typeof starteServer>): Promise<TestServer> {
  const s = await starteServer(...args);
  server.push(s);
  return s;
}
afterEach(async () => {
  await Promise.all(server.splice(0).map((s) => s.schliessen()));
  vi.restoreAllMocks();
  vi.useRealTimers();
});

async function fehlerVon(p: Promise<unknown>): Promise<TcmsFehler> {
  try {
    await p;
  } catch (error) {
    expect(error).toBeInstanceOf(TcmsFehler);
    return error as TcmsFehler;
  }
  throw new Error('kein Fehler');
}

describe('Signatur-, Pfad- und Body-Bindung', () => {
  it('signiert genau das gesendete Target, auch mit Umlauten und Sonderzeichen in der Query', async () => {
    const s = neueSchluessel();
    const srv = await mitServer((_a, res) => json(res, 200, ok()));
    const client = new ProbeClient(clientOptionen(srv.url, s));
    const suche = "Mustermühle & Söhne O'Beispiel (GmbH) *100 %* a=b+c #?/\\ ~ € 😀";
    const ergebnis = await client.aufruf({
      methode: 'GET',
      pfad: '/v1/mandanten/:mandantId/kontext',
      params: { mandantId: MANDANT },
      query: { stand: '2026-10-16', suche },
      antwortSchema: Daten,
      akteur: AKTEUR,
    });
    expect(ergebnis).toEqual({
      daten: { wert: 1 },
      status: 200,
      requestId: '11111111-2222-4333-8444-555555555555',
    });
    const [anfrage] = srv.empfangen;
    expect(
      anfrage!.target.startsWith(`/v1/mandanten/${MANDANT}/kontext?stand=2026-10-16&suche=`),
    ).toBe(true);
    expect(payload(anfrage!).req).toMatchObject({ m: 'GET', p: anfrage!.target });
    expect(pruefeEmpfangen(anfrage!, s)).toMatchObject({ ok: true });
    expect(new URLSearchParams(anfrage!.target.split('?')[1]).get('suche')).toBe(suche);
  });

  it('bindet den Body: Hash über genau die gesendeten Bytes, einmal serialisiert', async () => {
    const s = neueSchluessel();
    const srv = await mitServer((_a, res) => json(res, 200, ok()));
    const client = new ProbeClient(clientOptionen(srv.url, s));
    const body = { mandantIds: [MANDANT], bt: [MANDANT], hb: [], notiz: 'Grüße, „Zitat" 😀' };
    // Ein toJSON mit Seiteneffekt zeigt, dass genau einmal serialisiert wird.
    const einmal = vi.fn(() => body);
    await client.aufruf({
      methode: 'POST',
      pfad: '/v1/portfolio',
      body: { toJSON: einmal },
      antwortSchema: Daten,
      akteur: OHNE_CLI,
    });
    expect(einmal).toHaveBeenCalledTimes(1);
    const [anfrage] = srv.empfangen;
    expect(anfrage!.headers['content-type']).toBe('application/json');
    expect(JSON.parse(anfrage!.body.toString('utf8'))).toEqual(body);
    expect(pruefeEmpfangen(anfrage!, s)).toMatchObject({ ok: true });
    // Gegenprobe: ein anderer Body (auch nur andere Leerzeichen) passt nicht mehr.
    const anders = { ...anfrage!, body: Buffer.from(JSON.stringify(body, null, 1)) };
    expect(pruefeEmpfangen(anders, s)).toEqual({ ok: false, grund: 'REQ_BODY' });
  });

  it('erzeugt je Aufruf eine frische, kurzlebige Bestätigung mit Header und Token', async () => {
    const s = neueSchluessel();
    const srv = await mitServer((_a, res) => json(res, 200, ok()));
    const jetzt = new Date('2026-10-19T08:00:00Z');
    const client = new ProbeClient(clientOptionen(srv.url, s, { uhr: () => jetzt }));
    const aufruf = () =>
      client.aufruf({ methode: 'GET', pfad: '/v1/audit', antwortSchema: Daten, akteur: OHNE_CLI });
    await aufruf();
    await aufruf();
    const [a, b] = srv.empfangen.map(payload);
    expect(a!.jti).not.toBe(b!.jti);
    expect(a!.iat).toBe(Math.floor(jetzt.getTime() / 1000));
    expect((a!.exp as number) - (a!.iat as number)).toBeLessThanOrEqual(60);
    expect(a).toMatchObject({ iss: 'kanzleikonsole', aud: 'tcms', knd: 'KANZLEI', tnt: TENANT });
    expect(srv.empfangen[0]!.headers.authorization).toBe(`Bearer ${s.token}`);
    expect(pruefeEmpfangen(srv.empfangen[0]!, s, jetzt)).toMatchObject({ ok: true });
  });

  it('sendet nichts, wenn cli nicht zum Mandantenpfad passt (Bindung wie im Dienst)', async () => {
    const fetchImpl = vi.fn();
    const client = new ProbeClient(
      clientOptionen('http://127.0.0.1:9', neueSchluessel(), { fetchImpl }),
    );
    for (const akteur of [OHNE_CLI, { ...AKTEUR, cli: { id: PERSON, bt: false, hb: false } }]) {
      const fehler = await fehlerVon(
        client.aufruf({
          methode: 'GET',
          pfad: '/v1/mandanten/:mandantId/kontext',
          params: { mandantId: MANDANT },
          antwortSchema: Daten,
          akteur,
        }),
      );
      expect(fehler).toBeInstanceOf(TcmsUngueltig);
      expect((fehler as TcmsUngueltig).felder).toEqual({
        'akteur.cli': ['passt nicht zum Pfad'],
      });
    }
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('prüft Eingaben lokal und sendet bei Fehlern nichts', async () => {
    const fetchImpl = vi.fn();
    const client = new ProbeClient(
      clientOptionen('http://127.0.0.1:9', neueSchluessel(), { fetchImpl }),
    );
    const basis = { antwortSchema: Daten, akteur: OHNE_CLI };
    const faelle = [
      { ...basis, methode: 'GET' as const, pfad: '/v1/audit', body: {} },
      { ...basis, methode: 'POST' as const, pfad: '/v1/portfolio', body: 'x'.repeat(256 * 1024) },
      { ...basis, methode: 'POST' as const, pfad: '/v1/portfolio', body: () => 1 },
      {
        ...basis,
        methode: 'POST' as const,
        pfad: '/v1/portfolio',
        bodySchema: MandantenListeSchema,
        body: { mandantIds: [MANDANT, MANDANT] },
      },
      {
        ...basis,
        methode: 'GET' as const,
        pfad: '/v1/audit',
        querySchema: z.object({ stand: z.iso.date() }).strict(),
        query: { stand: 'gestern' },
      },
      {
        ...basis,
        methode: 'GET' as const,
        pfad: '/v1/audit',
        akteur: { ...OHNE_CLI, nam: 'x'.repeat(201) },
      },
      { ...basis, methode: 'TRACE' as never, pfad: '/v1/audit' },
      { ...basis, methode: 'GET' as const, pfad: '/v1/audit', zeitlimitMs: 0 },
      { ...basis, methode: 'GET' as const, pfad: '/v1/audit', maxAntwortBytes: 2 ** 40 },
    ];
    for (const fall of faelle) {
      const fehler = await fehlerVon(client.aufruf(fall));
      expect(fehler).toBeInstanceOf(TcmsUngueltig);
      expect((fehler as TcmsUngueltig).lokal).toBe(true);
      expect(fehler.message).toBe('TCMS: Anfrage ungültig (nicht gesendet)');
    }
    // Akteursfehler nennen nur Feldpfade, nie Werte (Name, IDs).
    const akteurFehler = (await fehlerVon(client.aufruf({ ...faelle[5]! }))) as TcmsUngueltig;
    expect(akteurFehler.felder).toEqual({ akteur: ['nam'] });
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});

describe('Antwortgrenzen', () => {
  it('folgt keiner Umleitung (redirect: error)', async () => {
    const srv = await mitServer((a, res) => {
      if (a.target === '/v1/anders') return json(res, 200, ok());
      res.writeHead(302, { location: '/v1/anders' });
      res.end();
    });
    const client = new ProbeClient(clientOptionen(srv.url, neueSchluessel()));
    const fehler = await fehlerVon(
      client.aufruf({ methode: 'GET', pfad: '/v1/audit', antwortSchema: Daten, akteur: OHNE_CLI }),
    );
    expect(fehler).toMatchObject({ name: 'TcmsProtokollFehler', grund: 'REDIRECT' });
    expect(srv.empfangen.map((a) => a.target)).toEqual(['/v1/audit']);
  });

  it('bricht eine gestreamte Antwort über dem Limit ab und liest den Rest nicht', async () => {
    const GESAMT = 32 * 1024 * 1024;
    let geschrieben = 0;
    let verbindungZu: () => void = () => undefined;
    const zu = new Promise<void>((resolve) => (verbindungZu = resolve));
    const srv = await mitServer(async (_a, res) => {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.on('close', () => verbindungZu());
      const stueck = Buffer.alloc(64 * 1024, 0x20);
      res.write('{"ok":true,"daten":{"wert":1},"x":"');
      while (geschrieben < GESAMT && !res.destroyed) {
        geschrieben += stueck.length;
        if (!res.write(stueck)) await new Promise((r) => res.once('drain', r).once('close', r));
      }
      res.end('"}');
    });
    const client = new ProbeClient(clientOptionen(srv.url, neueSchluessel()));
    const fehler = await fehlerVon(
      client.aufruf({
        methode: 'GET',
        pfad: '/v1/audit',
        antwortSchema: Daten,
        akteur: OHNE_CLI,
        maxAntwortBytes: 256 * 1024,
      }),
    );
    expect(fehler).toMatchObject({ name: 'TcmsProtokollFehler', grund: 'ANTWORT_ZU_GROSS' });
    await zu;
    expect(geschrieben).toBeLessThan(GESAMT);
  });

  it('begrenzt standardmäßig auf 8 MiB und erlaubt größere Grenzen je Aufruf', async () => {
    const gross = JSON.stringify({ ok: true, daten: { wert: 1, x: 'y'.repeat(9 * 1024 * 1024) } });
    const srv = await mitServer((_a, res) => {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(gross);
    });
    const client = new ProbeClient(clientOptionen(srv.url, neueSchluessel()));
    const Gross = z.object({ wert: z.number(), x: z.string() }).strict();
    const aufruf = (maxAntwortBytes?: number) =>
      client.aufruf({
        methode: 'GET',
        pfad: '/v1/audit',
        antwortSchema: Gross,
        akteur: OHNE_CLI,
        maxAntwortBytes,
      });
    expect(await fehlerVon(aufruf())).toMatchObject({ grund: 'ANTWORT_ZU_GROSS' });
    expect((await aufruf(16 * 1024 * 1024)).daten.wert).toBe(1);
  });

  it('weist eine angekündigte Länge über dem Limit ab, ohne zu lesen', async () => {
    const srv = await mitServer((_a, res) => {
      res.writeHead(200, {
        'content-type': 'application/json',
        'content-length': String(9 * 1024 * 1024),
      });
      res.write('{"ok":true');
      // Der Rest kommt nie: Ein Client, der läse, liefe ins Zeitlimit.
    });
    const client = new ProbeClient(clientOptionen(srv.url, neueSchluessel()));
    const fehler = await fehlerVon(
      client.aufruf({ methode: 'GET', pfad: '/v1/audit', antwortSchema: Daten, akteur: OHNE_CLI }),
    );
    expect(fehler).toMatchObject({ grund: 'ANTWORT_ZU_GROSS' });
  });

  it('akzeptiert nur application/json', async () => {
    const srv = await mitServer((_a, res) => {
      res.writeHead(200, { 'content-type': 'text/html' });
      res.end(JSON.stringify(ok()));
    });
    const client = new ProbeClient(clientOptionen(srv.url, neueSchluessel()));
    expect(
      await fehlerVon(
        client.aufruf({
          methode: 'GET',
          pfad: '/v1/audit',
          antwortSchema: Daten,
          akteur: OHNE_CLI,
        }),
      ),
    ).toMatchObject({ grund: 'CONTENT_TYPE' });
  });

  it('prüft Umschlag und Daten streng (unbekannte Felder, doppelte Schlüssel, __proto__)', async () => {
    const antworten: Array<[string, string]> = [
      ['SCHEMA', JSON.stringify({ ok: true, daten: { wert: 1, extra: 2 } })],
      ['SCHEMA', JSON.stringify({ ok: true, daten: { wert: 'eins' } })],
      ['UMSCHLAG', JSON.stringify({ ok: true, daten: { wert: 1 }, zusatz: 1 })],
      ['UMSCHLAG', JSON.stringify({ daten: { wert: 1 } })],
      ['JSON', '{"ok":true,"daten":{"wert":1,"wert":2}}'],
      ['JSON', '{"ok":true,"daten":{"wert":1,"__proto__":{}}}'],
      ['JSON', '{"ok":true'],
    ];
    const srv = await mitServer(() => undefined);
    const client = new ProbeClient(clientOptionen(srv.url, neueSchluessel()));
    for (const [grund, text] of antworten) {
      srv.setze((_a, res) => {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(text);
      });
      const fehler = await fehlerVon(
        client.aufruf({
          methode: 'GET',
          pfad: '/v1/audit',
          antwortSchema: Daten,
          akteur: OHNE_CLI,
        }),
      );
      expect(fehler, text).toMatchObject({ name: 'TcmsProtokollFehler', grund });
    }
    srv.setze((_a, res) => json(res, 200, ok({ wert: 1, extra: 2 })));
    const schema = (await fehlerVon(
      client.aufruf({ methode: 'GET', pfad: '/v1/audit', antwortSchema: Daten, akteur: OHNE_CLI }),
    )) as TcmsProtokollFehler;
    expect(schema.pfade).toEqual(['daten']);
  });
});

describe('Fehlerabbildung', () => {
  const GEHEIM = 'Sachverhalt-Mandant-Geheim';

  it('trennt den nicht zugelassenen Zugang vom fehlenden Recht der Person (TCMS-DIENST-001)', async () => {
    const srv = await mitServer(() => undefined);
    const client = new ProbeClient(clientOptionen(srv.url, neueSchluessel()));
    const antwortAuf = (fehler: Record<string, unknown>) => {
      srv.setze((_a, res) => json(res, 403, { ok: false, fehler }));
      return fehlerVon(
        client.aufruf({
          methode: 'GET',
          pfad: '/v1/audit',
          antwortSchema: Daten,
          akteur: OHNE_CLI,
        }),
      );
    };
    const zugang = await antwortAuf({ code: 'ZUGANG_NICHT_ZUGELASSEN' });
    expect(zugang).toBeInstanceOf(TcmsNichtZugelassen);
    expect(zugang).not.toBeInstanceOf(TcmsNichtBerechtigt);
    expect(zugang.message).toBe(
      'TCMS: Zugang nicht zugelassen, Dienst-Token und Akteursschlüssel dieses Prozesses prüfen (HTTP 403, ZUGANG_NICHT_ZUGELASSEN)',
    );
    // Der Dienst nennt den Anlass nie: Ein Grund an diesem Code verletzt den Vertrag.
    const mitGrund = await antwortAuf({ code: 'ZUGANG_NICHT_ZUGELASSEN', grund: 'VIER_AUGEN' });
    expect(mitGrund).toBeInstanceOf(TcmsProtokollFehler);
  });

  it('bildet jeden Fehlercode typisiert ab, ohne Rohkörper in message', async () => {
    const srv = await mitServer(() => undefined);
    const client = new ProbeClient(clientOptionen(srv.url, neueSchluessel()));
    const faelle: Array<[number, Record<string, unknown>, new (...a: never[]) => TcmsFehler]> = [
      [400, { code: 'UNGUELTIG', felder: { 'body.mandantIds': ['doppelt'] } }, TcmsUngueltig],
      [401, { code: 'NICHT_AUTHENTIFIZIERT' }, TcmsNichtAuthentifiziert],
      [
        403,
        { code: 'NICHT_BERECHTIGT', meldung: GEHEIM, grund: 'VIER_AUGEN' },
        TcmsNichtBerechtigt,
      ],
      [403, { code: 'ZUGANG_NICHT_ZUGELASSEN', meldung: GEHEIM }, TcmsNichtZugelassen],
      [404, { code: 'NICHT_GEFUNDEN' }, TcmsNichtGefunden],
      [409, { code: 'KONFLIKT', meldung: GEHEIM }, TcmsKonflikt],
      [500, { code: 'INTERN' }, TcmsNichtVerfuegbar],
      [405, { code: 'METHODE_NICHT_ERLAUBT' }, TcmsProtokollFehler],
      [413, { code: 'ZU_GROSS' }, TcmsProtokollFehler],
    ];
    for (const [status, fehler, klasse] of faelle) {
      srv.setze((_a, res) => json(res, status, { ok: false, fehler }));
      const f = await fehlerVon(
        client.aufruf({
          methode: 'GET',
          pfad: '/v1/audit',
          antwortSchema: Daten,
          akteur: OHNE_CLI,
        }),
      );
      expect(f, String(status)).toBeInstanceOf(klasse);
      expect(f.status).toBe(status);
      expect(f.code).toBe(fehler.code);
      expect(f.requestId).toBe('11111111-2222-4333-8444-555555555555');
      expect(f.message).not.toContain(GEHEIM);
      expect(f.message).not.toContain('doppelt');
    }
    srv.setze((_a, res) =>
      json(res, 403, {
        ok: false,
        fehler: { code: 'NICHT_BERECHTIGT', meldung: GEHEIM, grund: 'VIER_AUGEN' },
      }),
    );
    const berechtigt = (await fehlerVon(
      client.aufruf({ methode: 'GET', pfad: '/v1/audit', antwortSchema: Daten, akteur: OHNE_CLI }),
    )) as TcmsNichtBerechtigt;
    expect(berechtigt.meldung).toBe(GEHEIM);
    // TCMS s5: maschinenlesbarer Grund aus `fehler.grund`, nie in `message`.
    expect(berechtigt.grund).toBe('VIER_AUGEN');
    expect(berechtigt.message).not.toContain('VIER_AUGEN');
    // Ein 403 ohne Grund widerspricht dem Vertrag: Protokollfehler, kein 403.
    srv.setze((_a, res) =>
      json(res, 403, { ok: false, fehler: { code: 'NICHT_BERECHTIGT', meldung: GEHEIM } }),
    );
    expect(
      await fehlerVon(
        client.aufruf({
          methode: 'GET',
          pfad: '/v1/audit',
          antwortSchema: Daten,
          akteur: OHNE_CLI,
        }),
      ),
    ).toBeInstanceOf(TcmsProtokollFehler);
    // … ebenso ein unbekannter Grund oder ein Grund an einem anderen Code.
    for (const fehler of [
      { code: 'NICHT_BERECHTIGT', grund: 'IRGENDWAS' },
      { code: 'KONFLIKT', grund: 'VIER_AUGEN' },
    ]) {
      srv.setze((_a, res) =>
        json(res, fehler.code === 'KONFLIKT' ? 409 : 403, { ok: false, fehler }),
      );
      expect(
        await fehlerVon(
          client.aufruf({
            methode: 'GET',
            pfad: '/v1/audit',
            antwortSchema: Daten,
            akteur: OHNE_CLI,
          }),
        ),
      ).toBeInstanceOf(TcmsProtokollFehler);
    }
    srv.setze((_a, res) =>
      json(res, 400, { ok: false, fehler: { code: 'UNGUELTIG', felder: { stand: ['ungültig'] } } }),
    );
    const ungueltig = (await fehlerVon(
      client.aufruf({ methode: 'GET', pfad: '/v1/audit', antwortSchema: Daten, akteur: OHNE_CLI }),
    )) as TcmsUngueltig;
    expect(ungueltig).toMatchObject({ lokal: false, felder: { stand: ['ungültig'] } });
  });

  it('meldet Umschläge, deren Code nicht zum Status passt, oder Fremdkörper als Protokollfehler', async () => {
    const srv = await mitServer(() => undefined);
    const client = new ProbeClient(clientOptionen(srv.url, neueSchluessel()));
    const faelle: Array<[number, unknown, string]> = [
      [404, { ok: false, fehler: { code: 'KONFLIKT' } }, 'STATUS'],
      [418, { ok: false, fehler: { code: 'NICHT_GEFUNDEN' } }, 'STATUS'],
      [400, { ok: false, fehler: { code: 'UNGUELTIG', detail: GEHEIM } }, 'UMSCHLAG'],
      [500, { error: GEHEIM }, 'UMSCHLAG'],
      [200, { ok: false, fehler: { code: 'NICHT_GEFUNDEN' } }, 'UMSCHLAG'],
      [404, { ok: true, daten: { wert: 1 } }, 'UMSCHLAG'],
      [204, null, 'STATUS'],
    ];
    for (const [status, body, grund] of faelle) {
      srv.setze((_a, res) => {
        if (status !== 204) return json(res, status, body);
        res.writeHead(204);
        res.end();
      });
      const f = await fehlerVon(
        client.aufruf({
          methode: 'GET',
          pfad: '/v1/audit',
          antwortSchema: Daten,
          akteur: OHNE_CLI,
        }),
      );
      if (status === 204) expect(f).toBeInstanceOf(TcmsProtokollFehler);
      else expect(f, `${status}`).toMatchObject({ name: 'TcmsProtokollFehler', grund });
      expect(f.message).not.toContain(GEHEIM);
      expect(inspect(f)).not.toContain(GEHEIM);
    }
  });

  it('verrät weder Token noch Schlüssel in Client, Fehlern oder Logs', async () => {
    const s = neueSchluessel();
    const client = new ProbeClient(
      clientOptionen(await geschlossenerPort(), s, {
        wiederholung: { retries: 0, baseDelayMs: 0 },
      }),
    );
    const f = await fehlerVon(
      client.aufruf({ methode: 'GET', pfad: '/v1/audit', antwortSchema: Daten, akteur: OHNE_CLI }),
    );
    const privat = s.privat.export({ format: 'der', type: 'pkcs8' }).toString('base64');
    for (const text of [
      JSON.stringify(client),
      inspect(client, { depth: 9 }),
      inspect(f),
      JSON.stringify(f),
    ]) {
      expect(text).not.toContain(s.token);
      expect(text).not.toContain(privat);
      expect(text).not.toContain('Bearer');
    }
    expect(f).toMatchObject({
      name: 'TcmsNichtVerfuegbar',
      grund: 'TRANSPORT',
      systemCode: 'ECONNREFUSED',
    });
  });
});

describe('Wiederholung, Zeitlimit, Schutzschalter', () => {
  it('wiederholt GET bei 503 mit neuer Bestätigung je Versuch', async () => {
    const s = neueSchluessel();
    let n = 0;
    const srv = await mitServer((_a, res) => (++n < 3 ? json(res, 503, {}) : json(res, 200, ok())));
    const client = new ProbeClient(clientOptionen(srv.url, s));
    const ergebnis = await client.aufruf({
      methode: 'GET',
      pfad: '/v1/audit',
      antwortSchema: Daten,
      akteur: OHNE_CLI,
    });
    expect(ergebnis.daten).toEqual({ wert: 1 });
    expect(srv.empfangen).toHaveLength(3);
    expect(new Set(srv.empfangen.map((a) => payload(a).jti)).size).toBe(3);
    for (const anfrage of srv.empfangen)
      expect(pruefeEmpfangen(anfrage, s)).toMatchObject({ ok: true });
  });

  it('wiederholt GET bei Transportfehlern, aber nie POST, 4xx, 500 oder Zeitlimit', async () => {
    const echt = (url: string, init: RequestInit) => fetch(url, init);
    const fetchImpl = vi.fn(echt);
    const tot = new ProbeClient(
      clientOptionen(await geschlossenerPort(), neueSchluessel(), { fetchImpl }),
    );
    await fehlerVon(
      tot.aufruf({ methode: 'GET', pfad: '/v1/audit', antwortSchema: Daten, akteur: OHNE_CLI }),
    );
    expect(fetchImpl).toHaveBeenCalledTimes(3);
    fetchImpl.mockClear();
    await fehlerVon(
      tot.aufruf({
        methode: 'POST',
        pfad: '/v1/portfolio',
        body: {},
        antwortSchema: Daten,
        akteur: OHNE_CLI,
      }),
    );
    expect(fetchImpl).toHaveBeenCalledTimes(1);

    const srv = await mitServer(() => undefined);
    const client = new ProbeClient(clientOptionen(srv.url, neueSchluessel()));
    const faelle: Array<[string, (res: import('node:http').ServerResponse) => void, string]> = [
      ['POST 503', (res) => json(res, 503, {}), 'POST'],
      [
        'GET 404',
        (res) => json(res, 404, { ok: false, fehler: { code: 'NICHT_GEFUNDEN' } }),
        'GET',
      ],
      ['GET 500', (res) => json(res, 500, { ok: false, fehler: { code: 'INTERN' } }), 'GET'],
      ['GET 502', (res) => json(res, 502, {}), 'GET'],
    ];
    for (const [name, antwort, methode] of faelle) {
      srv.empfangen.length = 0;
      srv.setze((_a, res) => antwort(res));
      await fehlerVon(
        client.aufruf({
          methode: methode as 'GET' | 'POST',
          pfad: methode === 'GET' ? '/v1/audit' : '/v1/portfolio',
          body: methode === 'GET' ? undefined : {},
          antwortSchema: Daten,
          akteur: OHNE_CLI,
        }),
      );
      expect(srv.empfangen, name).toHaveLength(1);
    }

    // Gezählt am Aufruf: Ob die Anfrage vor dem Abbruch ankommt, hängt am Tempo.
    fetchImpl.mockClear();
    srv.setze(() => undefined);
    const knapp = new ProbeClient(
      clientOptionen(srv.url, neueSchluessel(), { fetchImpl, zeitlimitMs: 200 }),
    );
    expect(
      await fehlerVon(
        knapp.aufruf({ methode: 'GET', pfad: '/v1/audit', antwortSchema: Daten, akteur: OHNE_CLI }),
      ),
    ).toMatchObject({ grund: 'ZEITLIMIT' });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('alle Versuche teilen sich das Zeitlimit; ein 503 mit ZEITLIMIT trägt seinen Code', async () => {
    let uhr = Math.round(performance.now());
    vi.spyOn(performance, 'now').mockImplementation(() => uhr);
    const srv = await mitServer((_a, res) => {
      uhr += 5_800;
      json(res, 503, { ok: false, fehler: { code: 'ZEITLIMIT' } });
    });
    const client = new ProbeClient(clientOptionen(srv.url, neueSchluessel()));
    const lies = (zeitlimitMs: number) =>
      fehlerVon(
        client.aufruf({
          methode: 'GET',
          pfad: '/v1/ich',
          antwortSchema: Daten,
          akteur: OHNE_CLI,
          zeitlimitMs,
        }),
      );
    // Von 6 s bleiben 0,2 s: Eine Wiederholung lohnt nicht mehr.
    expect(await lies(6_000)).toMatchObject({ grund: 'STATUS', status: 503, code: 'ZEITLIMIT' });
    expect(srv.empfangen).toHaveLength(1);
    await lies(12_000);
    expect(srv.empfangen).toHaveLength(3);
  });

  it('bricht nach dem Zeitlimit je Aufruf ab', async () => {
    const srv = await mitServer(() => undefined);
    // Gälte die Vorgabe des Clients, liefe der Test in sein eigenes Limit.
    const client = new ProbeClient(
      clientOptionen(srv.url, neueSchluessel(), { zeitlimitMs: 120_000 }),
    );
    const f = await fehlerVon(
      client.aufruf({
        methode: 'GET',
        pfad: '/v1/audit',
        antwortSchema: Daten,
        akteur: OHNE_CLI,
        zeitlimitMs: 100,
      }),
    );
    expect(f).toMatchObject({ name: 'TcmsNichtVerfuegbar', grund: 'ZEITLIMIT' });
  });

  it('401 mit Connection: close vor dem Body: typisiert, kein Retry, Verbindung danach neu', async () => {
    const s = neueSchluessel();
    const srv = await mitServer(
      (a, res) => {
        if (a.headers.authorization !== `Bearer ${s.token}`) {
          res.writeHead(401, { 'content-type': 'application/json', connection: 'close' });
          res.end(JSON.stringify({ ok: false, fehler: { code: 'NICHT_AUTHENTIFIZIERT' } }));
          return;
        }
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify(ok()));
      },
      { ohneBody: true },
    );
    const falsch = new ProbeClient(
      clientOptionen(srv.url, { ...s, token: neueSchluessel().token }),
    );
    const f = await fehlerVon(
      falsch.aufruf({
        methode: 'POST',
        pfad: '/v1/portfolio',
        body: { notiz: 'n'.repeat(200 * 1024) },
        antwortSchema: Daten,
        akteur: OHNE_CLI,
      }),
    );
    // Je nach Zeitpunkt des Schließens: die 401 oder ein Transportfehler – nie ein Erfolg.
    expect(
      f instanceof TcmsNichtAuthentifiziert || (f as TcmsNichtVerfuegbar).grund === 'TRANSPORT',
    ).toBe(true);
    expect(srv.empfangen).toHaveLength(1);
    const g = await fehlerVon(
      falsch.aufruf({ methode: 'GET', pfad: '/v1/audit', antwortSchema: Daten, akteur: OHNE_CLI }),
    );
    expect(g).toBeInstanceOf(TcmsNichtAuthentifiziert);
    expect(srv.empfangen).toHaveLength(2);
    const richtig = new ProbeClient(clientOptionen(srv.url, s));
    await expect(
      richtig.aufruf({ methode: 'GET', pfad: '/v1/audit', antwortSchema: Daten, akteur: OHNE_CLI }),
    ).resolves.toMatchObject({ status: 200 });
  });

  // Ein Client gilt für alle Kanzleien des Prozesses: Was die Daten eines Mandanten
  // auslösen, darf die übrigen nicht sperren.
  describe('Schutzschalter', () => {
    const GESPERRT = { name: 'TcmsNichtVerfuegbar', grund: 'BREAKER' };
    const INTERN = (res: ServerResponse) =>
      json(res, 500, { ok: false, fehler: { code: 'INTERN' } });
    const mandantNr = (nr: number) => `a1000000-0000-4000-8000-${String(nr).padStart(12, '0')}`;
    const fuer = (client: ProbeClient, mandant: string) =>
      client.aufruf({
        methode: 'GET',
        pfad: '/v1/mandanten/:mandantId/faelle',
        params: { mandantId: mandant },
        antwortSchema: Daten,
        akteur: { ...AKTEUR, cli: { id: mandant, bt: true, hb: false } },
      });
    const ohneMandant = (client: ProbeClient) =>
      client.aufruf({ methode: 'GET', pfad: '/v1/audit', antwortSchema: Daten, akteur: OHNE_CLI });
    /** Antwortet nur diesem Mandanten mit dem Ausfall, allen übrigen richtig. */
    const nurFuer =
      (mandant: string, ausfall: (res: ServerResponse) => void) =>
      (anfrage: Empfangen, res: ServerResponse) =>
        anfrage.target.includes(mandant) ? ausfall(res) : json(res, 200, ok());

    it('pausiert nach ausbleibenden Antworten nur diesen Mandanten', async () => {
      const srv = await mitServer(nurFuer(mandantNr(1), (res) => void res.destroy()));
      let jetzt = 0;
      const client = new ProbeClient(
        clientOptionen(srv.url, neueSchluessel(), {
          schutzschalter: { jetzt: () => jetzt },
        }),
      );
      for (let i = 0; i < 5; i++) {
        expect(await fehlerVon(fuer(client, mandantNr(1)))).toMatchObject({ grund: 'TRANSPORT' });
      }
      const anzahl = srv.empfangen.length;
      expect(await fehlerVon(fuer(client, mandantNr(1)))).toMatchObject(GESPERRT);
      expect(srv.empfangen).toHaveLength(anzahl);
      await expect(fuer(client, mandantNr(2))).resolves.toMatchObject({ status: 200 });
      await expect(ohneMandant(client)).resolves.toMatchObject({ status: 200 });
      // Nach der Pause geht ein Versuch durch und hebt sie auf.
      jetzt = 30_000;
      srv.setze((_a, res) => json(res, 200, ok()));
      await expect(fuer(client, mandantNr(1))).resolves.toMatchObject({ status: 200 });
      await expect(fuer(client, mandantNr(1))).resolves.toMatchObject({ status: 200 });
    });

    it.each([
      ['500', INTERN],
      [
        '404',
        (res: ServerResponse) => json(res, 404, { ok: false, fehler: { code: 'NICHT_GEFUNDEN' } }),
      ],
      ['200 außerhalb des Vertrags', (res: ServerResponse) => json(res, 200, { unbekannt: true })],
    ])('ein beantworteter Fehler (%s) pausiert niemanden', async (_name, antwort) => {
      const srv = await mitServer((_a, res) => antwort(res));
      const client = new ProbeClient(clientOptionen(srv.url, neueSchluessel()));
      for (let i = 0; i < 8; i++) {
        expect(await fehlerVon(fuer(client, mandantNr(1)))).not.toMatchObject(GESPERRT);
        expect(await fehlerVon(fuer(client, mandantNr(i + 2)))).not.toMatchObject(GESPERRT);
      }
      srv.setze((_a, res) => json(res, 200, ok()));
      await expect(fuer(client, mandantNr(1))).resolves.toMatchObject({ status: 200 });
    });

    it('ein 503 des Dienstes pausiert nur den Mandanten, der es fünfmal bekam', async () => {
      const srv = await mitServer((_a, res) =>
        json(res, 503, { ok: false, fehler: { code: 'INTERN' } }),
      );
      const client = new ProbeClient(clientOptionen(srv.url, neueSchluessel()));
      for (let i = 0; i < 5; i++) await fehlerVon(fuer(client, mandantNr(1)));
      expect(await fehlerVon(fuer(client, mandantNr(1)))).toMatchObject(GESPERRT);
      for (let nr = 2; nr <= 8; nr++) {
        expect(await fehlerVon(fuer(client, mandantNr(nr)))).not.toMatchObject(GESPERRT);
      }
    });

    it.each([
      ['ohne Antwort', (res: ServerResponse) => void res.destroy()],
      ['mit 502 eines Proxys', (res: ServerResponse) => json(res, 502, {})],
    ])('ein Ausfall %s bei fünf Mandanten in Folge pausiert alle', async (_name, ausfall) => {
      const srv = await mitServer((_a, res) => ausfall(res));
      const client = new ProbeClient(clientOptionen(srv.url, neueSchluessel()));
      // Ein Mandant zählt nur einmal, so oft er auch scheitert.
      for (let i = 0; i < 4; i++) await fehlerVon(fuer(client, mandantNr(1)));
      for (const nr of [2, 3, 4]) {
        expect(await fehlerVon(fuer(client, mandantNr(nr)))).not.toMatchObject(GESPERRT);
      }
      // Eine Antwort dazwischen zeigt, dass der Dienst läuft: Die Zählung beginnt neu.
      srv.setze((_a, res) => INTERN(res));
      await fehlerVon(fuer(client, mandantNr(5)));
      srv.setze((_a, res) => ausfall(res));
      for (const nr of [2, 3, 4, 5, 6]) {
        expect(await fehlerVon(fuer(client, mandantNr(nr)))).not.toMatchObject(GESPERRT);
      }
      const anzahl = srv.empfangen.length;
      expect(await fehlerVon(fuer(client, mandantNr(7)))).toMatchObject(GESPERRT);
      expect(await fehlerVon(ohneMandant(client))).toMatchObject(GESPERRT);
      expect(srv.empfangen).toHaveLength(anzahl);
    });
  });
});

describe('health()', () => {
  const HEALTH = { version: '0.1.0', vertragsstand: vertragsstand.stand, datenbank: 'ok' };

  it('sendet nur das Dienst-Token, keinen Akteur, und prüft das Schema', async () => {
    const s = neueSchluessel();
    const srv = await mitServer((_a, res) => json(res, 200, ok(HEALTH)));
    const client = new TcmsClient(clientOptionen(srv.url, s));
    expect(await client.health()).toMatchObject({ daten: HEALTH, vertrag: 'GLEICH' });
    const [anfrage] = srv.empfangen;
    expect(anfrage).toMatchObject({ methode: 'GET', target: '/v1/health' });
    expect(anfrage!.headers.authorization).toBe(`Bearer ${s.token}`);
    expect(anfrage!.headers['x-tcms-akteur']).toBeUndefined();
    srv.setze((_a, res) => json(res, 200, ok({ ...HEALTH, host: 'db' })));
    expect(await fehlerVon(client.health())).toMatchObject({ grund: 'SCHEMA' });
  });

  it('nennt bei verschiedenem Vertragsstand die ältere Seite, auch wenn die Antwort nicht passt', async () => {
    const srv = await mitServer(() => undefined);
    const antworte = (daten: unknown) => srv.setze((_a, res) => json(res, 200, ok(daten)));
    const client = new TcmsClient(clientOptionen(srv.url, neueSchluessel()));
    // Ein Stand, den die Kopie nicht aus ihrer Historie kennt, ist neuer als sie.
    const neuer = 'f'.repeat(64);
    antworte({ ...HEALTH, vertragsstand: neuer });
    expect(await client.health()).toMatchObject({ vertrag: 'KONSOLE_AELTER' });
    antworte({ ...HEALTH, vertragsstand: neuer, neuesFeld: 1 });
    expect(await fehlerVon(client.health())).toMatchObject({
      grund: 'KONSOLE_AELTER',
      status: 200,
    });
    // Dienste vor dem Vertragsstand kennen das Feld nicht.
    antworte({ version: '0.1.0', datenbank: 'ok' });
    expect(await fehlerVon(client.health())).toMatchObject({ grund: 'DIENST_AELTER' });

    const frueher = 'e'.repeat(64);
    const spaeter = new DienstClient(
      { ...TCMS_PROFIL, vertragsstand: { ...vertragsstand, fruehere: [frueher] } },
      clientOptionen(srv.url, neueSchluessel()),
    );
    antworte({ ...HEALTH, vertragsstand: frueher });
    expect(await spaeter.health()).toMatchObject({ vertrag: 'DIENST_AELTER' });
  });

  it('hat ein kurzes Standard-Zeitlimit, das der Aufruf ändern kann', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const ohneAntwort = (_url: string, init: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        init.signal!.addEventListener('abort', () => reject(new Error('abgebrochen')));
      });
    const client = new ProbeClient(
      clientOptionen('http://127.0.0.1:1', neueSchluessel(), { fetchImpl: ohneAntwort }),
    );
    for (const [zeitlimitMs, endeMs] of [
      [undefined, 3_000],
      [100, 100],
    ] as const) {
      let beendet = false;
      const lauf = fehlerVon(client.health({ zeitlimitMs })).finally(() => (beendet = true));
      await vi.advanceTimersByTimeAsync(endeMs - 1);
      expect(beendet).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      expect(await lauf).toMatchObject({ grund: 'ZEITLIMIT' });
    }
  });
});

describe('Konstruktor', () => {
  it('verweigert ungültige Konfiguration ohne Werte in der Meldung', () => {
    const s = neueSchluessel();
    const { config: basis, akteurArten } = clientOptionen('http://127.0.0.1:3200', s);
    const { privateKey: rsa } = generateKeyPairSync('rsa', { modulusLength: 1024 });
    const faelle = [
      { ...basis, url: 'http://127.0.0.1:3200/tcms' },
      { ...basis, url: 'ftp://127.0.0.1' },
      { ...basis, url: 'kein-url' },
      { ...basis, serviceToken: '' },
      { ...basis, actorKeyId: 'kid mit leerzeichen' },
      { ...basis, actorPrivateKey: s.oeffentlich },
      { ...basis, actorPrivateKey: rsa },
    ];
    for (const config of faelle) {
      expect(() => new TcmsClient({ akteurArten, config }), JSON.stringify(config.url)).toThrow(
        /^TcmsClient: /,
      );
    }
    for (const lebensdauerS of [61, 0]) {
      expect(() => new TcmsClient({ akteurArten, config: basis, lebensdauerS })).toThrow(
        /Lebensdauer/,
      );
    }
    expect(
      () => new TcmsClient({ akteurArten, config: { ...basis, url: 'http://127.0.0.1:3200/' } }),
    ).not.toThrow();
  });
});

describe('Akteursarten des Clients (Stufe 4)', () => {
  const SYSTEM: TcmsAkteurAngaben = {
    tnt: TENANT,
    sub: 'c1000000-0000-4000-8000-0000000000aa',
    knd: 'SYSTEM',
    nam: 'Zustellung kanzleikonsole',
  };

  it('ein Client für Personen signiert keinen Systemakteur', async () => {
    expect(PERSONEN_AKTEURE).toEqual(['KANZLEI', 'MANDANT']);
    const fetchImpl = vi.fn();
    const client = new ProbeClient(
      clientOptionen('http://127.0.0.1:9', neueSchluessel(), { fetchImpl }),
    );
    const fehler = await fehlerVon(
      client.aufruf({
        methode: 'GET',
        pfad: '/v1/nachrichten/offen',
        antwortSchema: Daten,
        akteur: SYSTEM,
      }),
    );
    expect(fehler).toBeInstanceOf(TcmsUngueltig);
    expect((fehler as TcmsUngueltig).felder).toEqual({
      'akteur.knd': ['Akteursart für diesen Client nicht zugelassen'],
    });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('ein Systemclient signiert nur den Systemakteur, keine Person', async () => {
    const fetchImpl = vi.fn();
    const client = new ProbeClient(
      clientOptionen('http://127.0.0.1:9', neueSchluessel(), {
        fetchImpl,
        akteurArten: NUR_SYSTEMAKTEUR,
      }),
    );
    const fehler = await fehlerVon(
      client.aufruf({ methode: 'GET', pfad: '/v1/ich', antwortSchema: Daten, akteur: OHNE_CLI }),
    );
    expect((fehler as TcmsUngueltig).felder).toEqual({
      'akteur.knd': ['Akteursart für diesen Client nicht zugelassen'],
    });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('ein Systemakteur mit rol oder cli wird nie signiert', async () => {
    const fetchImpl = vi.fn();
    const client = new ProbeClient(
      clientOptionen('http://127.0.0.1:9', neueSchluessel(), {
        fetchImpl,
        akteurArten: NUR_SYSTEMAKTEUR,
      }),
    );
    for (const akteur of [
      { ...SYSTEM, rol: { adm: true, bt: true } },
      { ...SYSTEM, cli: { id: MANDANT, bt: false, hb: false } },
    ]) {
      const fehler = await fehlerVon(
        client.aufruf({
          methode: 'GET',
          pfad: '/v1/nachrichten/offen',
          antwortSchema: Daten,
          akteur,
        }),
      );
      expect(fehler).toBeInstanceOf(TcmsUngueltig);
    }
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('verweigert leere, unbekannte, doppelte und gemischte Akteursarten', () => {
    const config = clientOptionen('http://127.0.0.1:3200', neueSchluessel()).config;
    for (const akteurArten of [
      undefined,
      [],
      ['ADMIN'],
      ['KANZLEI', 'KANZLEI'],
      ['SYSTEM', 'KANZLEI'],
    ]) {
      expect(
        () => new TcmsClient({ config, akteurArten: akteurArten as never }),
        JSON.stringify(akteurArten),
      ).toThrow(/^TcmsClient: /);
    }
  });
});
