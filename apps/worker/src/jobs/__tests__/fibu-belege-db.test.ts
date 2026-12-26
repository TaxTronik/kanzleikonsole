// =============================================================================
// fibu-Anbindung F6: Job fibu-belege gegen echtes PostgreSQL (App-Rolle im
// SYSTEM-Kontext für Prüfung, Bindung und Freigabe; Owner nur für den
// Systemakteur) und einen lokalen Fake-fibu-Server mit dem echten FibuClient
// (Muster: fibu-abholung-db.test.ts). Der Object Store ist eine Attrappe, die
// wie fetchVerifiedObjectBytes Größe und SHA-256 prüft.
//
// Belegt: nur POST /v1/system/belege, Bestätigung knd SYSTEM mit der festen ID
// des Tenants, ohne cli, geprüft mit dem Code des Dienstes (pruefeAkteur);
// Body = Bytes der Version, Query mit dem Titel des Dokuments und dem MIME-Typ
// der Version aus der Datenbank;
// Bindung BELEG vor der Übergabe (Sperren greifen), danach „angenommen“,
// Prüfeinträge SYSTEM; Idempotenz (zweiter Auftrag ohne Anfrage, zwei
// gleichzeitige Aufträge eine Bindung, Wiederholung nach Ausfall);
// endgültig vs. wiederholbar (409 IDEMPOTENZ_ABWEICHUNG und TAXONE_ABGELEHNT,
// 404 → freigegeben; Protokollfehler → Bindung bleibt; 503 → Wiederholung,
// Bindung bleibt, auch nach dem letzten Versuch); lokale Prüfungen ohne
// Anfrage und ohne Bindung; Gate; abweichender Zweck von fibu; nie Titel,
// Mandanten- oder Personen-IDs oder Hinweise von fibu im Log.
//
// FP-A9-10, Job fibu-belege-nachreichen: Ein nach dem letzten Versuch offener
// Beleg geht nach dem Ausfall von selbst hinaus; eine Ablehnung wird nie
// endlos wiederholt; nach einer Wiederherstellung von fibu aus einer älteren
// Sicherung erhält fibu genau die fehlenden Belege wieder, auch wenn danach
// schon neue angekommen sind, sie mitten im Bestand fehlen, der Lauf mittendrin
// endet oder der Mandant ruhte. Einen Beleg mit anderer Prüfsumme überschreibt
// der Job nicht.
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

import { fibuBelegAuftrag, type FibuBelegJob } from '@taxtronik/config/job-queues';
import { withSystemContext } from '@taxtronik/db';
import { FIBU_BELEG_ABGELEHNT, nichtUebergebeneBelege } from '@taxtronik/db/fibu-bindung';
import { anwendungAbgewiesen, dbAbgewiesen } from '@taxtronik/db/testing/db-fehler';
import { EvidenceService, LocalTimestampAdapter } from '@taxtronik/evidence';
import {
  AKTEUR_HEADER,
  BelegeAbgleichenBodySchema,
  bodySha256,
  ENDPUNKTE,
  pruefeAkteur,
} from '@taxtronik/fibu-contract';
import { FibuClient, NUR_SYSTEMAKTEUR } from '@taxtronik/fibu-client';
import { StoredObjectError } from '@taxtronik/storage';
import { prismaOwner } from '../../prisma-owner';
import {
  createActiveClientFixture,
  createClientFixture,
  createStaffFixture,
  createTenantFixture,
} from '../../__tests__/app-role-db';
import { Gescheiterte } from '../../fibu/ausfall';
import { belegdienstUeber, type FibuBelegdienst } from '../../fibu/dienst';
import {
  BelegEndgueltig,
  BelegWiederholbar,
  reicheBelegEin,
  type FibuBelegDeps,
} from '../fibu-belege';
import {
  FIBU_ABLEHNUNG_VERSUCHE,
  reicheBelegeNach,
  type FibuNachreichenDeps,
} from '../fibu-belege-nachreichen';

const describeDb = enabled ? describe : describe.skip;

/** Fehler des Objektspeichers, wie das AWS-SDK ihn wirft (404). */
const s3Fehler = (name: string) =>
  Object.assign(new Error('The specified key does not exist.'), {
    name,
    $metadata: { httpStatusCode: 404 },
  });
const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex');
const HINWEIS = 'Hinweis für die Mandantin Talwind';
const TITEL = 'Rechnung Beispiel GmbH Talwind.pdf';

type Verhalten =
  | 'OK'
  | '503'
  | '404'
  | '409I'
  | '409T'
  | 'BANKKONTO_FEHLT'
  | 'BANKKONTO_ABWEICHEND'
  | 'REFERENZ'
  | 'KONTOAUSZUG'
  | 'MEHRERE_KONTEN'
  | 'OHNE_HINWEIS';

interface GespeicherterBeleg {
  sha256: string;
  zweck: string;
  dokumentId: string;
  mandantId: string;
  /** Antwort der ersten Einreichung; fibu wiederholt sie (`neu: false`). */
  ergebnis: Record<string, unknown>;
}

/** Lokaler fibu-Dienst: nimmt Belege an, idempotent je Version wie belegEinreichen in fibu. */
class FakeFibu {
  belege = new Map<string, GespeicherterBeleg>();
  /** Gefragte Blöcke von `belegeAbgleichen`. */
  abgleiche: Array<ReturnType<typeof BelegeAbgleichenBodySchema.parse>> = [];
  /** `belegeAbgleichen` antwortet 503 ZEITLIMIT. */
  abgleichGestoert = false;
  /** Feste Antwort von `belegeAbgleichen` statt des Vergleichs. */
  abgleichAntwort: { fehlend: string[]; abweichend: string[] } | null = null;
  /** Woran fibu immer scheitert (Version, im Abgleich Mandant): 503 oder Abbruch ohne Antwort. */
  scheitertAn = new Map<string, '503' | 'TRANSPORT'>();
  verhalten: Verhalten[] = [];
  /** Läuft, während der nächste Beleg bei fibu liegt, vor der Antwort; je Anfrage einer. */
  waehrend: Array<() => Promise<unknown>> = [];
  /** Läuft vor der Antwort auf den nächsten Abgleich, mit dessen Mandanten. */
  waehrendAbgleich: ((mandantId: string) => Promise<unknown>) | null = null;
  /** Zustand für jede Anfrage, solange gesetzt (nach `verhalten`). */
  dauerhaft: Verhalten | null = null;
  anfragen: Array<{
    target: string;
    query: Record<string, string>;
    body: Buffer;
    claims: Record<string, unknown>;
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
    const claims = this.pruefe(req, body);
    if (!claims) {
      this.json(res, 401, { ok: false, fehler: { code: 'NICHT_AUTHENTIFIZIERT' } });
      return;
    }
    const url = new URL(target, 'http://x');
    if (req.method === 'POST' && url.pathname === ENDPUNKTE.belegeAbgleichen.pfad) {
      void this.gleicheAb(res, BelegeAbgleichenBodySchema.parse(JSON.parse(body.toString('utf8'))));
      return;
    }
    const query = Object.fromEntries(url.searchParams.entries());
    this.anfragen.push({ target, query, body, claims });
    if (req.method !== 'POST' || url.pathname !== '/v1/system/belege') {
      this.json(res, 404, { ok: false, fehler: { code: 'NICHT_GEFUNDEN' } });
      return;
    }
    if (this.gestoert(res, query['versionId']!)) return;
    const vorher = this.waehrend.shift();
    if (vorher) void vorher().then(() => this.beleg(res, query, body));
    else this.beleg(res, query, body);
  }

  private gestoert(res: ServerResponse, id: string): boolean {
    const stoerung = this.scheitertAn.get(id);
    if (stoerung === 'TRANSPORT') res.destroy();
    else if (stoerung) this.json(res, 503, { ok: false, fehler: { code: 'ZEITLIMIT' } });
    return stoerung !== undefined;
  }

  /** Wie belegabgleich.ts in fibu: fremde und unbekannte Versionen fehlen. */
  private async gleicheAb(
    res: ServerResponse,
    frage: ReturnType<typeof BelegeAbgleichenBodySchema.parse>,
  ) {
    this.abgleiche.push(frage);
    const vorher = this.waehrendAbgleich;
    this.waehrendAbgleich = null;
    await vorher?.(frage.mandantId);
    if (this.gestoert(res, frage.mandantId)) return;
    if (this.abgleichGestoert) {
      return this.json(res, 503, { ok: false, fehler: { code: 'ZEITLIMIT' } });
    }
    const fehlend: string[] = [];
    const abweichend: string[] = [];
    for (const { versionId, sha256 } of frage.versionen) {
      const beleg = this.belege.get(versionId);
      if (beleg?.mandantId !== frage.mandantId) fehlend.push(versionId);
      else if (beleg.sha256 !== sha256) abweichend.push(versionId);
    }
    this.json(res, 200, { ok: true, daten: this.abgleichAntwort ?? { fehlend, abweichend } });
  }

  /** Sicherung von fibu; `spieleEin` stellt genau diesen Stand wieder her. */
  sichere(): Map<string, GespeicherterBeleg> {
    return new Map(this.belege);
  }

  spieleEin(sicherung: ReturnType<FakeFibu['sichere']>) {
    this.belege = new Map(sicherung);
  }

  private konflikt(res: ServerResponse, konflikt: string) {
    this.json(res, 409, { ok: false, fehler: { code: 'KONFLIKT', konflikt, meldung: HINWEIS } });
  }

  private beleg(res: ServerResponse, q: Record<string, string>, body: Buffer) {
    const verhalten = this.verhalten.shift() ?? this.dauerhaft ?? 'OK';
    if (verhalten === '503')
      return this.json(res, 503, { ok: false, fehler: { code: 'ZEITLIMIT' } });
    if (verhalten === '404')
      return this.json(res, 404, { ok: false, fehler: { code: 'NICHT_GEFUNDEN' } });
    if (verhalten === '409T') return this.konflikt(res, 'TAXONE_ABGELEHNT');
    if (verhalten === 'BANKKONTO_FEHLT' || verhalten === 'BANKKONTO_ABWEICHEND') {
      return this.konflikt(res, verhalten);
    }
    if (sha(body) !== q['sha256']) {
      return this.json(res, 400, { ok: false, fehler: { code: 'UNGUELTIG', felder: {} } });
    }
    const vorher = this.belege.get(q['versionId']!);
    if (verhalten === '409I' || (vorher && vorher.sha256 !== q['sha256'])) {
      return this.konflikt(res, 'IDEMPOTENZ_ABWEICHUNG');
    }
    const gespeichert = vorher ?? this.werteAus(verhalten, q);
    this.belege.set(q['versionId']!, gespeichert);
    const beleg = {
      dokumentId: q['dokumentId'],
      versionId: q['versionId'],
      sha256: verhalten === 'REFERENZ' ? 'f'.repeat(64) : q['sha256'],
    };
    const { zweck, ergebnis } = gespeichert;
    const daten = { zweck, beleg, neu: !vorher, ...ergebnis };
    this.json(res, 200, { ok: true, daten });
  }

  /** Zweck und Ergebnis nach dem Inhalt; hier bestimmt ihn das Verhalten. */
  private werteAus(verhalten: Verhalten, q: Record<string, string>): GespeicherterBeleg {
    const auszug = { importiert: 3, duplikate: 1, hinweis: HINWEIS };
    const ergebnisse: Partial<Record<Verhalten, Record<string, unknown>>> = {
      KONTOAUSZUG: auszug,
      MEHRERE_KONTEN: { ...auszug, importiert: 0, duplikate: 0, abgewiesen: 'MEHRERE_KONTEN' },
      OHNE_HINWEIS: { ...auszug, hinweis: null },
    };
    const kontoauszug = ergebnisse[verhalten];
    const zweck = kontoauszug ? 'KONTOAUSZUG' : q['zweck']!;
    const ergebnis =
      kontoauszug ??
      (zweck === 'FIBU_BELEG'
        ? { eRechnung: false, documentType: 'PDF_OR_ZUGFERD' }
        : zweck === 'KONTOAUSZUG'
          ? auszug
          : { eingangIds: [randomUUID()], duplikatVon: null, hinweis: HINWEIS });
    return {
      sha256: q['sha256']!,
      zweck,
      dokumentId: q['dokumentId']!,
      mandantId: q['mandantId']!,
      ergebnis,
    };
  }
}

describeDb('fibu-belege gegen PostgreSQL und einen Fake-fibu-Server', () => {
  let tenantId = '';
  let fremderTenant = '';
  let mandantId = '';
  let andererMandant = '';
  let inaktivId = '';
  let kontaktId = '';
  let fremderKontakt = '';
  let staffId = '';
  const fibu = new FakeFibu();
  const evidence = new EvidenceService(new LocalTimestampAdapter());
  type LogFn = (obj: Record<string, unknown>, msg: string) => void;
  let log: { info: Mock<LogFn>; warn: Mock<LogFn>; error: Mock<LogFn> };
  let istAktiv = true;
  /** Bytes je Objektschlüssel (Attrappe des Object Store). */
  const objekte = new Map<string, Buffer>();
  let speicherFehler: Error | null = null;
  /** Objekte (Schlüssel), die allein nicht lesbar sind. */
  const unlesbar = new Set<string>();
  /** Lesezugriffe auf den Object Store. */
  let gelesen = 0;

  function deps(dienst: FibuBelegdienst | null = belegdienstUeber(fibu.client())): FibuBelegDeps {
    return {
      db: prismaOwner,
      runAtomic: (t, fn) => withSystemContext(t, fn),
      istAktiv: async () => istAktiv,
      belegdienst: () => dienst,
      leseBytes: async (ref, erwartet) => {
        gelesen += 1;
        if (speicherFehler) throw speicherFehler;
        if (unlesbar.has(ref.key)) throw new Error('S3 500');
        const bytes = objekte.get(ref.key);
        if (!bytes) throw s3Fehler('NoSuchKey');
        if (BigInt(bytes.byteLength) !== erwartet.sizeBytes) {
          throw new StoredObjectError('SIZE_MISMATCH', 'Größe');
        }
        if (sha(bytes) !== Buffer.from(erwartet.sha256).toString('hex')) {
          throw new StoredObjectError('HASH_MISMATCH', 'Hash');
        }
        return bytes;
      },
      audit: (tx, event) => evidence.record(tx, event),
      log,
    };
  }

  interface Dokument {
    dokumentId: string;
    versionId: string;
    bytes: Buffer;
    /** Schlüssel im Object Store (Attrappe). */
    key: string;
  }

  /** Hochgeladenes Dokument des Mandanten (wie der Portal-Upload: Version CLEAN). */
  async function dokument(
    ueber: Partial<{
      clientId: string;
      tenant: string;
      title: string;
      classification: 'GENERAL' | 'GWG_EVIDENCE';
      scanStatus: string;
      createdById: string;
      bytes: Buffer;
    }> = {},
  ): Promise<Dokument> {
    const bytes = ueber.bytes ?? randomBytes(96);
    const t = ueber.tenant ?? tenantId;
    const d = await prismaOwner.document.create({
      data: {
        tenantId: t,
        clientId: ueber.clientId ?? mandantId,
        title: ueber.title ?? TITEL,
        classification: ueber.classification ?? 'GENERAL',
        mimeType: 'application/pdf',
        sharedWithClientAt: new Date(),
      },
      select: { id: true },
    });
    const key = `tenants/${t}/none/${randomUUID()}.bin`;
    objekte.set(key, bytes);
    const v = await prismaOwner.documentVersion.create({
      data: {
        documentId: d.id,
        versionNo: 1,
        storageBucket: 'none-test',
        storageKey: key,
        storageVersionId: `v-${randomUUID()}`,
        sha256: createHash('sha256').update(bytes).digest(),
        sizeBytes: BigInt(bytes.byteLength),
        scanStatus: ueber.scanStatus ?? 'CLEAN',
        scanCompletedAt: (ueber.scanStatus ?? 'CLEAN') === 'CLEAN' ? new Date() : null,
        createdById: ueber.createdById ?? kontaktId,
      },
      select: { id: true },
    });
    return { dokumentId: d.id, versionId: v.id, bytes, key };
  }

  function auftrag(d: Dokument, ueber: Partial<FibuBelegJob> = {}): FibuBelegJob {
    return {
      tenantId,
      mandantId,
      dokumentId: d.dokumentId,
      versionId: d.versionId,
      sha256: sha(d.bytes),
      zweck: 'TAXONE_EINGANG',
      vonArt: 'MANDANT',
      vonId: kontaktId,
      ...ueber,
    };
  }

  const bindungen = (versionId: string) =>
    prismaOwner.fibuDocumentReference.findMany({
      where: { tenantId, documentVersionId: versionId },
      orderBy: { createdAt: 'asc' },
    });

  const endgueltig = (aufruf: Promise<unknown>, grund: string): Promise<Error> =>
    anwendungAbgewiesen(aufruf, { klasse: BelegEndgueltig, meldung: `(${grund})` });

  beforeAll(async () => {
    await fibu.starten();
    tenantId = await createTenantFixture(prismaOwner, 'fibu-belege');
    fremderTenant = await createTenantFixture(prismaOwner, 'fibu-belege-fremd');
    staffId = await createStaffFixture(prismaOwner, tenantId, { name: 'pruefer', role: 'ADMIN' });
    mandantId = await createActiveClientFixture(prismaOwner, tenantId, staffId, 'Beispiel GmbH');
    andererMandant = await createActiveClientFixture(prismaOwner, tenantId, staffId, 'Muster KG');
    inaktivId = await createClientFixture(prismaOwner, tenantId, 'Erika Beispiel');
    const kontakt = await prismaOwner.clientContact.create({
      data: {
        tenantId,
        clientId: mandantId,
        email: `anna-${randomUUID()}@example.test`,
        fullName: 'Anna Muster',
      },
      select: { id: true },
    });
    kontaktId = kontakt.id;
    const fremd = await prismaOwner.clientContact.create({
      data: {
        tenantId,
        clientId: andererMandant,
        email: `max-${randomUUID()}@example.test`,
        fullName: 'Max Mustermann',
      },
      select: { id: true },
    });
    fremderKontakt = fremd.id;
  });

  afterAll(async () => {
    await fibu.stoppen();
  });

  beforeEach(() => {
    fibu.belege.clear();
    fibu.verhalten = [];
    fibu.waehrend = [];
    fibu.waehrendAbgleich = null;
    fibu.dauerhaft = null;
    fibu.abgleiche = [];
    fibu.abgleichGestoert = false;
    fibu.abgleichAntwort = null;
    fibu.scheitertAn.clear();
    fibu.anfragen = [];
    istAktiv = true;
    speicherFehler = null;
    unlesbar.clear();
    gelesen = 0;
    log = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
  });

  it('übergibt Bytes und Referenz als Systemakteur, bindet vorher und vermerkt die Annahme', async () => {
    const d = await dokument();
    const ergebnis = await reicheBelegEin(deps(), auftrag(d));
    expect(ergebnis).toEqual({
      ergebnis: 'UEBERGEBEN',
      zweck: 'TAXONE_EINGANG',
      zweckFibu: 'TAXONE_EINGANG',
      neu: true,
      eingaenge: 1,
      duplikat: false,
    });
    const akteur = await prismaOwner.fibuSystemakteur.findUniqueOrThrow({ where: { tenantId } });
    expect(akteur.laufHalter).toBeNull();
    // Genau eine Anfrage an den Belege-Endpunkt; Body = Bytes; Query aus der Datenbank.
    expect(fibu.anfragen).toHaveLength(1);
    const [anfrage] = fibu.anfragen;
    expect(new URL(anfrage!.target, 'http://x').pathname).toBe('/v1/system/belege');
    expect(anfrage!.body.equals(d.bytes)).toBe(true);
    expect(anfrage!.query).toEqual({
      mandantId,
      dokumentId: d.dokumentId,
      versionId: d.versionId,
      sha256: sha(d.bytes),
      dateiname: TITEL,
      mime: 'application/pdf',
      zweck: 'TAXONE_EINGANG',
      vonArt: 'MANDANT',
      vonId: kontaktId,
    });
    expect(anfrage!.claims).toMatchObject({
      tnt: tenantId,
      sub: akteur.akteurId,
      knd: 'SYSTEM',
    });
    expect(anfrage!.claims).not.toHaveProperty('cli');
    // Bindung BELEG mit Zweck, vom Systemakteur, angenommen, offen.
    const [ref, ...mehr] = await bindungen(d.versionId);
    expect(mehr).toEqual([]);
    expect(ref).toMatchObject({
      clientId: mandantId,
      documentId: d.dokumentId,
      fibuSubject: 'BELEG',
      fibuBelegZweck: 'TAXONE_EINGANG',
      fibuAbholungId: null,
      createdBy: akteur.akteurId,
      releasedAt: null,
    });
    expect(ref!.fibuAngenommenAm).not.toBeNull();
    expect(Buffer.from(ref!.sha256).toString('hex')).toBe(sha(d.bytes));
    const eintraege = await prismaOwner.auditLog.findMany({
      where: { tenantId, resourceType: 'document', resourceId: d.dokumentId },
    });
    expect(eintraege.map((e) => [e.action, e.actorType, e.actorId])).toEqual([
      ['fibu.beleg.einreichen', 'SYSTEM', akteur.akteurId],
    ]);
    // Die Sperren der Datenbank greifen: keine neue Version, kein Löschen.
    await dbAbgewiesen(
      prismaOwner.documentVersion.create({
        data: {
          documentId: d.dokumentId,
          versionNo: 2,
          storageBucket: 'none-test',
          storageKey: `tenants/${tenantId}/none/${randomUUID()}.bin`,
          sha256: Buffer.alloc(32, 1),
          sizeBytes: 1n,
          scanStatus: 'CLEAN',
          scanCompletedAt: new Date(),
          createdById: kontaktId,
        },
      }),
      { sqlState: '23001', meldung: /in fibu verknüpft, neue Version gesperrt/ },
    );
    await dbAbgewiesen(
      prismaOwner.document.update({
        where: { id: d.dokumentId },
        data: { deletedAt: new Date(), deletedByStaff: staffId },
      }),
      { sqlState: '23001', meldung: /in fibu verknüpft, Löschen gesperrt/ },
    );
  });

  // DOC-VERSION-IMMUTABILITY-001: Der Typ des Dokuments stammt aus der ersten Fassung.
  it('P16: sendet den Dateityp der übergebenen Version, nicht den des Dokuments', async () => {
    const d = await dokument();
    await prismaOwner.documentVersion.create({
      data: {
        documentId: d.dokumentId,
        versionNo: 2,
        storageBucket: 'none-test',
        storageKey: `${d.key}-2`,
        sha256: createHash('sha256').update(d.bytes).digest(),
        sizeBytes: BigInt(d.bytes.byteLength),
        mimeType: 'image/png',
        scanStatus: 'CLEAN',
        scanCompletedAt: new Date(),
        createdById: kontaktId,
      },
    });
    objekte.set(`${d.key}-2`, d.bytes);
    const zweite = await prismaOwner.documentVersion.findFirstOrThrow({
      where: { documentId: d.dokumentId, versionNo: 2 },
      select: { id: true },
    });
    await reicheBelegEin(deps(), auftrag({ ...d, versionId: zweite.id }));
    expect(fibu.anfragen[0]!.query).toMatchObject({ versionId: zweite.id, mime: 'image/png' });
  });

  it('Idempotenz: ein zweiter Auftrag nach der Annahme sendet nicht, zwei gleichzeitige binden einmal', async () => {
    const d = await dokument();
    await reicheBelegEin(deps(), auftrag(d));
    expect(await reicheBelegEin(deps(), auftrag(d))).toEqual({ ergebnis: 'BEREITS_ANGENOMMEN' });
    expect(fibu.anfragen).toHaveLength(1);

    const e = await dokument();
    const [x, y] = await Promise.all([
      reicheBelegEin(deps(), auftrag(e)),
      reicheBelegEin(deps(), auftrag(e)),
    ]);
    // Je nach Verschränkung prüft der zweite Auftrag vor oder nach der Annahme
    // des ersten: Entweder übergeben beide (fibu nimmt dieselbe Version
    // idempotent an), oder der zweite sieht die Annahme. In beiden Fällen
    // entsteht die Bindung einmal (Advisory-Lock, Index) und fibu meldet genau
    // eine neue Annahme.
    const ergebnisse = [x.ergebnis, y.ergebnis].sort();
    expect([
      ['BEREITS_ANGENOMMEN', 'UEBERGEBEN'],
      ['UEBERGEBEN', 'UEBERGEBEN'],
    ]).toContainEqual(ergebnisse);
    const neu = [x, y].flatMap((r) => (r.ergebnis === 'UEBERGEBEN' ? [r['neu']] : []));
    expect(neu.filter((wert) => wert === true)).toHaveLength(1);
    const refs = await bindungen(e.versionId);
    expect(refs).toHaveLength(1);
    expect(refs[0]!.fibuAngenommenAm).not.toBeNull();
  });

  it('Ausfall (503): wiederholbar, Bindung bleibt offen; die Wiederholung wird angenommen', async () => {
    const d = await dokument();
    fibu.verhalten = ['503'];
    await anwendungAbgewiesen(reicheBelegEin(deps(), auftrag(d), { letzterVersuch: false }), {
      klasse: BelegWiederholbar,
      meldung: '(DIENST)',
    });
    let refs = await bindungen(d.versionId);
    expect(refs).toHaveLength(1);
    expect(refs[0]).toMatchObject({ releasedAt: null, fibuAngenommenAm: null });
    expect(log.warn).toHaveBeenCalledWith(
      expect.objectContaining({ fehler: 'FibuNichtVerfuegbar', status: 503 }),
      'fibu-belege: fibu nicht erreichbar (Wiederholung)',
    );
    expect(await reicheBelegEin(deps(), auftrag(d))).toMatchObject({ ergebnis: 'UEBERGEBEN' });
    refs = await bindungen(d.versionId);
    expect(refs).toHaveLength(1);
    expect(refs[0]!.fibuAngenommenAm).not.toBeNull();
    expect(fibu.anfragen).toHaveLength(2);
  });

  it('letzter Versuch gescheitert: Bindung bleibt offen (fail closed), Fehlerprotokoll', async () => {
    const d = await dokument();
    fibu.verhalten = ['503'];
    await anwendungAbgewiesen(reicheBelegEin(deps(), auftrag(d), { letzterVersuch: true }), {
      klasse: BelegWiederholbar,
    });
    expect(await bindungen(d.versionId)).toMatchObject([
      { releasedAt: null, fibuAngenommenAm: null },
    ]);
    expect(log.error).toHaveBeenCalledWith(
      expect.objectContaining({ fehler: 'FibuNichtVerfuegbar' }),
      'fibu-belege: fibu nicht erreichbar, letzter Versuch; Bindung bleibt offen',
    );
  });

  it('andere Bytes für dieselbe Version (409 IDEMPOTENZ_ABWEICHUNG): endgültig, Bindung freigegeben', async () => {
    const d = await dokument();
    fibu.verhalten = ['409I'];
    await endgueltig(reicheBelegEin(deps(), auftrag(d)), 'IDEMPOTENZ_ABWEICHUNG');
    const [ref] = await bindungen(d.versionId);
    expect(ref).toMatchObject({ releaseReason: 'NICHT_ANGENOMMEN', fibuAngenommenAm: null });
    expect(ref!.releasedAt).not.toBeNull();
    const akteur = await prismaOwner.fibuSystemakteur.findUniqueOrThrow({ where: { tenantId } });
    expect(ref!.releasedBy).toBe(akteur.akteurId);
    const freigabe = await prismaOwner.auditLog.findMany({
      where: { tenantId, resourceType: 'fibu_document_reference', resourceId: ref!.id },
    });
    expect(freigabe.map((e) => [e.action, e.actorType])).toEqual([
      ['fibu.beleg.freigeben', 'SYSTEM'],
    ]);
    // Gegenprobe: Ohne offene Bindung ist das Dokument wieder löschbar.
    await prismaOwner.document.update({
      where: { id: d.dokumentId },
      data: { deletedAt: new Date(), deletedByStaff: staffId },
    });
  });

  it('TAXONE_ABGELEHNT und 404 (Buchhaltung fehlt): endgültig, freigegeben, Hinweis nie im Log', async () => {
    const a = await dokument();
    fibu.verhalten = ['409T'];
    await endgueltig(reicheBelegEin(deps(), auftrag(a)), 'TAXONE_ABGELEHNT');
    expect(await bindungen(a.versionId)).toMatchObject([{ releaseReason: 'NICHT_ANGENOMMEN' }]);
    const b = await dokument();
    fibu.verhalten = ['404'];
    await endgueltig(reicheBelegEin(deps(), auftrag(b, { zweck: 'FIBU_BELEG' })), 'NICHT_GEFUNDEN');
    expect(await bindungen(b.versionId)).toMatchObject([{ releaseReason: 'NICHT_ANGENOMMEN' }]);
    expect(JSON.stringify(log.error.mock.calls)).not.toContain('Talwind');
  });

  it('Antwort mit anderer Referenz: Protokollfehler, endgültig, Bindung bleibt zur Klärung', async () => {
    const d = await dokument();
    fibu.verhalten = ['REFERENZ'];
    await endgueltig(reicheBelegEin(deps(), auftrag(d)), 'PROTOKOLL');
    expect(await bindungen(d.versionId)).toMatchObject([
      { releasedAt: null, fibuAngenommenAm: null },
    ]);
  });

  it('fibu bestimmt den Zweck am Inhalt: Bindung behält den Zweck der Übergabe', async () => {
    const d = await dokument();
    fibu.verhalten = ['KONTOAUSZUG'];
    expect(await reicheBelegEin(deps(), auftrag(d))).toEqual({
      ergebnis: 'UEBERGEBEN',
      zweck: 'TAXONE_EINGANG',
      zweckFibu: 'KONTOAUSZUG',
      neu: true,
      importiert: 3,
      duplikate: 1,
    });
    expect(await bindungen(d.versionId)).toMatchObject([{ fibuBelegZweck: 'TAXONE_EINGANG' }]);
  });

  it('lokale Prüfungen: endgültig ohne Anfrage; gebunden nur, was die Kanzlei noch klären kann', async () => {
    // FP-A9-10: Ohne Bindung sähe niemand den Beleg, und niemand reichte ihn nach.
    const sichtbar = ['METADATEN_UNGUELTIG', 'URHEBER_UNBEKANNT', 'MANDANT_INAKTIV'];
    const faelle: Array<[string, () => Promise<FibuBelegJob>]> = [
      ['AUFTRAG_UNGUELTIG', async () => ({ ...auftrag(await dokument()), zweck: 'X' as never })],
      ['HASH_ABWEICHUNG', async () => auftrag(await dokument(), { sha256: 'a'.repeat(64) })],
      ['VERSION_UNBEKANNT', async () => auftrag(await dokument(), { versionId: randomUUID() })],
      ['VERSION_UNBEKANNT', async () => auftrag(await dokument(), { mandantId: andererMandant })],
      [
        'VERSION_UNBEKANNT',
        async () => ({ ...auftrag(await dokument()), tenantId: fremderTenant }),
      ],
      ['NICHT_SAUBER', async () => auftrag(await dokument({ scanStatus: 'PENDING' }))],
      [
        'DOKUMENT_AUSGESCHLOSSEN',
        async () => auftrag(await dokument({ classification: 'GWG_EVIDENCE' })),
      ],
      [
        'METADATEN_UNGUELTIG',
        async () => auftrag(await dokument({ title: 'Ordner/Rechnung.pdf' })),
      ],
      ['URHEBER_UNBEKANNT', async () => auftrag(await dokument(), { vonId: fremderKontakt })],
      [
        'URHEBER_UNBEKANNT',
        async () => auftrag(await dokument(), { vonArt: 'KANZLEI', vonId: kontaktId }),
      ],
      [
        'MANDANT_INAKTIV',
        async () => {
          const d = await dokument();
          await prismaOwner.document.update({
            where: { id: d.dokumentId },
            data: { clientId: inaktivId },
          });
          return auftrag(d, { mandantId: inaktivId, vonArt: 'KANZLEI', vonId: staffId });
        },
      ],
    ];
    for (const [grund, bau] of faelle) {
      const job = await bau();
      await endgueltig(reicheBelegEin(deps(), job), grund);
      expect(await bindungen(job.versionId), grund).toMatchObject(
        sichtbar.includes(grund)
          ? [{ releasedAt: null, fibuAngenommenAm: null, uebergabeGrund: grund }]
          : [],
      );
    }
    // Nicht die neueste Version: eine zweite Version derselben Datei (vor jeder Bindung).
    const d = await dokument();
    await prismaOwner.documentVersion.create({
      data: {
        documentId: d.dokumentId,
        versionNo: 2,
        storageBucket: 'none-test',
        storageKey: `tenants/${tenantId}/none/${randomUUID()}.bin`,
        sha256: Buffer.alloc(32, 2),
        sizeBytes: 1n,
        scanStatus: 'CLEAN',
        scanCompletedAt: new Date(),
        createdById: kontaktId,
      },
    });
    await endgueltig(reicheBelegEin(deps(), auftrag(d)), 'NICHT_NEUESTE_VERSION');
    // Gelöscht.
    const g = await dokument();
    await prismaOwner.document.update({
      where: { id: g.dokumentId },
      data: { deletedAt: new Date(), deletedByStaff: staffId },
    });
    await endgueltig(reicheBelegEin(deps(), auftrag(g)), 'DOKUMENT_GELOESCHT');
    expect(fibu.anfragen).toEqual([]);
  });

  it('Speicher: abweichende Bytes endgültig, Ausfall wiederholbar – beides an der Bindung', async () => {
    const d = await dokument();
    objekte.set(d.key, randomBytes(96));
    await endgueltig(reicheBelegEin(deps(), auftrag(d)), 'DATEI_ABWEICHUNG');
    expect(await bindungen(d.versionId)).toMatchObject([
      { releasedAt: null, uebergabeGrund: 'DATEI_ABWEICHUNG' },
    ]);
    const e = await dokument();
    speicherFehler = new Error('S3 nicht erreichbar tenants/geheim');
    await anwendungAbgewiesen(reicheBelegEin(deps(), auftrag(e)), {
      klasse: BelegWiederholbar,
      meldung: '(SPEICHER)',
    });
    expect(await bindungen(e.versionId)).toMatchObject([
      { releasedAt: null, uebergabeGrund: 'SPEICHER' },
    ]);
    expect(fibu.anfragen).toEqual([]);
    expect(JSON.stringify(log.warn.mock.calls)).not.toContain('tenants/geheim');
  });

  it('Speicher kennt das Objekt nicht (404): Hindernis der Datei, kein Ausfall', async () => {
    const fehlt = [
      s3Fehler('NoSuchKey'),
      s3Fehler('NoSuchVersion'),
      new StoredObjectError('MISSING_BODY', 'leer'),
    ];
    for (const fehler of fehlt) {
      const d = await dokument();
      speicherFehler = fehler;
      await endgueltig(reicheBelegEin(deps(), auftrag(d)), 'DATEI_FEHLT');
      expect(await bindungen(d.versionId)).toMatchObject([
        { releasedAt: null, uebergabeGrund: 'DATEI_FEHLT' },
      ]);
    }
    // Fehlt der ganze Bucket, liegt es nicht an der einen Datei.
    speicherFehler = s3Fehler('NoSuchBucket');
    await anwendungAbgewiesen(reicheBelegEin(deps(), auftrag(await dokument())), {
      klasse: BelegWiederholbar,
      meldung: '(SPEICHER)',
    });
    expect(fibu.anfragen).toEqual([]);
  });

  it('anonymisierter Mandant: keine neue Bindung', async () => {
    const mandant = await createActiveClientFixture(prismaOwner, tenantId, staffId, 'Muster D KG');
    const d = await dokument({ clientId: mandant });
    await prismaOwner.client.update({
      where: { id: mandant },
      data: { allowActive: false, anonymizedAt: new Date() },
    });
    const job = auftrag(d, { mandantId: mandant, vonArt: 'KANZLEI', vonId: staffId });
    await endgueltig(reicheBelegEin(deps(), job), 'MANDANT_INAKTIV');
    expect(await bindungen(d.versionId)).toEqual([]);
  });

  it('neue Version zwischen Prüfung und Bindung: der Guard weist die Bindung ab, nichts gesendet', async () => {
    const d = await dokument();
    const basis = deps();
    const mitRennen: FibuBelegDeps = {
      ...basis,
      leseBytes: async (ref, erwartet) => {
        const bytes = await basis.leseBytes(ref, erwartet);
        await prismaOwner.documentVersion.create({
          data: {
            documentId: d.dokumentId,
            versionNo: 2,
            storageBucket: 'none-test',
            storageKey: `tenants/${tenantId}/none/${randomUUID()}.bin`,
            sha256: Buffer.alloc(32, 3),
            sizeBytes: 1n,
            scanStatus: 'CLEAN',
            scanCompletedAt: new Date(),
            createdById: kontaktId,
          },
        });
        return bytes;
      },
    };
    await endgueltig(reicheBelegEin(mitRennen, auftrag(d)), 'BINDUNG_ABGELEHNT');
    expect(await bindungen(d.versionId)).toEqual([]);
    expect(fibu.anfragen).toEqual([]);
  });

  it('Gate: ohne aktives Modul bzw. ohne Dienst keine Anfrage, kein Systemakteur nötig', async () => {
    const d = await dokument();
    istAktiv = false;
    expect(await reicheBelegEin(deps(), auftrag(d))).toEqual({
      ergebnis: 'UEBERSPRUNGEN',
      grund: 'MODUL_AUS',
    });
    istAktiv = true;
    expect(await reicheBelegEin(deps(null), auftrag(d))).toEqual({
      ergebnis: 'UEBERSPRUNGEN',
      grund: 'NICHT_KONFIGURIERT',
    });
    expect(fibu.anfragen).toEqual([]);
    expect(await bindungen(d.versionId)).toEqual([]);
  });

  describe('FP-A9-10: Belege nachreichen (fibu-belege-nachreichen)', () => {
    const MINUTE = 60_000;
    const TAG = 24 * 60 * MINUTE;
    interface Kanzlei {
      tenantId: string;
      mandantId: string;
      staffId: string;
      kontaktId: string;
    }
    let k: Kanzlei;
    let entfernt: string[] = [];

    async function mandantMitKontakt(tenant: string, staff: string) {
      const id = await createActiveClientFixture(prismaOwner, tenant, staff, 'Muster A GmbH');
      const kontakt = await prismaOwner.clientContact.create({
        data: {
          tenantId: tenant,
          clientId: id,
          email: `anna-${randomUUID()}@example.test`,
          fullName: 'Anna Muster',
        },
        select: { id: true },
      });
      return { mandantId: id, kontaktId: kontakt.id };
    }

    beforeEach(async () => {
      const tenant = await createTenantFixture(prismaOwner, 'fibu-nachreichen');
      const staff = await createStaffFixture(prismaOwner, tenant, { name: 'admin', role: 'ADMIN' });
      k = { tenantId: tenant, staffId: staff, ...(await mandantMitKontakt(tenant, staff)) };
      entfernt = [];
    });

    const gestoert = new Gescheiterte();
    /** Ein Lauf, `spaeter` Millisekunden nach dem tatsächlichen Zeitpunkt. */
    function nachreichen(spaeter: number, ueber: Partial<FibuNachreichenDeps> = {}) {
      const nachreichenDeps: FibuNachreichenDeps = {
        ...deps(),
        db: prismaOwner,
        entferneAuftrag: async (jobId) => entfernt.push(jobId),
        gestoert,
        jetzt: () => Date.now() + spaeter,
        ...ueber,
      };
      return reicheBelegeNach(nachreichenDeps, { tenantId: k.tenantId });
    }
    /** Stündlicher Lauf (alle Abstände einer Stunde sind verstrichen). */
    const stundeSpaeter = (ueber: Partial<FibuNachreichenDeps> = {}) =>
      nachreichen(75 * MINUTE, ueber);

    const hochgeladen = (
      wer: { mandantId: string; kontaktId: string } = k,
      bytes: Buffer = randomBytes(96),
    ) =>
      dokument({ tenant: k.tenantId, clientId: wer.mandantId, createdById: wer.kontaktId, bytes });
    const auftragVon = (d: Dokument, wer: { mandantId: string; kontaktId: string } = k) =>
      auftrag(d, { tenantId: k.tenantId, mandantId: wer.mandantId, vonId: wer.kontaktId });
    async function uebergeben(wer?: { mandantId: string; kontaktId: string }): Promise<Dokument> {
      const d = await hochgeladen(wer);
      expect(await reicheBelegEin(deps(), auftragVon(d, wer))).toMatchObject({ neu: true });
      return d;
    }
    /** Jüngste Bindung des Belegs. */
    const bindung = (d: Dokument) =>
      prismaOwner.fibuDocumentReference.findFirstOrThrow({
        where: { documentVersionId: d.versionId },
        orderBy: { createdAt: 'desc' },
      });
    const bindungenVon = (d: Dokument) =>
      prismaOwner.fibuDocumentReference.findMany({ where: { documentVersionId: d.versionId } });
    /** „Erneut übergeben“ der Kanzlei an der jüngsten Bindung (uebergabeAnfordernTx). */
    const fordereAn = async (d: Dokument) =>
      prismaOwner.fibuDocumentReference.update({
        where: { id: (await bindung(d)).id },
        data: { uebergabeAngefordertAm: new Date() },
      });
    const setzeZulassung = (mandant: string, allowActive: boolean) =>
      prismaOwner.client.update({ where: { id: mandant }, data: { allowActive } });
    /** Täglicher Lauf (alle Abstände eines Tages sind verstrichen). */
    const tagSpaeter = () => nachreichen(TAG + MINUTE);
    /** Versionen der Anfragen seit dem letzten Aufruf, in der Reihenfolge des Eingangs. */
    const gesendet = () => fibu.anfragen.splice(0).map((a) => a.query['versionId']);
    const versionen = (...d: Dokument[]) => d.map((x) => x.versionId);

    it('langer Ausfall: Nach dem letzten Versuch der Warteschlange geht der Beleg von selbst hinaus', async () => {
      const d = await hochgeladen();
      fibu.verhalten = ['503'];
      await anwendungAbgewiesen(reicheBelegEin(deps(), auftragVon(d), { letzterVersuch: true }), {
        klasse: BelegWiederholbar,
      });
      expect(await bindung(d)).toMatchObject({ uebergabeGrund: 'DIENST', uebergabeVersuche: 1 });
      // Solange die Warteschlange noch wiederholen kann, sendet der Job nicht.
      fibu.anfragen = [];
      expect(await nachreichen(60 * MINUTE)).toMatchObject({ nachgereicht: 0, rueckstand: 1 });
      expect(gesendet()).toEqual([]);

      expect(await stundeSpaeter()).toMatchObject({ nachgereicht: 1, fehler: 0, rueckstand: 0 });
      expect(fibu.anfragen).toHaveLength(1);
      expect(fibu.anfragen[0]!.query).toEqual({
        mandantId: k.mandantId,
        dokumentId: d.dokumentId,
        versionId: d.versionId,
        sha256: sha(d.bytes),
        dateiname: TITEL,
        mime: 'application/pdf',
        zweck: 'TAXONE_EINGANG',
        vonArt: 'MANDANT',
        vonId: k.kontaktId,
      });
      expect(fibu.anfragen[0]!.body.equals(d.bytes)).toBe(true);
      const ref = await bindung(d);
      expect(ref).toMatchObject({ releasedAt: null, uebergabeGrund: null, uebergabeVersuche: 0 });
      expect(ref.fibuAngenommenAm).not.toBeNull();
      // Der gescheiterte Auftrag mit derselben Job-ID ist erledigt.
      expect(entfernt).toEqual([`fibu-beleg-${d.versionId}-TAXONE_EINGANG`]);
    });

    it('Ausfall während des Nachreichens: Lauf endet nach einer Anfrage, bei 5xx nach drei', async () => {
      const belege = [];
      for (let i = 0; i < 4; i += 1) belege.push(await hochgeladen());
      fibu.dauerhaft = '503';
      for (const d of belege) {
        await anwendungAbgewiesen(reicheBelegEin(deps(), auftragVon(d)), {
          klasse: BelegWiederholbar,
        });
      }
      gesendet();
      expect(await stundeSpaeter()).toMatchObject({ fehler: 3, rueckstand: 4 });
      expect(gesendet()).toHaveLength(3);
      await fibu.stoppen();
      const ohneDienst = await stundeSpaeter();
      await fibu.starten();
      expect(ohneDienst).toMatchObject({ fehler: 1, rueckstand: 4 });
      fibu.dauerhaft = null;
      expect(await stundeSpaeter()).toMatchObject({ nachgereicht: 4, fehler: 0, rueckstand: 0 });
    });

    it('Ablehnung der ersten Annahme: sofort sichtbar mit Grund, nach Behebung der Ursache angenommen', async () => {
      const d = await hochgeladen();
      fibu.verhalten = ['404'];
      await endgueltig(reicheBelegEin(deps(), auftragVon(d)), 'NICHT_GEFUNDEN');
      const erste = await bindung(d);
      expect(erste).toMatchObject({
        releaseReason: 'NICHT_ANGENOMMEN',
        erledigtAm: null,
        uebergabeGrund: 'NICHT_GEFUNDEN',
        uebergabeVersuche: 1,
      });
      gesendet();
      expect(await stundeSpaeter()).toMatchObject({ nichtUebergeben: 0, rueckstand: 1 });
      expect(gesendet()).toEqual([]);
      // Die Buchhaltung ist inzwischen eingerichtet: Der tägliche Versuch kommt an.
      expect(await tagSpaeter()).toMatchObject({ nachgereicht: 1, rueckstand: 0 });
      expect(gesendet()).toEqual(versionen(d));
      expect(await bindung(d)).toMatchObject({ releasedAt: null, uebergabeGrund: null });
      const alle = await prismaOwner.fibuDocumentReference.findMany({
        where: { documentVersionId: d.versionId },
        orderBy: { createdAt: 'asc' },
      });
      expect(alle.map((b) => [b.id === erste.id, b.erledigtAm !== null])).toEqual([
        [true, true],
        [false, false],
      ]);
    });

    it.each(['BANKKONTO_FEHLT', 'BANKKONTO_ABWEICHEND'] as const)(
      'FP-A7-16: Kontoauszug mit 409 %s: eigener Grund, Dokument frei, nach der Einrichtung auf Anforderung angenommen',
      async (grund) => {
        const d = await hochgeladen();
        fibu.verhalten = [grund];
        await endgueltig(reicheBelegEin(deps(), auftragVon(d)), grund);
        const erste = await bindung(d);
        expect(erste).toMatchObject({
          clientId: k.mandantId,
          releaseReason: 'NICHT_ANGENOMMEN',
          erledigtAm: null,
          uebergabeGrund: grund,
          uebergabeVersuche: 1,
        });
        expect(await nachreichen(0)).toMatchObject({ nachgereicht: 0, rueckstand: 1 });
        gesendet();
        // Das Bankkonto ist eingerichtet, die Kanzlei übergibt dieselbe Version erneut.
        await prismaOwner.fibuDocumentReference.update({
          where: { id: erste.id },
          data: { uebergabeAngefordertAm: new Date() },
        });
        fibu.verhalten = ['KONTOAUSZUG'];
        expect(await nachreichen(0)).toMatchObject({ nachgereicht: 1, rueckstand: 0 });
        expect(gesendet()).toEqual(versionen(d));
        const neue = await bindung(d);
        expect(neue).toMatchObject({ releasedAt: null, uebergabeGrund: null });
        expect(neue.fibuAngenommenAm).not.toBeNull();
        expect(JSON.stringify(log.error.mock.calls)).not.toContain('Talwind');
      },
    );

    describe('derselbe Kontoauszug noch einmal, das Bankkonto passt nicht mehr (D2)', () => {
      /** Reicht einen Auszug ein, den fibu wie angegeben beantwortet. */
      async function eingereicht(verhalten: Verhalten, wer: typeof k = k, bytes?: Buffer) {
        const d = await hochgeladen(wer, bytes);
        fibu.verhalten = [verhalten];
        return { d, ausgang: await reicheBelegEin(deps(), auftragVon(d, wer)).catch((f) => f) };
      }

      it.each(['BANKKONTO_ABWEICHEND', 'BANKKONTO_FEHLT'] as const)(
        'schon übernommen: 409 %s hinterlässt keinen Eintrag, die Datei ist frei',
        async (grund) => {
          const erste = (await eingereicht('KONTOAUSZUG')).d;
          const { d, ausgang } = await eingereicht(grund, k, erste.bytes);
          expect(ausgang).toEqual({ ergebnis: 'SCHON_UEBERNOMMEN' });
          // Maßgeblich ist, was fibu jetzt hat, nicht der Vermerk der Konsole.
          expect(fibu.abgleiche.map((a) => a.versionen)).toEqual([
            [{ versionId: erste.versionId, sha256: sha(erste.bytes) }],
          ]);
          const ref = await bindung(d);
          expect(ref).toMatchObject({
            releaseReason: 'NICHT_ANGENOMMEN',
            uebergabeGrund: grund,
            fibuAngenommenAm: null,
          });
          expect(ref.erledigtAm).not.toBeNull();
          expect(ref.erledigtVon).toBe(ref.releasedBy);
          const freigabe = await prismaOwner.auditLog.findFirstOrThrow({
            where: { tenantId: k.tenantId, action: 'fibu.beleg.freigeben', resourceId: ref.id },
          });
          expect(freigabe.after).toMatchObject({ grund, uebernommenMit: erste.versionId });
          gesendet();
          expect(await tagSpaeter()).toMatchObject({ nichtUebergeben: 0, rueckstand: 0 });
          expect(gesendet()).toEqual([]);
          expect(await bindung(erste)).toMatchObject({ releasedAt: null, uebergabeGrund: null });
        },
      );

      it('fibu hat den früheren nach einer Wiederherstellung nicht mehr: Der Eintrag bleibt', async () => {
        const erste = (await eingereicht('KONTOAUSZUG')).d;
        fibu.belege.clear();
        const { d, ausgang } = await eingereicht('BANKKONTO_ABWEICHEND', k, erste.bytes);
        expect(ausgang).toMatchObject({ grund: 'BANKKONTO_ABWEICHEND' });
        expect(await bindung(d)).toMatchObject({ erledigtAm: null, uebergabeVersuche: 1 });
        expect(await nachreichen(0)).toMatchObject({ rueckstand: 1 });
      });

      it('fibu hat den früheren nicht übernommen, oder er gehört einem anderen Mandanten: Der Eintrag bleibt', async () => {
        const abgewiesen = (await eingereicht('MEHRERE_KONTEN')).d;
        const zweite = await eingereicht('BANKKONTO_ABWEICHEND', k, abgewiesen.bytes);
        const anderer = { ...k, ...(await mandantMitKontakt(k.tenantId, k.staffId)) };
        const fremd = (await eingereicht('KONTOAUSZUG', anderer)).d;
        const dritte = await eingereicht('BANKKONTO_ABWEICHEND', k, fremd.bytes);
        const andereDatei = await eingereicht('BANKKONTO_ABWEICHEND');
        for (const { d, ausgang } of [zweite, dritte, andereDatei]) {
          expect(ausgang).toMatchObject({ grund: 'BANKKONTO_ABWEICHEND' });
          expect((await bindung(d)).erledigtAm).toBeNull();
        }
        expect(fibu.abgleiche).toEqual([]);
      });

      it('Abgleich gestört: Der Eintrag bleibt; der nächste Versuch schließt ihn, ohne ihn als nachgereicht zu zählen', async () => {
        const erste = (await eingereicht('KONTOAUSZUG')).d;
        fibu.abgleichGestoert = true;
        const { d, ausgang } = await eingereicht('BANKKONTO_ABWEICHEND', k, erste.bytes);
        expect(ausgang).toMatchObject({ grund: 'BANKKONTO_ABWEICHEND' });
        expect((await bindung(d)).erledigtAm).toBeNull();
        fibu.abgleichGestoert = false;
        fibu.dauerhaft = 'BANKKONTO_ABWEICHEND';
        expect(await tagSpaeter()).toMatchObject({
          nachgereicht: 0,
          nichtUebergeben: 0,
          rueckstand: 0,
        });
        expect((await bindung(d)).erledigtAm).not.toBeNull();
        expect(entfernt).toEqual([`fibu-beleg-${d.versionId}-TAXONE_EINGANG`]);
      });
    });

    it('D2: „Erneut übergeben“ als Auftrag und der Lauf des Nachreichens übergeben zusammen nur einmal', async () => {
      const abgelehnt = async () => {
        const d = await hochgeladen();
        fibu.verhalten = ['BANKKONTO_FEHLT'];
        await endgueltig(reicheBelegEin(deps(), auftragVon(d)), 'BANKKONTO_FEHLT');
        const ref = await prismaOwner.fibuDocumentReference.update({
          where: { id: (await bindung(d)).id },
          data: { uebergabeAngefordertAm: new Date() },
        });
        gesendet();
        return { d, job: fibuBelegAuftrag(ref)! };
      };
      // Der Auftrag ist fertig, bevor der Lauf beginnt.
      const erster = await abgelehnt();
      expect(erster.job).toEqual(auftragVon(erster.d));
      expect(await reicheBelegEin(deps(), erster.job)).toMatchObject({ neu: true });
      expect(await nachreichen(0)).toMatchObject({ nachgereicht: 0, rueckstand: 0 });
      expect(gesendet()).toEqual(versionen(erster.d));

      // Beide zugleich: eine offene Bindung, fibu übernimmt den Beleg einmal.
      const zweiter = await abgelehnt();
      const [auftragErgebnis, lauf] = await Promise.all([
        reicheBelegEin(deps(), zweiter.job),
        nachreichen(0),
      ]);
      expect(lauf).toMatchObject({ nichtUebergeben: 0, fehler: 0, rueckstand: 0 });
      expect(['UEBERGEBEN', 'BEREITS_ANGENOMMEN']).toContain(auftragErgebnis.ergebnis);
      const neuBeiFibu = log.info.mock.calls.filter(([felder]) => felder['neu'] === true);
      expect(neuBeiFibu).toHaveLength(2);
      const offen = (await bindungenVon(zweiter.d)).filter((b) => b.releasedAt === null);
      expect(offen).toHaveLength(1);
      expect(offen[0]).toMatchObject({ uebergabeGrund: null, uebergabeAngefordertAm: null });
    });

    it('„Erneut übergeben“, während fibu noch über den Beleg entscheidet: der nächste Lauf sendet', async () => {
      const d = await hochgeladen();
      fibu.waehrend = [() => fordereAn(d)];
      fibu.verhalten = ['BANKKONTO_FEHLT'];
      await endgueltig(reicheBelegEin(deps(), auftragVon(d)), 'BANKKONTO_FEHLT');
      const abgelehnt = await bindung(d);
      expect(abgelehnt).toMatchObject({
        releaseReason: 'NICHT_ANGENOMMEN',
        uebergabeGrund: 'BANKKONTO_FEHLT',
      });
      expect(abgelehnt.uebergabeAngefordertAm).not.toBeNull();
      gesendet();
      // Das Bankkonto ist inzwischen eingerichtet.
      expect(await nachreichen(0)).toMatchObject({ nachgereicht: 1, rueckstand: 0 });
      expect(gesendet()).toEqual(versionen(d));
      expect(await bindung(d)).toMatchObject({ releasedAt: null, uebergabeAngefordertAm: null });
    });

    it('„Erneut übergeben“, während ein Versuch eine frühere Ablehnung ablöst: Die Anforderung geht mit', async () => {
      const d = await hochgeladen();
      fibu.verhalten = ['BANKKONTO_FEHLT', '503'];
      await endgueltig(reicheBelegEin(deps(), auftragVon(d)), 'BANKKONTO_FEHLT');
      const basis = deps();
      const beimLesen: FibuBelegDeps = {
        ...basis,
        leseBytes: async (ref, erwartet) => {
          await fordereAn(d);
          return basis.leseBytes(ref, erwartet);
        },
      };
      await anwendungAbgewiesen(reicheBelegEin(beimLesen, auftragVon(d)), {
        klasse: BelegWiederholbar,
      });
      expect((await bindung(d)).uebergabeAngefordertAm).not.toBeNull();
      gesendet();
      expect(await nachreichen(0)).toMatchObject({ nachgereicht: 1, rueckstand: 0 });
      expect(gesendet()).toEqual(versionen(d));
    });

    describe('zwei Versuche zugleich, fibu entscheidet verschieden', () => {
      const versuch = (d: Dokument) => reicheBelegEin(deps(), auftragVon(d));
      /** Der erste Versuch liegt bei fibu; `dazwischen` läuft vor dessen Antwort. */
      const waehrendEinesVersuchs = (d: Dokument, dazwischen: () => Promise<unknown>) => {
        fibu.waehrend = [dazwischen];
        return versuch(d);
      };

      it('erst abgelehnt, dann angenommen: Die Annahme steht an einer neuen Bindung, das Dokument ist gesperrt', async () => {
        const d = await hochgeladen();
        fibu.verhalten = ['BANKKONTO_FEHLT', 'KONTOAUSZUG'];
        const erster = await waehrendEinesVersuchs(d, () =>
          endgueltig(versuch(d), 'BANKKONTO_FEHLT'),
        );
        expect(erster).toMatchObject({ ergebnis: 'UEBERGEBEN', neu: true });
        const ref = await bindung(d);
        expect(ref).toMatchObject({
          releasedAt: null,
          uebergabeGrund: null,
          uebergabeVersuche: 0,
          uebergabeZweck: 'KONTOAUSZUG',
          uebergabeHinweis: HINWEIS,
        });
        expect(ref.fibuAngenommenAm).not.toBeNull();
        const abgeloest = (await bindungenVon(d)).filter((b) => b.id !== ref.id);
        expect(abgeloest).toMatchObject([{ releaseReason: 'NICHT_ANGENOMMEN' }]);
        expect(abgeloest[0]!.erledigtAm).not.toBeNull();
        await dbAbgewiesen(
          prismaOwner.document.update({
            where: { id: d.dokumentId },
            data: { deletedAt: new Date(), deletedByStaff: k.staffId },
          }),
          { sqlState: '23001', meldung: /in fibu verknüpft, Löschen gesperrt/ },
        );
        gesendet();
        expect(await nachreichen(0)).toMatchObject({ nachgereicht: 0, rueckstand: 0 });
        expect(gesendet()).toEqual([]);
      });

      it('angenommen, das Dokument ist seit der Ablehnung gelöscht: Fehler im Log, keine stille Lücke', async () => {
        const d = await hochgeladen();
        fibu.verhalten = ['BANKKONTO_FEHLT'];
        const erster = waehrendEinesVersuchs(d, async () => {
          await endgueltig(versuch(d), 'BANKKONTO_FEHLT');
          await prismaOwner.document.update({
            where: { id: d.dokumentId },
            data: { deletedAt: new Date(), deletedByStaff: k.staffId },
          });
        });
        await endgueltig(erster, 'BINDUNG_ABGELEHNT');
        expect(log.error).toHaveBeenCalledWith(
          expect.objectContaining({ tenantId: k.tenantId, zweck: 'TAXONE_EINGANG' }),
          'fibu-belege: von fibu angenommen, aber das Dokument lässt sich nicht mehr binden; Klärung nötig',
        );
      });

      it('erst angenommen, dann eine verspätete Ablehnung: Sie zählt nicht mehr', async () => {
        const d = await hochgeladen();
        fibu.verhalten = ['OK', 'BANKKONTO_FEHLT'];
        const erster = await waehrendEinesVersuchs(d, () => versuch(d));
        expect(erster).toEqual({ ergebnis: 'BEREITS_ANGENOMMEN' });
        expect(await bindungenVon(d)).toMatchObject([
          { releasedAt: null, uebergabeGrund: null, uebergabeVersuche: 0 },
        ]);
        expect(log.error).not.toHaveBeenCalled();
        const rueckstand = await prismaOwner.fibuDocumentReference.count({
          where: { tenantId: k.tenantId, ...nichtUebergebeneBelege(new Date()) },
        });
        expect(rueckstand).toBe(0);
      });
    });

    it('FP-A7-17: Abweisung und Hinweis von fibu stehen an der Bindung, auch nach der Bestätigung', async () => {
      const d = await hochgeladen();
      const e = await hochgeladen();
      const f = await hochgeladen();
      fibu.verhalten = ['MEHRERE_KONTEN', 'OK', 'OHNE_HINWEIS'];
      for (const x of [d, e, f]) await reicheBelegEin(deps(), auftragVon(x));
      const abgewiesen = {
        fibuBelegZweck: 'TAXONE_EINGANG',
        uebergabeZweck: 'KONTOAUSZUG',
        uebergabeAbgewiesen: 'MEHRERE_KONTEN',
        uebergabeHinweis: HINWEIS,
        uebergabeGrund: null,
        releasedAt: null,
      };
      expect(await bindung(d)).toMatchObject(abgewiesen);
      expect(await bindung(e)).toMatchObject({
        uebergabeZweck: 'TAXONE_EINGANG',
        uebergabeAbgewiesen: null,
        uebergabeHinweis: HINWEIS,
      });
      expect(await bindung(f)).toMatchObject({
        uebergabeZweck: 'KONTOAUSZUG',
        uebergabeAbgewiesen: null,
        uebergabeHinweis: null,
      });
      // Die Kanzlei hat den Hinweis erledigt; dieselbe Antwort öffnet ihn nicht wieder.
      await prismaOwner.fibuDocumentReference.updateMany({
        where: { documentVersionId: d.versionId },
        data: { erledigtAm: new Date(), erledigtVon: staffId },
      });
      expect(await nachreichen(0)).toMatchObject({ bestaetigt: 3, fehler: 0, rueckstand: 0 });
      expect((await bindung(d)).erledigtAm).not.toBeNull();
      expect(await bindung(d)).toMatchObject(abgewiesen);
      // Nach einer Wiederherstellung wertet fibu neu aus: Ein anderes Ergebnis gilt als neu.
      fibu.belege.clear();
      fibu.dauerhaft = 'KONTOAUSZUG';
      await nachreichen(3 * 60 * MINUTE);
      expect(await bindung(d)).toMatchObject({
        uebergabeAbgewiesen: null,
        uebergabeHinweis: HINWEIS,
        erledigtAm: null,
        erledigtVon: null,
      });
      const alles = JSON.stringify([log.info, log.warn, log.error].map((l) => l.mock.calls));
      expect(alles).not.toContain('Talwind');
    });

    it('FP-A7-16: Ein angenommener Beleg geht noch einmal hinaus, wenn die erneute Übergabe aussteht', async () => {
      const d = await uebergeben();
      const auftragErneut = () => reicheBelegEin(deps(), auftragVon(d));
      expect(await auftragErneut()).toEqual({ ergebnis: 'BEREITS_ANGENOMMEN' });
      // fibu ist auf eine ältere Sicherung zurückgesetzt, das Bankkonto fehlt dort noch.
      fibu.belege.clear();
      const ref = await bindung(d);
      await prismaOwner.fibuDocumentReference.update({
        where: { id: ref.id },
        data: { uebergabeAngefordertAm: new Date() },
      });
      gesendet();
      fibu.verhalten = ['BANKKONTO_FEHLT'];
      await endgueltig(auftragErneut(), 'BANKKONTO_FEHLT');
      expect(gesendet()).toEqual(versionen(d));
      // Die Bindung bleibt: fibu hatte den Beleg. Der Grund hält die Übergabe offen.
      expect(await bindung(d)).toMatchObject({
        id: ref.id,
        releasedAt: null,
        uebergabeGrund: 'BANKKONTO_FEHLT',
        uebergabeAngefordertAm: null,
      });
      expect(await auftragErneut()).toMatchObject({ ergebnis: 'UEBERGEBEN', neu: true });
      expect(await bindung(d)).toMatchObject({ id: ref.id, uebergabeGrund: null });
      expect(await auftragErneut()).toEqual({ ergebnis: 'BEREITS_ANGENOMMEN' });
      expect(gesendet()).toEqual(versionen(d));
    });

    it('In fibu verlorener Beleg, „Erneut übergeben“ trifft einen Ausfall: bleibt in der Liste, der Auftrag wiederholt', async () => {
      const d = await uebergeben();
      await nachreichen(0);
      fibu.belege.clear();
      fibu.verhalten = ['BANKKONTO_FEHLT'];
      expect(await nachreichen(0)).toMatchObject({ nichtUebergeben: 1, rueckstand: 1 });
      await fordereAn(d);
      fibu.verhalten = ['503'];
      gesendet();
      const versuch = () => reicheBelegEin(deps(), auftragVon(d), { letzterVersuch: false });
      await anwendungAbgewiesen(versuch(), { klasse: BelegWiederholbar });
      expect(await nachreichen(20 * MINUTE)).toMatchObject({ rueckstand: 1 });
      // Der nächste Versuch der Warteschlange sendet, statt den Beleg für angenommen zu halten.
      expect(await versuch()).toMatchObject({ ergebnis: 'UEBERGEBEN', neu: true });
      expect(gesendet()).toEqual(versionen(d, d));
      expect(await nachreichen(0)).toMatchObject({ bestaetigt: 1, rueckstand: 0 });
    });

    it('Ablehnung wird nie endlos wiederholt: höchstens siebenmal, danach nur auf Anforderung', async () => {
      const abgelehnt = await hochgeladen();
      fibu.dauerhaft = '409T';
      await endgueltig(reicheBelegEin(deps(), auftragVon(abgelehnt)), 'TAXONE_ABGELEHNT');
      for (let tag = 1; tag <= FIBU_ABLEHNUNG_VERSUCHE + 3; tag += 1) await tagSpaeter();
      expect(gesendet()).toHaveLength(FIBU_ABLEHNUNG_VERSUCHE);
      expect(await bindung(abgelehnt)).toMatchObject({
        releaseReason: 'NICHT_ANGENOMMEN',
        uebergabeGrund: 'TAXONE_ABGELEHNT',
        uebergabeVersuche: FIBU_ABLEHNUNG_VERSUCHE,
      });
      // Zwischen den Versuchen ist das Dokument frei, die Liste nennt es einmal.
      expect(await nachreichen(0)).toMatchObject({ rueckstand: 1 });

      const { id } = await bindung(abgelehnt);
      await prismaOwner.fibuDocumentReference.update({
        where: { id },
        data: { uebergabeAngefordertAm: new Date() },
      });
      expect(await nachreichen(0)).toMatchObject({ nichtUebergeben: 1, rueckstand: 1 });
      expect(await nachreichen(0)).toMatchObject({ nichtUebergeben: 0 });
      expect(gesendet()).toHaveLength(1);

      // Erledigt: nie wieder gesendet und aus dem Rückstand.
      await prismaOwner.fibuDocumentReference.update({
        where: { id: (await bindung(abgelehnt)).id },
        data: { erledigtAm: new Date(), erledigtVon: k.staffId },
      });
      fibu.dauerhaft = null;
      expect(await nachreichen(30 * TAG)).toMatchObject({ nachgereicht: 0, rueckstand: 0 });
      expect(gesendet()).toEqual([]);
    });

    describe('FIBU-NACHWEIS-001: „Erledigt“, während noch ein Versuch aussteht', () => {
      /** „Erledigt“ der Kanzlei, mit der Bedingung von ablehnungErledigenTx. */
      const erledige = async (d: Dokument) => {
        const { count } = await prismaOwner.fibuDocumentReference.updateMany({
          where: { ...FIBU_BELEG_ABGELEHNT, id: (await bindung(d)).id },
          data: { erledigtAm: new Date(), erledigtVon: k.staffId },
        });
        expect(count).toBe(1);
      };
      const versuch = (d: Dokument, ueber: FibuBelegDeps = deps()) =>
        reicheBelegEin(ueber, auftragVon(d), { letzterVersuch: false });
      async function abgelehnt(): Promise<Dokument> {
        const d = await hochgeladen();
        fibu.verhalten = ['409T'];
        await endgueltig(versuch(d), 'TAXONE_ABGELEHNT');
        gesendet();
        return d;
      }
      /** Nichts gesendet, keine neue Bindung, der Vermerk der Person steht. */
      const bleibtErledigt = async (d: Dokument) => {
        expect(gesendet()).toEqual([]);
        const alle = await bindungenVon(d);
        expect(alle).toMatchObject([
          { releaseReason: 'NICHT_ANGENOMMEN', erledigtVon: k.staffId, fibuAngenommenAm: null },
        ]);
      };

      it('Wiederholung der Queue nach einem Speicherausfall: endet ohne Anfrage', async () => {
        const d = await abgelehnt();
        await fordereAn(d);
        speicherFehler = new Error('S3 nicht erreichbar');
        await anwendungAbgewiesen(versuch(d), { klasse: BelegWiederholbar, meldung: '(SPEICHER)' });
        await erledige(d);
        // Der Speicher ist weiter gestört: Der Beleg kommt nicht gesperrt in die Liste zurück.
        expect(await versuch(d)).toEqual({ ergebnis: 'ERLEDIGT' });
        await bleibtErledigt(d);
        speicherFehler = null;
        expect(await versuch(d)).toEqual({ ergebnis: 'ERLEDIGT' });
        await bleibtErledigt(d);
        // Auch ein Hindernis (Mandant ruht) bindet ihn nicht neu.
        await setzeZulassung(k.mandantId, false);
        expect(await versuch(d)).toEqual({ ergebnis: 'ERLEDIGT' });
        await bleibtErledigt(d);
      });

      it('während eines Laufs des Nachreichens: Der schon eingelesene Beleg geht nicht hinaus', async () => {
        const [erster, zweiter] = [await abgelehnt(), await abgelehnt()];
        fibu.waehrend = [() => erledige(zweiter)];
        expect(await tagSpaeter()).toMatchObject({
          nachgereicht: 1,
          nichtUebergeben: 0,
          fehler: 0,
          rueckstand: 0,
        });
        expect(gesendet()).toEqual(versionen(erster));
        await bleibtErledigt(zweiter);
      });

      it.each([
        ['lesbar', false],
        ['nicht lesbar', true],
      ])('zwischen Prüfung und Bindung, Datei %s: keine neue Bindung', async (_datei, gestoert) => {
        const d = await abgelehnt();
        const basis = deps();
        const beimLesen: FibuBelegDeps = {
          ...basis,
          leseBytes: async (ref, erwartet) => {
            await erledige(d);
            if (gestoert) throw new Error('S3 nicht erreichbar');
            return basis.leseBytes(ref, erwartet);
          },
        };
        if (gestoert) {
          await anwendungAbgewiesen(versuch(d, beimLesen), { klasse: BelegWiederholbar });
        } else {
          expect(await versuch(d, beimLesen)).toEqual({ ergebnis: 'ERLEDIGT' });
        }
        await bleibtErledigt(d);
      });

      it('während des Sendens: Nimmt fibu den Beleg an, steht die Annahme an einer neuen Bindung', async () => {
        const d = await hochgeladen();
        fibu.verhalten = ['409T', 'OK'];
        fibu.waehrend = [
          async () => {
            await endgueltig(versuch(d), 'TAXONE_ABGELEHNT');
            await erledige(d);
          },
        ];
        expect(await versuch(d)).toMatchObject({ ergebnis: 'UEBERGEBEN', neu: true });
        const ref = await bindung(d);
        expect(ref).toMatchObject({ releasedAt: null, uebergabeGrund: null });
        expect(ref.fibuAngenommenAm).not.toBeNull();
        expect(await versuch(d)).toEqual({ ergebnis: 'BEREITS_ANGENOMMEN' });
      });
    });

    it('abgelehnter Beleg: Ein Hindernis der Konsole sperrt das Dokument nicht wieder', async () => {
      const d = await hochgeladen();
      fibu.verhalten = ['409T'];
      await endgueltig(reicheBelegEin(deps(), auftragVon(d)), 'TAXONE_ABGELEHNT');
      objekte.delete(d.key);
      expect(await tagSpaeter()).toMatchObject({ nichtUebergeben: 1, rueckstand: 1 });
      expect(await bindung(d)).toMatchObject({
        releaseReason: 'NICHT_ANGENOMMEN',
        uebergabeGrund: 'DATEI_FEHLT',
      });
      // Gelöscht heißt erledigt.
      await prismaOwner.document.update({
        where: { id: d.dokumentId },
        data: { deletedAt: new Date(), deletedByStaff: k.staffId },
      });
      gesendet();
      expect(await nachreichen(30 * TAG)).toMatchObject({ nichtUebergeben: 0, rueckstand: 0 });
      expect(gesendet()).toEqual([]);
    });

    it('Vertragsverletzung: höchstens siebenmal, Bindung bleibt zur Klärung', async () => {
      const unklar = await hochgeladen();
      fibu.dauerhaft = 'REFERENZ';
      await endgueltig(reicheBelegEin(deps(), auftragVon(unklar)), 'PROTOKOLL');
      for (let tag = 1; tag <= FIBU_ABLEHNUNG_VERSUCHE + 3; tag += 1) {
        await nachreichen(TAG + MINUTE);
      }
      // Der erste Versuch zählt mit; danach bleibt der Beleg zur Klärung sichtbar.
      expect(gesendet()).toHaveLength(FIBU_ABLEHNUNG_VERSUCHE);
      expect(await bindung(unklar)).toMatchObject({
        releasedAt: null,
        uebergabeGrund: 'PROTOKOLL',
        uebergabeVersuche: FIBU_ABLEHNUNG_VERSUCHE,
      });
      expect(await stundeSpaeter()).toMatchObject({ rueckstand: 1 });
    });

    it('Mandant ruht schon vor der Bindung: Der Beleg wartet sichtbar und geht nach der Zulassung hinaus', async () => {
      const d = await hochgeladen();
      speicherFehler = new Error('S3 nicht erreichbar');
      await anwendungAbgewiesen(reicheBelegEin(deps(), auftragVon(d), { letzterVersuch: false }), {
        klasse: BelegWiederholbar,
        meldung: '(SPEICHER)',
      });
      speicherFehler = null;
      const nurRuhend = await hochgeladen();
      await setzeZulassung(k.mandantId, false);
      for (const x of [d, nurRuhend]) {
        await endgueltig(reicheBelegEin(deps(), auftragVon(x)), 'MANDANT_INAKTIV');
      }
      expect(await nachreichen(2 * TAG)).toMatchObject({ rueckstand: 2 });
      expect(gesendet()).toEqual([]);
      await setzeZulassung(k.mandantId, true);
      expect(await stundeSpaeter()).toMatchObject({ nachgereicht: 2, rueckstand: 0 });
      expect(new Set(gesendet())).toEqual(new Set(versionen(d, nurRuhend)));
    });

    it('Hindernis der Konsole: Grund an der Bindung, täglich erneut, ohne Anfrage an fibu', async () => {
      const d = await hochgeladen();
      fibu.verhalten = ['503'];
      await anwendungAbgewiesen(reicheBelegEin(deps(), auftragVon(d)), {
        klasse: BelegWiederholbar,
      });
      gesendet();
      objekte.delete(d.key);
      expect(await stundeSpaeter()).toMatchObject({ nichtUebergeben: 1, rueckstand: 1 });
      expect(await bindung(d)).toMatchObject({ uebergabeGrund: 'DATEI_FEHLT' });
      expect(await stundeSpaeter()).toMatchObject({ nichtUebergeben: 0, rueckstand: 1 });
      expect(gesendet()).toEqual([]);
      objekte.set(d.key, d.bytes);
      expect(await nachreichen(TAG + MINUTE)).toMatchObject({ nachgereicht: 1, rueckstand: 0 });
    });

    it('Belege ohne Datei im Speicher halten den Abgleich mit fibu nicht auf', async () => {
      const verloren = await uebergeben();
      for (let i = 0; i < 5; i += 1) {
        const d = await hochgeladen();
        objekte.delete(d.key);
        await reicheBelegEin(deps(), auftragVon(d)).catch(() => undefined);
      }
      fibu.belege.clear();
      gesendet();
      expect(await stundeSpaeter()).toMatchObject({ wiederhergestellt: 1, fehler: 0 });
      expect(gesendet()).toEqual(versionen(verloren));
      // Sie bleiben sichtbar; der Job sucht die Dateien einmal am Tag.
      gelesen = 0;
      expect(await stundeSpaeter()).toMatchObject({ nichtUebergeben: 0, rueckstand: 5 });
      expect(gelesen).toBe(0);
      expect(await tagSpaeter()).toMatchObject({ nichtUebergeben: 5, fehler: 0, rueckstand: 5 });
      expect(gesendet()).toEqual([]);
    });

    it('Speicher fort: Nach drei Fehlern übergibt der Lauf nichts mehr nach, vergleicht aber mit fibu', async () => {
      const [bekannt, verloren] = [await uebergeben(), await uebergeben()];
      fibu.belege.delete(verloren.versionId);
      const offen = [];
      speicherFehler = new Error('S3 nicht erreichbar');
      for (let i = 0; i < 5; i += 1) {
        const d = await hochgeladen();
        await anwendungAbgewiesen(reicheBelegEin(deps(), auftragVon(d)), {
          klasse: BelegWiederholbar,
        });
        offen.push(d);
      }
      gesendet();
      gelesen = 0;
      // Der in fibu verlorene Beleg bekommt noch einen eigenen Versuch und steht danach mit
      // in der Liste.
      expect(await stundeSpaeter()).toMatchObject({ fehler: 4, bestaetigt: 1, rueckstand: 6 });
      expect(gelesen).toBe(4);
      expect((await bindung(bekannt)).fibuGeprueftAm).not.toBeNull();
      expect(gesendet()).toEqual([]);
      // Der Speicher ist zurück: Nichts fehlt mehr.
      speicherFehler = null;
      expect(await stundeSpaeter()).toMatchObject({
        nachgereicht: 5,
        wiederhergestellt: 1,
        fehler: 0,
        rueckstand: 0,
      });
      expect(new Set(gesendet())).toEqual(new Set(versionen(verloren, ...offen)));
    });

    it('Einzelne unlesbare Dateien halten verlorene Belege nicht auf', async () => {
      const verloren = await uebergeben();
      for (let i = 0; i < 4; i += 1) {
        const d = await hochgeladen();
        unlesbar.add(d.key);
        await reicheBelegEin(deps(), auftragVon(d)).catch(() => undefined);
      }
      fibu.belege.clear();
      gesendet();
      expect(await stundeSpaeter()).toMatchObject({ wiederhergestellt: 1, fehler: 3 });
      expect(gesendet()).toEqual(versionen(verloren));
    });

    // Bis zum 23.12.2026 begann jeder Lauf mit den zuerst angenommenen Belegen. Waren genug
    // davon dauerhaft unlesbar, kamen die späteren nie an die Reihe, und niemand sah es.
    it.each([1000, 2])(
      'Dauerhaft unlesbare verlorene Belege halten spätere nicht auf und sind sichtbar (Blöcke zu %i)',
      async (jeAbgleich) => {
        for (let i = 0; i < 4; i += 1) unlesbar.add((await uebergeben()).key);
        const lesbar = await uebergeben();
        expect(await nachreichen(0)).toMatchObject({ bestaetigt: 5, rueckstand: 0 });
        fibu.belege.clear();
        gesendet();
        gelesen = 0;
        // Drei Ausfälle in Folge beenden den Schritt.
        expect(await stundeSpaeter({ jeAbgleich })).toMatchObject({ fehler: 3, rueckstand: 3 });
        expect(gelesen).toBe(3);
        expect(await stundeSpaeter({ jeAbgleich })).toMatchObject({
          wiederhergestellt: 1,
          fehler: 4,
          rueckstand: 4,
        });
        expect(gesendet()).toEqual(versionen(lesbar));
        // Die Dateien sind wieder da: Nichts fehlt mehr, nichts steht mehr in der Liste.
        unlesbar.clear();
        expect(await stundeSpaeter()).toMatchObject({ wiederhergestellt: 4, rueckstand: 0 });
      },
    );

    it('Unlesbare verlorene Belege halten früher angenommene ohne Ergebnis nicht auf', async () => {
      for (let i = 0; i < 3; i += 1) unlesbar.add((await uebergeben()).key);
      fibu.belege.clear();
      const [auchUnlesbar, frueher] = [await uebergeben(), await uebergeben()];
      unlesbar.add(auchUnlesbar.key);
      await prismaOwner.fibuDocumentReference.updateMany({
        where: { documentVersionId: { in: versionen(auchUnlesbar, frueher) } },
        data: { uebergabeZweck: null, uebergabeHinweis: null },
      });
      gesendet();
      // Der Schritt zählt seine Ausfälle selbst: Der vierte beendet ihn nicht.
      expect(await stundeSpaeter()).toMatchObject({ fehler: 4, bestaetigt: 1 });
      expect(gesendet()).toEqual(versionen(frueher));
    });

    it.each([
      ['503', 3],
      ['TRANSPORT', 1],
    ] as const)(
      'Belege, an denen fibu immer scheitert (%s), halten den Abgleich nicht auf',
      async (stoerung, fehler) => {
        const verloren = await uebergeben();
        for (let i = 0; i < 3; i += 1) {
          const d = await hochgeladen();
          fibu.scheitertAn.set(d.versionId, stoerung);
          await anwendungAbgewiesen(reicheBelegEin(deps(), auftragVon(d)), {
            klasse: BelegWiederholbar,
          });
        }
        fibu.belege.delete(verloren.versionId);
        gesendet();
        expect(await stundeSpaeter()).toMatchObject({ fehler, wiederhergestellt: 1 });
        expect(gesendet()).toHaveLength(fehler + 1);
      },
    );

    it('Restore von fibu: genau die fehlenden Belege gehen erneut hinaus, auch wenn danach neue ankamen', async () => {
      const [a, b] = [await uebergeben(), await uebergeben()];
      const sicherung = fibu.sichere();
      const [c, d] = [await uebergeben(), await uebergeben()];
      gesendet();
      expect(await nachreichen(0)).toMatchObject({ bestaetigt: 4, wiederhergestellt: 0 });
      // Danach vergleicht jeder Lauf nur noch, ohne etwas zu senden oder zu melden.
      const stand = await bindung(d);
      expect(await nachreichen(0)).toMatchObject({ bestaetigt: 0, wiederhergestellt: 0 });
      expect(await bindung(d)).toEqual(stand);
      expect(gesendet()).toEqual([]);

      fibu.spieleEin(sicherung);
      const e = await uebergeben();
      gesendet();
      expect(await nachreichen(0)).toMatchObject({ wiederhergestellt: 2, fehler: 0 });
      expect(new Set(gesendet())).toEqual(new Set(versionen(c, d)));
      expect(new Set(fibu.belege.keys())).toEqual(new Set(versionen(a, b, c, d, e)));
      expect(log.warn).toHaveBeenCalledWith(
        { tenantId: k.tenantId, fehlend: 2 },
        expect.stringContaining('kennt angenommene Belege nicht mehr'),
      );
      expect(await nachreichen(0)).toMatchObject({ bestaetigt: 2, wiederhergestellt: 0 });
      for (const x of [a, b, c, d, e]) expect((await bindung(x)).fibuGeprueftAm).not.toBeNull();
    });

    // Entstand die Sicherung, während der Job nachreichte, fehlen Belege mitten im Bestand,
    // und fibu kennt den jüngsten. Der Vergleich mit dem jüngsten fand sie nie.
    it('Sicherung während des Nachreichens: Lücken mitten im Bestand werden gefunden', async () => {
      const [a, b, c, d] = [
        await uebergeben(),
        await uebergeben(),
        await uebergeben(),
        await uebergeben(),
      ];
      await stundeSpaeter();
      const vorher = fibu.sichere();
      vorher.delete(a.versionId);
      vorher.delete(b.versionId);
      vorher.delete(c.versionId);
      // Erster Verlust; der Lauf reicht einen Beleg nach, dann entsteht die Sicherung.
      fibu.spieleEin(vorher);
      expect(await stundeSpaeter({ jeLauf: 1 })).toMatchObject({ wiederhergestellt: 1 });
      const sicherung = fibu.sichere();
      expect(await stundeSpaeter()).toMatchObject({ wiederhergestellt: 2 });
      await stundeSpaeter();
      fibu.spieleEin(sicherung);
      gesendet();
      expect(await stundeSpaeter()).toMatchObject({ wiederhergestellt: 2, fehler: 0 });
      expect(gesendet()).toHaveLength(2);
      expect(new Set(fibu.belege.keys())).toEqual(new Set(versionen(a, b, c, d)));
    });

    it('abweichende Prüfsumme: nichts überschreiben, die Kanzlei sieht den Beleg', async () => {
      const [a, b] = [await uebergeben(), await uebergeben()];
      await nachreichen(0);
      const echt = fibu.belege.get(b.versionId)!;
      fibu.belege.set(b.versionId, { ...echt, sha256: 'f'.repeat(64) });
      gesendet();
      expect(await nachreichen(0)).toMatchObject({ nichtUebergeben: 1, rueckstand: 1 });
      const gemeldet = {
        releasedAt: null,
        uebergabeGrund: 'IDEMPOTENZ_ABWEICHUNG',
        uebergabeVersuche: 1,
        fibuGeprueftAm: null,
      };
      expect(await bindung(b)).toMatchObject(gemeldet);
      expect(await bindung(a)).toMatchObject({ uebergabeGrund: null });
      // Weder später noch auf Anforderung ginge der Beleg hinaus; fibu behält, was es hat.
      expect(await nachreichen(2 * TAG)).toMatchObject({ nichtUebergeben: 0, rueckstand: 1 });
      expect(await bindung(b)).toMatchObject(gemeldet);
      await prismaOwner.fibuDocumentReference.updateMany({
        where: { documentVersionId: b.versionId },
        data: { uebergabeAngefordertAm: new Date() },
      });
      expect(await nachreichen(0)).toMatchObject({ nichtUebergeben: 1, rueckstand: 1 });
      expect(await bindung(b)).toMatchObject({ uebergabeAngefordertAm: null });
      expect(gesendet()).toEqual([]);
      expect(JSON.stringify(log.error.mock.calls)).not.toContain(b.versionId);
      // Ist fibu berichtigt, verschwindet der Beleg aus der Liste.
      fibu.belege.set(b.versionId, echt);
      expect(await nachreichen(0)).toMatchObject({ bestaetigt: 1, rueckstand: 0 });
      expect(await bindung(b)).toMatchObject({ uebergabeGrund: null, uebergabeVersuche: 0 });
    });

    it('Abgleich in Blöcken: jeder Beleg einmal, je Anfrage ein Mandant', async () => {
      const zweiter = await mandantMitKontakt(k.tenantId, k.staffId);
      const eigene = [await uebergeben(), await uebergeben(), await uebergeben()];
      const andere = [await uebergeben(zweiter), await uebergeben(zweiter)];
      // Dieselbe Version mit zweitem Zweck: fibu fragt der Job nur einmal nach ihr.
      await reicheBelegEin(deps(), { ...auftragVon(eigene[0]!), zweck: 'FIBU_BELEG' });
      expect(await nachreichen(0, { jeAbgleich: 2 })).toMatchObject({ bestaetigt: 6, fehler: 0 });
      const gefragt = fibu.abgleiche.map((x) => x.versionen.length);
      expect(gefragt.every((n) => n <= 2)).toBe(true);
      const je = (mandant: string) =>
        fibu.abgleiche
          .filter((x) => x.mandantId === mandant)
          .flatMap((x) => x.versionen.map((v) => v.versionId));
      expect(new Set(je(k.mandantId))).toEqual(new Set(versionen(...eigene)));
      expect(new Set(je(zweiter.mandantId))).toEqual(new Set(versionen(...andere)));
      fibu.belege.delete(andere[1]!.versionId);
      gesendet();
      expect(await nachreichen(0, { jeAbgleich: 2 })).toMatchObject({ wiederhergestellt: 1 });
      expect(gesendet()).toEqual(versionen(andere[1]!));
    });

    it('Endet ein Mandat während des Abgleichs, überspringt der Lauf keinen anderen Beleg', async () => {
      const zweiter = await mandantMitKontakt(k.tenantId, k.staffId);
      await uebergeben();
      await uebergeben(zweiter);
      fibu.waehrendAbgleich = (id) =>
        prismaOwner.client.update({ where: { id }, data: { allowActive: false } });
      await nachreichen(0, { jeAbgleich: 1 });
      expect(new Set(fibu.abgleiche.map((x) => x.mandantId))).toEqual(
        new Set([k.mandantId, zweiter.mandantId]),
      );
    });

    it('Ausfall beim Abgleich: nichts gilt als fehlend, der nächste Lauf vergleicht erneut', async () => {
      const [a, b] = [await uebergeben(), await uebergeben()];
      await nachreichen(0);
      fibu.belege.delete(a.versionId);
      gesendet();
      fibu.abgleichGestoert = true;
      expect(await nachreichen(0)).toMatchObject({ fehler: 1, wiederhergestellt: 0 });
      expect(gesendet()).toEqual([]);
      for (const x of [a, b]) expect((await bindung(x)).fibuGeprueftAm).not.toBeNull();
      await fibu.stoppen();
      expect(await nachreichen(0)).toMatchObject({ fehler: 1, wiederhergestellt: 0 });
      await fibu.starten();
      fibu.abgleichGestoert = false;
      expect(await nachreichen(0)).toMatchObject({ fehler: 0, wiederhergestellt: 1 });
      expect(gesendet()).toEqual(versionen(a));
    });

    it('Mandanten, zu denen der Abgleich immer ausfällt, halten die übrigen nicht auf', async () => {
      const mandanten = [k as { mandantId: string; kontaktId: string }];
      for (let i = 0; i < 3; i += 1) {
        mandanten.push(await mandantMitKontakt(k.tenantId, k.staffId));
      }
      mandanten.sort((a, b) => (a.mandantId < b.mandantId ? -1 : 1));
      const [vorn, gestoerter, ...hinten] = mandanten;
      await uebergeben(gestoerter);
      const verloren = [];
      for (const m of [vorn, ...hinten]) verloren.push(await uebergeben(m));
      fibu.belege.clear();
      gesendet();
      fibu.scheitertAn.set(gestoerter!.mandantId, 'TRANSPORT');
      // Was fibu vor dem Ausfall als fehlend genannt hat, geht schon hinaus.
      expect(await nachreichen(0)).toMatchObject({ fehler: 1, wiederhergestellt: 1 });
      expect(await nachreichen(0)).toMatchObject({ fehler: 1, wiederhergestellt: 2 });
      expect(gesendet()).toEqual(versionen(...verloren));
      // Ein zweiter fällt nur kurz aus: Der dauerhaft gestörte steht ihm nicht im Weg.
      fibu.scheitertAn.set(hinten[0]!.mandantId, 'TRANSPORT');
      await nachreichen(0);
      fibu.scheitertAn.delete(hinten[0]!.mandantId);
      fibu.belege.clear();
      expect(await nachreichen(0)).toMatchObject({ fehler: 1, wiederhergestellt: 2 });
      expect(await nachreichen(0)).toMatchObject({ fehler: 1, wiederhergestellt: 1 });
      fibu.scheitertAn.clear();
      expect(await nachreichen(0)).toMatchObject({ fehler: 0, wiederhergestellt: 1 });
    });

    /** Zwei Mandanten mit je einem angenommenen Beleg, in der Reihenfolge des Abgleichs. */
    async function zweiMitBeleg() {
      const mandanten = [await mandantMitKontakt(k.tenantId, k.staffId), k].sort((a, b) =>
        a.mandantId < b.mandantId ? -1 : 1,
      );
      const belege = [];
      for (const m of mandanten) belege.push(await uebergeben(m));
      gesendet();
      return { mandanten, belege };
    }

    it('Ausfälle beim Nachreichen zählen beim Abgleich nicht mit', async () => {
      const { mandanten, belege } = await zweiMitBeleg();
      const offen = await hochgeladen();
      fibu.verhalten = ['503', '503', '503'];
      for (const d of [offen, await hochgeladen()]) {
        await anwendungAbgewiesen(reicheBelegEin(deps(), auftragVon(d)), {
          klasse: BelegWiederholbar,
        });
      }
      fibu.verhalten = ['503', '503'];
      fibu.belege.delete(belege[1]!.versionId);
      // Der dritte Ausfall des Laufs, aber der erste des Abgleichs: Er endet daran nicht.
      fibu.scheitertAn.set(mandanten[0]!.mandantId, '503');
      expect(await stundeSpaeter()).toMatchObject({ fehler: 3, wiederhergestellt: 1 });
    });

    it('Ein Mandant, zu dem fibu wieder antwortet, gilt nicht mehr als gestört', async () => {
      const { mandanten, belege } = await zweiMitBeleg();
      fibu.scheitertAn.set(mandanten[0]!.mandantId, '503');
      expect(await nachreichen(0)).toMatchObject({ fehler: 1 });
      fibu.scheitertAn.clear();
      expect(await nachreichen(0)).toMatchObject({ fehler: 0 });
      // Jetzt fällt der zweite aus. Stünde der erste noch hinter ihm, käme er nicht an die Reihe.
      fibu.scheitertAn.set(mandanten[1]!.mandantId, 'TRANSPORT');
      fibu.belege.delete(belege[0]!.versionId);
      expect(await nachreichen(0)).toMatchObject({ fehler: 1, wiederhergestellt: 1 });
    });

    it('Modul während des Laufs ausgeschaltet: kein Abgleich mehr', async () => {
      await uebergeben();
      fibu.abgleiche = [];
      let gefragt = 0;
      const lauf = await nachreichen(0, { istAktiv: async () => (gefragt += 1) === 1 });
      expect(lauf).toMatchObject({ tenants: 1, bestaetigt: 0, fehler: 0 });
      expect(fibu.abgleiche).toEqual([]);
    });

    it('nennt fibu eine nicht gefragte Version, zählt die Antwort nicht', async () => {
      const a = await uebergeben();
      gesendet();
      fibu.abgleichAntwort = { fehlend: [a.versionId, randomUUID()], abweichend: [] };
      expect(await nachreichen(0)).toMatchObject({ fehler: 1, wiederhergestellt: 0 });
      expect(gesendet()).toEqual([]);
    });

    it('früher angenommen, Ergebnis nie gespeichert (FP-A7-17): einmal erneut übergeben', async () => {
      const d = await uebergeben();
      await prismaOwner.fibuDocumentReference.updateMany({
        where: { documentVersionId: d.versionId },
        data: { uebergabeZweck: null, uebergabeHinweis: null },
      });
      gesendet();
      fibu.verhalten = ['503'];
      expect(await nachreichen(0)).toMatchObject({ fehler: 1 });
      expect(await nachreichen(0)).toMatchObject({ fehler: 0, bestaetigt: 0 });
      // fibu hat den Beleg; der gescheiterte Versuch macht ihn nicht zum Rückstand.
      expect(await nachreichen(20 * MINUTE)).toMatchObject({ fehler: 0, rueckstand: 0 });
      expect(gesendet()).toHaveLength(1);
      expect(await stundeSpaeter()).toMatchObject({ bestaetigt: 1, wiederhergestellt: 0 });
      expect(gesendet()).toEqual(versionen(d));
      expect(await bindung(d)).toMatchObject({
        uebergabeZweck: 'TAXONE_EINGANG',
        uebergabeHinweis: HINWEIS,
      });
      await stundeSpaeter();
      expect(gesendet()).toEqual([]);
      expect(log.warn).not.toHaveBeenCalledWith(
        expect.anything(),
        expect.stringContaining('kennt angenommene Belege nicht mehr'),
      );
    });

    it('Restore: Grenze je Lauf und Ausfall verzögern nur, am Ende fehlt nichts', async () => {
      const a = await uebergeben();
      const sicherung = fibu.sichere();
      const rest = [await uebergeben(), await uebergeben(), await uebergeben()];
      await stundeSpaeter();
      fibu.spieleEin(sicherung);
      const neu = await uebergeben();
      gesendet();
      await stundeSpaeter({ jeLauf: 2 });
      expect(gesendet()).toHaveLength(2);
      fibu.verhalten = ['503'];
      await stundeSpaeter({ jeLauf: 2 });
      await stundeSpaeter({ jeLauf: 2 });
      expect(new Set(fibu.belege.keys())).toEqual(new Set(versionen(a, ...rest, neu)));
    });

    it('Restore während der Mandant ruht: nach der Zulassung erhält fibu die Belege wieder', async () => {
      const ruhend = await mandantMitKontakt(k.tenantId, k.staffId);
      const a = await uebergeben();
      const sicherung = fibu.sichere();
      const [b, c] = [await uebergeben(ruhend), await uebergeben(ruhend)];
      const d = await uebergeben();
      await stundeSpaeter();
      await setzeZulassung(ruhend.mandantId, false);
      fibu.spieleEin(sicherung);
      gesendet();
      await stundeSpaeter();
      // Nach den Belegen des ruhenden Mandanten fragt der Job nicht.
      expect(gesendet()).toEqual(versionen(d));
      await setzeZulassung(ruhend.mandantId, true);
      expect(await stundeSpaeter()).toMatchObject({ wiederhergestellt: 2, fehler: 0 });
      expect(new Set(fibu.belege.keys())).toEqual(new Set(versionen(a, b, c, d)));
    });

    it('angenommener Beleg, den fibu nach dem Restore ablehnt: Bindung bleibt, begrenzt wiederholt, sichtbar', async () => {
      const d = await uebergeben();
      await stundeSpaeter();
      fibu.belege.clear();
      fibu.dauerhaft = '404';
      gesendet();
      for (let tag = 1; tag <= FIBU_ABLEHNUNG_VERSUCHE + 3; tag += 1) {
        await nachreichen(TAG + MINUTE);
      }
      expect(gesendet()).toHaveLength(FIBU_ABLEHNUNG_VERSUCHE);
      expect(await bindung(d)).toMatchObject({
        releasedAt: null,
        uebergabeGrund: 'NICHT_GEFUNDEN',
        fibuGeprueftAm: null,
      });
      expect(await stundeSpaeter()).toMatchObject({ rueckstand: 1 });
    });

    it('Gate: ohne aktives Modul und ohne Dienst keine Anfrage', async () => {
      await uebergeben();
      gesendet();
      istAktiv = false;
      expect(await stundeSpaeter()).toMatchObject({ tenants: 0 });
      istAktiv = true;
      expect(await stundeSpaeter({ belegdienst: () => null })).toMatchObject({ tenants: 0 });
      expect(gesendet()).toEqual([]);
    });
  });

  it('nie Titel, Mandanten-, Personen-IDs oder Hinweise von fibu im Log', async () => {
    const d = await dokument();
    await reicheBelegEin(deps(), auftrag(d, { zweck: 'KONTOAUSZUG' }));
    const e = await dokument();
    fibu.verhalten = ['409T'];
    await reicheBelegEin(deps(), auftrag(e)).catch(() => undefined);
    await reicheBelegEin(deps(), auftrag(await dokument(), { vonId: fremderKontakt })).catch(
      () => undefined,
    );
    const geloggt = JSON.stringify([
      ...log.info.mock.calls,
      ...log.warn.mock.calls,
      ...log.error.mock.calls,
    ]);
    expect(log.info).toHaveBeenCalledWith(
      expect.objectContaining({ zweckFibu: 'KONTOAUSZUG', importiert: 3 }),
      'fibu-belege: Beleg übergeben',
    );
    for (const geheim of ['Talwind', 'Beispiel GmbH', mandantId, kontaktId, fremderKontakt]) {
      expect(geloggt).not.toContain(geheim);
    }
  });
});
