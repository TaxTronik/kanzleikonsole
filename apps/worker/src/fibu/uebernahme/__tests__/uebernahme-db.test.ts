// =============================================================================
// Übernahme der Bestände aus fibu (F7, Phase 2): Ablage eines Übernahmepakets
// gegen echtes PostgreSQL (Owner wie im Worker, Tenant-Transaktionen, Trigger,
// CHECKs, Bindung fibu_document_reference). Der Object Store ist eine Attrappe
// (Vorbereiten mit Virenfund, Schreiben); Journal, settle_storage_intent,
// Dokument, Versionen, Bindung und Audit sind echt. Das Paket entspricht dem
// Format von `@fibu/migration` (liste.json, dateien/<sha256>).
//
// Belegt: Probelauf schreibt nichts und keine Quittung; echter Lauf legt
// Dokument und Versionen unter den IDs der Liste an (mehrere Versionen,
// Versionsnummern), bindet die letzte Version (BELEG, Zweck der Liste, von
// fibu angenommen), blendet in fibu entfernte Belege ohne Bindung aus, gibt
// Eingänge der taxone-Mandantin im Portal frei, weist Virenfund
// (SCHADSOFTWARE), fehlende Datei (DATEI_FEHLT), abweichende Bytes
// (HASH_ABWEICHUNG) und fremd belegte IDs (ID_VERGEBEN) ab und schreibt die
// Quittung; eine Wiederholung legt nichts doppelt an und nennt dieselben
// Einträge; ein Paket aus einem Probelauf von fibu wird nur geprüft.
// Nur synthetische Daten mit Platzhalternamen.
//
// Fachkatalog: FIBU-NACHWEIS-001
// =============================================================================

import { createHash, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

const enabled = process.env['WORKER_DB_TEST'] === '1' || process.env['DB_TESTS'] === '1';
if (!enabled && process.env['CI'] === 'true') {
  throw new Error(
    'WORKER_DB_TEST=1 oder DB_TESTS=1 fehlt: in CI wird keine DB-Suite übersprungen.',
  );
}

vi.mock('../../../logger', () => ({
  log: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

import { EvidenceService, LocalTimestampAdapter } from '@taxtronik/evidence';
import { retentionUntilForYears, UploadRejectedError } from '@taxtronik/storage';
import { prismaOwner } from '../../../prisma-owner';
import {
  createActiveClientFixture,
  createStaffFixture,
  createTenantFixture,
} from '../../../__tests__/app-role-db';
import { withWorkerTenantContext } from '../../../tenant-context';
import { log } from '../../../logger';
import { konsolenSpeicher, type AbholSpeicher } from '../../ablage';
import {
  ENTFERNT_GRUND,
  legeUebernahmeAb,
  UEBERNAHME_AKTION,
  type UebernahmeDeps,
} from '../ablegen';
import type { Quittung } from '../paket';

const describeDb = enabled ? describe : describe.skip;
const VIRUS = Buffer.from('X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR');
const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex');

interface Eintrag {
  id: string;
  dokumentId: string;
  versionNr: number;
  art: string;
  quelle: string;
  bezugId: string | null;
  titel: string;
  dateiname: string;
  mime: string;
  klasse: 'GOBD_INVOICE' | 'GOBD_CONTRACT' | 'GOBD_TAX';
  zweck: 'FIBU_BELEG' | 'TAXONE_EINGANG';
  fristBis: string;
  sha256: string;
  groesse: number;
  entferntAm: string | null;
  herkunft: string;
}

describeDb('Übernahme aus fibu: Paket ablegen (Phase 2)', () => {
  const evidence = new EvidenceService(new LocalTimestampAdapter());
  const verzeichnisse: string[] = [];
  let tenantId = '';
  let clientId = '';
  let andererClient = '';
  let staffId = '';

  /** Object Store als Attrappe (Vorbereiten mit Virenfund, Schreiben); Journal echt. */
  function speicher(): AbholSpeicher {
    const echt = konsolenSpeicher(prismaOwner, log, async ({ prepared: p }) => ({
      targetBucket: p.targetBucket,
      targetKey: p.targetKey,
      storageVersionId: `v-${randomUUID()}`,
      sha256: p.sha256,
      sizeBytes: p.sizeBytes,
      immutable: p.immutable,
      retentionUntil: p.retentionUntil,
      detectedMime: null,
    }));
    return {
      ...echt,
      vorbereiten: async ({ bytes, tenantId: t, retentionYears }) => {
        if (bytes.includes(VIRUS)) throw new UploadRejectedError('INFECTED', 'Testvirus');
        return {
          tier: 'GOBD',
          tenantId: t,
          targetBucket: 'gobd-test',
          targetKey: `tenants/${t}/gobd/2027/01/${randomUUID()}.bin`,
          sha256: createHash('sha256').update(bytes).digest(),
          sizeBytes: BigInt(bytes.byteLength),
          immutable: true,
          retentionUntil: retentionUntilForYears(retentionYears),
          detectedMime: null,
        };
      },
    };
  }

  const deps = (): UebernahmeDeps => ({
    speicher: speicher(),
    runAtomic: (t, fn) => withWorkerTenantContext(t, fn),
    audit: (tx, event) => evidence.record(tx, { ...event, before: null }),
  });

  const eintrag = (
    bytes: Buffer,
    ueber: Partial<Eintrag> & Pick<Eintrag, 'dokumentId'>,
  ): Eintrag => ({
    id: randomUUID(),
    versionNr: 1,
    art: 'BELEG',
    quelle: 'FIBU_637A6FD',
    bezugId: null,
    titel: 'Rechnung Bürobedarf (synthetisch)',
    dateiname: 'rechnung.pdf',
    mime: 'application/pdf',
    klasse: 'GOBD_INVOICE',
    zweck: 'FIBU_BELEG',
    fristBis: '2034-01-01T00:00:00.000Z',
    sha256: sha(bytes),
    groesse: bytes.byteLength,
    entferntAm: null,
    herkunft: 'fibu 637a6fd: documents/synthetisch',
    ...ueber,
  });

  /** Schreibt ein Paket wie `@fibu/migration` (liste.json, dateien/<sha256>). */
  function paket(
    dateien: Array<{ eintrag: Eintrag; bytes?: Buffer }>,
    modus: 'echt' | 'probelauf' = 'echt',
    mandant = clientId,
  ): string {
    const dir = mkdtempSync(join(tmpdir(), 'f7-uebernahme-'));
    verzeichnisse.push(dir);
    mkdirSync(join(dir, 'dateien'));
    for (const { eintrag: e, bytes } of dateien) {
      if (bytes) writeFileSync(join(dir, 'dateien', e.sha256), bytes);
    }
    const liste = {
      format: 'fibu-uebernahme-liste/1',
      erstellt: '2027-01-01T08:00:00.000Z',
      modus,
      quelle: 'FIBU_637A6FD',
      tenantId,
      clientId: mandant,
      ausfuehrend: { staffId, name: 'Anna Muster' },
      protokollSha256: 'a'.repeat(64),
      anker: modus === 'echt' ? { pos: 1, hash: 'b'.repeat(64) } : null,
      dateien: dateien.map((d) => d.eintrag),
      sha256: 'c'.repeat(64),
    };
    writeFileSync(join(dir, 'liste.json'), JSON.stringify(liste));
    return dir;
  }

  beforeAll(async () => {
    tenantId = await createTenantFixture(prismaOwner, 'f7-uebernahme');
    staffId = await createStaffFixture(prismaOwner, tenantId, {
      name: 'Anna Muster',
      role: 'ADMIN',
    });
    clientId = await createActiveClientFixture(
      prismaOwner,
      tenantId,
      staffId,
      'Muster & Beispiel GbR',
    );
    andererClient = await createActiveClientFixture(
      prismaOwner,
      tenantId,
      staffId,
      'Beispiel GmbH',
    );
  });

  afterAll(async () => {
    for (const dir of verzeichnisse) rmSync(dir, { recursive: true, force: true });
    await prismaOwner.$disconnect();
  });

  // Ein vollständiges Paket: Beleg mit zwei Versionen, entfernter Beleg,
  // Eingang der Mandantin, Virenfund, fehlende Datei, abweichende Bytes.
  const original = Buffer.from('%PDF-1.4 Rechnung Bürobedarf (synthetisch)');
  const abgeleitet = Buffer.from('<Invoice>synthetisch</Invoice>');
  const entfernt = Buffer.from('%PDF-1.4 doppelt hochgeladen (synthetisch)');
  const eingang = Buffer.from('%PDF-1.4 Eingangsrechnung Futterhandel Beispiel');
  const docA = randomUUID();
  const docB = randomUUID();
  const docC = randomUUID();
  const docVirus = randomUUID();
  const docFehlt = randomUUID();
  const docFalsch = randomUUID();
  const a1 = eintrag(original, { dokumentId: docA });
  const a2 = eintrag(abgeleitet, {
    dokumentId: docA,
    versionNr: 2,
    dateiname: 'factur-x.xml',
    mime: 'application/xml',
  });
  const b1 = eintrag(entfernt, {
    dokumentId: docB,
    klasse: 'GOBD_TAX',
    entferntAm: '2026-03-01T10:00:00.000Z',
  });
  const c1 = eintrag(eingang, {
    dokumentId: docC,
    art: 'TAXONE_EINGANG',
    quelle: 'TAXONE_STANDALONE',
    zweck: 'TAXONE_EINGANG',
  });
  const virus = eintrag(VIRUS, { dokumentId: docVirus });
  const fehlt = eintrag(Buffer.from('nie im Paket'), { dokumentId: docFehlt });
  const falsch = eintrag(Buffer.from('erwartet'), { dokumentId: docFalsch });
  let verzeichnis = '';

  it('Probelauf: prüft und scannt, schreibt nichts und keine Quittung', async () => {
    verzeichnis = paket([
      { eintrag: a1, bytes: original },
      { eintrag: a2, bytes: abgeleitet },
      { eintrag: b1, bytes: entfernt },
      { eintrag: c1, bytes: eingang },
      { eintrag: virus, bytes: VIRUS },
      { eintrag: fehlt },
      { eintrag: falsch, bytes: Buffer.from('erwartet') },
    ]);
    // Abweichende Bytes unter dem erwarteten SHA-256.
    writeFileSync(join(verzeichnis, 'dateien', falsch.sha256), 'anders');
    const ergebnis = await legeUebernahmeAb(deps(), { verzeichnis, staffId, probelauf: true });
    expect(ergebnis).toMatchObject({
      probelauf: true,
      dokumente: 6,
      abgewiesen: 3,
      quittung: null,
    });
    expect(existsSync(join(verzeichnis, 'quittung.json'))).toBe(false);
    expect(await prismaOwner.document.count({ where: { id: { in: [docA, docB, docC] } } })).toBe(0);
  });

  it('echter Lauf: Dokumente mit den IDs der Liste, Bindung, Ausblenden, Quittung', async () => {
    const ergebnis = await legeUebernahmeAb(deps(), { verzeichnis, staffId, probelauf: false });
    expect(ergebnis).toMatchObject({ dokumente: 6, abgelegt: 3, vorhanden: 0, abgewiesen: 3 });

    const versionen = await prismaOwner.documentVersion.findMany({
      where: { documentId: docA },
      orderBy: { versionNo: 'asc' },
      select: { id: true, versionNo: true, sha256: true, scanStatus: true, createdById: true },
    });
    expect(
      versionen.map((v) => [v.id, v.versionNo, Buffer.from(v.sha256).toString('hex')]),
    ).toEqual([
      [a1.id, 1, a1.sha256],
      [a2.id, 2, a2.sha256],
    ]);
    expect(versionen.every((v) => v.scanStatus === 'CLEAN' && v.createdById === staffId)).toBe(
      true,
    );
    const dokument = await prismaOwner.document.findUniqueOrThrow({ where: { id: docA } });
    expect(dokument).toMatchObject({
      tenantId,
      clientId,
      classification: 'GOBD_INVOICE',
      title: a1.titel,
      deletedAt: null,
      sharedWithClientAt: null,
    });
    // Frist: nie kürzer als die Mindestfrist der Liste.
    expect(dokument.retentionUntil!.getTime()).toBeGreaterThanOrEqual(Date.parse(a1.fristBis));

    const bindung = await prismaOwner.fibuDocumentReference.findFirstOrThrow({
      where: { documentId: docA },
    });
    expect(bindung).toMatchObject({
      documentVersionId: a2.id,
      fibuSubject: 'BELEG',
      fibuBelegZweck: 'FIBU_BELEG',
      createdBy: staffId,
      releasedAt: null,
    });
    expect(Buffer.from(bindung.sha256).toString('hex')).toBe(a2.sha256);
    expect(bindung.fibuAngenommenAm).not.toBeNull();

    // In fibu entfernt: abgelegt, ausgeblendet, ohne Bindung.
    const ausgeblendet = await prismaOwner.document.findUniqueOrThrow({ where: { id: docB } });
    expect(ausgeblendet).toMatchObject({ deletedByStaff: staffId, deleteReason: ENTFERNT_GRUND });
    expect(ausgeblendet.deletedAt).not.toBeNull();
    expect(await prismaOwner.fibuDocumentReference.count({ where: { documentId: docB } })).toBe(0);

    // Eingang der taxone-Mandantin: im Portal freigegeben, Bindung mit Zweck TAXONE_EINGANG.
    const eingangDok = await prismaOwner.document.findUniqueOrThrow({ where: { id: docC } });
    expect(eingangDok.sharedWithClientAt).not.toBeNull();
    expect(
      (await prismaOwner.fibuDocumentReference.findFirstOrThrow({ where: { documentId: docC } }))
        .fibuBelegZweck,
    ).toBe('TAXONE_EINGANG');

    // Abgewiesen: nichts angelegt.
    expect(
      await prismaOwner.document.count({ where: { id: { in: [docVirus, docFehlt, docFalsch] } } }),
    ).toBe(0);

    // Audit je abgelegtem Dokument, Akteur die Person der Konsole.
    const audit = await prismaOwner.auditLog.findMany({
      where: { tenantId, action: UEBERNAHME_AKTION },
      select: { resourceId: true, actorId: true },
    });
    expect(audit.map((a) => a.resourceId).sort()).toEqual([docA, docB, docC].sort());
    expect(audit.every((a) => a.actorId === staffId)).toBe(true);

    // Quittung im Format, das fibu einträgt.
    const text = readFileSync(join(verzeichnis, 'quittung.json'), 'utf8');
    expect(sha(Buffer.from(text))).toBe(ergebnis.quittungSha256);
    const quittung = JSON.parse(text) as Quittung;
    expect(quittung).toMatchObject({
      format: 'konsole-uebernahme-quittung/1',
      listeSha256: 'c'.repeat(64),
      tenantId,
      clientId,
      ausfuehrend: staffId,
    });
    expect(quittung.abgelegt).toEqual(
      expect.arrayContaining([
        {
          id: a1.id,
          dokumentId: docA,
          versionNr: 1,
          sha256: a1.sha256,
          referenzId: bindung.id,
          ausgeblendet: false,
        },
        {
          id: a2.id,
          dokumentId: docA,
          versionNr: 2,
          sha256: a2.sha256,
          referenzId: bindung.id,
          ausgeblendet: false,
        },
        {
          id: b1.id,
          dokumentId: docB,
          versionNr: 1,
          sha256: b1.sha256,
          referenzId: null,
          ausgeblendet: true,
        },
      ]),
    );
    expect(quittung.abgelegt).toHaveLength(4);
    expect(quittung.abgewiesen).toEqual(
      expect.arrayContaining([
        { id: virus.id, grund: 'SCHADSOFTWARE' },
        { id: fehlt.id, grund: 'DATEI_FEHLT' },
        { id: falsch.id, grund: 'HASH_ABWEICHUNG' },
      ]),
    );
  });

  it('Wiederholung: nichts doppelt, dieselben Einträge in der Quittung', async () => {
    const vorher = await prismaOwner.documentVersion.count({
      where: { documentId: { in: [docA, docB, docC] } },
    });
    const ergebnis = await legeUebernahmeAb(deps(), { verzeichnis, staffId, probelauf: false });
    expect(ergebnis).toMatchObject({ abgelegt: 0, vorhanden: 3, abgewiesen: 3 });
    expect(
      await prismaOwner.documentVersion.count({
        where: { documentId: { in: [docA, docB, docC] } },
      }),
    ).toBe(vorher);
    expect(await prismaOwner.fibuDocumentReference.count({ where: { documentId: docA } })).toBe(1);
    expect(ergebnis.quittung?.abgelegt).toHaveLength(4);
  });

  it('weist eine ID ab, die in der Konsole einem anderen Mandanten gehört', async () => {
    const fremd = eintrag(Buffer.from('fremd'), { dokumentId: docA });
    const dir = paket([{ eintrag: fremd, bytes: Buffer.from('fremd') }], 'echt', andererClient);
    const ergebnis = await legeUebernahmeAb(deps(), {
      verzeichnis: dir,
      staffId,
      probelauf: false,
    });
    expect(ergebnis.quittung?.abgewiesen).toEqual([{ id: fremd.id, grund: 'ID_VERGEBEN' }]);
    expect(await prismaOwner.documentVersion.count({ where: { id: fremd.id } })).toBe(0);
  });

  it('ein Paket aus einem Probelauf von fibu wird nur geprüft', async () => {
    const probe = eintrag(Buffer.from('probe'), { dokumentId: randomUUID() });
    const dir = paket([{ eintrag: probe, bytes: Buffer.from('probe') }], 'probelauf');
    await expect(
      legeUebernahmeAb(deps(), { verzeichnis: dir, staffId, probelauf: false }),
    ).rejects.toThrow(/Probelauf/);
    const geprueft = await legeUebernahmeAb(deps(), { verzeichnis: dir, staffId, probelauf: true });
    expect(geprueft.abgewiesen).toBe(0);
    expect(await prismaOwner.document.count({ where: { id: probe.dokumentId } })).toBe(0);
  });
});
