// F5: Transport des fibu-Clients gegen lokale Testserver (Muster tcms-client).
// Jede Sicherheitsregel (Adressierung nur über das Register, Signatur-/Pfad-/
// Body-Bindung, Bindung von cli und pfg, Größenlimit, Redirect, Wiederholung,
// Fehlerabbildung ohne Rohkörper, Datei-Antworten) hat hier einen Fall, der
// ohne die Regel scheitert. Die Bestätigung prüft der Code des Dienstes
// (pruefeAkteur aus dem vendorten Vertrag) gegen die rohe Anfrage.
// Verweigerungs- und Konfliktgründe stammen aus dem Vertrag
// (FIBU-POST-STEPUP-001, FIBU-POST-FOUREYES-001, FIBU-PORTAL-001,
// FIBU-AUDITOR-ACCESS-001; im fibu-Repo als ungeprüfte Entwürfe geführt).
import { generateKeyPairSync } from 'node:crypto';
import type { ServerResponse } from 'node:http';
import { inspect } from 'node:util';
import { ENDPUNKTE, MAX_BELEG_BYTES, MAX_BODY_BYTES } from '@taxtronik/fibu-contract';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { NUR_SYSTEMAKTEUR } from '@taxtronik/http-utils/dienst-client';
import vertragsstand from '@taxtronik/fibu-contract/vertragsstand';
import { FibuClient, PERSONEN_AKTEURE, type FibuAkteurAngaben } from '../client';
import {
  FibuFehler,
  FibuKonflikt,
  FibuNichtAuthentifiziert,
  FibuNichtBerechtigt,
  FibuNichtGefunden,
  FibuNichtVerfuegbar,
  FibuNichtZugelassen,
  FibuProtokollFehler,
  FibuUngueltig,
} from '../fehler';
import {
  REQUEST_ID,
  clientOptionen,
  datei,
  geschlossenerPort,
  json,
  neueSchluessel,
  payload,
  pruefeEmpfangen,
  starteServer,
  type TestServer,
} from './testserver';

const TENANT = '7a1e0000-0000-4000-8000-00000000d3e0';
const PERSON = 'b1000000-0000-4000-8000-000000000001';
const MANDANT = 'a1000000-0000-4000-8000-000000004711';
const ANDERER_MANDANT = 'a1000000-0000-4000-8000-000000004712';
const STAPEL = 'c2000000-0000-4000-8000-000000000001';
const FREIGABE = 'd3000000-0000-4000-8000-000000000001';
const ABHOLUNG = 'e4000000-0000-4000-8000-000000000001';
const DOKUMENT = 'f5000000-0000-4000-8000-000000000001';
const VERSION = 'f5000000-0000-4000-8000-000000000002';

const KANZLEI: FibuAkteurAngaben = {
  tnt: TENANT,
  sub: PERSON,
  knd: 'KANZLEI',
  nam: 'StB Dr. Anna Muster',
  cli: { id: MANDANT },
  rechte: ['buchen', 'festschreiben'],
  ltg: false,
};
const KANZLEI_OHNE_CLI: FibuAkteurAngaben = { ...KANZLEI, cli: undefined };
const KONTAKT: FibuAkteurAngaben = {
  tnt: TENANT,
  sub: 'b1000000-0000-4000-8000-000000000002',
  knd: 'MANDANT',
  nam: 'Erika Beispiel',
  cli: { id: MANDANT },
};
const PRUEFER: FibuAkteurAngaben = {
  tnt: TENANT,
  sub: 'b1000000-0000-4000-8000-000000000003',
  knd: 'PRUEFER',
  nam: 'Max Mustermann',
  pfg: FREIGABE,
};
const SYSTEM: FibuAkteurAngaben = {
  tnt: TENANT,
  sub: 'b1000000-0000-4000-8000-0000000000aa',
  knd: 'SYSTEM',
  nam: 'Worker kanzleikonsole',
};

const ICH = {
  art: 'KANZLEI',
  tenantId: TENANT,
  id: PERSON,
  name: 'StB Dr. Anna Muster',
  rechte: ['buchen', 'festschreiben'],
  leitung: false,
  mandantId: null,
};
const FESTGESCHRIEBEN = {
  status: 'POSTED',
  version: 4,
  selfApproved: false,
  taxFactCount: 0,
  journalNumbers: 2,
};
/** Metadaten eines Belegs in der Query (`BelegQuerySchema`); der Body sind die Bytes. */
const BELEG_QUERY = {
  mandantId: MANDANT,
  dokumentId: DOKUMENT,
  versionId: VERSION,
  sha256: 'a'.repeat(64),
  dateiname: 'Beleg Muster KG.pdf',
  mime: 'application/pdf',
  zweck: 'FIBU_BELEG' as const,
  vonArt: 'KANZLEI' as const,
  vonId: PERSON,
};
const ok = (daten: unknown = ICH) => ({ ok: true, daten });
/** Pausiert auch nach vielen Zeitüberschreitungen hintereinander nicht. */
const ohnePause = () => ({ schwelle: 1000 });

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

async function fehlerVon(p: Promise<unknown>): Promise<FibuFehler> {
  try {
    await p;
  } catch (error) {
    expect(error).toBeInstanceOf(FibuFehler);
    return error as FibuFehler;
  }
  throw new Error('kein Fehler');
}

const ich = (client: FibuClient, akteur: FibuAkteurAngaben = KANZLEI_OHNE_CLI) =>
  client.rufe(ENDPUNKTE.ich, { params: {}, akteur });
const festschreiben = (client: FibuClient, body: unknown = { expectedVersion: 3 }) =>
  client.rufe(ENDPUNKTE.stapelFestschreiben, {
    params: { mandantId: MANDANT, stapelId: STAPEL },
    body: body as { expectedVersion: number },
    akteur: KANZLEI,
  });

describe('Adressierung, Signatur-, Pfad- und Body-Bindung', () => {
  it('adressiert den Registereintrag und signiert genau das gesendete Target mit Query', async () => {
    const s = neueSchluessel();
    const srv = await mitServer((_a, res) => json(res, 200, ok({ batches: [] })));
    const client = new FibuClient(clientOptionen(srv.url, s));
    const ergebnis = await client.rufe(ENDPUNKTE.stapelListeLesen, {
      params: { mandantId: MANDANT },
      query: { status: 'REVIEW', businessUnitId: undefined },
      akteur: KANZLEI,
    });
    expect(ergebnis).toEqual({ daten: { batches: [] }, status: 200, requestId: REQUEST_ID });
    const [anfrage] = srv.empfangen;
    expect(anfrage).toMatchObject({
      methode: 'GET',
      target: `/v1/mandanten/${MANDANT}/stapel?status=REVIEW`,
    });
    expect(anfrage!.headers.authorization).toBe(`Bearer ${s.token}`);
    expect(anfrage!.headers['content-type']).toBeUndefined();
    expect(payload(anfrage!).req).toMatchObject({ m: 'GET', p: anfrage!.target });
    expect(pruefeEmpfangen(anfrage!, s)).toMatchObject({ ok: true });
  });

  it('bindet den JSON-Body: Hash über genau die gesendeten Bytes, einmal serialisiert', async () => {
    const s = neueSchluessel();
    const srv = await mitServer((_a, res) => json(res, 200, ok(FESTGESCHRIEBEN)));
    const client = new FibuClient(clientOptionen(srv.url, s));
    // Ein toJSON mit Seiteneffekt zeigt, dass genau einmal serialisiert wird.
    const einmal = vi.fn(() => ({ expectedVersion: 3 }));
    const ergebnis = await festschreiben(client, { toJSON: einmal });
    expect(ergebnis.daten).toEqual(FESTGESCHRIEBEN);
    expect(einmal).toHaveBeenCalledTimes(1);
    const [anfrage] = srv.empfangen;
    expect(anfrage!.target).toBe(`/v1/mandanten/${MANDANT}/stapel/${STAPEL}/festschreibung`);
    expect(anfrage!.headers['content-type']).toBe('application/json');
    expect(JSON.parse(anfrage!.body.toString('utf8'))).toEqual({ expectedVersion: 3 });
    expect(pruefeEmpfangen(anfrage!, s)).toMatchObject({ ok: true });
    // Gegenprobe: ein anderer Body (auch nur andere Leerzeichen) passt nicht mehr.
    const anders = { ...anfrage!, body: Buffer.from('{ "expectedVersion": 3 }') };
    expect(pruefeEmpfangen(anders, s)).toEqual({ ok: false, grund: 'REQ_BODY' });
  });

  it('sendet einen Datei-Body als application/octet-stream und hasht die gesendete Kopie', async () => {
    const s = neueSchluessel();
    const srv = await mitServer((_a, res) =>
      json(
        res,
        200,
        ok({
          zweck: 'FIBU_BELEG',
          beleg: { dokumentId: DOKUMENT, versionId: VERSION, sha256: 'a'.repeat(64) },
          neu: true,
          eRechnung: false,
          documentType: 'INVOICE',
        }),
      ),
    );
    const client = new FibuClient(clientOptionen(srv.url, s, { akteurArten: NUR_SYSTEMAKTEUR }));
    const bytes = Buffer.from('%PDF-1.7 Beleg der Muster KG');
    const laeuft = client.rufe(ENDPUNKTE.belegEinreichen, {
      params: {},
      query: BELEG_QUERY,
      datei: bytes,
      akteur: SYSTEM,
    });
    // Nach dem Aufruf geänderte Bytes des Aufrufers ändern weder Hash noch Body.
    bytes.fill(0x58);
    await laeuft;
    const [anfrage] = srv.empfangen;
    expect(anfrage!.headers['content-type']).toBe('application/octet-stream');
    expect(anfrage!.body.toString('utf8')).toBe('%PDF-1.7 Beleg der Muster KG');
    expect(anfrage!.target.startsWith(`/v1/system/belege?mandantId=${MANDANT}&`)).toBe(true);
    expect(pruefeEmpfangen(anfrage!, s)).toMatchObject({ ok: true });
  });

  it('erzeugt je Aufruf eine frische, kurzlebige Bestätigung mit fibu als Audience', async () => {
    const s = neueSchluessel();
    const srv = await mitServer((_a, res) => json(res, 200, ok()));
    const jetzt = new Date('2026-12-16T08:00:00Z');
    const client = new FibuClient(clientOptionen(srv.url, s, { uhr: () => jetzt }));
    await ich(client);
    await ich(client);
    const [a, b] = srv.empfangen.map(payload);
    expect(a!.jti).not.toBe(b!.jti);
    expect(a!.iat).toBe(Math.floor(jetzt.getTime() / 1000));
    expect((a!.exp as number) - (a!.iat as number)).toBeLessThanOrEqual(60);
    expect(a).toMatchObject({ iss: 'kanzleikonsole', aud: 'fibu', knd: 'KANZLEI', tnt: TENANT });
    expect(srv.empfangen[0]!.headers['x-fibu-akteur']).toMatch(/^[\w-]+\.[\w-]+\.[\w-]+$/);
    expect(pruefeEmpfangen(srv.empfangen[0]!, s, jetzt)).toMatchObject({ ok: true });
  });

  it('sendet nichts, wenn cli oder pfg nicht zum Pfad passen (Bindung wie im Dienst)', async () => {
    const fetchImpl = vi.fn();
    const client = new FibuClient(
      clientOptionen('http://127.0.0.1:9', neueSchluessel(), { fetchImpl }),
    );
    const stapel = { params: { mandantId: MANDANT, stapelId: STAPEL } };
    for (const akteur of [KANZLEI_OHNE_CLI, { ...KANZLEI, cli: { id: ANDERER_MANDANT } }]) {
      const fehler = await fehlerVon(client.rufe(ENDPUNKTE.stapelLesen, { ...stapel, akteur }));
      expect((fehler as FibuUngueltig).felder).toEqual({
        'akteur.cli': ['passt nicht zum Pfad'],
      });
    }
    for (const akteur of [
      { ...PRUEFER, pfg: undefined },
      { ...PRUEFER, pfg: STAPEL },
    ]) {
      const fehler = await fehlerVon(
        client.rufe(ENDPUNKTE.prueferUebersichtLesen, { params: { freigabeId: FREIGABE }, akteur }),
      );
      expect((fehler as FibuUngueltig).felder).toEqual({
        'akteur.pfg': ['passt nicht zum Pfad'],
      });
    }
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('prüft Eingaben lokal und sendet bei Fehlern nichts', async () => {
    const fetchImpl = vi.fn();
    const client = new FibuClient(
      clientOptionen('http://127.0.0.1:9', neueSchluessel(), { fetchImpl }),
    );
    const system = new FibuClient(
      clientOptionen('http://127.0.0.1:9', neueSchluessel(), {
        fetchImpl,
        akteurArten: NUR_SYSTEMAKTEUR,
      }),
    );
    const stapel = { mandantId: MANDANT, stapelId: STAPEL };
    const jetztS = Math.floor(Date.now() / 1000);
    const faelle: Array<[string, () => Promise<unknown>, Record<string, string[]> | null]> = [
      [
        'Kopie eines Eintrags',
        () => client.rufe({ ...ENDPUNKTE.ich }, { params: {}, akteur: KANZLEI }),
        { endpunkt: ['nicht im Register des Vertrags'] },
      ],
      [
        'health',
        () => client.rufe(ENDPUNKTE.health, { params: {}, akteur: KANZLEI }),
        { endpunkt: ['ohne Akteur nur über health()'] },
      ],
      [
        'Datei über rufe',
        () =>
          client.rufe(ENDPUNKTE.portalLogoLesen, {
            params: { mandantId: MANDANT },
            akteur: KONTAKT,
          }),
        { endpunkt: ['liefert eine Datei: holeDatei()'] },
      ],
      [
        'JSON über holeDatei',
        () => client.holeDatei(ENDPUNKTE.ich, { params: {}, akteur: KANZLEI }),
        { endpunkt: ['liefert JSON: rufe()'] },
      ],
      [
        'Mandantenkontakt auf Kanzlei-Endpunkt',
        () => client.rufe(ENDPUNKTE.stapelLesen, { params: stapel, akteur: KONTAKT }),
        { 'akteur.knd': ['Akteursart auf diesem Endpunkt nicht zugelassen'] },
      ],
      [
        'Pfadparameter',
        () =>
          client.rufe(ENDPUNKTE.stapelLesen, {
            params: { ...stapel, stapelId: 'x' },
            akteur: KANZLEI,
          }),
        { params: ['passen nicht zum Endpunkt'] },
      ],
      [
        'Query ohne Schema',
        () =>
          client.rufe(ENDPUNKTE.ich, { params: {}, query: { a: '1' } as never, akteur: KANZLEI }),
        { query: ['Endpunkt hat keine Query'] },
      ],
      [
        'Query-Schema',
        () =>
          client.rufe(ENDPUNKTE.stapelListeLesen, {
            params: { mandantId: MANDANT },
            query: { status: 'GIBTSNICHT' as never },
            akteur: KANZLEI,
          }),
        null,
      ],
      [
        'Body an GET',
        () => client.rufe(ENDPUNKTE.ich, { params: {}, body: {} as never, akteur: KANZLEI }),
        { body: ['Endpunkt hat keinen JSON-Body'] },
      ],
      ['Body-Schema', () => festschreiben(client, { expectedVersion: -1 }), null],
      [
        'Body mit __proto__ als eigenem Schlüssel',
        () => festschreiben(client, JSON.parse('{"__proto__":{"x":1}}')),
        { body: ['kein strenges JSON (doppelter Schlüssel oder __proto__)'] },
      ],
      [
        'Body zu groß',
        () => festschreiben(client, { x: 'x'.repeat(MAX_BODY_BYTES) }),
        { body: [`größer als ${MAX_BODY_BYTES} Bytes`] },
      ],
      ['Body nicht serialisierbar', () => festschreiben(client, () => 1), null],
      [
        'Body fehlt',
        () =>
          client.rufe(ENDPUNKTE.stapelFestschreiben, {
            params: stapel,
            body: undefined as never,
            akteur: KANZLEI,
          }),
        { body: ['fehlt'] },
      ],
      [
        'Datei fehlt',
        () =>
          system.rufe(ENDPUNKTE.belegEinreichen, {
            params: {},
            query: BELEG_QUERY,
            akteur: SYSTEM,
          }),
        { datei: ['fehlt (Bytes erwartet)'] },
      ],
      [
        'Datei zu groß',
        () =>
          system.rufe(ENDPUNKTE.belegEinreichen, {
            params: {},
            query: BELEG_QUERY,
            datei: new Uint8Array(MAX_BELEG_BYTES + 1),
            akteur: SYSTEM,
          }),
        { datei: [`größer als ${MAX_BELEG_BYTES} Bytes`] },
      ],
      [
        'JSON-Body an Datei-Endpunkt',
        () =>
          system.rufe(ENDPUNKTE.belegEinreichen, {
            params: {},
            query: BELEG_QUERY,
            body: {} as never,
            datei: new Uint8Array(1),
            akteur: SYSTEM,
          }),
        { body: ['Endpunkt hat keinen JSON-Body'] },
      ],
      [
        'Datei an JSON-Endpunkt',
        () =>
          client.rufe(ENDPUNKTE.stapelFestschreiben, {
            params: stapel,
            body: { expectedVersion: 3 },
            datei: new Uint8Array(1),
            akteur: KANZLEI,
          }),
        { datei: ['Endpunkt nimmt keine Datei'] },
      ],
      [
        'Name zu lang',
        () => ich(client, { ...KANZLEI_OHNE_CLI, nam: 'x'.repeat(201) }),
        { akteur: ['nam'] },
      ],
      [
        'erneute Anmeldung älter als fünf Minuten (FIBU-POST-STEPUP-001)',
        () =>
          client.rufe(ENDPUNKTE.stapelFestschreiben, {
            params: stapel,
            body: {},
            akteur: {
              ...KANZLEI,
              stp: { akt: 'FIBU_BATCH_POST', gid: FREIGABE, zt: jetztS - 301 },
            },
          }),
        { akteur: ['stp'] },
      ],
      [
        'Zeitlimit',
        () => client.rufe(ENDPUNKTE.ich, { params: {}, akteur: KANZLEI, zeitlimitMs: 0 }),
        { zeitlimitMs: ['ungültig'] },
      ],
      [
        'Antwortgrenze',
        () => client.rufe(ENDPUNKTE.ich, { params: {}, akteur: KANZLEI, maxAntwortBytes: 2 ** 40 }),
        { maxAntwortBytes: ['ungültig'] },
      ],
    ];
    for (const [name, aufruf, felder] of faelle) {
      const fehler = await fehlerVon(aufruf());
      expect(fehler, name).toBeInstanceOf(FibuUngueltig);
      expect((fehler as FibuUngueltig).lokal, name).toBe(true);
      expect(fehler.message, name).toBe('fibu: Anfrage ungültig (nicht gesendet)');
      if (felder) expect((fehler as FibuUngueltig).felder, name).toEqual(felder);
    }
    // Akteursfehler nennen nur Feldpfade, nie Werte (Name, IDs).
    const akteurFehler = await fehlerVon(
      ich(client, { ...KANZLEI_OHNE_CLI, nam: 'x'.repeat(201) }),
    );
    expect(inspect(akteurFehler)).not.toContain('x'.repeat(201));
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('nimmt eine frische erneute Anmeldung in die Bestätigung auf', async () => {
    const s = neueSchluessel();
    const srv = await mitServer((_a, res) => json(res, 200, ok(FESTGESCHRIEBEN)));
    const client = new FibuClient(clientOptionen(srv.url, s));
    const stp = {
      akt: 'FIBU_BATCH_POST' as const,
      gid: FREIGABE,
      zt: Math.floor(Date.now() / 1000),
    };
    await client.rufe(ENDPUNKTE.stapelFestschreiben, {
      params: { mandantId: MANDANT, stapelId: STAPEL },
      body: {},
      akteur: { ...KANZLEI, stp },
    });
    expect(payload(srv.empfangen[0]!).stp).toEqual(stp);
    expect(pruefeEmpfangen(srv.empfangen[0]!, s)).toMatchObject({ ok: true });
  });
});

describe('Antwortgrenzen', () => {
  it('folgt keiner Umleitung (redirect: error)', async () => {
    const srv = await mitServer((a, res) => {
      if (a.target === '/v1/anders') return json(res, 200, ok());
      res.writeHead(302, { location: '/v1/anders' });
      res.end();
    });
    const client = new FibuClient(clientOptionen(srv.url, neueSchluessel()));
    expect(await fehlerVon(ich(client))).toMatchObject({
      name: 'FibuProtokollFehler',
      grund: 'REDIRECT',
    });
    expect(srv.empfangen.map((a) => a.target)).toEqual(['/v1/ich']);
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
      res.write('{"ok":true,"daten":{"x":"');
      while (geschrieben < GESAMT && !res.destroyed) {
        geschrieben += stueck.length;
        if (!res.write(stueck)) await new Promise((r) => res.once('drain', r).once('close', r));
      }
      res.end('"}}');
    });
    const client = new FibuClient(clientOptionen(srv.url, neueSchluessel()));
    const fehler = await fehlerVon(
      client.rufe(ENDPUNKTE.ich, { params: {}, akteur: KANZLEI, maxAntwortBytes: 256 * 1024 }),
    );
    expect(fehler).toMatchObject({ name: 'FibuProtokollFehler', grund: 'ANTWORT_ZU_GROSS' });
    await zu;
    expect(geschrieben).toBeLessThan(GESAMT);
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
    const client = new FibuClient(clientOptionen(srv.url, neueSchluessel()));
    expect(await fehlerVon(ich(client))).toMatchObject({ grund: 'ANTWORT_ZU_GROSS' });
  });

  it('liest größere Antworten nur, wo das Register sie erlaubt', async () => {
    expect(ENDPUNKTE.stapelLesen.antwortMaxBytes).toBeGreaterThan(9 * 1024 * 1024);
    const srv = await mitServer((_a, res) => {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(`{"ok":true,"daten":${' '.repeat(9 * 1024 * 1024)}{}}`);
    });
    const client = new FibuClient(clientOptionen(srv.url, neueSchluessel()));
    expect(await fehlerVon(ich(client))).toMatchObject({ grund: 'ANTWORT_ZU_GROSS' });
    // Ganz gelesen; erst danach scheitert der leere Inhalt am Schema.
    expect(
      await fehlerVon(
        client.rufe(ENDPUNKTE.stapelLesen, {
          params: { mandantId: MANDANT, stapelId: STAPEL },
          akteur: KANZLEI,
        }),
      ),
    ).toMatchObject({ name: 'FibuProtokollFehler', grund: 'SCHEMA' });
  });

  it('akzeptiert nur application/json und nur den Erfolgsstatus des Eintrags', async () => {
    const srv = await mitServer((_a, res) => {
      res.writeHead(200, { 'content-type': 'text/html' });
      res.end(JSON.stringify(ok()));
    });
    const client = new FibuClient(
      clientOptionen(srv.url, neueSchluessel(), { schutzschalter: ohnePause() }),
    );
    expect(await fehlerVon(ich(client))).toMatchObject({ grund: 'CONTENT_TYPE' });
    // stapelFestschreiben antwortet laut Register mit 200, `ich` ebenso: 201 ist ein Vertragsbruch.
    srv.setze((_a, res) => json(res, 201, ok()));
    expect(await fehlerVon(ich(client))).toMatchObject({
      name: 'FibuProtokollFehler',
      grund: 'STATUS',
      status: 201,
    });
  });

  it('prüft Umschlag und Daten streng (unbekannte Felder, doppelte Schlüssel, __proto__)', async () => {
    const antworten: Array<[string, string]> = [
      ['SCHEMA', JSON.stringify(ok({ ...ICH, extra: 2 }))],
      ['SCHEMA', JSON.stringify(ok({ ...ICH, leitung: 'nein' }))],
      ['UMSCHLAG', JSON.stringify({ ...ok(), zusatz: 1 })],
      ['UMSCHLAG', JSON.stringify({ daten: ICH })],
      ['JSON', '{"ok":true,"daten":{"art":"KANZLEI","art":"MANDANT"}}'],
      ['JSON', '{"ok":true,"daten":{"__proto__":{}}}'],
      ['JSON', '{"ok":true'],
    ];
    const srv = await mitServer(() => undefined);
    const client = new FibuClient(
      clientOptionen(srv.url, neueSchluessel(), { schutzschalter: ohnePause() }),
    );
    for (const [grund, text] of antworten) {
      srv.setze((_a, res) => {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(text);
      });
      expect(await fehlerVon(ich(client)), text).toMatchObject({
        name: 'FibuProtokollFehler',
        grund,
      });
    }
    srv.setze((_a, res) => json(res, 200, ok({ ...ICH, extra: 2 })));
    expect(((await fehlerVon(ich(client))) as FibuProtokollFehler).pfade).toEqual(['daten']);
  });
});

describe('Datei-Antworten (x-fibu-datei)', () => {
  const PDF = Buffer.from('%PDF-1.7 Rechnung der Beispiel GmbH');
  const abholen = (client: FibuClient, maxAntwortBytes?: number) =>
    client.holeDatei(ENDPUNKTE.abholungDateiLesen, {
      params: { abholungId: ABHOLUNG },
      akteur: SYSTEM,
      ...(maxAntwortBytes === undefined ? {} : { maxAntwortBytes }),
    });
  const systemClient = (url: string, s = neueSchluessel()) =>
    new FibuClient(
      clientOptionen(url, s, { akteurArten: NUR_SYSTEMAKTEUR, schutzschalter: ohnePause() }),
    );

  it('liefert Metadaten und Bytes, deren Länge und SHA-256 passen', async () => {
    const s = neueSchluessel();
    const srv = await mitServer((_a, res) => datei(res, PDF));
    const ergebnis = await abholen(systemClient(srv.url, s));
    expect(ergebnis.status).toBe(200);
    expect(ergebnis.requestId).toBe(REQUEST_ID);
    expect(ergebnis.daten.kopf).toMatchObject({
      dateiname: 'Rechnung Muster KG.pdf',
      mime: 'application/pdf',
      bytes: PDF.byteLength,
    });
    expect(Buffer.from(ergebnis.daten.bytes).equals(PDF)).toBe(true);
    const [anfrage] = srv.empfangen;
    expect(anfrage!.target).toBe(`/v1/system/abholung/${ABHOLUNG}/datei`);
    expect(pruefeEmpfangen(anfrage!, s)).toMatchObject({ ok: true });
  });

  it('weist fehlende, nicht kanonische oder unvollständige Metadaten ab', async () => {
    const kopf = (wert: string) => ({ 'x-fibu-datei': wert });
    const roh = (objekt: unknown) => Buffer.from(JSON.stringify(objekt)).toString('base64url');
    const gueltig = {
      dateiname: 'a.pdf',
      mime: 'application/pdf',
      bytes: PDF.byteLength,
      sha256: 'b'.repeat(64),
      klasse: 'RECHNUNG_AUSGANG',
    };
    const faelle: Array<[string, Record<string, string>]> = [
      ['fehlt', {}],
      ['kein base64url', kopf('{"dateiname":"a.pdf"}')],
      ['mit Padding', kopf(`${roh(gueltig)}=`)],
      ['kein Objekt', kopf(roh([1]))],
      ['doppelter Schlüssel', kopf(Buffer.from('{"bytes":1,"bytes":2}').toString('base64url'))],
      ['Zusatzfeld', kopf(roh({ ...gueltig, pfad: '/srv' }))],
      ['zu lang', kopf('A'.repeat(4100))],
    ];
    const srv = await mitServer(() => undefined);
    const client = systemClient(srv.url);
    for (const [name, header] of faelle) {
      srv.setze((_a, res) => {
        res.writeHead(200, { 'content-type': 'application/pdf', ...header });
        res.end(PDF);
      });
      const fehler = await fehlerVon(abholen(client));
      expect(fehler, name).toMatchObject({ name: 'FibuProtokollFehler', grund: 'DATEI_KOPF' });
      expect(fehler.message, name).not.toContain('srv');
    }
  });

  it('weist Bytes ab, deren Länge oder SHA-256 nicht zu den Metadaten passt', async () => {
    const srv = await mitServer(() => undefined);
    const client = systemClient(srv.url);
    for (const kopf of [{ bytes: PDF.byteLength + 1 }, { sha256: 'c'.repeat(64) }]) {
      srv.setze((_a, res) => datei(res, PDF, kopf));
      expect(await fehlerVon(abholen(client)), JSON.stringify(kopf)).toMatchObject({
        name: 'FibuProtokollFehler',
        grund: 'DATEI_INHALT',
      });
    }
  });

  it('weist eine angekündigte Datei über dem Limit ab, bevor der Körper gelesen wird', async () => {
    const srv = await mitServer((_a, res) => datei(res, PDF));
    expect(await fehlerVon(abholen(systemClient(srv.url), 8))).toMatchObject({
      grund: 'ANTWORT_ZU_GROSS',
    });
  });

  it('bildet Fehlerantworten wie bei JSON ab (403 mit Grund des Eintrags, FIBU-PORTAL-001)', async () => {
    const srv = await mitServer((_a, res) =>
      json(res, 403, {
        ok: false,
        fehler: { code: 'NICHT_BERECHTIGT', grund: 'PORTAL_GESPERRT', meldung: 'gesperrt' },
      }),
    );
    const client = new FibuClient(clientOptionen(srv.url, neueSchluessel()));
    const fehler = await fehlerVon(
      client.holeDatei(ENDPUNKTE.portalLogoLesen, {
        params: { mandantId: MANDANT },
        akteur: KONTAKT,
      }),
    );
    expect(fehler).toBeInstanceOf(FibuNichtBerechtigt);
    expect((fehler as FibuNichtBerechtigt).grund).toBe('PORTAL_GESPERRT');
    srv.setze((_a, res) => json(res, 404, { ok: false, fehler: { code: 'NICHT_GEFUNDEN' } }));
    expect(
      await fehlerVon(
        client.holeDatei(ENDPUNKTE.portalLogoLesen, {
          params: { mandantId: MANDANT },
          akteur: KONTAKT,
        }),
      ),
    ).toBeInstanceOf(FibuNichtGefunden);
  });
});

describe('Fehlerabbildung', () => {
  const GEHEIM = 'Sachverhalt-Mandant-Geheim';

  it('trennt den nicht zugelassenen Zugang vom fehlenden Recht der Person (FIBU-DIENST-001)', async () => {
    const srv = await mitServer(() => undefined);
    const client = new FibuClient(
      clientOptionen(srv.url, neueSchluessel(), { schutzschalter: ohnePause() }),
    );
    const antwortAuf = (fehler: Record<string, unknown>) => {
      srv.setze((_a, res) => json(res, 403, { ok: false, fehler }));
      return fehlerVon(festschreiben(client));
    };
    const zugang = await antwortAuf({ code: 'ZUGANG_NICHT_ZUGELASSEN' });
    expect(zugang).toBeInstanceOf(FibuNichtZugelassen);
    expect(zugang).not.toBeInstanceOf(FibuNichtBerechtigt);
    expect(zugang.message).toBe(
      'fibu: Zugang nicht zugelassen, Dienst-Token und Akteursschlüssel dieses Prozesses prüfen (HTTP 403, ZUGANG_NICHT_ZUGELASSEN)',
    );
    // Der Dienst nennt den Anlass nie: Ein Grund an diesem Code verletzt den Vertrag.
    const mitGrund = await antwortAuf({ code: 'ZUGANG_NICHT_ZUGELASSEN', grund: 'VIER_AUGEN' });
    expect(mitGrund).toBeInstanceOf(FibuProtokollFehler);
  });

  it('bildet jeden Fehlercode typisiert ab, ohne Rohkörper in message', async () => {
    const srv = await mitServer(() => undefined);
    const client = new FibuClient(
      clientOptionen(srv.url, neueSchluessel(), { schutzschalter: ohnePause() }),
    );
    const faelle: Array<[number, Record<string, unknown>, new (...a: never[]) => FibuFehler]> = [
      [
        400,
        { code: 'UNGUELTIG', felder: { 'body.expectedVersion': ['AUSSERHALB_GRENZEN'] } },
        FibuUngueltig,
      ],
      [401, { code: 'NICHT_AUTHENTIFIZIERT' }, FibuNichtAuthentifiziert],
      [
        403,
        { code: 'NICHT_BERECHTIGT', meldung: GEHEIM, grund: 'VIER_AUGEN' },
        FibuNichtBerechtigt,
      ],
      [403, { code: 'ZUGANG_NICHT_ZUGELASSEN', meldung: GEHEIM }, FibuNichtZugelassen],
      [404, { code: 'NICHT_GEFUNDEN' }, FibuNichtGefunden],
      [
        409,
        { code: 'KONFLIKT', meldung: GEHEIM, konflikt: 'ZWISCHENZEITLICH_GEAENDERT' },
        FibuKonflikt,
      ],
      [500, { code: 'INTERN' }, FibuNichtVerfuegbar],
      [405, { code: 'METHODE_NICHT_ERLAUBT' }, FibuProtokollFehler],
      [413, { code: 'ZU_GROSS' }, FibuProtokollFehler],
    ];
    for (const [status, fehler, klasse] of faelle) {
      srv.setze((_a, res) => json(res, status, { ok: false, fehler }));
      const f = await fehlerVon(festschreiben(client));
      expect(f, String(status)).toBeInstanceOf(klasse);
      expect(f.status).toBe(status);
      expect(f.code).toBe(fehler.code);
      expect(f.requestId).toBe(REQUEST_ID);
      expect(f.message).not.toContain(GEHEIM);
      expect(f.message).not.toContain('AUSSERHALB_GRENZEN');
    }
  });

  it('403 trägt den Verweigerungsgrund des Eintrags (FIBU-POST-FOUREYES-001, FIBU-POST-STEPUP-001)', async () => {
    const srv = await mitServer(() => undefined);
    const client = new FibuClient(
      clientOptionen(srv.url, neueSchluessel(), { schutzschalter: ohnePause() }),
    );
    for (const grund of ['VIER_AUGEN', 'ERNEUTE_ANMELDUNG', 'RECHT_FEHLT'] as const) {
      srv.setze((_a, res) =>
        json(res, 403, { ok: false, fehler: { code: 'NICHT_BERECHTIGT', meldung: GEHEIM, grund } }),
      );
      const f = (await fehlerVon(festschreiben(client))) as FibuNichtBerechtigt;
      expect(f).toBeInstanceOf(FibuNichtBerechtigt);
      expect(f.grund).toBe(grund);
      expect(f.meldung).toBe(GEHEIM);
      expect(f.message).not.toContain(grund);
    }
    // Ohne Grund, mit unbekanntem oder mit einem Grund, den der Eintrag nicht nennt:
    // Vertragsbruch, kein 403.
    for (const fehler of [
      { code: 'NICHT_BERECHTIGT', meldung: GEHEIM },
      { code: 'NICHT_BERECHTIGT', grund: 'IRGENDWAS' },
      { code: 'NICHT_BERECHTIGT', grund: 'PORTAL_GESPERRT' },
    ]) {
      srv.setze((_a, res) => json(res, 403, { ok: false, fehler }));
      const f = await fehlerVon(festschreiben(client));
      expect(f, JSON.stringify(fehler)).toBeInstanceOf(FibuProtokollFehler);
      expect(f.message).not.toContain(GEHEIM);
    }
  });

  it('409 trägt genau einen Konfliktgrund des Eintrags', async () => {
    const srv = await mitServer(() => undefined);
    const client = new FibuClient(
      clientOptionen(srv.url, neueSchluessel(), { schutzschalter: ohnePause() }),
    );
    srv.setze((_a, res) =>
      json(res, 409, { ok: false, fehler: { code: 'KONFLIKT', konflikt: 'ZEITRAUM_GESPERRT' } }),
    );
    const konflikt = (await fehlerVon(festschreiben(client))) as FibuKonflikt;
    expect(konflikt).toBeInstanceOf(FibuKonflikt);
    expect(konflikt.konflikt).toBe('ZEITRAUM_GESPERRT');
    expect(konflikt.felder).toEqual({});
    // Angaben zum Konflikt kommen mit: Schlüssel für `berichtigungBestaetigen`.
    srv.setze((_a, res) =>
      json(res, 409, {
        ok: false,
        fehler: {
          code: 'KONFLIKT',
          konflikt: 'BERICHTIGUNG_NOETIG',
          felder: { conflictKeys: ['VAT_ANNUAL:2025'] },
        },
      }),
    );
    expect(await fehlerVon(festschreiben(client))).toMatchObject({
      konflikt: 'BERICHTIGUNG_NOETIG',
      felder: { conflictKeys: ['VAT_ANNUAL:2025'] },
    });
    for (const fehler of [
      { code: 'KONFLIKT' },
      { code: 'KONFLIKT', konflikt: 'SHOP_GESPERRT' },
      { code: 'KONFLIKT', grund: 'VIER_AUGEN', konflikt: 'ZEITRAUM_GESPERRT' },
    ]) {
      srv.setze((_a, res) => json(res, 409, { ok: false, fehler }));
      expect(await fehlerVon(festschreiben(client)), JSON.stringify(fehler)).toBeInstanceOf(
        FibuProtokollFehler,
      );
    }
    // An einem Endpunkt ohne Konfliktgründe ist jedes 409 ein Protokollfehler.
    srv.setze((_a, res) =>
      json(res, 409, {
        ok: false,
        fehler: { code: 'KONFLIKT', konflikt: 'ZWISCHENZEITLICH_GEAENDERT' },
      }),
    );
    expect(await fehlerVon(ich(client))).toMatchObject({
      name: 'FibuProtokollFehler',
      grund: 'SCHEMA',
    });
  });

  it('meldet Umschläge, deren Code nicht zum Status passt, oder Fremdkörper als Protokollfehler', async () => {
    const srv = await mitServer(() => undefined);
    const client = new FibuClient(
      clientOptionen(srv.url, neueSchluessel(), { schutzschalter: ohnePause() }),
    );
    const faelle: Array<[number, unknown, string]> = [
      [
        404,
        { ok: false, fehler: { code: 'UNGUELTIG', felder: { _: ['ANFRAGE_FORMAT'] } } },
        'STATUS',
      ],
      // E3: UNGUELTIG nur mit Prüfcodes aus UNGUELTIG_GRUENDE in felder.
      [400, { ok: false, fehler: { code: 'UNGUELTIG' } }, 'UMSCHLAG'],
      [400, { ok: false, fehler: { code: 'UNGUELTIG', felder: { name: [GEHEIM] } } }, 'UMSCHLAG'],
      [418, { ok: false, fehler: { code: 'NICHT_GEFUNDEN' } }, 'STATUS'],
      [400, { ok: false, fehler: { code: 'UNGUELTIG', detail: GEHEIM } }, 'UMSCHLAG'],
      [500, { error: GEHEIM }, 'UMSCHLAG'],
      [200, { ok: false, fehler: { code: 'NICHT_GEFUNDEN' } }, 'UMSCHLAG'],
      [404, { ok: true, daten: ICH }, 'UMSCHLAG'],
    ];
    for (const [status, body, grund] of faelle) {
      srv.setze((_a, res) => json(res, status, body));
      const f = await fehlerVon(ich(client));
      expect(f, `${status}`).toMatchObject({ name: 'FibuProtokollFehler', grund });
      expect(f.message).not.toContain(GEHEIM);
      expect(inspect(f)).not.toContain(GEHEIM);
    }
    srv.setze((_a, res) => {
      res.writeHead(204);
      res.end();
    });
    expect(await fehlerVon(ich(client))).toMatchObject({ grund: 'STATUS', status: 204 });
  });

  it('verrät weder Token noch Schlüssel in Client, Fehlern oder Logs', async () => {
    const s = neueSchluessel();
    const client = new FibuClient(
      clientOptionen(await geschlossenerPort(), s, {
        wiederholung: { retries: 0, baseDelayMs: 0 },
      }),
    );
    const f = await fehlerVon(ich(client));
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
      name: 'FibuNichtVerfuegbar',
      grund: 'TRANSPORT',
      systemCode: 'ECONNREFUSED',
    });
  });
});

describe('Wiederholung, Zeitlimit, Schutzschalter', () => {
  it('wiederholt GET bei 503 mit neuer Bestätigung je Versuch', async () => {
    const s = neueSchluessel();
    let n = 0;
    const srv = await mitServer((_a, res) =>
      ++n < 3 ? json(res, 503, { ok: false, fehler: { code: 'ZEITLIMIT' } }) : json(res, 200, ok()),
    );
    const client = new FibuClient(clientOptionen(srv.url, s));
    expect((await ich(client)).daten).toEqual(ICH);
    expect(srv.empfangen).toHaveLength(3);
    expect(new Set(srv.empfangen.map((a) => payload(a).jti)).size).toBe(3);
    for (const anfrage of srv.empfangen) {
      expect(pruefeEmpfangen(anfrage, s)).toMatchObject({ ok: true });
    }
  });

  it('wiederholt GET bei Transportfehlern, aber nie POST, 4xx, 500 oder Zeitlimit', async () => {
    const fetchImpl = vi.fn((url: string, init: RequestInit) => fetch(url, init));
    const tot = new FibuClient(
      clientOptionen(await geschlossenerPort(), neueSchluessel(), { fetchImpl }),
    );
    await fehlerVon(ich(tot));
    expect(fetchImpl).toHaveBeenCalledTimes(3);
    fetchImpl.mockClear();
    await fehlerVon(festschreiben(tot));
    expect(fetchImpl).toHaveBeenCalledTimes(1);

    const srv = await mitServer(() => undefined);
    // Volles Zeitlimit: Mit weniger als 500 ms Rest wiederholte der Client ohnehin nichts.
    const client = new FibuClient(
      clientOptionen(srv.url, neueSchluessel(), { schutzschalter: ohnePause() }),
    );
    const faelle: Array<[string, (res: ServerResponse) => void, 'GET' | 'POST']> = [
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
      await fehlerVon(methode === 'GET' ? ich(client) : festschreiben(client));
      expect(srv.empfangen, name).toHaveLength(1);
    }

    // Gezählt am Aufruf: Ob die Anfrage vor dem Abbruch ankommt, hängt am Tempo.
    fetchImpl.mockClear();
    srv.setze(() => undefined);
    const knapp = new FibuClient(
      clientOptionen(srv.url, neueSchluessel(), { fetchImpl, zeitlimitMs: 200 }),
    );
    expect(await fehlerVon(ich(knapp))).toMatchObject({ grund: 'ZEITLIMIT' });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('FP-A4-02: alle Versuche teilen sich das Zeitlimit', async () => {
    // Die Uhr des Clients geht nur mit dem ersten 503 weiter: Der Rest für den zweiten Versuch
    // hängt so nicht am Tempo des Rechners.
    let uhr = Math.round(performance.now());
    vi.spyOn(performance, 'now').mockImplementation(() => uhr);
    const zeitgeber = vi.spyOn(globalThis, 'setTimeout');
    const lies = async (ersteAntwortNachMs: number) => {
      let anfragen = 0;
      const srv = await mitServer((_a, res) => {
        anfragen += 1;
        if (anfragen > 1) return; // Der zweite Versuch bleibt ohne Antwort.
        uhr += ersteAntwortNachMs;
        json(res, 503, {});
      });
      // Der Client stellt sein Zeitlimit unmittelbar vor jedem Versuch.
      const fristen: unknown[] = [];
      const fetchImpl = (url: string, init: RequestInit) => {
        fristen.push(zeitgeber.mock.lastCall?.[1]);
        return fetch(url, init);
      };
      const client = new FibuClient(
        clientOptionen(srv.url, neueSchluessel(), { fetchImpl, schutzschalter: ohnePause() }),
      );
      const fehler = await fehlerVon(
        client.rufe(ENDPUNKTE.ich, { params: {}, akteur: KANZLEI, zeitlimitMs: 6_000 }),
      );
      return { fehler, fristen };
    };
    // Der zweite Versuch bekommt nur noch, was der erste übrig ließ: 1 s statt wieder 6 s.
    const zweimal = await lies(5_000);
    expect(zweimal.fehler).toMatchObject({ name: 'FibuNichtVerfuegbar', grund: 'ZEITLIMIT' });
    expect(zweimal.fristen).toEqual([6_000, 1_000]);
    // Kurz vor dem Ende lohnt keine Wiederholung: Die Antwort des Dienstes gilt.
    const einmal = await lies(5_700);
    expect(einmal.fehler).toMatchObject({ grund: 'STATUS', status: 503 });
    expect(einmal.fristen).toEqual([6_000]);
  });

  it('FP-A5-01: 503 ZEITLIMIT des Dienstes trägt seinen Code, jedes andere 503 nicht', async () => {
    const srv = await mitServer(() => undefined);
    const client = new FibuClient(
      clientOptionen(srv.url, neueSchluessel(), { schutzschalter: ohnePause() }),
    );
    const zeitlimit = { ok: false, fehler: { code: 'ZEITLIMIT', meldung: 'Text des Dienstes' } };
    const faelle: Array<[string, (res: ServerResponse) => void, string | null]> = [
      ['Umschlag des Vertrags', (res) => json(res, 503, zeitlimit), 'ZEITLIMIT'],
      ['anderer Code', (res) => json(res, 503, { ok: false, fehler: { code: 'INTERN' } }), null],
      ['kein Umschlag', (res) => json(res, 503, { fehler: 'ZEITLIMIT' }), null],
      [
        'Seite eines Proxys',
        (res) => {
          res.writeHead(503, { 'content-type': 'text/html' });
          res.end('<h1>503</h1>');
        },
        null,
      ],
      [
        'zu großer Körper',
        (res) => json(res, 503, { ...zeitlimit, mehr: 'x'.repeat(200_000) }),
        null,
      ],
      ['502 mit dem Umschlag', (res) => json(res, 502, zeitlimit), null],
    ];
    for (const [name, antwort, code] of faelle) {
      srv.empfangen.length = 0;
      srv.setze((_a, res) => antwort(res));
      const f = await fehlerVon(festschreiben(client));
      expect(f, name).toMatchObject({ name: 'FibuNichtVerfuegbar', grund: 'STATUS', code });
      expect(srv.empfangen, name).toHaveLength(1);
      expect((f as Error).message).not.toContain('Text des Dienstes');
    }
  });

  it('bricht nach dem Zeitlimit je Aufruf ab', async () => {
    const srv = await mitServer(() => undefined);
    // Gälte die Vorgabe des Clients, liefe der Test in sein eigenes Limit.
    const client = new FibuClient(
      clientOptionen(srv.url, neueSchluessel(), { zeitlimitMs: 120_000 }),
    );
    const f = await fehlerVon(
      client.rufe(ENDPUNKTE.ich, { params: {}, akteur: KANZLEI, zeitlimitMs: 100 }),
    );
    expect(f).toMatchObject({ name: 'FibuNichtVerfuegbar', grund: 'ZEITLIMIT' });
  });

  it('FP-A4-02: Zeitlimit des Endpunkts vor der Vorgabe des Clients, der Aufruf vor beiden', async () => {
    // Stapelvorgänge laufen im Dienst länger als die Vorgabe des Clients: Bricht
    // der Client vorher ab, bleibt der Ausgang der Schreibanfrage unklar.
    expect(ENDPUNKTE.stapelFestschreiben.zeitlimitMs).toBe(60_000);
    expect(ENDPUNKTE.buchungskatalogLesen.zeitlimitMs).toBeNull();
    const srv = await mitServer(async (_a, res) => {
      await new Promise((fertig) => setTimeout(fertig, 400));
      json(res, 200, ok(FESTGESCHRIEBEN));
    });
    const client = new FibuClient(
      clientOptionen(srv.url, neueSchluessel(), { zeitlimitMs: 100, schutzschalter: ohnePause() }),
    );
    expect((await festschreiben(client)).daten).toEqual(FESTGESCHRIEBEN);

    const abgelaufen = { name: 'FibuNichtVerfuegbar', grund: 'ZEITLIMIT' };
    const params = { mandantId: MANDANT, stapelId: STAPEL };
    // Ohne eigenen Wert im Register gilt die Vorgabe des Clients.
    expect(
      await fehlerVon(
        client.rufe(ENDPUNKTE.buchungskatalogLesen, {
          params: { mandantId: MANDANT },
          query: { jahr: '2026' },
          akteur: KANZLEI,
        }),
      ),
    ).toMatchObject(abgelaufen);
    expect(
      await fehlerVon(
        client.rufe(ENDPUNKTE.stapelFestschreiben, {
          params,
          body: { expectedVersion: 3 },
          akteur: KANZLEI,
          zeitlimitMs: 100,
        }),
      ),
    ).toMatchObject(abgelaufen);
  });

  it('401 mit Connection: close vor dem Body: typisiert, kein Retry', async () => {
    const s = neueSchluessel();
    const srv = await mitServer(
      (a, res) => {
        if (a.headers.authorization !== `Bearer ${s.token}`) {
          res.writeHead(401, { 'content-type': 'application/json', connection: 'close' });
          res.end(JSON.stringify({ ok: false, fehler: { code: 'NICHT_AUTHENTIFIZIERT' } }));
          return;
        }
        json(res, 200, ok(FESTGESCHRIEBEN));
      },
      { ohneBody: true },
    );
    const falsch = new FibuClient(clientOptionen(srv.url, { ...s, token: neueSchluessel().token }));
    const f = await fehlerVon(festschreiben(falsch, { expectedVersion: 3 }));
    // Je nach Zeitpunkt des Schließens: die 401 oder ein Transportfehler – nie ein Erfolg.
    expect(
      f instanceof FibuNichtAuthentifiziert || (f as FibuNichtVerfuegbar).grund === 'TRANSPORT',
    ).toBe(true);
    expect(srv.empfangen).toHaveLength(1);
    expect(await fehlerVon(ich(falsch))).toBeInstanceOf(FibuNichtAuthentifiziert);
    expect(srv.empfangen).toHaveLength(2);
    const richtig = new FibuClient(clientOptionen(srv.url, s));
    await expect(festschreiben(richtig)).resolves.toMatchObject({ status: 200 });
  });

  // FP-A5-06: Fünf Serverfehler eines einzigen Portalbenutzers sperrten fibu für
  // alle Kanzleien, weil der Schalter jeden 5xx des Prozesses zusammenzählte.
  const mandantNr = (nr: number) => `a1000000-0000-4000-8000-${String(nr).padStart(12, '0')}`;
  const stapelVon = (client: FibuClient, mandantId: string, zeitlimitMs?: number) =>
    client.rufe(ENDPUNKTE.stapelLoeschen, {
      params: { mandantId, stapelId: STAPEL },
      body: { expectedVersion: 3 },
      akteur: { ...KANZLEI, cli: { id: mandantId } },
      zeitlimitMs,
    });
  const GESPERRT = { name: 'FibuNichtVerfuegbar', grund: 'BREAKER' };
  /** Antwortet je Mandant des Pfads; ohne Eintrag mit Erfolg. */
  const jeMandant =
    (antworten: Record<string, (res: ServerResponse) => void>) =>
    (a: { target: string }, res: ServerResponse) => {
      const mandantId = a.target.split('/')[3] ?? '';
      (antworten[mandantId] ?? ((r: ServerResponse) => json(r, 200, ok({}))))(res);
    };
  const INTERN = (res: ServerResponse) => json(res, 500, { ok: false, fehler: { code: 'INTERN' } });

  it('FP-A5-06: Serverfehler eines Mandanten sperren niemanden, auch ihn selbst nicht', async () => {
    const srv = await mitServer(jeMandant({ [MANDANT]: INTERN }));
    const client = new FibuClient(clientOptionen(srv.url, neueSchluessel()));
    for (let i = 0; i < 7; i++) {
      expect(await fehlerVon(stapelVon(client, MANDANT))).toMatchObject({ grund: 'INTERN' });
    }
    await expect(stapelVon(client, ANDERER_MANDANT)).resolves.toMatchObject({ status: 200 });
    srv.setze(jeMandant({}));
    await expect(stapelVon(client, MANDANT)).resolves.toMatchObject({ status: 200 });
  });

  it.each([
    ['Zeitlimit des Clients', () => undefined, { grund: 'ZEITLIMIT' }, 100],
    [
      '503 des Dienstes',
      (res: ServerResponse) => json(res, 503, { ok: false, fehler: { code: 'ZEITLIMIT' } }),
      { grund: 'STATUS', status: 503 },
      undefined,
    ],
    [
      'abgerissene Verbindung',
      (res: ServerResponse) => res.destroy(),
      { grund: 'TRANSPORT' },
      undefined,
    ],
  ])(
    'FP-A5-06: %s sperrt nur den Mandanten, der darauf wartet',
    async (_name, antwort, art, zeitlimitMs) => {
      const srv = await mitServer(jeMandant({ [MANDANT]: antwort }));
      const fetchImpl = vi.fn((url: string, init: RequestInit) => fetch(url, init));
      const client = new FibuClient(clientOptionen(srv.url, neueSchluessel(), { fetchImpl }));
      for (let i = 0; i < 5; i++) {
        expect(await fehlerVon(stapelVon(client, MANDANT, zeitlimitMs))).toMatchObject(art);
      }
      expect(await fehlerVon(stapelVon(client, MANDANT))).toMatchObject(GESPERRT);
      // Gezählt am Aufruf: Ob die Anfrage vor dem Abbruch ankommt, hängt am Tempo.
      expect(fetchImpl).toHaveBeenCalledTimes(5);
      await expect(stapelVon(client, ANDERER_MANDANT)).resolves.toMatchObject({ status: 200 });
    },
  );

  it.each([
    ['500', INTERN],
    ['503', (res: ServerResponse) => json(res, 503, { ok: false, fehler: { code: 'ZEITLIMIT' } })],
    ['200 außerhalb des Vertrags', (res: ServerResponse) => json(res, 200, { unbekannt: true })],
  ])(
    'FP-A5-06: %s an beliebig viele Mandanten sperrt die übrigen nicht',
    async (_name, antwort) => {
      const srv = await mitServer((_a, res) => antwort(res));
      const client = new FibuClient(clientOptionen(srv.url, neueSchluessel()));
      for (let nr = 1; nr <= 8; nr++) {
        expect(await fehlerVon(stapelVon(client, mandantNr(nr)))).not.toMatchObject(GESPERRT);
      }
      srv.setze(jeMandant({}));
      await expect(stapelVon(client, mandantNr(9))).resolves.toMatchObject({ status: 200 });
    },
  );

  it.each([
    ['ohne Antwort', (res: ServerResponse) => void res.destroy(), { grund: 'TRANSPORT' }],
    [
      'mit 502 eines Proxys',
      (res: ServerResponse) => json(res, 502, {}),
      { grund: 'STATUS', status: 502 },
    ],
  ])(
    'FP-A5-06: ein Ausfall %s bei fünf Mandanten in Folge sperrt alle',
    async (_n, ausfall, art) => {
      const srv = await mitServer((_a, res) => ausfall(res));
      const client = new FibuClient(clientOptionen(srv.url, neueSchluessel()));
      // Ein Mandant zählt nur einmal, so oft er auch scheitert.
      for (let i = 0; i < 5; i++) await fehlerVon(stapelVon(client, mandantNr(1)));
      for (const nr of [2, 3, 4]) {
        expect(await fehlerVon(stapelVon(client, mandantNr(nr)))).toMatchObject(art);
      }
      // Eine Antwort dazwischen zeigt, dass der Dienst läuft: Die Zählung beginnt neu.
      srv.setze((_a, res) => json(res, 404, { ok: false, fehler: { code: 'NICHT_GEFUNDEN' } }));
      expect(await fehlerVon(stapelVon(client, mandantNr(5)))).toBeInstanceOf(FibuNichtGefunden);
      srv.setze((_a, res) => ausfall(res));
      for (const nr of [2, 3, 4, 5, 6]) {
        expect(await fehlerVon(stapelVon(client, mandantNr(nr)))).toMatchObject(art);
      }
      const anzahl = srv.empfangen.length;
      expect(await fehlerVon(stapelVon(client, mandantNr(7)))).toMatchObject(GESPERRT);
      expect(await fehlerVon(ich(client))).toMatchObject(GESPERRT);
      expect(srv.empfangen).toHaveLength(anzahl);
    },
  );

  it('fachliche Antworten sind kein Ausfall', async () => {
    const srv = await mitServer((_a, res) =>
      json(res, 404, { ok: false, fehler: { code: 'NICHT_GEFUNDEN' } }),
    );
    const client = new FibuClient(clientOptionen(srv.url, neueSchluessel()));
    for (let i = 0; i < 7; i++)
      expect(await fehlerVon(ich(client))).toBeInstanceOf(FibuNichtGefunden);
  });
});

describe('health()', () => {
  it('sendet nur das Dienst-Token, keinen Akteur, und prüft das Schema', async () => {
    const s = neueSchluessel();
    // E3 (D-64): Lebenszeichen der Worker im Feld worker.
    const worker = {
      status: 'AKTIV',
      zuletzt: '2026-12-18T22:00:00.000Z',
      letzterDurchlauf: null,
      aktiv: 1,
    };
    const { stand } = vertragsstand;
    const health = { version: '0.1.0', vertragsstand: stand, datenbank: 'ok', worker };
    const srv = await mitServer((_a, res) => json(res, 200, ok(health)));
    const client = new FibuClient(clientOptionen(srv.url, s));
    expect(await client.health()).toMatchObject({ daten: health, vertrag: 'GLEICH' });
    const [anfrage] = srv.empfangen;
    expect(anfrage).toMatchObject({ methode: 'GET', target: '/v1/health' });
    expect(anfrage!.headers.authorization).toBe(`Bearer ${s.token}`);
    expect(anfrage!.headers['x-fibu-akteur']).toBeUndefined();
    srv.setze((_a, res) => json(res, 200, ok({ ...health, host: 'db' })));
    expect(await fehlerVon(client.health())).toMatchObject({ grund: 'SCHEMA' });
    // Verschiedene Stände: gemeldet wird die ältere Seite, auch wenn die Antwort nicht passt.
    const { vertragsstand: _, ...ohneStand } = health;
    srv.setze((_a, res) => json(res, 200, ok(ohneStand)));
    expect(await fehlerVon(client.health())).toMatchObject({ grund: 'DIENST_AELTER' });
    srv.setze((_a, res) => json(res, 200, ok({ ...health, vertragsstand: 'f'.repeat(64) })));
    expect(await client.health()).toMatchObject({ vertrag: 'KONSOLE_AELTER' });
  });

  it('hat ein kurzes Standard-Zeitlimit, das der Aufruf ändern kann', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const ohneAntwort = (_url: string, init: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        init.signal!.addEventListener('abort', () => reject(new Error('abgebrochen')));
      });
    const client = new FibuClient(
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
    const { config: basis, akteurArten } = clientOptionen('http://127.0.0.1:3300', s);
    const { privateKey: rsa } = generateKeyPairSync('rsa', { modulusLength: 1024 });
    const faelle = [
      { ...basis, url: 'http://127.0.0.1:3300/fibu' },
      { ...basis, url: 'ftp://127.0.0.1' },
      { ...basis, url: 'kein-url' },
      { ...basis, serviceToken: '' },
      { ...basis, actorKeyId: 'kid mit leerzeichen' },
      { ...basis, actorPrivateKey: s.oeffentlich },
      { ...basis, actorPrivateKey: rsa },
    ];
    for (const config of faelle) {
      expect(() => new FibuClient({ akteurArten, config }), JSON.stringify(config.url)).toThrow(
        /^FibuClient: /,
      );
      try {
        new FibuClient({ akteurArten, config });
      } catch (error) {
        expect((error as Error).message).not.toContain(s.token);
      }
    }
    expect(() => new FibuClient({ akteurArten, config: basis, lebensdauerS: 61 })).toThrow(
      /Lebensdauer/,
    );
    expect(() => new FibuClient({ akteurArten, config: basis, lebensdauerS: 0 })).toThrow(
      /Lebensdauer/,
    );
    expect(() => new FibuClient({ akteurArten, config: basis, zeitlimitMs: 0 })).toThrow(
      /Zeitlimit/,
    );
    expect(
      () => new FibuClient({ akteurArten, config: { ...basis, url: 'http://127.0.0.1:3300/' } }),
    ).not.toThrow();
  });
});

describe('Akteursarten des Clients', () => {
  it('ein Client für Personen signiert keinen Systemakteur', async () => {
    expect(PERSONEN_AKTEURE).toEqual(['KANZLEI', 'MANDANT', 'PRUEFER']);
    const fetchImpl = vi.fn();
    const client = new FibuClient(
      clientOptionen('http://127.0.0.1:9', neueSchluessel(), { fetchImpl }),
    );
    const fehler = await fehlerVon(
      client.rufe(ENDPUNKTE.abholungLesen, { params: {}, akteur: SYSTEM }),
    );
    expect((fehler as FibuUngueltig).felder).toEqual({
      'akteur.knd': ['Akteursart für diesen Client nicht zugelassen'],
    });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('ein Systemclient signiert nur den Systemakteur, keine Person', async () => {
    const fetchImpl = vi.fn();
    const client = new FibuClient(
      clientOptionen('http://127.0.0.1:9', neueSchluessel(), {
        fetchImpl,
        akteurArten: NUR_SYSTEMAKTEUR,
      }),
    );
    expect(((await fehlerVon(ich(client))) as FibuUngueltig).felder).toEqual({
      'akteur.knd': ['Akteursart für diesen Client nicht zugelassen'],
    });
    // Systemakteur mit Mandantenbezug oder Rechten: das Claims-Schema des Vertrags weist ab.
    for (const akteur of [
      { ...SYSTEM, cli: { id: MANDANT } },
      { ...SYSTEM, rechte: ['buchen' as const], ltg: false },
    ]) {
      expect(
        await fehlerVon(client.rufe(ENDPUNKTE.abholungLesen, { params: {}, akteur })),
      ).toBeInstanceOf(FibuUngueltig);
    }
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('verweigert leere, unbekannte, doppelte und gemischte Akteursarten', () => {
    const config = clientOptionen('http://127.0.0.1:3300', neueSchluessel()).config;
    for (const akteurArten of [
      undefined,
      [],
      ['ADMIN'],
      ['KANZLEI', 'KANZLEI'],
      ['SYSTEM', 'KANZLEI'],
    ]) {
      expect(
        () => new FibuClient({ config, akteurArten: akteurArten as never }),
        JSON.stringify(akteurArten),
      ).toThrow(/^FibuClient: /);
    }
  });
});
