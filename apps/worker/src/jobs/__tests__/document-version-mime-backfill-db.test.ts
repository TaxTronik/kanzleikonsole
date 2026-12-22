// =============================================================================
// Nachtrag des Dateityps je Fassung gegen echtes PostgreSQL.
//
// Belegt die Kandidatenauswahl, die Typbestimmung aus dem Inhalt, das Speichern
// unter der App-Rolle mit RLS (withSystemContext) samt den Triggern von
// document_version (geschützte Fassungen und zugeordnete GwG-Belege erlauben
// genau diesen Nachtrag) sowie Wiederholbarkeit, Zeitbudget und Abbruch nach
// Speicherfehlern. Der Objektspeicher ist eine Attrappe; die Typerkennung ist
// die echte aus @taxtronik/storage. Nur mit ausdrücklichem Opt-in.
// Fachkatalog: DOC-VERSION-IMMUTABILITY-001
// =============================================================================

import { randomUUID } from 'node:crypto';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const enabled = process.env['WORKER_DB_TEST'] === '1' || process.env['DB_TESTS'] === '1';
if (!enabled && process.env['CI'] === 'true') {
  throw new Error(
    'WORKER_DB_TEST=1 oder DB_TESTS=1 fehlt: in CI wird keine DB-Suite übersprungen.',
  );
}
if (enabled) {
  const url = new URL(process.env['DATABASE_URL'] ?? 'missing:');
  if (
    !['postgres:', 'postgresql:'].includes(url.protocol) ||
    url.pathname.length < 2 ||
    !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
  ) {
    throw new Error('WORKER_DB_TEST requires a loopback PostgreSQL DATABASE_URL.');
  }
}

const h = vi.hoisted(() => ({
  objects: new Map<string, Buffer | Error>(),
  fetched: [] as Array<{ key: string; versionId?: string | null }>,
  log: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

vi.mock('bullmq', () => import('./mocks/bullmq'));
vi.mock('../../queues', () => ({ connection: {}, queues: {} }));
vi.mock('../../logger', () => ({ log: h.log }));
vi.mock('@taxtronik/storage', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@taxtronik/storage')>()),
  fetchVerifiedObjectBytes: async (ref: { key: string; versionId?: string | null }) => {
    h.fetched.push(ref);
    const object = h.objects.get(ref.key);
    if (object instanceof Buffer) return object;
    throw object ?? new Error(`Unbekanntes Objekt ${ref.key}`);
  },
}));

import { StoredObjectError } from '@taxtronik/storage';
import { withSystemContext, withTenantContext } from '@taxtronik/db';
import { dbAbgewiesen } from '@taxtronik/db/testing/db-fehler';
import { prismaOwner } from '../../prisma-owner';
import {
  DOCUMENT_VERSION_MIME_BATCH_SIZE,
  MAX_CONSECUTIVE_FAILURES,
  runDocumentVersionMimeBackfill,
} from '../document-version-mime-backfill';

const describeDb = enabled ? describe : describe.skip;
const NO_LIMIT = { exhausted: () => false };

const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const PDF_BYTES = Buffer.from('%PDF-1.7\nSynthetischer Beleg');
const PNG_BYTES = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]);
const CSV_BYTES = Buffer.from('Konto;Betrag\n1200;1,00\n');

/** ZIP nur mit zentralem Verzeichnis: genügt der Erkennung von OOXML. */
function zipBytes(entry: string): Buffer {
  const name = Buffer.from(entry);
  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50, 0);
  local.writeUInt16LE(name.length, 26);
  const central = Buffer.alloc(46);
  central.writeUInt32LE(0x02014b50, 0);
  central.writeUInt16LE(name.length, 28);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(1, 8);
  end.writeUInt16LE(1, 10);
  end.writeUInt32LE(central.length + name.length, 12);
  end.writeUInt32LE(local.length + name.length, 16);
  return Buffer.concat([local, name, central, name, end]);
}
const DOCX_BYTES = zipBytes('word/document.xml');

function missingObject(): Error {
  return Object.assign(new Error('The specified key does not exist.'), { name: 'NoSuchKey' });
}

describeDb('document-version-mime-backfill gegen PostgreSQL', () => {
  interface Tenant {
    tenantId: string;
    staffId: string;
    clientId: string;
    checkId: string;
  }

  async function createTenant(): Promise<Tenant> {
    const suffix = randomUUID();
    const tenant = await prismaOwner.tenant.create({
      data: { slug: `mime-${suffix}`, name: 'Dateityp Nachtrag' },
    });
    const staff = await prismaOwner.staffUser.create({
      data: {
        tenantId: tenant.id,
        email: `mime-${suffix}@example.test`,
        fullName: 'Anna Muster',
        passwordHash: 'x',
        roles: { create: { role: 'ADMIN' } },
      },
    });
    const client = await prismaOwner.client.create({
      data: { tenantId: tenant.id, kind: 'NATPERS', name: 'Max Beispiel' },
    });
    const check = await prismaOwner.gwgCheck.create({
      data: { tenantId: tenant.id, clientId: client.id },
    });
    return { tenantId: tenant.id, staffId: staff.id, clientId: client.id, checkId: check.id };
  }

  interface VersionSpec {
    object: Buffer | Error;
    mimeType?: string;
    scanStatus?: 'CLEAN' | 'PENDING';
    immutable?: boolean;
    unversioned?: boolean;
  }

  async function createDoc(tenant: Tenant, mimeType: string, versions: VersionSpec[]) {
    return prismaOwner.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT set_config('app.current_tenant_id', ${tenant.tenantId}, true),
        set_config('app.current_actor_id', ${tenant.staffId}, true),
        set_config('app.current_actor_type', 'STAFF', true)`;
      const document = await tx.document.create({
        data: {
          tenantId: tenant.tenantId,
          clientId: tenant.clientId,
          title: 'Synthetisches Dokument',
          classification: 'GWG_EVIDENCE',
          mimeType,
        },
      });
      const ids: string[] = [];
      for (const [index, spec] of versions.entries()) {
        const key = `tenants/${tenant.tenantId}/gwg/${document.id}/v${index + 1}`;
        h.objects.set(key, spec.object);
        const clean = (spec.scanStatus ?? 'CLEAN') === 'CLEAN';
        const version = await tx.documentVersion.create({
          data: {
            documentId: document.id,
            versionNo: index + 1,
            storageBucket: 'gwg-test',
            storageKey: key,
            storageVersionId: clean && !spec.unversioned ? `object-${index + 1}` : null,
            sha256: Buffer.alloc(32, index + 1),
            sizeBytes: 2048n,
            immutable: spec.immutable ?? false,
            scanStatus: spec.scanStatus ?? 'CLEAN',
            scanCompletedAt: clean ? new Date() : null,
            mimeType: spec.mimeType ?? null,
            createdById: tenant.staffId,
          },
        });
        ids.push(version.id);
      }
      return { documentId: document.id, versionIds: ids };
    });
  }

  async function mimes(doc: { documentId: string }) {
    const rows = await prismaOwner.documentVersion.findMany({
      where: { documentId: doc.documentId },
      orderBy: { versionNo: 'asc' },
      select: { mimeType: true },
    });
    return rows.map((row) => row.mimeType);
  }

  const run = (tenant: Tenant, budget = NO_LIMIT) =>
    runDocumentVersionMimeBackfill(budget, { tenantIds: [tenant.tenantId] });

  beforeEach(() => {
    vi.clearAllMocks();
    h.fetched.length = 0;
  });
  afterEach(() => h.objects.clear());

  describe('Bestand eines Mandanten', () => {
    let tenant: Tenant;
    beforeAll(async () => {
      tenant = await createTenant();
    });

    it('trägt den Typ jeder Fassung aus ihrem eigenen Inhalt nach', async () => {
      const wordThenPdf = await createDoc(tenant, DOCX, [
        { object: DOCX_BYTES, immutable: true },
        { object: PDF_BYTES, immutable: true },
      ]);
      const pdfThenWord = await createDoc(tenant, 'application/pdf', [
        { object: PDF_BYTES },
        { object: DOCX_BYTES, unversioned: true },
        { object: PNG_BYTES },
      ]);
      // Ohne Signatur: Der Dokumenttyp bleibt, wo er zutreffen kann.
      const csvThenCsv = await createDoc(tenant, 'text/csv', [
        { object: CSV_BYTES },
        { object: CSV_BYTES },
      ]);
      const pdfThenCsv = await createDoc(tenant, 'application/pdf', [
        // Alte PDF mit Vorspann: beim Upload als PDF angenommen.
        { object: Buffer.from('\n%PDF-1.4') },
        { object: CSV_BYTES },
      ]);
      const partlyStamped = await createDoc(tenant, 'application/pdf', [
        { object: PDF_BYTES },
        { object: PNG_BYTES, mimeType: 'image/png' },
      ]);

      expect(await run(tenant)).toEqual({
        examined: 10,
        stamped: 10,
        unavailable: 0,
        skipped: 0,
        failed: 0,
        backlog: 0,
        budgetExhausted: false,
        aborted: false,
      });
      expect(await mimes(wordThenPdf)).toEqual([DOCX, 'application/pdf']);
      expect(await mimes(pdfThenWord)).toEqual(['application/pdf', DOCX, 'image/png']);
      expect(await mimes(csvThenCsv)).toEqual(['text/csv', 'text/csv']);
      expect(await mimes(pdfThenCsv)).toEqual(['application/pdf', 'application/octet-stream']);
      expect(await mimes(partlyStamped)).toEqual(['application/pdf', 'image/png']);
      // Der nicht versionierte Bucket wird ohne Objektversion gelesen.
      expect(h.fetched.filter((ref) => ref.versionId === null)).toHaveLength(1);

      h.fetched.length = 0;
      expect(await run(tenant)).toMatchObject({ examined: 0, backlog: 0 });
      expect(h.fetched).toEqual([]);
    });

    it('lässt einzelne, ungeprüfte und zu vernichtende Fassungen aus, nimmt aber den Papierkorb mit', async () => {
      const single = await createDoc(tenant, DOCX, [{ object: PDF_BYTES }]);
      const pending = await createDoc(tenant, DOCX, [
        { object: DOCX_BYTES, mimeType: DOCX },
        { object: PDF_BYTES, scanStatus: 'PENDING' },
      ]);
      const destruction = await createDoc(tenant, DOCX, [
        { object: DOCX_BYTES },
        { object: PDF_BYTES },
      ]);
      await prismaOwner.document.update({
        where: { id: destruction.documentId },
        data: { gwgDestructionRequestedAt: new Date(), gwgDestructionRequestedBy: tenant.staffId },
      });
      const trash = await createDoc(tenant, DOCX, [{ object: DOCX_BYTES }, { object: PDF_BYTES }]);
      await prismaOwner.document.update({
        where: { id: trash.documentId },
        data: { deletedAt: new Date() },
      });

      expect(await run(tenant)).toMatchObject({ examined: 2, stamped: 2, backlog: 0 });
      expect(await mimes(single)).toEqual([null]);
      expect(await mimes(pending)).toEqual([DOCX, null]);
      expect(await mimes(destruction)).toEqual([null, null]);
      expect(await mimes(trash)).toEqual([DOCX, 'application/pdf']);
    });

    it('ergänzt zugeordnete GwG-Belege, ohne deren Inhalt zu öffnen', async () => {
      const assigned = await createDoc(tenant, DOCX, [
        { object: DOCX_BYTES },
        { object: PDF_BYTES },
      ]);
      await prismaOwner.gwgIdDocument.create({
        data: {
          gwgCheckId: tenant.checkId,
          type: 'PERSONALAUSWEIS',
          ownerName: 'Max Beispiel',
          documentId: assigned.documentId,
          naturalClientSubjectId: tenant.clientId,
          identityAssignmentConfirmedAt: new Date(),
          identityAssignmentConfirmedBy: tenant.staffId,
          number: 'MIME-FIXTURE',
          issuedBy: 'Testbehörde',
          issueDate: new Date('2020-01-01T00:00:00.000Z'),
          expiryDate: new Date('2099-12-31T00:00:00.000Z'),
        },
      });
      expect(await run(tenant)).toMatchObject({ examined: 2, stamped: 2 });
      expect(await mimes(assigned)).toEqual([DOCX, 'application/pdf']);

      // Danach ist der Typ fest, und der Beweisinhalt bleibt gesperrt.
      const id = assigned.versionIds[1]!;
      await dbAbgewiesen(
        withSystemContext(tenant.tenantId, (tx) =>
          tx.documentVersion.update({ where: { id }, data: { mimeType: 'image/png' } }),
        ),
        { sqlState: '23001' },
      );
      await dbAbgewiesen(
        withSystemContext(tenant.tenantId, (tx) =>
          tx.documentVersion.update({ where: { id }, data: { sha256: Buffer.alloc(32, 9) } }),
        ),
        { sqlState: '23001' },
      );
    });

    it('nur der Systemnachtrag ergänzt den Typ, nicht eine Person', async () => {
      const doc = await createDoc(tenant, DOCX, [{ object: DOCX_BYTES }, { object: PDF_BYTES }]);
      await dbAbgewiesen(
        withTenantContext(
          { tenantId: tenant.tenantId, actorId: tenant.staffId, actorType: 'STAFF' },
          (tx) =>
            tx.documentVersion.update({
              where: { id: doc.versionIds[1]! },
              data: { mimeType: 'application/pdf' },
            }),
        ),
        { sqlState: '23001' },
      );
      expect(await mimes(doc)).toEqual([null, null]);
    });
  });

  it('meldet fehlende und abweichende Objekte und bearbeitet die übrigen trotzdem', async () => {
    const tenant = await createTenant();
    const broken = await createDoc(tenant, DOCX, [
      { object: missingObject() },
      { object: missingObject() },
      { object: missingObject() },
      { object: new StoredObjectError('HASH_MISMATCH', 'synthetisch') },
    ]);
    const healthy = await createDoc(tenant, DOCX, [{ object: DOCX_BYTES }, { object: PDF_BYTES }]);

    expect(await run(tenant)).toMatchObject({
      examined: 6,
      stamped: 2,
      unavailable: 4,
      failed: 0,
      backlog: 4,
      aborted: false,
    });
    expect(await mimes(broken)).toEqual([null, null, null, null]);
    expect(await mimes(healthy)).toEqual([DOCX, 'application/pdf']);
    expect(h.log.error).toHaveBeenCalledTimes(4);
  });

  it('bricht bei gestörtem Speicher ab und setzt später an den offenen Fassungen an', async () => {
    const tenant = await createTenant();
    const versions = Array.from({ length: MAX_CONSECUTIVE_FAILURES + 2 }, () => ({
      object: new Error('connect ECONNREFUSED'),
    }));
    const doc = await createDoc(tenant, DOCX, versions);

    expect(await run(tenant)).toMatchObject({
      examined: MAX_CONSECUTIVE_FAILURES,
      stamped: 0,
      failed: MAX_CONSECUTIVE_FAILURES,
      backlog: versions.length,
      aborted: true,
    });
    for (const key of h.objects.keys()) h.objects.set(key, PDF_BYTES);
    expect(await run(tenant)).toMatchObject({ stamped: versions.length, backlog: 0 });
    expect(await mimes(doc)).toEqual(versions.map(() => 'application/pdf'));
  });

  it('arbeitet mehrere Stapel ab und endet am Zeitbudget', async () => {
    const tenant = await createTenant();
    const count = DOCUMENT_VERSION_MIME_BATCH_SIZE + 3;
    await createDoc(
      tenant,
      DOCX,
      Array.from({ length: count }, () => ({ object: PDF_BYTES })),
    );
    let checks = 0;
    const budget = { exhausted: () => (checks += 1) > 11 };
    expect(await run(tenant, budget)).toMatchObject({
      examined: 10,
      stamped: 10,
      backlog: count - 10,
      budgetExhausted: true,
    });
    expect(await run(tenant)).toMatchObject({ stamped: count - 10, backlog: 0 });
  });
});
