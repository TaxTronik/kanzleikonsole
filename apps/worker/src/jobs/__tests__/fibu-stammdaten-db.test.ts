// =============================================================================
// fibu-Anbindung F5, F3b-Nachzug: Worker fibu-stammdaten gegen echtes
// PostgreSQL (Owner wie im Worker, Tenant-Transaktion, RLS) und einen lokalen
// Fake-fibu-Server mit dem echten FibuClient (Muster: fibu-abholung-db.test.ts).
//
// Belegt: die drei Fälle der Regionsregel (Steuerverbindung, Einstellung der
// GbR, keins von beiden → null) mit primärer Verbindung zuerst und ohne
// archivierte Verbindungen; Body genau Name und Steuerregion (kein
// USt-Status), geprüft mit dem Schema des Vertrags; Bestätigung knd SYSTEM
// ohne cli, geprüft mit dem Code des Dienstes (pruefeAkteur); nur zugelassene
// Mandanten; zweiter Lauf ohne Änderung sendet nichts, ein umbenannter
// Mandant wird erneut gesendet; ein Fehler bei einem Mandanten hält die übrigen
// nicht auf und wird im nächsten Lauf wiederholt; Gate aus → keine Anfrage;
// nie Name oder Mandanten-ID im Log.
//
// F6 Anonymisierung (Vertrag mit `anonymisiert`): ein anonymisierter
// Mandant, den fibu kennt, wird einmal mit `anonymisiert: true`, dem Namen
// der Konsole („Anonymisiert“) und der Region nach derselben Regel gemeldet
// (danach unverändert, keine Anfrage); einen, den fibu nie kannte, beantwortet
// fibu mit 404 – erledigt, nichts angelegt, kein Fehler; kennt fibu ihn als
// anonymisiert, die Konsole aber nicht (Wiederherstellung), zählt 409
// STATUS_UNPASSEND als Fehler ohne Namen und IDs im Log; die Grenze je Lauf
// setzt im nächsten Lauf dahinter fort und beginnt danach vorn.
//
// Fachkatalog: FIBU-DIENST-001, TAX-DEADLINE-WORKDAY-001, DSGVO-MANDATE-ANONYMIZATION-001
// =============================================================================

import { generateKeyPairSync, randomBytes } from 'node:crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';

const enabled = process.env['WORKER_DB_TEST'] === '1' || process.env['DB_TESTS'] === '1';
if (!enabled && process.env['CI'] === 'true') {
  throw new Error(
    'WORKER_DB_TEST=1 oder DB_TESTS=1 fehlt: in CI wird keine DB-Suite übersprungen.',
  );
}

vi.mock('../../logger', () => ({
  log: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

import {
  AKTEUR_HEADER,
  MandantStammdatenBodySchema,
  bodySha256,
  pruefeAkteur,
} from '@taxtronik/fibu-contract';
import { FibuClient, NUR_SYSTEMAKTEUR } from '@taxtronik/fibu-client';
import { prismaOwner } from '../../prisma-owner';
import {
  createActiveClientFixture,
  createClientFixture,
  createStaffFixture,
  createTenantFixture,
} from '../../__tests__/app-role-db';
import { withWorkerTenantContext } from '../../tenant-context';
import { stammdatendienstUeber, type FibuStammdatendienst } from '../../fibu/dienst';
import { gleicheFibuStammdatenAb, type FibuStammdatenDeps } from '../fibu-stammdaten';

const describeDb = enabled ? describe : describe.skip;

/** Lokaler fibu-Dienst: nimmt PUT /v1/mandanten/:id an und prüft jede Bestätigung. */
class FakeFibu {
  /** Zuletzt angenommener Body je Mandant. */
  stammdaten = new Map<string, unknown>();
  /** Mandanten, die fibu als anonymisiert vermerkt hat (Vertrag F6). */
  anonymisiert = new Set<string>();
  /** Mandanten, für die der nächste PUT mit 503 scheitert. */
  stoerung = new Set<string>();
  anfragen: Array<{ methode: string; pfad: string; claims: Record<string, unknown> }> = [];
  server!: Server;
  url = '';
  readonly schluessel = generateKeyPairSync('ed25519');
  readonly token = randomBytes(32).toString('base64url');

  async starten() {
    this.server = createServer((req, res) => {
      const teile: Buffer[] = [];
      req.on('data', (t: Buffer) => teile.push(t));
      req.on('end', () => this.antworte(req, Buffer.concat(teile), res));
    });
    await new Promise<void>((r) => this.server.listen(0, '127.0.0.1', r));
    this.url = `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`;
  }

  async stoppen() {
    this.server.closeAllConnections();
    await new Promise<void>((r) => this.server.close(() => r()));
  }

  client(): FibuClient {
    return new FibuClient({
      config: {
        url: this.url,
        serviceToken: this.token,
        actorKeyId: 'kk-test',
        actorPrivateKey: this.schluessel.privateKey,
      },
      akteurArten: NUR_SYSTEMAKTEUR,
      wiederholung: { retries: 0, baseDelayMs: 0 },
    });
  }

  private json(res: ServerResponse, status: number, body: unknown) {
    res.writeHead(status, {
      'content-type': 'application/json; charset=utf-8',
      'x-request-id': '11111111-2222-4333-8444-555555555555',
    });
    res.end(JSON.stringify(body));
  }

  private antworte(req: IncomingMessage, body: Buffer, res: ServerResponse) {
    if (req.headers.authorization !== `Bearer ${this.token}`) {
      this.json(res, 401, { ok: false, fehler: { code: 'NICHT_AUTHENTIFIZIERT' } });
      return;
    }
    const geprueft = pruefeAkteur(String(req.headers[AKTEUR_HEADER] ?? ''), {
      schluessel: new Map([['kk-test', this.schluessel.publicKey]]),
      jetzt: new Date(),
      anfrage: { methode: req.method ?? '', pfad: req.url ?? '', bodySha256: bodySha256(body) },
    });
    if (!geprueft.ok) {
      this.json(res, 401, { ok: false, fehler: { code: 'NICHT_AUTHENTIFIZIERT' } });
      return;
    }
    const pfad = new URL(req.url ?? '', 'http://x').pathname;
    this.anfragen.push({
      methode: req.method ?? '',
      pfad,
      claims: geprueft.claims as Record<string, unknown>,
    });
    const m = /^\/v1\/mandanten\/([0-9a-f-]{36})$/.exec(pfad);
    if (req.method !== 'PUT' || !m) {
      this.json(res, 404, { ok: false, fehler: { code: 'NICHT_GEFUNDEN' } });
      return;
    }
    const mandantId = m[1]!;
    if (this.stoerung.delete(mandantId)) {
      this.json(res, 503, { ok: false, fehler: { code: 'ZEITLIMIT' } });
      return;
    }
    const daten = MandantStammdatenBodySchema.parse(JSON.parse(body.toString('utf8')));
    const neu = !this.stammdaten.has(mandantId);
    // Wie der Dienst (F6): Anonymisierung legt nie an, Rücknahme ist 409.
    if (daten.anonymisiert === true && neu) {
      this.json(res, 404, { ok: false, fehler: { code: 'NICHT_GEFUNDEN' } });
      return;
    }
    if (daten.anonymisiert !== true && this.anonymisiert.has(mandantId)) {
      this.json(res, 409, {
        ok: false,
        fehler: { code: 'KONFLIKT', konflikt: 'STATUS_UNPASSEND', meldung: 'anonymisiert' },
      });
      return;
    }
    if (daten.anonymisiert === true) this.anonymisiert.add(mandantId);
    this.stammdaten.set(mandantId, daten);
    this.json(res, 200, {
      ok: true,
      daten: { mandantId, neu, geaendertAm: new Date().toISOString() },
    });
  }
}

describeDb('fibu-stammdaten gegen PostgreSQL und einen Fake-fibu-Server', () => {
  const fibu = new FakeFibu();
  let mitEinstellung = '';
  let ohneEinstellung = '';
  /** Mandanten im Tenant mit Einstellung DE-HE. */
  let mitVerbindung = '';
  let ohneVerbindung = '';
  let ungueltigeVerbindung = '';
  let nichtZugelassen = '';
  /** Mandant im Tenant ohne Einstellung und ohne Verbindung. */
  let ohneAlles = '';
  let istAktiv = true;
  let gesendet = new Map<string, string>();
  let fortsetzung = new Map<string, string>();
  type LogFn = (obj: Record<string, unknown>, msg: string) => void;
  let log: { info: Mock<LogFn>; warn: Mock<LogFn>; error: Mock<LogFn> };

  function deps(
    dienst: FibuStammdatendienst = stammdatendienstUeber(fibu.client()),
  ): FibuStammdatenDeps {
    return {
      db: prismaOwner,
      runAtomic: (t, fn) => withWorkerTenantContext(t, fn),
      istAktiv: async () => istAktiv,
      stammdatendienst: () => dienst,
      gesendet,
      fortsetzung,
      log,
    };
  }
  const lauf = (tenantId: string) => gleicheFibuStammdatenAb(deps(), { tenantId });
  const nameVon = async (id: string) =>
    (await prismaOwner.client.findUniqueOrThrow({ where: { id }, select: { name: true } })).name;

  beforeAll(async () => {
    await fibu.starten();
    mitEinstellung = await createTenantFixture(prismaOwner, 'fibu-stammdaten-a');
    ohneEinstellung = await createTenantFixture(prismaOwner, 'fibu-stammdaten-b');
    const staffA = await createStaffFixture(prismaOwner, mitEinstellung, {
      name: 'pruefer-a',
      role: 'ADMIN',
    });
    const staffB = await createStaffFixture(prismaOwner, ohneEinstellung, {
      name: 'pruefer-b',
      role: 'ADMIN',
    });
    await prismaOwner.tenantSetting.create({
      data: { tenantId: mitEinstellung, key: 'tax_region', value: { region: 'DE-HE' } },
    });
    mitVerbindung = await createActiveClientFixture(
      prismaOwner,
      mitEinstellung,
      staffA,
      'Muster KG',
    );
    ohneVerbindung = await createActiveClientFixture(
      prismaOwner,
      mitEinstellung,
      staffA,
      'Beispiel GmbH',
    );
    ungueltigeVerbindung = await createActiveClientFixture(
      prismaOwner,
      mitEinstellung,
      staffA,
      'Probe AG',
    );
    nichtZugelassen = await createClientFixture(prismaOwner, mitEinstellung, 'Muster OHG');
    ohneAlles = await createActiveClientFixture(
      prismaOwner,
      ohneEinstellung,
      staffB,
      'Beispiel KG',
    );
    // Primäre Verbindung Bayern, ältere nicht primäre Hessen, archivierte Berlin.
    await prismaOwner.clientTaxRegistration.create({
      data: {
        tenantId: mitEinstellung,
        clientId: mitVerbindung,
        label: 'alt',
        stateCode: 'HE',
        numberElster: '2600000000001',
        taxOfficeCode: '2600',
      },
    });
    await prismaOwner.clientTaxRegistration.create({
      data: {
        tenantId: mitEinstellung,
        clientId: mitVerbindung,
        label: 'primär',
        stateCode: 'BY',
        numberElster: '9100000000002',
        taxOfficeCode: '9100',
        isPrimary: true,
      },
    });
    await prismaOwner.clientTaxRegistration.create({
      data: {
        tenantId: mitEinstellung,
        clientId: ohneVerbindung,
        label: 'archiviert',
        stateCode: 'BE',
        archivedAt: new Date(),
      },
    });
    // Ohne Land: die Einstellung der GbR gilt.
    await prismaOwner.clientTaxRegistration.create({
      data: {
        tenantId: mitEinstellung,
        clientId: ungueltigeVerbindung,
        label: 'ohne Land',
        numberElster: '0000000000003',
        taxOfficeCode: '0000',
      },
    });
  });

  afterAll(async () => {
    await fibu.stoppen();
  });

  beforeEach(() => {
    fibu.stammdaten.clear();
    fibu.anonymisiert.clear();
    fibu.stoerung.clear();
    fibu.anfragen = [];
    gesendet = new Map();
    fortsetzung = new Map();
    istAktiv = true;
    log = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
  });

  it('Regionsregel: Steuerverbindung, Einstellung der GbR, keins von beiden', async () => {
    const a = await lauf(mitEinstellung);
    expect(a).toMatchObject({ tenants: 1, mandanten: 3, gesendet: 3, neu: 3, fehler: 0 });
    expect(fibu.stammdaten.get(mitVerbindung)).toEqual({
      name: await nameVon(mitVerbindung),
      steuerregion: 'DE-BY',
    });
    // Archivierte Berliner Verbindung zählt nicht: Einstellung der GbR.
    expect(fibu.stammdaten.get(ohneVerbindung)).toEqual({
      name: await nameVon(ohneVerbindung),
      steuerregion: 'DE-HE',
    });
    expect(fibu.stammdaten.get(ungueltigeVerbindung)).toMatchObject({ steuerregion: 'DE-HE' });
    // Nicht zugelassene Mandanten werden nicht übertragen.
    expect(fibu.stammdaten.has(nichtZugelassen)).toBe(false);

    const b = await lauf(ohneEinstellung);
    expect(b).toMatchObject({ gesendet: 1, ohneRegion: 1, fehler: 0 });
    expect(fibu.stammdaten.get(ohneAlles)).toEqual({
      name: await nameVon(ohneAlles),
      steuerregion: null,
    });
  });

  it('Bestätigung knd SYSTEM ohne cli; nur PUT /v1/mandanten/:id; Body ohne USt-Status', async () => {
    await lauf(mitEinstellung);
    expect(fibu.anfragen).toHaveLength(3);
    const akteure = new Set<unknown>();
    for (const { methode, pfad, claims } of fibu.anfragen) {
      expect(methode).toBe('PUT');
      expect(pfad).toMatch(/^\/v1\/mandanten\/[0-9a-f-]{36}$/);
      expect(claims).toMatchObject({ tnt: mitEinstellung, knd: 'SYSTEM' });
      for (const feld of ['cli', 'rechte', 'ltg', 'stp', 'pfg']) {
        expect(claims).not.toHaveProperty(feld);
      }
      akteure.add(claims['sub']);
    }
    // Ein Systemakteur je Tenant.
    expect(akteure.size).toBe(1);
    for (const daten of fibu.stammdaten.values()) {
      expect(Object.keys(daten as object).sort()).toEqual(['name', 'steuerregion']);
    }
  });

  it('idempotent: ohne Änderung keine Anfrage, ein umbenannter Mandant erneut', async () => {
    await lauf(mitEinstellung);
    const vorher = fibu.anfragen.length;
    expect(await lauf(mitEinstellung)).toMatchObject({ gesendet: 0, unveraendert: 3 });
    expect(fibu.anfragen.length).toBe(vorher);
    await prismaOwner.client.update({
      where: { id: ohneVerbindung },
      data: { name: 'Synthetic Beispiel GmbH & Co. KG' },
    });
    expect(await lauf(mitEinstellung)).toMatchObject({ gesendet: 1, neu: 0, unveraendert: 2 });
    expect(fibu.stammdaten.get(ohneVerbindung)).toMatchObject({
      name: 'Synthetic Beispiel GmbH & Co. KG',
    });
  });

  it('Fehler bei einem Mandanten: die übrigen gehen durch, der nächste Lauf wiederholt', async () => {
    fibu.stoerung.add(mitVerbindung);
    expect(await lauf(mitEinstellung)).toMatchObject({ gesendet: 2, fehler: 1 });
    expect(fibu.stammdaten.has(mitVerbindung)).toBe(false);
    expect(log.warn).toHaveBeenCalledWith(
      expect.objectContaining({ tenantId: mitEinstellung, fehler: 'FibuNichtVerfuegbar' }),
      'fibu-stammdaten: Abgleich gescheitert (nächster Lauf versucht erneut)',
    );
    expect(await lauf(mitEinstellung)).toMatchObject({ gesendet: 1, unveraendert: 2, fehler: 0 });
    expect(fibu.stammdaten.get(mitVerbindung)).toMatchObject({ steuerregion: 'DE-BY' });
  });

  it('Gate: ohne aktives Modul keine Anfrage an fibu', async () => {
    istAktiv = false;
    expect(await lauf(mitEinstellung)).toMatchObject({ tenants: 0, gesendet: 0 });
    expect(fibu.anfragen).toEqual([]);
  });

  it('nie Name oder Mandanten-ID im Log', async () => {
    fibu.stoerung.add(ohneVerbindung);
    await lauf(mitEinstellung);
    const text = JSON.stringify([log.info.mock.calls, log.warn.mock.calls, log.error.mock.calls]);
    for (const id of [mitVerbindung, ohneVerbindung, ungueltigeVerbindung]) {
      expect(text).not.toContain(id);
      expect(text).not.toContain(await nameVon(id));
    }
  });

  /** Eigener Tenant je Fall (F6), damit die Zähler der Fälle oben gleich bleiben. */
  async function neuerTenant(label: string, region?: string) {
    const tenantId = await createTenantFixture(prismaOwner, `fibu-stammdaten-${label}`);
    const staff = await createStaffFixture(prismaOwner, tenantId, {
      name: `pruefer-${label}`,
      role: 'ADMIN',
    });
    if (region) {
      await prismaOwner.tenantSetting.create({
        data: { tenantId, key: 'tax_region', value: { region } },
      });
    }
    return { tenantId, staff };
  }

  /** Stammdaten-Teil der Anonymisierung wie confirmClientAnonymizationAction (DSGVO). */
  async function anonymisiereInKonsole(tenantId: string, clientId: string) {
    const anonymizedAt = new Date();
    await prismaOwner.client.update({
      where: { id: clientId },
      data: { name: 'Anonymisiert', allowActive: false, anonymizedAt },
    });
    await prismaOwner.clientTaxRegistration.updateMany({
      where: { tenantId, clientId },
      data: {
        label: 'Anonymisiert',
        stateCode: null,
        numberElster: null,
        taxOfficeName: '',
        taxOfficeCode: null,
        isPrimary: false,
        archivedAt: anonymizedAt,
      },
    });
  }

  it('Anonymisierung (F6): bekannter Mandant einmal mit anonymisiert: true, Name der Konsole, Region nach derselben Regel', async () => {
    const { tenantId, staff } = await neuerTenant('anon-a', 'DE-HE');
    const bekannt = await createActiveClientFixture(prismaOwner, tenantId, staff, 'Beispiel AG');
    await prismaOwner.clientTaxRegistration.create({
      data: {
        tenantId,
        clientId: bekannt,
        label: 'primär',
        stateCode: 'BY',
        numberElster: '9100000000004',
        taxOfficeCode: '9100',
        isPrimary: true,
      },
    });
    expect(await lauf(tenantId)).toMatchObject({ gesendet: 1, neu: 1, anonymisiert: 0 });
    expect(fibu.stammdaten.get(bekannt)).toEqual({
      name: await nameVon(bekannt),
      steuerregion: 'DE-BY',
    });

    await anonymisiereInKonsole(tenantId, bekannt);
    expect(await lauf(tenantId)).toMatchObject({
      mandanten: 1,
      gesendet: 1,
      neu: 0,
      anonymisiert: 1,
      unbekannt: 0,
      fehler: 0,
    });
    // Ohne Land der Steuerverbindung: Einstellung der GbR (dieselbe Regel).
    expect(fibu.stammdaten.get(bekannt)).toEqual({
      name: 'Anonymisiert',
      steuerregion: 'DE-HE',
      anonymisiert: true,
    });
    expect(fibu.anonymisiert.has(bekannt)).toBe(true);
    const letzte = fibu.anfragen.at(-1)!;
    expect(letzte).toMatchObject({ methode: 'PUT', pfad: `/v1/mandanten/${bekannt}` });
    expect(letzte.claims).toMatchObject({ tnt: tenantId, knd: 'SYSTEM' });
    expect(letzte.claims).not.toHaveProperty('cli');

    // Idempotent: derselbe Stand geht nicht erneut hinaus.
    const anfragen = fibu.anfragen.length;
    expect(await lauf(tenantId)).toMatchObject({ gesendet: 0, unveraendert: 1, fehler: 0 });
    expect(fibu.anfragen).toHaveLength(anfragen);
  });

  it('Anonymisierung eines Mandanten, den fibu nie kannte: 404 gilt als erledigt, dort nichts angelegt', async () => {
    const { tenantId, staff } = await neuerTenant('anon-b');
    const nie = await createActiveClientFixture(prismaOwner, tenantId, staff, 'Muster GmbH');
    await anonymisiereInKonsole(tenantId, nie);
    expect(await lauf(tenantId)).toMatchObject({
      mandanten: 1,
      gesendet: 0,
      unbekannt: 1,
      fehler: 0,
    });
    expect(fibu.anfragen).toHaveLength(1);
    expect(fibu.stammdaten.has(nie)).toBe(false);
    expect(await lauf(tenantId)).toMatchObject({ unveraendert: 1, unbekannt: 0, fehler: 0 });
    expect(fibu.anfragen).toHaveLength(1);
    expect(log.warn).not.toHaveBeenCalled();
    expect(log.error).not.toHaveBeenCalled();
  });

  it('fibu kennt den Mandanten als anonymisiert, die Konsole nicht: 409 als Fehler ohne Namen und IDs im Log, erneut im nächsten Lauf', async () => {
    const { tenantId, staff } = await neuerTenant('anon-c');
    const wieder = await createActiveClientFixture(prismaOwner, tenantId, staff, 'Probe KG');
    fibu.stammdaten.set(wieder, { name: 'Anonymisiert', steuerregion: null, anonymisiert: true });
    fibu.anonymisiert.add(wieder);
    expect(await lauf(tenantId)).toMatchObject({ gesendet: 0, fehler: 1 });
    expect(log.warn).toHaveBeenCalledWith(
      expect.objectContaining({ tenantId, fehler: 'FibuKonflikt', konflikt: 'STATUS_UNPASSEND' }),
      'fibu-stammdaten: Abgleich gescheitert (nächster Lauf versucht erneut)',
    );
    expect(fibu.stammdaten.get(wieder)).toMatchObject({ name: 'Anonymisiert' });
    expect(await lauf(tenantId)).toMatchObject({ gesendet: 0, fehler: 1 });
    const text = JSON.stringify([log.info.mock.calls, log.warn.mock.calls, log.error.mock.calls]);
    expect(text).not.toContain(wieder);
    expect(text).not.toContain(await nameVon(wieder));
  });

  it('Grenze je Lauf: der nächste Lauf setzt dahinter fort und beginnt danach vorn', async () => {
    const { tenantId, staff } = await neuerTenant('grenze');
    const ids = [
      await createActiveClientFixture(prismaOwner, tenantId, staff, 'Beispiel OHG'),
      await createActiveClientFixture(prismaOwner, tenantId, staff, 'Muster AG'),
      await createActiveClientFixture(prismaOwner, tenantId, staff, 'Probe GmbH'),
    ].sort();
    await anonymisiereInKonsole(tenantId, ids[2]!);
    const mitGrenze = () => gleicheFibuStammdatenAb({ ...deps(), jeLauf: 2 }, { tenantId });
    expect(await mitGrenze()).toMatchObject({ mandanten: 2, gesendet: 2 });
    expect(fortsetzung.get(tenantId)).toBe(ids[1]);
    // Der dritte (anonymisiert, fibu kennt ihn nicht) kommt im nächsten Lauf.
    expect(await mitGrenze()).toMatchObject({ mandanten: 1, gesendet: 0, unbekannt: 1 });
    expect(fortsetzung.has(tenantId)).toBe(false);
    expect([...fibu.stammdaten.keys()].sort()).toEqual(ids.slice(0, 2));
    expect(await mitGrenze()).toMatchObject({ mandanten: 2, unveraendert: 2, gesendet: 0 });
  });
});
