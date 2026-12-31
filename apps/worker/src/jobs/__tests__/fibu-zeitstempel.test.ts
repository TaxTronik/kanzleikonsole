// =============================================================================
// E13: Worker fibu-zeitstempel (../fibu-zeitstempel.ts) mit dem echten
// FibuClient gegen einen lokalen Fake-fibu-Server (Vertrag: Pfade, Schemas,
// Bestätigung knd SYSTEM ohne cli, geprüft mit dem Code des Dienstes), einer
// Attrappe der TSA (TimestampPort) und einer Attrappe des Leases.
//
// Belegt: ohne offene Siegel keine TSA; je Siegel werden genau die UTF-8-Bytes
// des Stempelwerts gestempelt, die Antwort gegen die Vertrauensanker geprüft
// und als Base64 mit der Adresse der TSA ohne Zugangsdaten und Query
// abgeliefert; Wiederholung idempotent; lokaler Entwicklungsstempel liefert
// nichts ab; TSA-Fehler, nicht verankerte Antwort und Ausfall von fibu beenden
// den Lauf des Tenants, 400 (Ablehnung), 409 und 404 betreffen nur das Siegel;
// erst mehrere Ablehnungen in Folge beenden ihn, und ein gescheitertes Siegel
// kommt im nächsten Lauf zuletzt dran (FP-A9-12); belegter Lease:
// warten, sonst steht der übersprungene Lauf im Log, ebenso eine gescheiterte
// Freigabe (FP-G2-N01); Lease eines anderen Laufs, Modul aus und fibu nicht konfiguriert rufen nichts; nie
// Mandanten-ID, Siegel-Hash oder Adresse der TSA im Log.
//
// Fachkatalog: FIBU-DIENST-001, AUDIT-RFC3161-ANCHOR-001
// =============================================================================

import { createHash, generateKeyPairSync, randomBytes, randomUUID } from 'node:crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';

vi.mock('../../logger', () => ({
  log: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

import {
  AKTEUR_HEADER,
  SIEGEL_STEMPELWERT_PRAEFIX,
  ZeitstempelAbliefernBodySchema,
  bodySha256,
  pruefeAkteur,
} from '@taxtronik/fibu-contract';
import { FibuClient, NUR_SYSTEMAKTEUR } from '@taxtronik/fibu-client';
import type { TimestampPort } from '@taxtronik/evidence';
import { Gescheiterte } from '../../fibu/ausfall';
import { zeitstempeldienstUeber } from '../../fibu/dienst';
import type { ResolvedTsa } from '../../tsa-port';
import {
  FIBU_ABLEHNUNGEN_IN_FOLGE,
  anbieterVon,
  rueckstandVon,
  stempleFibuSiegel,
  type FibuZeitstempelDeps,
} from '../fibu-zeitstempel';

const TENANT = randomUUID();
const MANDANT_A = randomUUID();
const MANDANT_B = randomUUID();
const hex = (s: string) => createHash('sha256').update(s).digest('hex');

interface FakeSiegel {
  mandantId: string;
  siegelNummer: number;
  siegelHash: string;
  /** Gespeicherte Antwort (Base64), sobald gestempelt. */
  antwort?: string;
  /** Nächste Ablieferung mit 400 ablehnen (Prüfcode). */
  ablehnen?: string;
  /** Jede Ablieferung ablehnen, solange gesetzt. */
  immerAblehnen?: boolean;
  /** Jede Ablieferung scheitert mit 503, solange gesetzt. */
  immerGestoert?: boolean;
}

/** Lokaler fibu-Dienst mit den beiden Endpunkten der Zeitstempel (Vertrag E13). */
class FakeFibu {
  siegel: FakeSiegel[] = [];
  anfragen: Array<{
    methode: string;
    pfad: string;
    claims: Record<string, unknown>;
    body: unknown;
  }> = [];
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

  /** Ausfall oder Ablehnung zu diesem Siegel, falls eingestellt. */
  private scheitert(res: ServerResponse, s: FakeSiegel): boolean {
    if (s.immerGestoert) {
      this.json(res, 503, { ok: false, fehler: { code: 'ZEITLIMIT' } });
      return true;
    }
    if (!(s.ablehnen ?? s.immerAblehnen)) return false;
    const code = s.ablehnen ?? 'ZEITSTEMPEL_ZEIT_UNPLAUSIBEL';
    delete s.ablehnen;
    this.json(res, 400, {
      ok: false,
      fehler: { code: 'UNGUELTIG', meldung: 'abgelehnt', felder: { antwort: [code] } },
    });
    return true;
  }

  private antworte(req: IncomingMessage, body: Buffer, res: ServerResponse) {
    if (req.headers.authorization !== `Bearer ${this.token}`) {
      this.json(res, 401, { ok: false, fehler: { code: 'NICHT_AUTHENTIFIZIERT' } });
      return;
    }
    const geprueft = pruefeAkteur(String(req.headers[AKTEUR_HEADER] ?? ''), {
      schluessel: new Map([
        [
          'kk-test',
          { aufrufer: 'kanzlei', arten: ['SYSTEM'], schluessel: this.schluessel.publicKey },
        ],
      ]),
      aufrufer: 'kanzlei',
      jetzt: new Date(),
      anfrage: { methode: req.method ?? '', pfad: req.url ?? '', bodySha256: bodySha256(body) },
    });
    if (!geprueft.ok) {
      this.json(res, 401, { ok: false, fehler: { code: 'NICHT_AUTHENTIFIZIERT' } });
      return;
    }
    const adresse = new URL(req.url ?? '', 'http://x');
    const json = body.length > 0 ? JSON.parse(body.toString('utf8')) : undefined;
    this.anfragen.push({
      methode: req.method ?? '',
      pfad: adresse.pathname + adresse.search,
      claims: geprueft.claims as Record<string, unknown>,
      body: json,
    });
    if (req.method === 'GET' && adresse.pathname === '/v1/system/pruefkette/siegel') {
      const limit = Number(adresse.searchParams.get('limit') ?? '100');
      const eintraege = this.siegel
        .filter((s) => s.antwort === undefined)
        .slice(0, limit)
        .map((s) => ({
          mandantId: s.mandantId,
          siegelNummer: s.siegelNummer,
          tag: '2026-12-14',
          siegelHash: s.siegelHash,
          stempelwert: `${SIEGEL_STEMPELWERT_PRAEFIX}${s.siegelHash}`,
          versiegeltAm: '2026-12-15T00:15:01.000Z',
        }));
      this.json(res, 200, { ok: true, daten: { eintraege } });
      return;
    }
    if (req.method === 'POST' && adresse.pathname === '/v1/system/pruefkette/zeitstempel') {
      const daten = ZeitstempelAbliefernBodySchema.parse(json);
      const s = this.siegel.find(
        (x) => x.mandantId === daten.mandantId && x.siegelNummer === daten.siegelNummer,
      );
      if (!s) {
        this.json(res, 404, { ok: false, fehler: { code: 'NICHT_GEFUNDEN' } });
        return;
      }
      if (this.scheitert(res, s)) return;
      if (s.antwort !== undefined && s.antwort !== daten.antwort) {
        this.json(res, 409, {
          ok: false,
          fehler: { code: 'KONFLIKT', konflikt: 'VORGANG_ABGESCHLOSSEN', meldung: 'anders' },
        });
        return;
      }
      const neu = s.antwort === undefined;
      s.antwort = daten.antwort;
      this.json(res, 200, {
        ok: true,
        daten: {
          mandantId: s.mandantId,
          siegelNummer: s.siegelNummer,
          zeitpunkt: '2026-12-15T00:20:00.000Z',
          seriennummer: '0a1b',
          gespeichertAm: '2026-12-15T00:20:01.000Z',
          neu,
        },
      });
      return;
    }
    this.json(res, 404, { ok: false, fehler: { code: 'NICHT_GEFUNDEN' } });
  }
}

/** Attrappe einer externen TSA: Antwort = „TSR:“ + SHA-256 der Daten. */
class FakeTsa implements TimestampPort {
  readonly mode: 'local' | 'rfc3161';
  gestempelt: string[] = [];
  geprueft: string[] = [];
  /** Nächster Aufruf scheitert (TSA nicht erreichbar). */
  stoerung = false;
  /** Antworten gelten als nicht verankert. */
  ohneAnker = false;
  constructor(mode: 'local' | 'rfc3161' = 'rfc3161') {
    this.mode = mode;
  }
  async timestamp(payload: Uint8Array) {
    if (this.stoerung) throw new Error('TSA HTTP 503');
    const text = new TextDecoder().decode(payload);
    this.gestempelt.push(text);
    return {
      timestampedAt: '2026-12-15T00:20:00.000Z',
      tsaRequestBlob: null,
      tsaResponseBlob: new TextEncoder().encode(`TSR:${hex(text)}`),
      tsaSerial: '0a1b',
    };
  }
  async verify(payload: Uint8Array, response: Uint8Array | null) {
    return (await this.verifyDetailed(payload, response)).ok;
  }
  async verifyDetailed(payload: Uint8Array, response: Uint8Array | null) {
    const text = new TextDecoder().decode(payload);
    this.geprueft.push(text);
    const ok = response !== null && new TextDecoder().decode(response) === `TSR:${hex(text)}`;
    return { ok: ok && !this.ohneAnker, trustAnchored: ok && !this.ohneAnker };
  }
}

/** Attrappe des Leases (beanspruche/bestaetigen/freigeben über $queryRaw/$executeRaw). */
function leaseDb(zustand: {
  frei: boolean;
  freigaben: number;
  freigabeFehler?: Error;
  /** Der andere Lauf gibt den Lease frei, nachdem dieser ihn einmal belegt vorfand. */
  freiNachAbweisung?: boolean;
}): FibuZeitstempelDeps['db'] {
  const akteurId = randomUUID();
  return {
    tenant: { findMany: async () => [{ id: TENANT }] },
    // beanspruche: Werte tenantId, halter, ttl; den eigenen Halter zurückgeben, wenn frei.
    $queryRaw: async (_s: TemplateStringsArray, ...werte: unknown[]) => {
      if (zustand.frei) return [{ akteurId, halter: werte[1] }];
      if (zustand.freiNachAbweisung) zustand.frei = true;
      return [{ akteurId, halter: randomUUID() }];
    },
    $executeRaw: async (s: TemplateStringsArray) => {
      if (s.join('?').includes('lauf_halter = NULL')) {
        if (zustand.freigabeFehler) throw zustand.freigabeFehler;
        zustand.freigaben += 1;
      }
      return 1;
    },
  } as unknown as FibuZeitstempelDeps['db'];
}

describe('fibu-zeitstempel (E13)', () => {
  const fibu = new FakeFibu();
  type LogFn = (obj: Record<string, unknown>, msg: string) => void;
  let log: { info: Mock<LogFn>; warn: Mock<LogFn>; error: Mock<LogFn> };
  let tsa: FakeTsa;
  let lease: Parameters<typeof leaseDb>[0];
  let istAktiv: boolean;
  let tsaUrl: string | null;
  let tsaAufrufe: number;
  let gescheitert: Gescheiterte;

  beforeAll(() => fibu.starten());
  afterAll(() => fibu.stoppen());
  beforeEach(() => {
    log = { info: vi.fn<LogFn>(), warn: vi.fn<LogFn>(), error: vi.fn<LogFn>() };
    tsa = new FakeTsa();
    lease = { frei: true, freigaben: 0 };
    istAktiv = true;
    tsaUrl = 'https://nutzer:geheim@tsa.example.test/rfc3161?token=abc#x';
    tsaAufrufe = 0;
    gescheitert = new Gescheiterte();
    fibu.anfragen = [];
    fibu.siegel = [
      { mandantId: MANDANT_A, siegelNummer: 1, siegelHash: hex('a1') },
      { mandantId: MANDANT_B, siegelNummer: 1, siegelHash: hex('b1') },
      { mandantId: MANDANT_A, siegelNummer: 2, siegelHash: hex('a2') },
    ];
  });

  function deps(o: Partial<FibuZeitstempelDeps> = {}): FibuZeitstempelDeps {
    return {
      db: leaseDb(lease),
      istAktiv: async () => istAktiv,
      zeitstempeldienst: () => zeitstempeldienstUeber(fibu.client()),
      tsa: async (): Promise<ResolvedTsa> => {
        tsaAufrufe += 1;
        return { port: tsa, url: tsaUrl, source: 'tenant' };
      },
      gescheitert,
      log,
      ...o,
    };
  }
  const ablieferungen = () => fibu.anfragen.filter((a) => a.methode === 'POST');
  const logText = () =>
    JSON.stringify([...log.info.mock.calls, ...log.warn.mock.calls, ...log.error.mock.calls]);

  it('stempelt genau den Stempelwert, prüft gegen die Anker und liefert ab', async () => {
    const ergebnis = await stempleFibuSiegel(deps());
    expect(ergebnis).toMatchObject({ tenants: 1, offen: 3, gestempelt: 3, fehler: 0 });
    expect(tsa.gestempelt).toEqual(
      fibu.siegel.map((s) => SIEGEL_STEMPELWERT_PRAEFIX + s.siegelHash),
    );
    expect(tsa.geprueft).toEqual(tsa.gestempelt);
    // Abruf mit Grenze, dann je Siegel eine Ablieferung als Systemakteur ohne cli.
    expect(fibu.anfragen[0]).toMatchObject({
      methode: 'GET',
      pfad: '/v1/system/pruefkette/siegel?limit=50',
    });
    for (const a of fibu.anfragen) {
      expect(a.claims).toMatchObject({ tnt: TENANT, knd: 'SYSTEM' });
      expect(a.claims).not.toHaveProperty('cli');
    }
    const erste = ablieferungen()[0]!.body as Record<string, unknown>;
    expect(erste).toEqual({
      mandantId: MANDANT_A,
      siegelNummer: 1,
      // Ohne Zugangsdaten, Query und Fragment: fibu speichert nur die Angabe.
      anbieter: 'https://tsa.example.test/rfc3161',
      antwort: Buffer.from(`TSR:${hex(SIEGEL_STEMPELWERT_PRAEFIX + hex('a1'))}`).toString('base64'),
    });
    expect(fibu.siegel.every((s) => s.antwort !== undefined)).toBe(true);
    expect(lease.freigaben).toBe(1);
    // Zweiter Lauf: nichts offen, keine TSA.
    tsaAufrufe = 0;
    expect(await stempleFibuSiegel(deps())).toMatchObject({ offen: 0, gestempelt: 0 });
    expect(tsaAufrufe).toBe(0);
    expect(logText()).not.toMatch(new RegExp(`${MANDANT_A}|${hex('a1')}|geheim|tsa\\.example`));
  });

  it('ohne offene Siegel löst der Lauf keine TSA auf', async () => {
    fibu.siegel = [];
    expect(await stempleFibuSiegel(deps())).toMatchObject({ tenants: 1, offen: 0, fehler: 0 });
    expect(tsaAufrufe).toBe(0);
    expect(ablieferungen()).toEqual([]);
  });

  it('Wiederholung derselben Antwort ist idempotent; eine andere ergibt 409 und zählt nur dieses Siegel', async () => {
    // Siegel A1 hat in fibu schon dieselbe Antwort (verlorene Quittung), B1 eine andere.
    const gleich = Buffer.from(`TSR:${hex(SIEGEL_STEMPELWERT_PRAEFIX + hex('a1'))}`).toString(
      'base64',
    );
    // fibu listet nur Siegel ohne Zeitstempel; die Fälle entstehen zwischen Abruf und Ablieferung.
    const dienst = zeitstempeldienstUeber(fibu.client());
    const ergebnis = await stempleFibuSiegel(
      deps({
        zeitstempeldienst: () => ({
          offen: async (akteur, limit) => {
            const liste = await dienst.offen(akteur, limit);
            fibu.siegel[0]!.antwort = gleich;
            fibu.siegel[1]!.antwort = Buffer.from('anders').toString('base64');
            return liste;
          },
          abliefern: dienst.abliefern,
        }),
      }),
    );
    expect(ergebnis).toMatchObject({ offen: 3, gestempelt: 1, wiederholt: 1, schonGestempelt: 1 });
    expect(ergebnis.fehler).toBe(0);
    expect(rueckstandVon(ergebnis)).toBe(0);
  });

  it('lokaler Entwicklungsstempel: nichts abgeliefert, Siegel bleiben offen', async () => {
    tsa = new FakeTsa('local');
    expect(await stempleFibuSiegel(deps())).toMatchObject({ ohneTsa: 1, gestempelt: 0, fehler: 0 });
    expect(tsa.gestempelt).toEqual([]);
    expect(ablieferungen()).toEqual([]);
    expect(log.warn).toHaveBeenCalledWith(
      expect.objectContaining({ tenantId: TENANT, offen: 3 }),
      expect.stringContaining('keine externe TSA'),
    );
  });

  it('TSA gestört: Fehler, Lauf des Tenants endet nach dem ersten Siegel', async () => {
    tsa.stoerung = true;
    const gestoert = await stempleFibuSiegel(deps());
    expect(gestoert).toMatchObject({ fehler: 1, gestempelt: 0 });
    // Rückstand für /staff/admin/jobs: alle drei gelesenen Siegel bleiben offen.
    expect(rueckstandVon(gestoert)).toBe(3);
    expect(ablieferungen()).toEqual([]);
    expect(lease.freigaben).toBe(1);
    // Der nächste Lauf stempelt nach.
    tsa.stoerung = false;
    expect(await stempleFibuSiegel(deps())).toMatchObject({ gestempelt: 3, fehler: 0 });
  });

  it('nicht gegen die Anker gültige Antwort wird nie abgeliefert', async () => {
    tsa.ohneAnker = true;
    expect(await stempleFibuSiegel(deps())).toMatchObject({ fehler: 1, gestempelt: 0 });
    expect(tsa.gestempelt).toHaveLength(1);
    expect(ablieferungen()).toEqual([]);
    expect(log.error).toHaveBeenCalledWith(
      expect.objectContaining({ tenantId: TENANT, siegelNummer: 1 }),
      expect.stringContaining('Vertrauensanker'),
    );
  });

  // FP-A9-12: Bis zum 22.12.2026 beendete eine Ablehnung den Lauf; jeder
  // folgende begann wieder mit demselben Siegel, die späteren blieben offen.
  it('FP-A9-12: Ablehnung durch fibu (400) nennt den Prüfcode und betrifft wie 404 nur das Siegel', async () => {
    fibu.siegel[0]!.immerAblehnen = true;
    const abgelehnte = await stempleFibuSiegel(deps());
    expect(fibu.siegel.map((s) => s.antwort !== undefined)).toEqual([false, true, true]);
    expect(abgelehnte).toMatchObject({ offen: 3, fehler: 1, abgelehnt: 1, gestempelt: 2 });
    expect(rueckstandVon(abgelehnte)).toBe(1);
    // Das abgelehnte Siegel bleibt offen und wird im nächsten Lauf erneut versucht.
    delete fibu.siegel[0]!.immerAblehnen;
    expect(await stempleFibuSiegel(deps())).toMatchObject({ offen: 1, gestempelt: 1, fehler: 0 });
    fibu.siegel.forEach((s) => delete s.antwort);
    expect(log.warn).toHaveBeenCalledWith(
      expect.objectContaining({ pruefcodes: 'ZEITSTEMPEL_ZEIT_UNPLAUSIBEL', siegelNummer: 1 }),
      expect.stringContaining('Ablieferung gescheitert'),
    );
    expect(logText()).not.toContain(MANDANT_A);
    // 404: Siegel verschwindet zwischen Abruf und Ablieferung, die übrigen laufen weiter.
    const dienst = zeitstempeldienstUeber(fibu.client());
    const ergebnis = await stempleFibuSiegel(
      deps({
        zeitstempeldienst: () => ({
          offen: async (akteur, limit) => {
            const liste = await dienst.offen(akteur, limit);
            fibu.siegel = fibu.siegel.slice(1);
            return liste;
          },
          abliefern: dienst.abliefern,
        }),
      }),
    );
    expect(ergebnis).toMatchObject({ offen: 3, gestempelt: 2, fehler: 1 });
  });

  it('FP-A9-12: mehrere Ablehnungen in Folge beenden den Lauf; der nächste beginnt mit den übrigen', async () => {
    const abgewiesen = Array.from({ length: FIBU_ABLEHNUNGEN_IN_FOLGE + 1 }, (_, i) => ({
      mandantId: MANDANT_B,
      siegelNummer: 10 + i,
      siegelHash: hex(`b${10 + i}`),
      immerAblehnen: true,
    }));
    fibu.siegel = [...abgewiesen, ...fibu.siegel];
    expect(await stempleFibuSiegel(deps())).toMatchObject({
      abgelehnt: FIBU_ABLEHNUNGEN_IN_FOLGE,
      gestempelt: 0,
    });
    expect(ablieferungen()).toHaveLength(FIBU_ABLEHNUNGEN_IN_FOLGE);
    expect(log.error).toHaveBeenCalledWith(
      { tenantId: TENANT, inFolge: FIBU_ABLEHNUNGEN_IN_FOLGE },
      expect.stringContaining('mehrere Siegel in Folge'),
    );
    // Die abgelehnten Siegel stehen weiter vorn in der Liste, kommen aber zuletzt dran.
    expect(await stempleFibuSiegel(deps())).toMatchObject({ gestempelt: 3 });
  });

  // Bis zum 23.12.2026 beendete ein Siegel, an dem fibu immer scheitert, jeden Lauf als erstes.
  it('FP-A9-12: Ein Siegel, an dem fibu immer scheitert (503), hält die späteren nicht auf', async () => {
    fibu.siegel[0]!.immerGestoert = true;
    fibu.siegel[1]!.immerGestoert = true;
    const gestempelt = () => fibu.siegel.map((s) => s.antwort !== undefined);
    // Ein Ausfall beendet den Lauf weiterhin; der nächste beginnt mit einem anderen Siegel.
    for (let i = 0; i < 2; i += 1) {
      expect(await stempleFibuSiegel(deps())).toMatchObject({ fehler: 1, gestempelt: 0 });
    }
    expect(await stempleFibuSiegel(deps())).toMatchObject({ fehler: 1, gestempelt: 1 });
    expect(gestempelt()).toEqual([false, false, true]);
    // Auch untereinander: Das zweite ist wieder in Ordnung und wartet nicht auf das erste.
    delete fibu.siegel[1]!.immerGestoert;
    for (let i = 0; i < 2; i += 1) await stempleFibuSiegel(deps());
    expect(gestempelt()).toEqual([false, true, true]);
  });

  it('fibu gestört: Lauf endet beim ersten Siegel, keine weitere TSA-Anfrage', async () => {
    const dienst = zeitstempeldienstUeber(fibu.client());
    const ergebnis = await stempleFibuSiegel(
      deps({
        zeitstempeldienst: () => ({
          offen: dienst.offen,
          abliefern: async (akteur, ablieferung) => {
            await fibu.stoppen();
            return dienst.abliefern(akteur, ablieferung);
          },
        }),
      }),
    );
    await fibu.starten();
    expect(ergebnis).toMatchObject({ fehler: 1, abgelehnt: 0, gestempelt: 0 });
    expect(tsa.gestempelt).toHaveLength(1);
  });

  it('Lease eines anderen Laufs, Modul aus oder fibu nicht konfiguriert: keine Anfrage', async () => {
    lease.frei = false;
    expect(await stempleFibuSiegel(deps({ leaseWartenMs: 20 }))).toMatchObject({
      tenants: 1,
      gesperrt: 1,
    });
    lease.frei = true;
    istAktiv = false;
    expect(await stempleFibuSiegel(deps())).toMatchObject({ tenants: 0 });
    istAktiv = true;
    expect(await stempleFibuSiegel(deps({ zeitstempeldienst: () => null }))).toMatchObject({
      tenants: 0,
    });
    expect(fibu.anfragen).toEqual([]);
    expect(tsaAufrufe).toBe(0);
  });

  it('FP-G2-N01: wartet auf den Lease; übersprungener Lauf und gescheiterte Freigabe stehen im Log', async () => {
    lease = { frei: false, freigaben: 0, freiNachAbweisung: true };
    expect(await stempleFibuSiegel(deps())).toMatchObject({ gesperrt: 0, gestempelt: 3 });
    expect(log.warn).not.toHaveBeenCalled();

    lease = { frei: false, freigaben: 0 };
    await stempleFibuSiegel(deps({ leaseWartenMs: 20 }));
    expect(log.warn).toHaveBeenCalledWith(
      { tenantId: TENANT, wartenMs: 20 },
      'fibu-zeitstempel: Lauf übersprungen, ein anderer fibu-Job arbeitet noch',
    );

    lease = { frei: true, freigaben: 0, freigabeFehler: new TypeError('Verbindung getrennt') };
    expect(await stempleFibuSiegel(deps())).toMatchObject({ fehler: 0, offen: 0 });
    expect(log.warn).toHaveBeenCalledWith(
      { tenantId: TENANT, fehler: 'TypeError' },
      'fibu-zeitstempel: Lease nicht freigegeben, er läuft in höchstens zwei Minuten ab',
    );
  });

  it('Adresse der TSA ohne http(s): Fehler, nichts abgeliefert', async () => {
    tsaUrl = 'ftp://tsa.example.test/';
    expect(await stempleFibuSiegel(deps())).toMatchObject({ fehler: 1, gestempelt: 0 });
    expect(tsa.gestempelt).toEqual([]);
  });

  it('anbieterVon: nur http(s), ohne Zugangsdaten, Query und Fragment, höchstens 500 Zeichen', () => {
    expect(anbieterVon('http://timestamp.globalsign.com/tsa/r6advanced1')).toBe(
      'http://timestamp.globalsign.com/tsa/r6advanced1',
    );
    expect(anbieterVon('https://a:b@tsa.example.test:8443/p?q=1#f')).toBe(
      'https://tsa.example.test:8443/p',
    );
    expect(anbieterVon('http://tsa.swisscom.com/CN=Swisscom%20Root%20CA%202')).toBe(
      'http://tsa.swisscom.com/CN=Swisscom%20Root%20CA%202',
    );
    expect(anbieterVon(null)).toBeNull();
    expect(anbieterVon('kein url')).toBeNull();
    expect(anbieterVon('ftp://tsa.example.test/')).toBeNull();
    expect(anbieterVon(`https://tsa.example.test/${'x'.repeat(500)}`)).toBeNull();
  });
});
