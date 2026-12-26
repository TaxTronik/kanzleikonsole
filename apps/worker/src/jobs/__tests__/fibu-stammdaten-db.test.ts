// =============================================================================
// fibu-Anbindung F5, F3b-Nachzug: Worker fibu-stammdaten gegen echtes
// PostgreSQL (Owner wie im Worker, Tenant-Transaktion, RLS) und einen lokalen
// Fake-fibu-Server mit dem echten FibuClient (Muster: fibu-abholung-db.test.ts).
//
// Belegt: die drei Fälle der Regionsregel (Steuerverbindung, Einstellung der
// GbR, keins von beiden → null) mit primärer Verbindung zuerst und ohne
// archivierte Verbindungen; Body genau Name und Steuerregion (kein
// USt-Status), geprüft mit dem Schema des Vertrags; Bestätigung knd SYSTEM
// ohne cli, geprüft mit dem Code des Dienstes (pruefeAkteur); nicht zugelassene
// Mandanten legt fibu nicht an; zweiter Lauf ohne Änderung sendet nichts, ein umbenannter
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
// FP-A5-02: Ein nicht mehr zugelassener Mandant wird als ruhend gemeldet, nach
// der Zulassung wieder als aktiv. FP-A9-11: Nach einer Wiederherstellung von
// fibu aus einer älteren Sicherung sendet der Job alle Mandanten erneut; ein
// verlorener Merker kostet nur Anfragen. FP-G2-N03: Bei ausgefallenem fibu endet
// der Lauf nach wenigen Anfragen und die Fortsetzung bleibt stehen; einzelne
// dauerhaft gestörte Mandanten halten die übrigen nicht auf. FP-G2-N01:
// Auf den Lease eines anderen fibu-Jobs wartet der Lauf, statt still auszufallen.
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
  MandantStammdatenAntwortSchema,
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
import { beanspruche } from '../../fibu/systemakteur';
import { Gescheiterte } from '../../fibu/ausfall';
import {
  FIBU_STAMMDATEN_GUELTIG_MS,
  gleicheFibuStammdatenAb,
  type FibuStammdatenDeps,
  type GesendeteStaende,
} from '../fibu-stammdaten';

const describeDb = enabled ? describe : describe.skip;

/** Lokaler fibu-Dienst: nimmt PUT /v1/mandanten/:id an und prüft jede Bestätigung. */
class FakeFibu {
  /** Zuletzt angenommener Body je Mandant. */
  stammdaten = new Map<string, unknown>();
  /** Mandanten, die fibu als anonymisiert vermerkt hat (Vertrag F6). */
  anonymisiert = new Set<string>();
  /** Letzte Änderung je Mandant (eigene Uhr, je Schreibvorgang eine Sekunde weiter). */
  geaendertAm = new Map<string, string>();
  private uhr = Date.UTC(2026, 11, 1);
  /** Mandanten, für die der nächste PUT mit 503 scheitert. */
  stoerung = new Set<string>();
  /** Mandanten, für die jeder PUT mit 503 scheitert. */
  dauerstoerung = new Set<string>();
  /** Mandanten, für die fibu jede Verbindung ohne Antwort beendet. */
  stumm = new Set<string>();
  /** Jeder PUT scheitert: 503 bzw. Verbindung ohne Antwort beendet. */
  ausfall: '503' | 'TRANSPORT' | null = null;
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

  /** Sicherung des Bestands; der Rückgabewert spielt sie wieder ein (Restore). */
  sichere(): () => void {
    const stand = [
      new Map(this.stammdaten),
      new Set(this.anonymisiert),
      new Map(this.geaendertAm),
    ] as const;
    return () => {
      this.stammdaten = new Map(stand[0]);
      this.anonymisiert = new Set(stand[1]);
      this.geaendertAm = new Map(stand[2]);
    };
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
    if (this.ausfall === 'TRANSPORT' || this.stumm.has(mandantId)) {
      req.socket.destroy();
      return;
    }
    const gestoert = this.stoerung.delete(mandantId) || this.dauerstoerung.has(mandantId);
    if (this.ausfall === '503' || gestoert) {
      this.json(res, 503, { ok: false, fehler: { code: 'ZEITLIMIT' } });
      return;
    }
    this.setze(res, mandantId, body);
  }

  /** Stammdaten eines Mandanten setzen (Regeln des Dienstes). */
  private setze(res: ServerResponse, mandantId: string, body: Buffer) {
    const daten = MandantStammdatenBodySchema.parse(JSON.parse(body.toString('utf8')));
    const neu = !this.stammdaten.has(mandantId);
    // Wie der Dienst: Anonymisierung (F6) und Ruhe (FP-V5-N01) legen nie an,
    // die Rücknahme der Anonymisierung ist 409.
    if ((daten.anonymisiert === true || daten.zustand === 'ruht') && neu) {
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
    // Unveränderter Stand schreibt nichts: Der Zeitpunkt bleibt.
    if (neu || JSON.stringify(this.stammdaten.get(mandantId)) !== JSON.stringify(daten)) {
      this.stammdaten.set(mandantId, daten);
      this.geaendertAm.set(mandantId, new Date((this.uhr += 1000)).toISOString());
    }
    const antwort = { mandantId, neu, geaendertAm: this.geaendertAm.get(mandantId) };
    this.json(res, 200, { ok: true, daten: MandantStammdatenAntwortSchema.parse(antwort) });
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
  let gesendet: GesendeteStaende = new Map();
  let fortsetzung = new Map<string, string>();
  let gescheitert = new Gescheiterte();
  let jetzt = Date.now();
  const VIERTELSTUNDE = 15 * 60_000;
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
      gescheitert,
      jetzt: () => jetzt,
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
    fibu.geaendertAm.clear();
    fibu.stoerung.clear();
    fibu.dauerstoerung.clear();
    fibu.stumm.clear();
    fibu.ausfall = null;
    fibu.anfragen = [];
    gesendet = new Map();
    fortsetzung = new Map();
    gescheitert = new Gescheiterte();
    istAktiv = true;
    log = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
  });

  it('Regionsregel: Steuerverbindung, Einstellung der GbR, keins von beiden', async () => {
    const a = await lauf(mitEinstellung);
    expect(a).toMatchObject({ tenants: 1, mandanten: 4, gesendet: 3, neu: 3, fehler: 0 });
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
    // Nicht zugelassen: als ruhend gemeldet, von fibu dafür nicht angelegt (FP-A5-02).
    expect(a).toMatchObject({ unbekannt: 1, ruhend: 0 });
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
    expect(fibu.anfragen).toHaveLength(4);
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
    expect(await lauf(mitEinstellung)).toMatchObject({ gesendet: 0, unveraendert: 4 });
    expect(fibu.anfragen.length).toBe(vorher);
    await prismaOwner.client.update({
      where: { id: ohneVerbindung },
      data: { name: 'Synthetic Beispiel GmbH & Co. KG' },
    });
    expect(await lauf(mitEinstellung)).toMatchObject({ gesendet: 1, neu: 0, unveraendert: 3 });
    expect(fibu.stammdaten.get(ohneVerbindung)).toMatchObject({
      name: 'Synthetic Beispiel GmbH & Co. KG',
    });
  });

  it('Fehler bei einem Mandanten: die übrigen gehen durch, der nächste Lauf wiederholt', async () => {
    fibu.stoerung.add(mitVerbindung);
    expect(await lauf(mitEinstellung)).toMatchObject({ gesendet: 2, fehler: 1, rueckstand: 1 });
    expect(fibu.stammdaten.has(mitVerbindung)).toBe(false);
    expect(log.warn).toHaveBeenCalledWith(
      expect.objectContaining({ tenantId: mitEinstellung, fehler: 'FibuNichtVerfuegbar' }),
      'fibu-stammdaten: Abgleich gescheitert (nächster Lauf versucht erneut)',
    );
    expect(await lauf(mitEinstellung)).toMatchObject({ gesendet: 1, unveraendert: 3, fehler: 0 });
    expect(fibu.stammdaten.get(mitVerbindung)).toMatchObject({ steuerregion: 'DE-BY' });
  });

  it('FP-G2-N01: wartet auf den Lease eines anderen fibu-Jobs; ohne Freigabe steht der übersprungene Lauf im Log', async () => {
    const anderer = await beanspruche(prismaOwner, mitEinstellung);
    const uebersprungen = await gleicheFibuStammdatenAb(
      { ...deps(), leaseWartenMs: 100 },
      { tenantId: mitEinstellung },
    );
    expect(uebersprungen).toMatchObject({ gesperrt: 1, gesendet: 0 });
    expect(log.warn).toHaveBeenCalledWith(
      { tenantId: mitEinstellung, wartenMs: 100 },
      'fibu-stammdaten: Lauf übersprungen, ein anderer fibu-Job arbeitet noch',
    );

    // Frei wird der Lease erst, wenn der Lauf ihn belegt vorgefunden hat.
    let abgewiesen = 0;
    const db = new Proxy(prismaOwner, {
      get(ziel, name) {
        if (name !== '$queryRaw') return Reflect.get(ziel, name);
        return async (sql: TemplateStringsArray, ...werte: unknown[]) => {
          const zeilen = await ziel.$queryRaw<unknown[]>(sql, ...werte);
          if (sql.join('?').includes('INTO fibu_systemakteur') && zeilen.length === 0) {
            abgewiesen += 1;
            await anderer!.freigeben();
          }
          return zeilen;
        };
      },
    });
    expect(
      await gleicheFibuStammdatenAb({ ...deps(), db }, { tenantId: mitEinstellung }),
    ).toMatchObject({ gesperrt: 0, gesendet: 3 });
    expect(abgewiesen).toBe(1);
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

  // FP-A5-02, FP-A9-02 (FIBU-DIENST-001, FIBU-NACHWEIS-001)
  it('FP-A5-02: nicht mehr zugelassener Mandant wird als ruhend gemeldet, nach der Zulassung wieder als aktiv', async () => {
    const { tenantId, staff } = await neuerTenant('ruht');
    const mandant = await createActiveClientFixture(prismaOwner, tenantId, staff, 'Muster A GmbH');
    const name = await nameVon(mandant);
    expect(await lauf(tenantId)).toMatchObject({ gesendet: 1, neu: 1 });

    await prismaOwner.client.update({ where: { id: mandant }, data: { allowActive: false } });
    const ruhe = await lauf(tenantId);
    expect(fibu.stammdaten.get(mandant)).toEqual({ name, steuerregion: null, zustand: 'ruht' });
    expect(ruhe).toMatchObject({ gesendet: 1, neu: 0, ruhend: 1, fehler: 0 });
    // Unverändert ruhend: keine weitere Anfrage.
    const anfragen = fibu.anfragen.length;
    expect(await lauf(tenantId)).toMatchObject({ gesendet: 0, unveraendert: 1 });
    expect(fibu.anfragen).toHaveLength(anfragen);

    await prismaOwner.client.update({ where: { id: mandant }, data: { allowActive: true } });
    expect(await lauf(tenantId)).toMatchObject({ gesendet: 1, ruhend: 0, fehler: 0 });
    // Ohne `zustand` gilt der Mandant in fibu als aktiv (Vorgabe des Vertrags).
    expect(fibu.stammdaten.get(mandant)).toEqual({ name, steuerregion: null });
  });

  // FP-A9-11 (FIBU-DIENST-001, DSGVO-MANDATE-ANONYMIZATION-001)
  it('FP-A9-11: nach einer Wiederherstellung von fibu gehen alle Stammdaten erneut hinaus', async () => {
    const { tenantId, staff } = await neuerTenant('restore');
    const anonym = await createActiveClientFixture(prismaOwner, tenantId, staff, 'Muster A GmbH');
    const umbenannt = await createActiveClientFixture(prismaOwner, tenantId, staff, 'Muster B KG');
    await lauf(tenantId);
    const spieleEin = fibu.sichere();

    // Nach der Sicherung: anonymisiert, umbenannt, neu angelegt; fibu hat alles angenommen.
    await anonymisiereInKonsole(tenantId, anonym);
    await prismaOwner.client.update({
      where: { id: umbenannt },
      data: { name: 'Muster B GmbH & Co. KG' },
    });
    const neu = await createActiveClientFixture(prismaOwner, tenantId, staff, 'Muster C OHG');
    jetzt += VIERTELSTUNDE;
    expect(await lauf(tenantId)).toMatchObject({ gesendet: 3, fehler: 0 });

    spieleEin();
    expect(fibu.stammdaten.get(anonym)).toMatchObject({ name: 'Synthetic Muster A GmbH' });
    expect(fibu.stammdaten.has(neu)).toBe(false);
    jetzt += VIERTELSTUNDE;
    const nachher = await lauf(tenantId);
    expect(fibu.stammdaten.get(anonym)).toEqual({
      name: 'Anonymisiert',
      steuerregion: null,
      anonymisiert: true,
    });
    expect(fibu.stammdaten.get(umbenannt)).toMatchObject({ name: 'Muster B GmbH & Co. KG' });
    expect(fibu.stammdaten.get(neu)).toMatchObject({ name: await nameVon(neu) });
    expect(nachher).toMatchObject({ bestandVerloren: 1, fehler: 0, rueckstand: 0 });

    // Danach wieder ruhig: je Lauf eine Abfrage des Bestands, kein Mandant erneut.
    jetzt += VIERTELSTUNDE;
    const anfragen = fibu.anfragen.length;
    expect(await lauf(tenantId)).toMatchObject({
      bestandVerloren: 0,
      gesendet: 0,
      unveraendert: 3,
    });
    expect(fibu.anfragen).toHaveLength(anfragen + 1);
  });

  it('FP-A9-11: eine Änderung im selben Lauf verdeckt den Verlust nicht', async () => {
    const { tenantId, staff } = await neuerTenant('restore-b');
    const alt = await createActiveClientFixture(prismaOwner, tenantId, staff, 'Muster A GmbH');
    const spaeter = await createActiveClientFixture(prismaOwner, tenantId, staff, 'Muster B KG');
    await lauf(tenantId);
    const spieleEin = fibu.sichere();
    await prismaOwner.client.update({ where: { id: alt }, data: { name: 'Muster A AG' } });
    await lauf(tenantId);
    spieleEin();
    // Kein Zeitabstand: Die Abfrage läuft, weil etwas zu senden ist, und davor.
    await prismaOwner.client.update({ where: { id: spaeter }, data: { name: 'Muster B AG' } });
    const nachher = await lauf(tenantId);
    expect(fibu.stammdaten.get(alt)).toMatchObject({ name: 'Muster A AG' });
    expect(nachher).toMatchObject({ bestandVerloren: 1, fehler: 0 });
    expect(fibu.stammdaten.get(spaeter)).toMatchObject({ name: 'Muster B AG' });
  });

  it('FP-A9-11: scheitert die Abfrage des Bestands mit 503, verdeckt das den Verlust nicht', async () => {
    const { tenantId, staff } = await neuerTenant('restore-503');
    const umbenannt = await createActiveClientFixture(prismaOwner, tenantId, staff, 'Muster A KG');
    const ruhend = await createActiveClientFixture(prismaOwner, tenantId, staff, 'Muster B GmbH');
    await lauf(tenantId);
    const spieleEin = fibu.sichere();
    await prismaOwner.client.update({ where: { id: umbenannt }, data: { name: 'Muster A OHG' } });
    await lauf(tenantId);
    await prismaOwner.client.update({ where: { id: ruhend }, data: { allowActive: false } });
    await lauf(tenantId);

    spieleEin();
    // Gefragt wird zuerst der zuletzt geänderte Mandant; gerade seine Anfrage scheitert.
    fibu.stoerung.add(ruhend);
    jetzt += VIERTELSTUNDE;
    expect(await lauf(tenantId)).toMatchObject({ bestandVerloren: 1, fehler: 1, rueckstand: 0 });
    expect(fibu.stammdaten.get(umbenannt)).toMatchObject({ name: 'Muster A OHG' });
    expect(fibu.stammdaten.get(ruhend)).toMatchObject({ zustand: 'ruht' });
  });

  it('FP-A9-11: Ohne Antwort auf die Abfrage sendet der Lauf nichts, der nächste fragt erneut', async () => {
    const { tenantId, staff } = await neuerTenant('restore-warten');
    const geaendert = await createActiveClientFixture(prismaOwner, tenantId, staff, 'Muster A KG');
    const probe = await createActiveClientFixture(prismaOwner, tenantId, staff, 'Muster B GmbH');
    await lauf(tenantId);
    const spieleEin = fibu.sichere();
    for (const [id, name] of [
      [geaendert, 'Muster A OHG'],
      [probe, 'Muster B AG'],
    ] as const) {
      await prismaOwner.client.update({ where: { id }, data: { name } });
      await lauf(tenantId);
    }
    spieleEin();
    // Nur der andere Mandant eignet sich noch zur Abfrage; ihr Ausfall ließe den Verlust offen.
    await prismaOwner.client.update({ where: { id: geaendert }, data: { name: 'Muster A UG' } });
    fibu.stoerung.add(probe);
    const anfragen = fibu.anfragen.length;
    expect(await lauf(tenantId)).toMatchObject({ gesendet: 0, fehler: 1, rueckstand: 1 });
    expect(fibu.anfragen).toHaveLength(anfragen + 1);
    expect(await lauf(tenantId)).toMatchObject({ bestandVerloren: 1, fehler: 0, rueckstand: 0 });
    expect(fibu.stammdaten.get(geaendert)).toMatchObject({ name: 'Muster A UG' });
    expect(fibu.stammdaten.get(probe)).toMatchObject({ name: 'Muster B AG' });
  });

  it('FP-A9-11: ein dauerhaft gestörter Mandant hält die übrigen höchstens einen Tag auf', async () => {
    const { tenantId, staff } = await neuerTenant('probe-gestoert');
    const ruhig = await createActiveClientFixture(prismaOwner, tenantId, staff, 'Muster A KG');
    const wechselnd = await createActiveClientFixture(
      prismaOwner,
      tenantId,
      staff,
      'Muster B GmbH',
    );
    await lauf(tenantId);
    const gestoert = await createActiveClientFixture(prismaOwner, tenantId, staff, 'Muster C AG');
    await lauf(tenantId);
    fibu.dauerstoerung.add(gestoert);
    const benenneUm = (id: string, name: string) =>
      prismaOwner.client.update({ where: { id }, data: { name } });
    // Der Bestand lässt sich an einem anderen Mandanten bestätigen.
    await benenneUm(wechselnd, 'Muster B OHG');
    expect(await lauf(tenantId)).toMatchObject({ gesendet: 1, bestandVerloren: 0 });
    expect(fibu.stammdaten.get(wechselnd)).toMatchObject({ name: 'Muster B OHG' });

    // Kein anderer eignet sich: Nach Ablauf der Merker sendet der Lauf ohne Abfrage.
    fibu.dauerstoerung.clear();
    await lauf(tenantId);
    fibu.dauerstoerung.add(gestoert);
    await benenneUm(ruhig, 'Muster A OHG');
    await benenneUm(wechselnd, 'Muster B AG');
    expect(await lauf(tenantId)).toMatchObject({ gesendet: 0, rueckstand: 2 });
    jetzt += FIBU_STAMMDATEN_GUELTIG_MS;
    expect(await lauf(tenantId)).toMatchObject({ gesendet: 2, rueckstand: 1 });
    expect(fibu.stammdaten.get(ruhig)).toMatchObject({ name: 'Muster A OHG' });
    expect(fibu.stammdaten.get(wechselnd)).toMatchObject({ name: 'Muster B AG' });
  });

  // W12: Bis zum 23.12.2026 fragte jeder Lauf zuerst den zuletzt geänderten Mandanten und endete
  // an ihm, wenn fibu zu ihm nicht antwortete. Die ganze Kanzlei wartete bis zu einen Tag.
  describe('FP-A9-11: fibu antwortet zum zuletzt geänderten Mandanten nicht', () => {
    let tenantId: string;
    let staff: string;
    beforeEach(async () => {
      ({ tenantId, staff } = await neuerTenant('probe-stumm'));
    });
    const anlegen = async (name: string) => {
      const id = await createActiveClientFixture(prismaOwner, tenantId, staff, name);
      await lauf(tenantId);
      return id;
    };
    const benenneUm = (id: string, name: string) =>
      prismaOwner.client.update({ where: { id }, data: { name } });

    it('der nächste Lauf fragt einen anderen und versorgt die übrigen', async () => {
      const geaendert = await anlegen('Muster A KG');
      await anlegen('Muster B GmbH');
      const stumm = await anlegen('Muster C AG');
      fibu.stumm.add(stumm);
      await benenneUm(geaendert, 'Muster A OHG');
      expect(await lauf(tenantId)).toMatchObject({ gesendet: 0, fehler: 1 });
      expect(await lauf(tenantId)).toMatchObject({ gesendet: 1, fehler: 1, rueckstand: 1 });
      expect(fibu.stammdaten.get(geaendert)).toMatchObject({ name: 'Muster A OHG' });
    });

    it('eine Wiederherstellung von fibu bleibt dabei nicht verborgen', async () => {
      const geaendert = await anlegen('Muster A KG');
      const probe = await anlegen('Muster B GmbH');
      const stumm = await anlegen('Muster C AG');
      const benenneAlleUm = async (form: string) => {
        for (const id of [probe, stumm]) {
          await benenneUm(id, `Muster ${form}`);
          await lauf(tenantId);
        }
      };
      let spieleEin = fibu.sichere();
      const faelltAusUndKommtZurueck = async (name: string) => {
        fibu.stumm.add(stumm);
        await benenneUm(geaendert, name);
        await lauf(tenantId);
        spieleEin();
        fibu.stumm.clear();
        return lauf(tenantId);
      };
      // Verloren sind Änderungen beider: Der andere zeigt es.
      await benenneAlleUm('OHG');
      expect(await faelltAusUndKommtZurueck('Muster A OHG')).toMatchObject({
        bestandVerloren: 1,
        rueckstand: 0,
      });
      for (const id of [probe, stumm]) {
        expect(fibu.stammdaten.get(id)).toMatchObject({ name: 'Muster OHG' });
      }
      // Verloren ist nur seine: Sein Stand gilt nach dem Ausfall als offen und geht erneut hinaus.
      await benenneUm(probe, 'Muster B UG');
      await lauf(tenantId);
      spieleEin = fibu.sichere();
      await benenneUm(stumm, 'Muster C UG');
      await lauf(tenantId);
      expect(await faelltAusUndKommtZurueck('Muster A UG')).toMatchObject({ rueckstand: 0 });
      expect(fibu.stammdaten.get(stumm)).toMatchObject({ name: 'Muster C UG' });
      expect(fibu.stammdaten.get(geaendert)).toMatchObject({ name: 'Muster A UG' });
    });
  });

  it('FP-A9-11: Sind die zuletzt geänderten alle wieder zu senden, prüft der Lauf den nächsten', async () => {
    const { tenantId, staff } = await neuerTenant('probe-viele');
    const ids: string[] = [];
    for (let i = 1; i <= 7; i += 1) {
      ids.push(await createActiveClientFixture(prismaOwner, tenantId, staff, `Muster ${i} GmbH`));
    }
    await lauf(tenantId);
    const spieleEin = fibu.sichere();
    const benenneUm = (id: string, name: string) =>
      prismaOwner.client.update({ where: { id }, data: { name } });
    const [verloren, ...uebrige] = ids;
    await benenneUm(verloren!, 'Muster 1 AG');
    await lauf(tenantId);
    for (const form of ['OHG', 'KG']) {
      for (const id of uebrige) await benenneUm(id, `Muster ${form}`);
      if (form === 'OHG') await lauf(tenantId);
    }
    spieleEin();
    expect(await lauf(tenantId)).toMatchObject({ bestandVerloren: 1, rueckstand: 0 });
    expect(fibu.stammdaten.get(verloren!)).toMatchObject({ name: 'Muster 1 AG' });
  });

  it('FP-A9-11: verlorener Merker und abgelaufener Merker kosten nur Anfragen', async () => {
    await lauf(mitEinstellung);
    const zeitpunkte = new Map(fibu.geaendertAm);
    gesendet = new Map();
    expect(await lauf(mitEinstellung)).toMatchObject({ gesendet: 3, neu: 0, fehler: 0 });
    expect(fibu.geaendertAm).toEqual(zeitpunkte);
    // Spätestens nach einem Tag sendet der Job unveränderte Mandanten erneut.
    jetzt += FIBU_STAMMDATEN_GUELTIG_MS;
    expect(await lauf(mitEinstellung)).toMatchObject({ gesendet: 2, bestandVerloren: 0 });
    expect(fibu.geaendertAm).toEqual(zeitpunkte);
  });

  // FP-G2-N03 (FIBU-DIENST-001)
  it.each(['TRANSPORT', '503'] as const)(
    'FP-G2-N03: fibu ausgefallen (%s): Lauf endet nach wenigen Anfragen, die Fortsetzung bleibt',
    async (ausfall) => {
      const { tenantId, staff } = await neuerTenant(`ausfall-${ausfall.toLowerCase()}`);
      const ids: string[] = [];
      for (let i = 1; i <= 6; i += 1) {
        ids.push(await createActiveClientFixture(prismaOwner, tenantId, staff, `Muster ${i} GmbH`));
      }
      ids.sort();
      const mitGrenze = () => gleicheFibuStammdatenAb({ ...deps(), jeLauf: 5 }, { tenantId });
      fibu.ausfall = ausfall;
      const ergebnis = await mitGrenze();
      const versuche = ausfall === 'TRANSPORT' ? 1 : 3;
      expect(fibu.anfragen).toHaveLength(versuche);
      expect(fortsetzung.has(tenantId)).toBe(false);
      expect(ergebnis).toMatchObject({ gesendet: 0, fehler: versuche, rueckstand: 5 });

      // fibu ist zurück: derselbe Abschnitt, dann der Rest.
      fibu.ausfall = null;
      expect(await mitGrenze()).toMatchObject({ gesendet: 5, fehler: 0, rueckstand: 0 });
      expect(await mitGrenze()).toMatchObject({ gesendet: 1 });
      expect([...fibu.stammdaten.keys()].sort()).toEqual(ids);
    },
  );

  it('FP-G2-N03: unter mehreren gestörten Mandanten kommt der zuletzt gescheiterte zuletzt', async () => {
    const { tenantId, staff } = await neuerTenant('reihenfolge');
    const ids = [
      await createActiveClientFixture(prismaOwner, tenantId, staff, 'Muster 1 GmbH'),
      await createActiveClientFixture(prismaOwner, tenantId, staff, 'Muster 2 GmbH'),
    ].sort();
    for (const id of ids) fibu.stumm.add(id);
    // Jeder Lauf endet am ersten, der nicht antwortet: Nach zweien sind beide gescheitert.
    await lauf(tenantId);
    await lauf(tenantId);
    fibu.stumm.delete(ids[1]!);
    // Der erste bleibt stumm; er darf den zweiten, der wieder antwortet, nur einmal aufhalten.
    await lauf(tenantId);
    await lauf(tenantId);
    expect([...fibu.stammdaten.keys()]).toEqual([ids[1]]);
  });

  it('FP-G2-N03: ein Mandant, den fibu wieder angenommen hat, gilt nicht mehr als gestört', async () => {
    const { tenantId, staff } = await neuerTenant('erholt');
    const ids: string[] = [];
    for (let i = 1; i <= 3; i += 1) {
      ids.push(await createActiveClientFixture(prismaOwner, tenantId, staff, `Muster ${i} GmbH`));
    }
    const [erholt, gestoert] = ids.sort();
    fibu.stoerung.add(erholt!);
    expect(await lauf(tenantId)).toMatchObject({ gesendet: 2, fehler: 1 });
    expect(await lauf(tenantId)).toMatchObject({ gesendet: 1, fehler: 0 });
    for (const id of [erholt!, gestoert!]) {
      await prismaOwner.client.update({ where: { id }, data: { name: 'Muster AG' } });
    }
    // Der Lauf endet am zweiten. Stünde der erste noch hinter ihm, bliebe er liegen.
    fibu.stumm.add(gestoert!);
    expect(await lauf(tenantId)).toMatchObject({ gesendet: 1, fehler: 1 });
    expect(fibu.stammdaten.get(erholt!)).toMatchObject({ name: 'Muster AG' });
  });

  // Bis zum 23.12.2026 blieb die Fortsetzung nach jedem einzelnen Ausfall stehen, und jeder
  // Lauf begann mit denselben Mandanten: Hinter der Grenze kam nie einer an die Reihe.
  it.each([
    { fall: 'einer mit 503', gestoert: [1], stumm: false, laeufe: 3 },
    { fall: 'drei in Folge mit 503', gestoert: [0, 1, 2], stumm: false, laeufe: 4 },
    { fall: 'einer ohne Antwort', gestoert: [0], stumm: true, laeufe: 4 },
    { fall: 'zwei ohne Antwort', gestoert: [3, 4], stumm: true, laeufe: 6 },
  ])(
    'FP-G2-N03: dauerhaft gestörte Mandanten halten die übrigen nicht auf: $fall',
    async ({ gestoert, stumm, laeufe }) => {
      const { tenantId, staff } = await neuerTenant('dauerhaft');
      const ids: string[] = [];
      for (let i = 1; i <= 7; i += 1) {
        ids.push(await createActiveClientFixture(prismaOwner, tenantId, staff, `Muster ${i} GmbH`));
      }
      ids.sort();
      const mitGrenze = () => gleicheFibuStammdatenAb({ ...deps(), jeLauf: 3 }, { tenantId });
      const schlecht = gestoert.map((i) => ids[i]!);
      for (const id of schlecht) (stumm ? fibu.stumm : fibu.dauerstoerung).add(id);
      for (let i = 0; i < laeufe; i += 1) await mitGrenze();
      expect([...fibu.stammdaten.keys()].sort()).toEqual(
        ids.filter((id) => !schlecht.includes(id)),
      );
      // Ist die Störung vorbei, kommen auch sie an; niemand geht verloren.
      fibu.stumm.clear();
      fibu.dauerstoerung.clear();
      for (let i = 0; i < 3; i += 1) await mitGrenze();
      expect([...fibu.stammdaten.keys()].sort()).toEqual(ids);
    },
  );
});
