// =============================================================================
// fibu-Anbindung F5: Worker fibu-abholung gegen echtes PostgreSQL (Owner wie im
// Worker, Tenant-Transaktionen, Trigger, CHECKs, eindeutige Schlüssel) und
// einen lokalen Fake-fibu-Server mit dem echten FibuClient (Muster:
// fibu-client-Tests, tcms-nachrichten-db.test.ts). Der Object Store ist eine
// Attrappe (Vorbereiten und Schreiben); Journal, settle_storage_intent,
// Dokument, Bindung, Abholstand und Audit sind echt.
//
// Belegt: nur /v1/system/abholung…, Bestätigung knd SYSTEM mit fester ID je
// Tenant, ohne cli, geprüft mit dem Code des Dienstes (pruefeAkteur);
// Ablage wie ein Upload (Stufe GOBD, Klassifikation und Frist aus der
// Ablageklasse, Journal REFERENCED, Prüfeintrag SYSTEM), Bestätigung mit
// Dokument, Version, SHA-256 und Ablageklasse; Idempotenz über die Abhol-ID
// (Absturz bzw. gescheiterte Bestätigung zwischen Ablage und Bestätigung, zwei
// gleichzeitige Ablagen, Nachführung ohne erneuten Abruf); eine Datei ohne
// Ablageklasse weist der strenge Client ab (Vertrag); unbekannte Klasse am
// Vertrag vorbei → endgültig abgewiesen, ohne Download, an fibu gemeldet
// (KLASSE_UNBEKANNT); Nachricht → zurückgestellt; Mandant nicht aktiv →
// zurückgestellt; Virenfund, abweichende Datei und zu groß (MAX_ABHOLUNG_BYTES
// des Vertrags) → abgewiesen, an fibu gemeldet (SCHADSOFTWARE,
// HASH_ABWEICHUNG, ZU_GROSS) und nie wieder geholt; gescheiterte Meldung →
// der nächste Lauf meldet erneut; 409
// VORGANG_ABGESCHLOSSEN bzw. 404 → Bindung freigegeben mit Grund, Dokument
// bleibt; Gate; nie Dateiname, Betreff, Text oder Mandanten-ID im Log; ist die
// Speicherabsicht beim Freigeben nicht mehr offen, journalisiert die gemeinsame
// Kompensation (@taxtronik/db/storage-intent) das Objekt, die Meldung steht nur
// im Journal.
//
// FP-A5-02, FP-A9-02: Zurückgestellte Einträge halten die übrigen nicht auf: Der
// Lauf blättert mit `nach` bis zum Ende der Liste (Zeitbudget, Fortsetzung im
// nächsten Lauf, unbekannte Fortsetzung = von vorn), meldet vorher den Zustand
// der Mandanten (echter meldeZustaende) und weist den Rückstand aus.
//
// Fachkatalog: FIBU-NACHWEIS-001
// =============================================================================

import { createHash, generateKeyPairSync, randomBytes, randomUUID } from 'node:crypto';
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

import { anwendungAbgewiesen, dbAbgewiesen } from '@taxtronik/db/testing/db-fehler';
import { EvidenceService, LocalTimestampAdapter } from '@taxtronik/evidence';
import {
  AKTEUR_HEADER,
  DATEI_KOPF_HEADER,
  AbholungAntwortSchema,
  AbholungQuerySchema,
  MAX_ABHOLUNG_BYTES,
  MandantStammdatenBodySchema,
  bodySha256,
  pruefeAkteur,
} from '@taxtronik/fibu-contract';
import { FibuClient, NUR_SYSTEMAKTEUR } from '@taxtronik/fibu-client';
import { retentionUntilForYears, UploadRejectedError } from '@taxtronik/storage';
import { prismaOwner } from '../../prisma-owner';
import {
  createActiveClientFixture,
  createClientFixture,
  createStaffFixture,
  createTenantFixture,
} from '../../__tests__/app-role-db';
import { withWorkerTenantContext } from '../../tenant-context';
import { ABLAGE_JE_KLASSE, type Ablageklasse } from '../../fibu/ablageklasse';
import { konsolenSpeicher, legeDateiAb, type AbholSpeicher } from '../../fibu/ablage';
import {
  abholdienstUeber,
  stammdatendienstUeber,
  type AbholEintrag,
  type FibuAbholdienst,
} from '../../fibu/dienst';
import { FIBU_SYSTEMAKTEUR_NAME } from '../../fibu/systemakteur';
import { Gescheiterte } from '../../fibu/ausfall';
import {
  FIBU_ABHOL_BUDGET_MS,
  FIBU_ABHOL_LIMIT,
  holeFibuAbholungenAb,
  type FibuAbholDeps,
} from '../fibu-abholung';
import { meldeZustaende, type GesendeteStaende } from '../fibu-stammdaten';

const describeDb = enabled ? describe : describe.skip;

const VIRUS = Buffer.from('X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR');
const BETREFF = 'Betreff mit Geheimnis Talwind';
const TEXT = 'Vertraulicher Nachrichtentext Talwind';
const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex');

interface Datei {
  bytes: Buffer;
  /** Abweichender Kopf (SHA-256 bzw. Größe) gegenüber dem Eintrag. */
  kopf?: Partial<{
    sha256: string;
    bytes: number;
    dateiname: string;
    mime: string;
    klasse: string;
  }>;
}
type Verhalten = 'OK' | '409' | '404' | '503';

/** Lokaler fibu-Dienst: Abholtabelle, Datei-Antworten, Bestätigungen; prüft jede Bestätigung. */
class FakeFibu {
  eintraege: AbholEintrag[] = [];
  dateien = new Map<string, Datei>();
  verhalten = new Map<string, Verhalten[]>();
  bestaetigt = new Map<string, unknown>();
  /** Abweisungen der Konsole (Grund des Vertrags). */
  abgewiesen = new Map<string, string>();
  /** Verhalten je Abweisung (Standard OK). */
  abweisungVerhalten = new Map<string, Verhalten[]>();
  /** Einträge, die der Dienst ohne Ablageklasse liefert (Vertragsverletzung). */
  ohneKlasse = new Set<string>();
  /** Gemeldeter Zustand je Mandant, den fibu führt (Stammdaten, FP-V5-N01). */
  zustand = new Map<string, 'aktiv' | 'ruht'>();
  anfragen: Array<{ methode: string; target: string; claims: Record<string, unknown> }> = [];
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

  /** Dienst-Token und Bestätigung mit dem Code des Dienstes prüfen; Claims oder `null`. */
  private pruefe(req: IncomingMessage, body: Buffer): Record<string, unknown> | null {
    if (req.headers.authorization !== `Bearer ${this.token}`) return null;
    const geprueft = pruefeAkteur(String(req.headers[AKTEUR_HEADER] ?? ''), {
      schluessel: new Map([['kk-test', this.schluessel.publicKey]]),
      jetzt: new Date(),
      anfrage: { methode: req.method ?? '', pfad: req.url ?? '', bodySha256: bodySha256(body) },
    });
    return geprueft.ok ? (geprueft.claims as Record<string, unknown>) : null;
  }

  private antworte(req: IncomingMessage, body: Buffer, res: ServerResponse) {
    const target = req.url ?? '';
    const methode = req.method ?? '';
    const claims = this.pruefe(req, body);
    if (!claims) {
      this.json(res, 401, { ok: false, fehler: { code: 'NICHT_AUTHENTIFIZIERT' } });
      return;
    }
    this.anfragen.push({ methode, target, claims });
    const pfad = new URL(target, 'http://x').pathname;
    const teil = pfad.split('/');
    const id = teil[4] ?? '';
    if (methode === 'GET' && pfad === '/v1/system/abholung') this.liste(res, target);
    else if (methode === 'PUT' && teil[2] === 'mandanten') this.mandant(res, teil[3] ?? '', body);
    else if (methode === 'GET' && teil[5] === 'datei' && this.dateien.has(id)) this.datei(res, id);
    else if (methode === 'POST' && teil[5] === 'bestaetigung') this.bestaetigung(res, id, body);
    else if (methode === 'POST' && teil[5] === 'abweisung') this.abweisung(res, id, body);
    else this.json(res, 404, { ok: false, fehler: { code: 'NICHT_GEFUNDEN' } });
  }

  /** Wie offeneAbholungen in fibu: `nach` auch hinter einem erledigten Eintrag, unbekannt = 400. */
  private liste(res: ServerResponse, target: string) {
    const query = Object.fromEntries(new URL(target, 'http://x').searchParams);
    const { limit, nach } = AbholungQuerySchema.parse(query);
    const ab = nach === undefined ? 0 : this.eintraege.findIndex((e) => e.id === nach) + 1;
    if (nach !== undefined && ab === 0) {
      this.json(res, 400, {
        ok: false,
        fehler: { code: 'UNGUELTIG', felder: { nach: ['WERT_UNZULAESSIG'] } },
      });
      return;
    }
    const offen = this.eintraege
      .slice(ab)
      .filter(
        (e) =>
          !this.bestaetigt.has(e.id) &&
          !this.abgewiesen.has(e.id) &&
          this.zustand.get(e.mandantId) !== 'ruht',
      )
      .slice(0, Number(limit ?? 100));
    const vertragsgemaess = AbholungAntwortSchema.parse({ eintraege: offen }).eintraege;
    const eintraege = vertragsgemaess.map((e) => {
      if (!this.ohneKlasse.has(e.id) || e.art !== 'DATEI') return e;
      const { klasse: _klasse, ...rest } = e;
      return rest;
    });
    this.json(res, 200, { ok: true, daten: { eintraege } });
  }

  /** Stammdaten: Zustand eines Mandanten, den fibu führt; `ruht` legt nie an. */
  private mandant(res: ServerResponse, mandantId: string, body: Buffer) {
    const daten = MandantStammdatenBodySchema.parse(JSON.parse(body.toString('utf8')));
    if (!this.zustand.has(mandantId)) {
      this.json(res, 404, { ok: false, fehler: { code: 'NICHT_GEFUNDEN' } });
      return;
    }
    this.zustand.set(mandantId, daten.zustand ?? 'aktiv');
    const geaendertAm = new Date().toISOString();
    this.json(res, 200, { ok: true, daten: { mandantId, neu: false, geaendertAm } });
  }

  private datei(res: ServerResponse, id: string) {
    const e = this.eintraege.find((x) => x.id === id) as Extract<AbholEintrag, { art: 'DATEI' }>;
    const d = this.dateien.get(id)!;
    const kopf = {
      dateiname: e.dateiname,
      mime: e.mime,
      bytes: d.bytes.byteLength,
      sha256: sha(d.bytes),
      klasse: e.klasse,
      ...d.kopf,
    };
    res.writeHead(200, {
      'content-type': e.mime,
      'x-request-id': '11111111-2222-4333-8444-555555555555',
      [DATEI_KOPF_HEADER]: Buffer.from(JSON.stringify(kopf), 'utf8').toString('base64url'),
    });
    res.end(d.bytes);
  }

  /** Bestätigung: idempotent mit derselben Referenz, 409 mit einer anderen. */
  private bestaetigung(res: ServerResponse, id: string, body: Buffer) {
    const verhalten = this.verhalten.get(id)?.shift() ?? 'OK';
    if (verhalten === '503') {
      this.json(res, 503, { ok: false, fehler: { code: 'ZEITLIMIT' } });
      return;
    }
    if (verhalten === '404' || !this.eintraege.some((e) => e.id === id)) {
      this.json(res, 404, { ok: false, fehler: { code: 'NICHT_GEFUNDEN' } });
      return;
    }
    const vorher = this.bestaetigt.get(id);
    const neu = JSON.parse(body.toString('utf8')) as unknown;
    if (verhalten === '409' || (vorher && JSON.stringify(vorher) !== JSON.stringify(neu))) {
      this.json(res, 409, {
        ok: false,
        fehler: { code: 'KONFLIKT', konflikt: 'VORGANG_ABGESCHLOSSEN', meldung: TEXT },
      });
      return;
    }
    this.bestaetigt.set(id, neu);
    this.json(res, 200, { ok: true, daten: { id, bestaetigtAm: new Date().toISOString() } });
  }

  /** Abweisung wie weiseAbholungAb in fibu: idempotent bei gleichem Grund, sonst 409. */
  private abweisung(res: ServerResponse, id: string, body: Buffer) {
    const verhalten = this.abweisungVerhalten.get(id)?.shift() ?? 'OK';
    if (verhalten === '503') {
      this.json(res, 503, { ok: false, fehler: { code: 'ZEITLIMIT' } });
      return;
    }
    if (!this.eintraege.some((e) => e.id === id)) {
      this.json(res, 404, { ok: false, fehler: { code: 'NICHT_GEFUNDEN' } });
      return;
    }
    const { grund } = JSON.parse(body.toString('utf8')) as { grund: string };
    const vorher = this.abgewiesen.get(id);
    if (this.bestaetigt.has(id) || (vorher !== undefined && vorher !== grund)) {
      this.json(res, 409, {
        ok: false,
        fehler: { code: 'KONFLIKT', konflikt: 'VORGANG_ABGESCHLOSSEN', meldung: TEXT },
      });
      return;
    }
    this.abgewiesen.set(id, grund);
    this.json(res, 200, { ok: true, daten: { id, abgewiesenAm: new Date().toISOString() } });
  }
}

/**
 * Abholdienst, der einzelnen Einträgen nach der Prüfung des Clients eine
 * unbekannte Klasse gibt (zweite Schranke der Konsole hinter dem Vertrag).
 */
function mitFremderKlasse(dienst: FibuAbholdienst, ids: ReadonlySet<string>): FibuAbholdienst {
  return {
    ...dienst,
    holen: async (akteur, limit, nach) =>
      (await dienst.holen(akteur, limit, nach)).map((e) =>
        ids.has(e.id) ? ({ ...e, klasse: 'BILLBEE_BELEG' } as unknown as AbholEintrag) : e,
      ),
  };
}

describeDb('fibu-abholung gegen PostgreSQL und einen Fake-fibu-Server', () => {
  let tenantId = '';
  let mandantId = '';
  let inaktivId = '';
  const fibu = new FakeFibu();
  const evidence = new EvidenceService(new LocalTimestampAdapter());
  type LogFn = (obj: Record<string, unknown>, msg: string) => void;
  let log: { info: Mock<LogFn>; warn: Mock<LogFn>; error: Mock<LogFn> };
  let vorbereitet: Array<{ classification: string; retentionYears: number }>;
  let schreibFehler: Error | null;
  let istAktiv = true;
  let fortsetzung = new Map<string, string>();
  let gesendet: GesendeteStaende = new Map();

  /** Object Store als Attrappe (Vorbereiten, Schreiben); Journal und Freigabe echt (Owner). */
  function speicher(): AbholSpeicher {
    const echt = konsolenSpeicher(prismaOwner, log, async ({ prepared: p }) => {
      if (schreibFehler) throw schreibFehler;
      return {
        targetBucket: p.targetBucket,
        targetKey: p.targetKey,
        storageVersionId: `v-${randomUUID()}`,
        sha256: p.sha256,
        sizeBytes: p.sizeBytes,
        immutable: p.immutable,
        retentionUntil: p.retentionUntil,
        detectedMime: null,
      };
    });
    return {
      ...echt,
      vorbereiten: async ({ bytes, tenantId: t, classification, retentionYears }) => {
        vorbereitet.push({ classification, retentionYears });
        if (bytes.includes(VIRUS)) throw new UploadRejectedError('INFECTED', 'Testvirus');
        return {
          tier: 'GOBD',
          tenantId: t,
          targetBucket: 'gobd-test',
          targetKey: `tenants/${t}/gobd/2026/12/${randomUUID()}.bin`,
          sha256: createHash('sha256').update(bytes).digest(),
          sizeBytes: BigInt(bytes.byteLength),
          immutable: true,
          retentionUntil: retentionUntilForYears(retentionYears),
          detectedMime: null,
        };
      },
    };
  }

  function deps(dienst: FibuAbholdienst = abholdienstUeber(fibu.client())): FibuAbholDeps {
    return {
      db: prismaOwner,
      runAtomic: (t, fn) => withWorkerTenantContext(t, fn),
      istAktiv: async () => istAktiv,
      abholdienst: () => dienst,
      // Die Meldung der Zustände prüfen die Fälle zu FP-A5-02 (mitZustand).
      meldeZustand: async () => ({ gesendet: 0, fehler: 0 }),
      fortsetzung,
      speicher: speicher(),
      audit: (tx, event) => evidence.record(tx, event),
      log,
    };
  }

  /** Wie im Worker: Zustand der Mandanten vor dem Abruf mit dem echten Kern melden. */
  function mitZustand(d: FibuAbholDeps = deps()): FibuAbholDeps {
    return {
      ...d,
      meldeZustand: (abhollauf) =>
        meldeZustaende(
          {
            db: prismaOwner,
            runAtomic: d.runAtomic,
            istAktiv: d.istAktiv,
            stammdatendienst: () => stammdatendienstUeber(fibu.client()),
            gesendet,
            fortsetzung: new Map(),
            gescheitert: new Gescheiterte(),
            log,
          },
          abhollauf,
        ),
    };
  }

  const lauf = (d?: FibuAbholDeps) => holeFibuAbholungenAb(d ?? deps(), { tenantId });

  function datei(
    klasse: Ablageklasse,
    ueber: Partial<Extract<AbholEintrag, { art: 'DATEI' }>> = {},
    bytes: Buffer = randomBytes(64),
  ): Extract<AbholEintrag, { art: 'DATEI' }> {
    const eintrag = {
      id: randomUUID(),
      art: 'DATEI',
      mandantId,
      erzeugtAm: new Date().toISOString(),
      quelle: 'RECHNUNG_PDF',
      klasse,
      dateiname: `Rechnung Beispiel GmbH ${randomBytes(3).toString('hex')}.pdf`,
      mime: 'application/pdf',
      bytes: bytes.byteLength,
      sha256: sha(bytes),
      bezug: { art: 'BELEG', id: randomUUID() },
      ...ueber,
    } as const satisfies AbholEintrag;
    fibu.eintraege.push(eintrag);
    fibu.dateien.set(eintrag.id, { bytes });
    return eintrag;
  }

  const stand = (abholungId: string) =>
    prismaOwner.fibuAbholung.findUnique({
      where: { tenantId_abholungId: { tenantId, abholungId } },
      include: { documentReference: true },
    });
  const dokumenteZu = (abholungId: string) =>
    prismaOwner.fibuDocumentReference.count({ where: { tenantId, fibuAbholungId: abholungId } });
  const anfragenZu = (id: string, art: 'datei' | 'bestaetigung' | 'abweisung') =>
    fibu.anfragen.filter((a) => a.target.includes(`/${id}/${art}`)).length;

  beforeAll(async () => {
    await fibu.starten();
    tenantId = await createTenantFixture(prismaOwner, 'fibu-abholung');
    const staff = await createStaffFixture(prismaOwner, tenantId, {
      name: 'pruefer',
      role: 'ADMIN',
    });
    mandantId = await createActiveClientFixture(prismaOwner, tenantId, staff, 'Beispiel GmbH');
    inaktivId = await createClientFixture(prismaOwner, tenantId, 'Muster KG');
  });

  afterAll(async () => {
    await fibu.stoppen();
  });

  beforeEach(() => {
    fibu.eintraege = [];
    fibu.dateien.clear();
    fibu.verhalten.clear();
    fibu.bestaetigt.clear();
    fibu.abgewiesen.clear();
    fibu.abweisungVerhalten.clear();
    fibu.ohneKlasse.clear();
    fibu.zustand.clear();
    fibu.anfragen = [];
    fortsetzung = new Map();
    gesendet = new Map();
    vorbereitet = [];
    schreibFehler = null;
    istAktiv = true;
    log = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
  });

  it('legt Dateien wie einen Upload ab und bestätigt mit Dokument, Version und SHA-256', async () => {
    const rechnung = datei('RECHNUNG_AUSGANG');
    const export_ = datei('EXPORT_DATEV', {
      quelle: 'EXPORT',
      bezug: { art: 'EXPORT', id: randomUUID() },
    });
    const ergebnis = await lauf();
    expect(ergebnis).toMatchObject({
      tenants: 1,
      abgerufen: 2,
      abgelegt: 2,
      bestaetigt: 2,
      fehler: 0,
    });
    expect(vorbereitet).toEqual([
      { classification: 'GOBD_INVOICE', retentionYears: 8 },
      { classification: 'GOBD_TAX', retentionYears: 10 },
    ]);
    const akteur = await prismaOwner.fibuSystemakteur.findUniqueOrThrow({ where: { tenantId } });
    for (const [eintrag, klasse] of [
      [rechnung, 'RECHNUNG_AUSGANG'],
      [export_, 'EXPORT_DATEV'],
    ] as const) {
      const z = (await stand(eintrag.id))!;
      expect(z).toMatchObject({ status: 'BESTAETIGT', grund: null });
      const ref = z.documentReference!;
      expect(ref).toMatchObject({
        fibuSubject: 'ABHOLUNG',
        fibuAblageklasse: klasse,
        fibuQuelle: eintrag.quelle,
        fibuBezugArt: eintrag.bezug.art,
        fibuBezugId: eintrag.bezug.id,
        createdBy: akteur.akteurId,
        releasedAt: null,
      });
      expect(ref.fibuAngenommenAm).not.toBeNull();
      expect(Buffer.from(ref.sha256).toString('hex')).toBe(eintrag.sha256);
      const dok = await prismaOwner.document.findUniqueOrThrow({
        where: { id: ref.documentId },
        include: { versions: true },
      });
      const ablage = ABLAGE_JE_KLASSE[klasse];
      expect(dok).toMatchObject({
        clientId: mandantId,
        title: eintrag.dateiname,
        classification: ablage.classification,
        mimeType: eintrag.mime,
        ownerStaffId: null,
        // E3 (K-T02): Eingangsweg Abholung.
        origin: 'FIBU_PICKUP',
      });
      expect(dok.retentionUntil).toEqual(retentionUntilForYears(ablage.retentionYears));
      expect(dok.sharedWithClientAt !== null).toBe(ablage.imPortal);
      expect(dok.versions).toHaveLength(1);
      expect(dok.versions[0]).toMatchObject({
        scanStatus: 'CLEAN',
        immutable: true,
        createdById: akteur.akteurId,
      });
      expect(fibu.bestaetigt.get(eintrag.id)).toEqual({
        art: 'DATEI',
        dokument: { dokumentId: dok.id, versionId: dok.versions[0]!.id, sha256: eintrag.sha256 },
        klasse: eintrag.klasse,
      });
      // Journal: Speicherabsicht mit der Commit-Transaktion abgeschlossen.
      const absicht = await prismaOwner.storageOrphan.findFirstOrThrow({
        where: { tenantId, storageKey: dok.versions[0]!.storageKey },
      });
      expect(absicht).toMatchObject({
        intent: true,
        resolution: 'REFERENCED',
        source: 'worker.fibu.abholung',
      });
      // Prüfeintrag über den Audit-Weg der Konsole, als Systemakteur.
      const eintraege = await prismaOwner.auditLog.findMany({
        where: { tenantId, resourceType: 'document', resourceId: dok.id },
      });
      expect(eintraege.map((e) => [e.action, e.actorType, e.actorId])).toEqual([
        ['fibu.abholung.ablegen', 'SYSTEM', akteur.akteurId],
      ]);
    }
    // Nur die drei Abhol-Endpunkte; Bestätigung knd SYSTEM, feste ID, ohne cli.
    expect(fibu.anfragen.every((a) => a.target.startsWith('/v1/system/abholung'))).toBe(true);
    for (const { claims } of fibu.anfragen) {
      expect(claims).toMatchObject({
        tnt: tenantId,
        sub: akteur.akteurId,
        knd: 'SYSTEM',
        nam: FIBU_SYSTEMAKTEUR_NAME,
      });
      for (const feld of ['cli', 'rechte', 'ltg', 'stp', 'pfg'])
        expect(claims).not.toHaveProperty(feld);
    }
    // Zweiter Lauf: nichts mehr offen, nichts doppelt.
    expect(await lauf()).toMatchObject({ abgerufen: 0, abgelegt: 0, fehler: 0 });
    expect(await dokumenteZu(rechnung.id)).toBe(1);
  });

  it('Absturz zwischen Ablage und Bestätigung: kein zweites Dokument, der nächste Lauf bestätigt nur', async () => {
    const a = datei('RECHNUNG_STORNO');
    const b = datei('XRECHNUNG', { quelle: 'RECHNUNG_XML', mime: 'application/xml' });
    fibu.verhalten.set(a.id, ['503']);
    // b: Bestätigung „stürzt ab“ (kein Fibu-Fehler).
    const basis = abholdienstUeber(fibu.client());
    let absturz = true;
    const dienst: FibuAbholdienst = {
      ...basis,
      bestaetigen: async (akteur, id, body) => {
        if (id === b.id && absturz) {
          absturz = false;
          throw new Error('Prozess beendet');
        }
        return basis.bestaetigen(akteur, id, body);
      },
    };
    const erster = await lauf(deps(dienst));
    expect(erster).toMatchObject({ abgelegt: 2, bestaetigt: 0, fehler: 2 });
    expect((await stand(a.id))?.status).toBe('ABGELEGT');
    expect((await stand(b.id))?.status).toBe('ABGELEGT');
    const zweiter = await lauf(deps(dienst));
    expect(zweiter).toMatchObject({ abgerufen: 2, abgelegt: 0, bestaetigt: 2, fehler: 0 });
    expect(vorbereitet).toHaveLength(2);
    expect(await dokumenteZu(a.id)).toBe(1);
    expect(await dokumenteZu(b.id)).toBe(1);
    expect(anfragenZu(a.id, 'datei')).toBe(1);
    expect((await stand(a.id))?.status).toBe('BESTAETIGT');
  });

  it('zwei gleichzeitige Ablagen derselben Abholung: ein Dokument, eine Bindung', async () => {
    const e = datei('RECHNUNG_AUSGANG');
    const bytes = fibu.dateien.get(e.id)!.bytes;
    const akteurId = randomUUID();
    const d = deps();
    const ablage = () =>
      legeDateiAb(
        { speicher: d.speicher, runAtomic: d.runAtomic, audit: d.audit },
        { tenantId, akteurId, eintrag: e, klasse: 'RECHNUNG_AUSGANG', bytes },
      );
    const [x, y] = await Promise.all([ablage(), ablage()]);
    expect([x.art, y.art].sort()).toEqual(['abgelegt', 'vorhanden']);
    if (x.art === 'mandant' || y.art === 'mandant') throw new Error('unerwartet');
    expect(x.referenz).toEqual(y.referenz);
    expect(await dokumenteZu(e.id)).toBe(1);
    // Die verworfene Speicherabsicht bleibt offen (Objektversion gebunden) für den Cleanup.
    const absichten = await prismaOwner.storageOrphan.findMany({
      where: {
        tenantId,
        source: 'worker.fibu.abholung',
        sha256: new Uint8Array(Buffer.from(e.sha256, 'hex')),
      },
      select: { resolution: true, storageVersionId: true },
    });
    expect(absichten.map((a) => a.resolution).sort()).toEqual(['REFERENCED', null]);
    expect(absichten.every((a) => a.storageVersionId !== '')).toBe(true);
  });

  it('Commit gescheitert: Absicht bleibt mit gebundener Version offen, Meldung nur im Journal', async () => {
    const e = datei('RECHNUNG_AUSGANG');
    const bytes = fibu.dateien.get(e.id)!.bytes;
    const d = deps();
    // Commit scheitert mit einer Meldung, die wie der GwG-Trigger die Mandanten-ID trägt.
    const ursache = new Error(`Mandant ${mandantId} ist nicht aktiv (GwG-Schranke).`);
    await anwendungAbgewiesen(
      legeDateiAb(
        {
          speicher: d.speicher,
          runAtomic: async () => {
            throw ursache;
          },
          audit: d.audit,
        },
        { tenantId, akteurId: randomUUID(), eintrag: e, klasse: 'RECHNUNG_AUSGANG', bytes },
      ),
      { klasse: Error, meldung: /GwG-Schranke/ },
    );
    const absicht = await prismaOwner.storageOrphan.findFirstOrThrow({
      where: { tenantId, sha256: new Uint8Array(Buffer.from(e.sha256, 'hex')) },
    });
    expect(absicht).toMatchObject({
      intent: true,
      resolution: null,
      cleanedAt: null,
      source: 'worker.fibu.abholung',
      storageVersionId: expect.stringMatching(/^v-/),
    });
    expect(absicht.failure).toContain('GwG-Schranke');
    expect(log.warn).toHaveBeenCalledWith(
      expect.objectContaining({
        component: 'storage-intent',
        intentId: absicht.id,
        source: 'worker.fibu.abholung',
        failure: 'Error',
      }),
      'storage intent kept open for delayed reconciliation',
    );
    const geloggt = JSON.stringify([...log.warn.mock.calls, ...log.error.mock.calls]);
    expect(geloggt).not.toContain(mandantId);
    expect(await dokumenteZu(e.id)).toBe(0);
  });

  it('Absicht beim Freigeben nicht mehr offen: gemeinsame Kompensation journalisiert das Objekt, Log ohne Meldung', async () => {
    const e = datei('RECHNUNG_AUSGANG');
    const bytes = fibu.dateien.get(e.id)!.bytes;
    const d = deps();
    const basis = d.speicher;
    const speicherSpaet: AbholSpeicher = {
      ...basis,
      journal: {
        ...basis.journal,
        release: async (input) => {
          // Der Cleanup-Worker hat die Absicht inzwischen abgeschlossen (nie geschrieben).
          await prismaOwner.storageOrphan.update({
            where: { id: input.intent.id },
            data: { cleanedAt: new Date(), resolution: 'ABSENT' },
          });
          return basis.journal.release(input);
        },
      },
    };
    // Commit scheitert mit einer Meldung, die wie der GwG-Trigger die Mandanten-ID trägt.
    const ursache = new Error(`Mandant ${mandantId} ist nicht aktiv (GwG-Schranke).`);
    await anwendungAbgewiesen(
      legeDateiAb(
        {
          speicher: speicherSpaet,
          runAtomic: async () => {
            throw ursache;
          },
          audit: d.audit,
        },
        { tenantId, akteurId: randomUUID(), eintrag: e, klasse: 'RECHNUNG_AUSGANG', bytes },
      ),
      { klasse: Error, meldung: /GwG-Schranke/ },
    );
    const zeilen = await prismaOwner.storageOrphan.findMany({
      where: { tenantId, sha256: new Uint8Array(Buffer.from(e.sha256, 'hex')) },
      select: {
        intent: true,
        resolution: true,
        storageVersionId: true,
        cleanedAt: true,
        source: true,
        failure: true,
      },
      orderBy: { createdAt: 'asc' },
    });
    expect(zeilen).toEqual([
      expect.objectContaining({ intent: true, resolution: 'ABSENT', storageVersionId: '' }),
      expect.objectContaining({
        intent: false,
        resolution: null,
        cleanedAt: null,
        source: 'worker.fibu.abholung',
        storageVersionId: expect.stringMatching(/^v-/),
      }),
    ]);
    // Die Meldung steht im Journal (wie bisher), nie im Log.
    expect(zeilen[1]!.failure).toContain('GwG-Schranke');
    expect(log.error).toHaveBeenCalledWith(
      expect.objectContaining({
        component: 'storage-compensation',
        source: 'worker.fibu.abholung',
      }),
      'storage commit queued for delayed reference reconciliation',
    );
    const geloggt = JSON.stringify([...log.warn.mock.calls, ...log.error.mock.calls]);
    expect(geloggt).not.toContain(mandantId);
    expect(await dokumenteZu(e.id)).toBe(0);
  });

  it('Nachführung: verlorene Antwort auf die Bestätigung, fibu listet nicht mehr', async () => {
    const e = datei('SHOP_BELEG', {
      quelle: 'SHOP',
      bezug: { art: 'SHOP_EREIGNIS', id: randomUUID() },
    });
    const basis = abholdienstUeber(fibu.client());
    let verloren = true;
    const dienst: FibuAbholdienst = {
      ...basis,
      bestaetigen: async (akteur, id, body) => {
        await basis.bestaetigen(akteur, id, body);
        if (verloren) {
          verloren = false;
          throw new Error('Antwort verloren');
        }
      },
    };
    await lauf(deps(dienst));
    expect((await stand(e.id))?.status).toBe('ABGELEGT');
    expect(fibu.bestaetigt.has(e.id)).toBe(true);
    const zweiter = await lauf(deps(dienst));
    expect(zweiter).toMatchObject({ abgerufen: 0, bestaetigt: 1, fehler: 0 });
    expect((await stand(e.id))?.status).toBe('BESTAETIGT');
    expect(await dokumenteZu(e.id)).toBe(1);
  });

  it('unbekannte Ablageklasse (am Vertrag vorbei): abgewiesen ohne Download, an fibu gemeldet', async () => {
    const unbekannt = datei('RECHNUNG_AUSGANG', { quelle: 'BILLBEE' });
    const bekannt = datei('FAHRTABRECHNUNG', { quelle: 'FAHRTABRECHNUNG' });
    const dienst = mitFremderKlasse(abholdienstUeber(fibu.client()), new Set([unbekannt.id]));
    const ergebnis = await lauf(deps(dienst));
    expect(ergebnis).toMatchObject({
      abgewiesen: 1,
      abweisungGemeldet: 1,
      abgelegt: 1,
      bestaetigt: 1,
      fehler: 0,
    });
    expect(await stand(unbekannt.id)).toMatchObject({
      status: 'ABGEWIESEN',
      grund: 'ABLAGEKLASSE_UNBEKANNT',
    });
    expect(anfragenZu(unbekannt.id, 'datei') + anfragenZu(unbekannt.id, 'bestaetigung')).toBe(0);
    expect(fibu.abgewiesen.get(unbekannt.id)).toBe('KLASSE_UNBEKANNT');
    expect((await stand(bekannt.id))?.status).toBe('BESTAETIGT');
    expect(vorbereitet).toHaveLength(1);
  });

  it('Vertrag: eine Datei ohne Ablageklasse weist der strenge Client ab (ganzer Abruf)', async () => {
    const e = datei('RECHNUNG_AUSGANG');
    fibu.ohneKlasse.add(e.id);
    const ergebnis = await lauf();
    expect(ergebnis).toMatchObject({ abgerufen: 0, fehler: 1, abgelegt: 0 });
    expect(log.warn).toHaveBeenCalledWith(
      expect.objectContaining({ fehler: 'FibuProtokollFehler', grund: 'SCHEMA' }),
      'fibu-abholung: Abruf gescheitert',
    );
    expect(await stand(e.id)).toBeNull();
  });

  it('Nachricht und nicht aktiver Mandant: zurückgestellt, nichts geholt, nichts bestätigt', async () => {
    const nachricht: AbholEintrag = {
      id: randomUUID(),
      art: 'NACHRICHT',
      mandantId,
      erzeugtAm: new Date().toISOString(),
      an: 'MANDANT',
      threadId: null,
      betreff: BETREFF,
      text: TEXT,
      bezug: { art: 'FRAGE', id: randomUUID() },
    };
    fibu.eintraege.push(nachricht);
    const inaktiv = datei('ANGEBOT', { mandantId: inaktivId });
    const fremd = datei('ANGEBOT', { mandantId: randomUUID() });
    expect(await lauf()).toMatchObject({ zurueckgestellt: 3, abgelegt: 0, bestaetigt: 0 });
    expect(await stand(nachricht.id)).toMatchObject({
      art: 'NACHRICHT',
      status: 'ZURUECKGESTELLT',
      grund: 'NACHRICHT_NICHT_UNTERSTUETZT',
    });
    expect(await stand(inaktiv.id)).toMatchObject({
      status: 'ZURUECKGESTELLT',
      grund: 'MANDANT_INAKTIV',
    });
    expect(await stand(fremd.id)).toMatchObject({
      status: 'ZURUECKGESTELLT',
      grund: 'MANDANT_UNBEKANNT',
    });
    expect(fibu.anfragen.filter((a) => a.methode !== 'GET' || a.target.includes('/datei'))).toEqual(
      [],
    );
  });

  // F6 (Portal-Postfach): Das Postfach nimmt keine Nachricht eines
  // Systemakteurs an (app.portal_inbox_guard); jede Nachricht bleibt
  // zurückgestellt. Ein Thread, der nicht zum Mandanten der Nachricht gehört
  // (anderer Mandant oder unbekannt), ist ein Befund: nie zustellen, Fehler.
  it('Nachricht: Thread eines anderen Mandanten ist ein Befund, nichts zugestellt, nichts bestätigt', async () => {
    const pruefer = await createStaffFixture(prismaOwner, tenantId, {
      name: 'postfach',
      role: 'ADMIN',
    });
    const anderer = await createActiveClientFixture(prismaOwner, tenantId, pruefer, 'Muster AG');
    const thread = async (clientId: string, offen = true) => {
      const kontakt = await prismaOwner.clientContact.create({
        data: {
          tenantId,
          clientId,
          email: `kontakt-${randomUUID()}@example.test`,
          fullName: 'Anna Muster',
        },
        select: { id: true },
      });
      const t = await prismaOwner.portalInboxThread.create({
        data: { tenantId, clientId, subject: 'Frage zum Beleg', createdByContactId: kontakt.id },
        select: { id: true },
      });
      if (!offen) {
        await prismaOwner.portalInboxThread.update({
          where: { id: t.id },
          data: {
            status: 'RESOLVED',
            attention: 'NONE',
            resolvedAt: new Date(),
            resolvedByStaffId: pruefer,
          },
        });
      }
      return t.id;
    };
    const nachricht = (threadId: string | null, an: 'MANDANT' | 'KANZLEI' = 'MANDANT') => {
      const n: AbholEintrag = {
        id: randomUUID(),
        art: 'NACHRICHT',
        mandantId,
        erzeugtAm: new Date().toISOString(),
        an,
        threadId,
        betreff: BETREFF,
        text: TEXT,
        bezug: { art: 'FRAGE', id: randomUUID() },
      };
      fibu.eintraege.push(n);
      return n;
    };
    const fremdThread = await thread(anderer);
    const fremd = nachricht(fremdThread);
    const unbekannt = nachricht(randomUUID(), 'KANZLEI');
    const eigen = nachricht(await thread(mandantId));
    const geschlossen = nachricht(await thread(mandantId, false));
    expect(await lauf()).toMatchObject({ zurueckgestellt: 4, bestaetigt: 0, fehler: 0 });
    for (const n of [fremd, unbekannt, eigen, geschlossen]) {
      expect(await stand(n.id)).toMatchObject({
        status: 'ZURUECKGESTELLT',
        grund: 'NACHRICHT_NICHT_UNTERSTUETZT',
      });
    }
    const befunde = (aufrufe: Array<[Record<string, unknown>, string]>) =>
      aufrufe.map(([felder]) => [felder['abholungId'], felder['befund']]);
    expect(befunde(log.error.mock.calls)).toEqual([
      [fremd.id, 'THREAD_FREMD'],
      [unbekannt.id, 'THREAD_FREMD'],
    ]);
    expect(befunde(log.warn.mock.calls)).toEqual([
      [fremd.id, 'THREAD_FREMD'],
      [unbekannt.id, 'THREAD_FREMD'],
      [eigen.id, 'ZUSTELLWEG_FEHLT'],
      [geschlossen.id, 'THREAD_GESCHLOSSEN'],
    ]);
    // Nichts zugestellt, nichts bestätigt; weder Thread-ID noch Inhalte im Log.
    expect(await prismaOwner.portalInboxMessage.count({ where: { tenantId } })).toBe(0);
    expect(fibu.anfragen.filter((a) => a.methode !== 'GET')).toEqual([]);
    const geloggt = JSON.stringify([...log.warn.mock.calls, ...log.error.mock.calls]);
    expect(geloggt).not.toContain(fremdThread);
    expect(geloggt).not.toContain('Talwind');
    expect(geloggt).not.toContain(mandantId);
    // Befund F6: Im SYSTEM-Kontext nimmt das Postfach keine Nachricht an, auch
    // nicht unter dem Namen einer Kanzleiperson (Autor = Sitzung).
    const offen = await prismaOwner.portalInboxThread.findFirstOrThrow({
      where: { tenantId, clientId: mandantId, status: 'OPEN' },
      select: { id: true },
    });
    await dbAbgewiesen(
      withWorkerTenantContext(tenantId, (tx) =>
        tx.portalInboxMessage.create({
          data: {
            tenantId,
            clientId: mandantId,
            threadId: offen.id,
            authorType: 'STAFF',
            authorId: pruefer,
            body: TEXT,
            clientMutationId: randomUUID(),
          },
        }),
      ),
      /Staff-Nachricht benötigt aktuelles Inbox-Recht und Mandantenzugriff/,
    );
  });

  it('Virenfund, abweichende Datei und zu groß: abgewiesen, an fibu gemeldet, nie wieder geholt', async () => {
    const virus = datei('RECHNUNG_AUSGANG', {}, Buffer.concat([randomBytes(8), VIRUS]));
    const andererKopf = datei('RECHNUNG_AUSGANG');
    fibu.dateien.get(andererKopf.id)!.kopf = { dateiname: 'anderer Name.pdf' };
    const andereBytes = datei('RECHNUNG_AUSGANG');
    fibu.dateien.get(andereBytes.id)!.kopf = { sha256: 'b'.repeat(64) };
    // Kopf nennt eine andere Ablageklasse als der Eintrag.
    const andereKlasse = datei('RECHNUNG_AUSGANG');
    fibu.dateien.get(andereKlasse.id)!.kopf = { klasse: 'ANGEBOT' };
    const zuGross = datei('EXPORT_GOBD', { bytes: MAX_ABHOLUNG_BYTES + 1, quelle: 'EXPORT' });
    expect(await lauf()).toMatchObject({
      abgewiesen: 5,
      abweisungGemeldet: 5,
      abgelegt: 0,
      bestaetigt: 0,
    });
    expect(await stand(andereKlasse.id)).toMatchObject({
      status: 'ABGEWIESEN',
      grund: 'DATEI_ABWEICHUNG',
    });
    expect(await stand(virus.id)).toMatchObject({ status: 'ABGEWIESEN', grund: 'VIRUS' });
    expect(await stand(andererKopf.id)).toMatchObject({
      status: 'ABGEWIESEN',
      grund: 'DATEI_ABWEICHUNG',
    });
    expect(await stand(andereBytes.id)).toMatchObject({
      status: 'ABGEWIESEN',
      grund: 'DATEI_ABWEICHUNG',
    });
    expect(await stand(zuGross.id)).toMatchObject({ status: 'ABGEWIESEN', grund: 'ZU_GROSS' });
    expect(anfragenZu(zuGross.id, 'datei')).toBe(0);
    // Feste Gründe des Vertrags; keine Bestätigung.
    expect(Object.fromEntries(fibu.abgewiesen)).toEqual({
      [virus.id]: 'SCHADSOFTWARE',
      [andererKopf.id]: 'HASH_ABWEICHUNG',
      [andereBytes.id]: 'HASH_ABWEICHUNG',
      [andereKlasse.id]: 'HASH_ABWEICHUNG',
      [zuGross.id]: 'ZU_GROSS',
    });
    expect(fibu.anfragen.filter((a) => a.target.includes('/bestaetigung'))).toEqual([]);
    for (const a of fibu.anfragen.filter((x) => x.methode === 'POST')) {
      expect(a.claims).toMatchObject({ knd: 'SYSTEM' });
    }
    // fibu listet abgewiesene Dateien nicht mehr: nichts geholt, nichts gemeldet.
    const vorher = fibu.anfragen.length;
    expect(await lauf()).toMatchObject({ abgerufen: 0, abgewiesen: 0, abweisungGemeldet: 0 });
    expect(fibu.anfragen.slice(vorher).map((a) => a.target)).toEqual([
      '/v1/system/abholung?limit=50',
    ]);
  });

  it('Meldung der Abweisung gescheitert: ABGEWIESEN bleibt, der nächste Lauf meldet erneut ohne Download', async () => {
    const virus = datei('RECHNUNG_AUSGANG', {}, Buffer.concat([randomBytes(8), VIRUS]));
    fibu.abweisungVerhalten.set(virus.id, ['503']);
    expect(await lauf()).toMatchObject({ abgewiesen: 1, abweisungGemeldet: 0, fehler: 1 });
    expect(await stand(virus.id)).toMatchObject({ status: 'ABGEWIESEN', grund: 'VIRUS' });
    expect(fibu.abgewiesen.has(virus.id)).toBe(false);
    expect(log.warn).toHaveBeenCalledWith(
      expect.objectContaining({
        abholungId: virus.id,
        abweisung: 'SCHADSOFTWARE',
        fehler: 'FibuNichtVerfuegbar',
      }),
      'fibu-abholung: Abweisung nicht gemeldet (nächster Lauf meldet erneut)',
    );
    const zweiter = await lauf();
    expect(zweiter).toMatchObject({
      abweisungGemeldet: 1,
      abgewiesen: 0,
      uebergangen: 0,
      fehler: 0,
    });
    expect(fibu.abgewiesen.get(virus.id)).toBe('SCHADSOFTWARE');
    expect(anfragenZu(virus.id, 'datei')).toBe(1);
    expect(anfragenZu(virus.id, 'abweisung')).toBe(2);
  });

  it('409 VORGANG_ABGESCHLOSSEN bzw. 404: Bindung mit Grund freigegeben, Dokument bleibt', async () => {
    const konflikt = datei('PRUEFDOSSIER', {
      quelle: 'EXPORT',
      bezug: { art: 'EXPORT', id: randomUUID() },
    });
    const unbekannt = datei('PRUEFMANIFEST', {
      quelle: 'EXPORT',
      bezug: { art: 'EXPORT', id: randomUUID() },
    });
    fibu.verhalten.set(konflikt.id, ['409']);
    fibu.verhalten.set(unbekannt.id, ['404']);
    expect(await lauf()).toMatchObject({ abgelegt: 2, abgewiesen: 2, bestaetigt: 0 });
    for (const [e, grund, freigabe] of [
      [konflikt, 'BESTAETIGUNG_ABGELEHNT', 'NICHT_ANGENOMMEN'],
      [unbekannt, 'ABHOLUNG_UNBEKANNT', 'ENTFERNT'],
    ] as const) {
      const z = (await stand(e.id))!;
      expect(z).toMatchObject({ status: 'ABGEWIESEN', grund });
      expect(z.documentReference).toMatchObject({
        releaseReason: freigabe,
        fibuAngenommenAm: null,
      });
      const dok = await prismaOwner.document.findUniqueOrThrow({
        where: { id: z.documentReference!.documentId },
      });
      expect(dok.deletedAt).toBeNull();
      const freigaben = await prismaOwner.auditLog.findMany({
        where: {
          tenantId,
          resourceType: 'fibu_document_reference',
          resourceId: z.documentReference!.id,
        },
      });
      expect(freigaben.map((f) => [f.action, f.actorType])).toEqual([
        ['fibu.abholung.freigeben', 'SYSTEM'],
      ]);
    }
    // Abgeschlossen: kein weiterer Abruf, kein zweites Dokument.
    await lauf();
    expect(await dokumenteZu(konflikt.id)).toBe(1);
    expect(anfragenZu(konflikt.id, 'datei')).toBe(1);
  });

  it('Speicher gescheitert: nichts abgelegt, nichts bestätigt, Absicht offen, nächster Lauf legt ab', async () => {
    const e = datei('E_RECHNUNG_XML', { quelle: 'RECHNUNG_XML', mime: 'application/xml' });
    schreibFehler = new Error('Object Store nicht erreichbar');
    expect(await lauf()).toMatchObject({ abgelegt: 0, fehler: 1 });
    expect(await stand(e.id)).toBeNull();
    const offen = await prismaOwner.storageOrphan.findFirstOrThrow({
      where: {
        tenantId,
        source: 'worker.fibu.abholung',
        resolution: null,
        sha256: new Uint8Array(Buffer.from(e.sha256, 'hex')),
      },
    });
    expect(offen.failure).toContain('Object Store nicht erreichbar');
    schreibFehler = null;
    expect(await lauf()).toMatchObject({ abgelegt: 1, bestaetigt: 1 });
    expect(await dokumenteZu(e.id)).toBe(1);
  });

  it('Gate: ohne aktives Modul keine Anfrage an fibu', async () => {
    datei('RECHNUNG_AUSGANG');
    istAktiv = false;
    expect(await lauf()).toMatchObject({ tenants: 0, abgerufen: 0 });
    expect(fibu.anfragen).toEqual([]);
  });

  it('Lease: ein zweiter gleichzeitiger Lauf je Tenant wartet nicht, sondern übergeht', async () => {
    datei('RECHNUNG_AUSGANG');
    const [x, y] = await Promise.all([lauf(), lauf()]);
    expect(x.gesperrt + y.gesperrt).toBe(1);
    expect(x.abgelegt + y.abgelegt).toBe(1);
    // FP-G2-N01: Der übersprungene Lauf steht im Log.
    expect(log.warn).toHaveBeenCalledWith(
      { tenantId, wartenMs: 0 },
      'fibu-abholung: Lauf übersprungen, ein anderer fibu-Job arbeitet noch',
    );
  });

  it('nie Dateiname, Betreff, Text oder Mandanten-ID im Log', async () => {
    const e = datei('RECHNUNG_AUSGANG', {}, Buffer.concat([randomBytes(4), VIRUS]));
    datei('ANGEBOT', { mandantId: inaktivId });
    fibu.eintraege.push({
      id: randomUUID(),
      art: 'NACHRICHT',
      mandantId,
      erzeugtAm: new Date().toISOString(),
      an: 'KANZLEI',
      threadId: null,
      betreff: BETREFF,
      text: TEXT,
      bezug: { art: 'FRAGE', id: randomUUID() },
    });
    const k = datei('RECHNUNG_AUSGANG');
    fibu.verhalten.set(k.id, ['409']);
    await lauf();
    const geloggt = JSON.stringify([
      ...log.info.mock.calls,
      ...log.warn.mock.calls,
      ...log.error.mock.calls,
    ]);
    expect(geloggt).not.toContain(e.dateiname);
    expect(geloggt).not.toContain(mandantId);
    expect(geloggt).not.toContain('Talwind');
    expect(geloggt).not.toContain('Beispiel GmbH');
  });

  // FP-A5-02, FP-A9-02 (FIBU-NACHWEIS-001): mehr zurückgestellte Einträge als
  // eine Seite fasst standen vor den Dateien der übrigen Mandanten und hielten
  // sie dauerhaft auf.
  const vieleZurueckgestellte = (anzahl: number) =>
    Array.from({ length: anzahl }, () => datei('PRUEFMANIFEST', { mandantId: inaktivId }));

  it('FP-A5-02: mehr als eine Seite zurückgestellter Einträge hält die Datei eines aktiven Mandanten nicht auf', async () => {
    const vorn = vieleZurueckgestellte(FIBU_ABHOL_LIMIT + 5);
    const aktiv = datei('RECHNUNG_AUSGANG');
    const ergebnis = await lauf();
    expect((await stand(aktiv.id))?.status).toBe('BESTAETIGT');
    expect(ergebnis).toMatchObject({
      abgerufen: vorn.length + 1,
      abgelegt: 1,
      bestaetigt: 1,
      zurueckgestellt: vorn.length,
      rueckstand: vorn.length,
      fehler: 0,
    });
    expect(
      fibu.anfragen.filter((a) => a.target.startsWith('/v1/system/abholung?')).map((a) => a.target),
    ).toEqual([
      '/v1/system/abholung?limit=50',
      `/v1/system/abholung?limit=50&nach=${vorn[FIBU_ABHOL_LIMIT - 1]!.id}`,
    ]);
    // Unverändert zurückgestellt: im nächsten Lauf keine zweite Logzeile je Eintrag.
    expect(log.warn).toHaveBeenCalledTimes(vorn.length);
    expect(await lauf()).toMatchObject({ zurueckgestellt: vorn.length, rueckstand: vorn.length });
    expect(log.warn).toHaveBeenCalledTimes(vorn.length);
  });

  it('FP-A5-02: meldet den ruhenden Mandanten vor dem Abruf; seine Dateien stehen nicht mehr in der Liste', async () => {
    fibu.zustand.set(inaktivId, 'aktiv').set(mandantId, 'aktiv');
    vieleZurueckgestellte(3);
    const aktiv = datei('RECHNUNG_AUSGANG');
    const ergebnis = await lauf(mitZustand());
    expect(fibu.anfragen.slice(0, 2).map((a) => `${a.methode} ${a.target}`)).toEqual([
      `PUT /v1/mandanten/${inaktivId}`,
      'GET /v1/system/abholung?limit=50',
    ]);
    expect(fibu.zustand.get(inaktivId)).toBe('ruht');
    expect(ergebnis).toMatchObject({
      zustandGemeldet: 1,
      abgerufen: 1,
      bestaetigt: 1,
      zurueckgestellt: 0,
      rueckstand: 0,
      fehler: 0,
    });
    expect((await stand(aktiv.id))?.status).toBe('BESTAETIGT');
    // Gemeldeter Zustand unverändert: keine weitere Meldung.
    expect(await lauf(mitZustand())).toMatchObject({ zustandGemeldet: 0 });
    expect(fibu.anfragen.filter((a) => a.methode === 'PUT')).toHaveLength(1);
  });

  it('FP-A5-02: scheitert die Meldung des Zustands, holt der Lauf trotzdem ab', async () => {
    const aktiv = datei('RECHNUNG_AUSGANG');
    const d = deps();
    d.meldeZustand = async () => {
      throw new Error('Datenbank nicht erreichbar');
    };
    expect(await lauf(d)).toMatchObject({ bestaetigt: 1, fehler: 1 });
    expect((await stand(aktiv.id))?.status).toBe('BESTAETIGT');
  });

  it('FP-A5-02: Zeitbudget verbraucht: der nächste Lauf setzt fort, danach wieder von vorn', async () => {
    const vorn = vieleZurueckgestellte(3);
    const aktiv = datei('RECHNUNG_AUSGANG');
    // Jeder Eintrag kostet ein halbes Budget: zwei je Lauf.
    let uhr = 0;
    const knapp = () => {
      const d = deps();
      const runAtomic = d.runAtomic;
      d.runAtomic = (tenant, fn) => {
        uhr += FIBU_ABHOL_BUDGET_MS / 2;
        return runAtomic(tenant, fn);
      };
      return { ...d, jetzt: () => uhr };
    };
    expect(await lauf(knapp())).toMatchObject({ zurueckgestellt: 2, bestaetigt: 0, rueckstand: 4 });
    expect(fortsetzung.get(tenantId)).toBe(vorn[1]!.id);
    await lauf(knapp());
    expect((await stand(aktiv.id))?.status).toBe('BESTAETIGT');
    expect(fortsetzung.has(tenantId)).toBe(false);
    const vorher = fibu.anfragen.length;
    await lauf();
    expect(fibu.anfragen[vorher]!.target).toBe('/v1/system/abholung?limit=50');
  });

  it('FP-A5-02: kennt fibu die Fortsetzung nicht (400 am Feld nach), beginnt der Abruf vorn', async () => {
    const aktiv = datei('RECHNUNG_AUSGANG');
    fortsetzung.set(tenantId, randomUUID());
    expect(await lauf()).toMatchObject({ bestaetigt: 1, fehler: 0 });
    expect((await stand(aktiv.id))?.status).toBe('BESTAETIGT');
    expect(fibu.anfragen.map((a) => a.target)[1]).toBe('/v1/system/abholung?limit=50');
  });
});
