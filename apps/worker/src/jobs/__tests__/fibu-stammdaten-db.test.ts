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
// Fachkatalog: FIBU-DIENST-001, TAX-DEADLINE-WORKDAY-001
// =============================================================================

import { generateKeyPairSync, randomBytes, randomUUID } from 'node:crypto';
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
    fibu.stoerung.clear();
    fibu.anfragen = [];
    gesendet = new Map();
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
});
