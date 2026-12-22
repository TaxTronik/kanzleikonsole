// Fachkatalog: DOC-VERSION-IMMUTABILITY-001
// Fachkatalog: DOC-PORTAL-SHARING-001
//
// Dateityp und Dateiname durchgehend gegen PostgreSQL als taxtronik_app: Upload,
// neue Version und jede Auslieferung laufen über die echten Routen. Ersetzt sind
// Sitzung, Rate-Limit, n8n, Logger und der Object Store.
import { createHash } from 'node:crypto';
import { NextRequest } from 'next/server';
import { strToU8, unzipSync, zipSync } from 'fflate';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  assertLoopbackDatabase,
  createInboxDbFixture,
  portalSessionOf,
  staffSessionOf,
  type InboxDbFixture,
} from '@/server/inbox/__tests__/inbox-db-fixture';
import { memoryObjects, putMemoryObject } from './memory-object-store';

const h = vi.hoisted(() => ({ staff: null as unknown, portal: null as unknown }));

vi.mock('@/server/auth/staff', () => ({
  staffAuth: async () => h.staff,
  fibuAuditorAuth: async () => null,
}));
vi.mock('@/server/auth/portal', () => ({ portalAuth: async () => h.portal }));
vi.mock('@/server/logger', () => ({ log: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));
vi.mock('@/server/n8n/emit', () => ({ emitN8nEvent: vi.fn() }));
vi.mock('@/server/rate-limit', () => ({
  getClientIp: () => '127.0.0.1',
  checkStaffExportLimit: async () => ({ ok: true }),
  checkPortalReadLimit: async () => ({ ok: true }),
}));
vi.mock('@taxtronik/storage', async (importOriginal) =>
  (await import('./memory-object-store')).memoryStorageModule(await importOriginal()),
);

import { prisma, prismaOwner as owner, withSystemContext, withTenantContext } from '@taxtronik/db';
import { dbAbgewiesen } from '@taxtronik/db/testing/db-fehler';
import { titleFromFileName } from '@/lib/document-file-name';
import { listExtractableDocuments } from '@/server/risk/queries';
import { POST as commitDocument } from '@/app/api/staff/documents/commit/route';
import { POST as commitNewVersion } from '@/app/api/staff/documents/[id]/new-version/commit/route';
import { GET as staffDownload } from '@/app/api/staff/documents/[id]/download/route';
import { GET as staffPreview } from '@/app/api/staff/documents/[id]/preview-url/route';
import { GET as staffBulkDownload } from '@/app/api/staff/documents/download/route';
import { GET as portalDownload } from '@/app/api/portal/documents/[id]/download/route';
import { GET as datevExport } from '@/app/api/staff/clients/[id]/datev-belege-export/route';

const enabled = process.env.DOCUMENT_VERSION_MIME_DB_TEST === '1' || process.env.DB_TESTS === '1';
if (!enabled && process.env.CI === 'true') {
  throw new Error(
    'DOCUMENT_VERSION_MIME_DB_TEST=1 oder DB_TESTS=1 fehlt: in CI wird keine DB-Suite übersprungen.',
  );
}
if (enabled) assertLoopbackDatabase('DOCUMENT_VERSION_MIME_DB_TEST');

const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const PDF = 'application/pdf';
const XLSM = 'application/vnd.ms-excel.sheet.macroEnabled.12';
const XLS = 'application/vnd.ms-excel';
const ODT = 'application/vnd.oasis.opendocument.text';
const PDF_BYTES = Buffer.from('%PDF-1.7\nTestinhalt');
const zipped = (entry: string) => Buffer.from(zipSync({ [entry]: strToU8('<inhalt/>') }));
const DOCX_BYTES = zipped('word/document.xml');
const XLSX_BYTES = zipped('xl/workbook.xml');
const OLE_BYTES = Buffer.from('\xd0\xcf\x11\xe0alt', 'latin1');
const UNVERAENDERLICH = 'Der Dateityp einer Dokumentversion ist unveraenderlich.';
const ORIGIN = 'http://localhost:3000';

(enabled ? describe : describe.skip)('Dateityp und Dateiname je Dokumentversion', () => {
  let f: InboxDbFixture;
  let invoiceType = '';
  let contractType = '';

  beforeAll(async () => {
    const [role] = await prisma.$queryRaw<Array<{ name: string }>>`SELECT current_user AS name`;
    expect(role?.name).toBe('taxtronik_app');
    f = await createInboxDbFixture(owner);
    invoiceType = (
      await owner.documentType.create({
        data: {
          tenantId: f.tenantId,
          name: 'Rechnung',
          tier: 'GOBD',
          classificationKey: 'GOBD_INVOICE',
          retentionYears: 8,
        },
        select: { id: true },
      })
    ).id;
    contractType = (
      await owner.documentType.create({
        data: {
          tenantId: f.tenantId,
          name: 'Vertrag',
          tier: 'GOBD',
          classificationKey: 'GOBD_CONTRACT',
          retentionYears: 6,
        },
        select: { id: true },
      })
    ).id;
  });

  beforeEach(() => {
    memoryObjects.reset();
    h.staff = staffSessionOf(f.tenantId, f.adminId, 'ADMIN');
    h.portal = portalSessionOf(f);
  });

  afterAll(async () => {
    // Der synthetische Tenant bleibt mit seinen unveränderlichen Versionen und
    // Audit-Zeilen in der Wegwerf-Datenbank.
    await Promise.all([owner.$disconnect(), prisma.$disconnect()]);
  });

  const params = (id: string) => ({ params: Promise.resolve({ id }) });
  const get = (path: string) => new NextRequest(`${ORIGIN}${path}`);
  const post = (path: string, form: FormData) =>
    new NextRequest(`${ORIGIN}${path}`, {
      method: 'POST',
      headers: { origin: ORIGIN },
      body: form,
    });

  /** Upload wie im Dialog: Titel aus dem Dateinamen, gemeldeter Typ des Browsers. */
  async function upload(
    name: string,
    type: string,
    bytes: Buffer,
    documentTypeId = invoiceType,
  ): Promise<string> {
    const file = new File([new Uint8Array(bytes)], name, { type });
    const form = new FormData();
    form.set('file', file);
    form.set('documentTypeId', documentTypeId);
    form.set('title', titleFromFileName(file));
    form.set('mimeType', file.type || 'application/octet-stream');
    form.set('clientId', f.clientId);
    const response = await commitDocument(post('/api/staff/documents/commit', form));
    expect(response.status, await response.clone().text()).toBe(200);
    return ((await response.json()) as { documentId: string }).documentId;
  }

  async function addVersion(
    documentId: string,
    type: string,
    bytes: Buffer,
    name = 'neu',
  ): Promise<void> {
    const form = new FormData();
    form.set('file', new File([new Uint8Array(bytes)], name, { type }));
    form.set('mimeType', type || 'application/octet-stream');
    const response = await commitNewVersion(
      post(`/api/staff/documents/${documentId}/new-version/commit`, form),
      params(documentId),
    );
    expect(response.status, await response.clone().text()).toBe(200);
  }

  const share = (documentId: string) =>
    owner.document.update({
      where: { id: documentId },
      data: { sharedWithClientAt: new Date(), sharedByStaff: f.adminId },
    });

  const fileNameOf = (response: Response) =>
    /^attachment; filename="(.*)"$/.exec(response.headers.get('content-disposition') ?? '')?.[1];

  async function datevEntries(): Promise<string[]> {
    const response = await datevExport(
      get(`/api/staff/clients/${f.clientId}/datev-belege-export`),
      params(f.clientId),
    );
    expect(response.status).toBe(200);
    return Object.keys(unzipSync(new Uint8Array(await response.arrayBuffer())));
  }

  const versions = (documentId: string) =>
    owner.documentVersion.findMany({ where: { documentId }, orderBy: { versionNo: 'asc' } });

  describe('Endung in Einzel-, Sammel- und Belegdownload', () => {
    it.each([
      ['Rechnung.docx', DOCX, DOCX_BYTES, 'Rechnung.docx'],
      ['Tabelle.xlsx', XLSX, zipped('xl/workbook.xml'), 'Tabelle.xlsx'],
      ['Buchungen.csv', 'text/csv', Buffer.from('Konto;Betrag\r\n1200;1,00'), 'Buchungen.csv'],
      // Windows mit Excel meldet CSV als vnd.ms-excel.
      ['Journal.csv', 'application/vnd.ms-excel', Buffer.from('Konto;Betrag'), 'Journal.csv'],
      ['Belege.zip', 'application/x-zip-compressed', zipped('beleg.txt'), 'Belege.zip'],
      ['Scan.tif', 'image/tiff', Buffer.from('II*\0Testbild'), 'Scan.tiff'],
      ['Altbrief.doc', 'application/msword', Buffer.from('\xd0\xcf\x11\xe0alt'), 'Altbrief.doc'],
      ['Notiz.txt', 'text/plain', Buffer.from('Notiz'), 'Notiz.txt'],
      ['Bescheid.pdf', 'application/pdf', PDF_BYTES, 'Bescheid.pdf'],
      // Ohne gemeldeten Typ bzw. nur als ZIP erkannt: Die Endung bleibt im Titel.
      ['Anfrage.msg', '', Buffer.from('\xd0\xcf\x11\xe0mail'), 'Anfrage.msg'],
      ['Entwurf.odt', 'application/vnd.oasis.opendocument.text', zipped('mimetype'), 'Entwurf.odt'],
    ])('%s (%s)', async (name, type, bytes, expected) => {
      const documentId = await upload(name, type, bytes);
      await share(documentId);

      const staff = await staffDownload(
        get(`/api/staff/documents/${documentId}/download`),
        params(documentId),
      );
      const portal = await portalDownload(
        get(`/api/portal/documents/${documentId}/download`),
        params(documentId),
      );
      const bulk = await staffBulkDownload(get(`/api/staff/documents/download?ids=${documentId}`));

      expect({
        staff: fileNameOf(staff),
        portal: fileNameOf(portal),
        bulk: fileNameOf(bulk),
      }).toEqual({ staff: expected, portal: expected, bulk: expected });
      expect(Buffer.from(await staff.arrayBuffer()).equals(bytes)).toBe(true);
      expect((await datevEntries()).some((entry) => entry.endsWith(`_${expected}`))).toBe(true);
    });
  });

  describe('neue Fassung mit anderem Dateityp', () => {
    it('speichert den erkannten Typ je Version und liefert ihn überall aus', async () => {
      const documentId = await upload('Vertragsentwurf.docx', DOCX, DOCX_BYTES);
      // Der Browser meldet weiter Word; maßgeblich ist der erkannte Inhalt.
      await addVersion(documentId, DOCX, PDF_BYTES);
      await share(documentId);

      expect((await versions(documentId)).map((version) => version.mimeType)).toEqual([
        DOCX,
        'application/pdf',
      ]);

      const staff = await staffDownload(
        get(`/api/staff/documents/${documentId}/download`),
        params(documentId),
      );
      expect(staff.headers.get('content-type')).toBe('application/pdf');
      expect(fileNameOf(staff)).toBe('Vertragsentwurf.pdf');

      const portal = await portalDownload(
        get(`/api/portal/documents/${documentId}/download`),
        params(documentId),
      );
      expect(fileNameOf(portal)).toBe('Vertragsentwurf.pdf');

      const bulk = await staffBulkDownload(get(`/api/staff/documents/download?ids=${documentId}`));
      expect(bulk.headers.get('content-type')).toBe('application/pdf');
      expect(fileNameOf(bulk)).toBe('Vertragsentwurf.pdf');

      const preview = await staffPreview(
        get(`/api/staff/documents/${documentId}/preview-url`),
        params(documentId),
      );
      expect(await preview.json()).toMatchObject({
        mimeType: 'application/pdf',
        documentMimeType: 'application/pdf',
      });

      const entries = await datevEntries();
      expect(entries.some((entry) => entry.endsWith('_Vertragsentwurf.pdf'))).toBe(true);
      expect(entries.some((entry) => entry.endsWith('_Vertragsentwurf.docx'))).toBe(false);
    });

    // Die Endung der neuen Datei muss auch dann stimmen, wenn der erkannte Typ sie
    // nicht hergibt oder der Titel noch die der ersten Fassung trägt.
    type Upload = readonly [mimeType: string, bytes: Buffer];
    it.each<readonly [string, string, string, Upload, Upload]>([
      ['Entwurf.docx', 'v2.odt', 'Entwurf.odt', [DOCX, DOCX_BYTES], [ODT, zipped('mimetype')]],
      ['Anfrage.pdf', 'Mail.msg', 'Anfrage.msg', [PDF, PDF_BYTES], ['', OLE_BYTES]],
      ['Plan.xlsx', 'Plan.xlsm', 'Plan.xlsm', [XLSX, XLSX_BYTES], [XLSM, XLSX_BYTES]],
      ['Plan.xlsm', 'Plan.xlsx', 'Plan.xlsx', [XLSM, XLSX_BYTES], [XLSX, XLSX_BYTES]],
      ['Konten.csv', 'Konten.xls', 'Konten.xls', [XLS, Buffer.from('Konto;1')], [XLS, OLE_BYTES]],
      ['Mail.msg', 'Mail.pdf', 'Mail.msg.pdf', ['', OLE_BYTES], [PDF, PDF_BYTES]],
      // Die Endung der Datei widerspricht dem erkannten Inhalt und zählt dann nicht.
      ['Brief.docx', 'Brief 2.docx', 'Brief.pdf', [DOCX, DOCX_BYTES], [DOCX, PDF_BYTES]],
    ])('%s, danach %s: %s', async (name, newName, expected, first, second) => {
      const documentId = await upload(name, ...first);
      const newBytes = second[1];
      await addVersion(documentId, ...second, newName);
      await share(documentId);

      const staff = await staffDownload(
        get(`/api/staff/documents/${documentId}/download`),
        params(documentId),
      );
      const portal = await portalDownload(
        get(`/api/portal/documents/${documentId}/download`),
        params(documentId),
      );
      const bulk = await staffBulkDownload(get(`/api/staff/documents/download?ids=${documentId}`));
      expect([staff, portal, bulk].map(fileNameOf)).toEqual([expected, expected, expected]);
      expect(Buffer.from(await staff.arrayBuffer()).equals(newBytes)).toBe(true);
      expect((await datevEntries()).some((entry) => entry.endsWith(`_${expected}`))).toBe(true);
    });

    it('protokolliert die geänderte Endung im Titel und lässt passende Titel stehen', async () => {
      const documentId = await upload('Anfrage.pdf', PDF, PDF_BYTES);
      await addVersion(documentId, PDF, PDF_BYTES, 'Anfrage neu.pdf');
      await addVersion(documentId, '', OLE_BYTES, 'Mail.msg');

      const added = await owner.auditLog.findMany({
        where: {
          tenantId: f.tenantId,
          action: 'document.version.add',
          resourceId: { in: (await versions(documentId)).map((version) => version.id) },
        },
        orderBy: { id: 'asc' },
        select: { after: true },
      });
      expect(added.map(({ after }) => after)).toEqual([
        expect.not.objectContaining({ title: expect.anything() }),
        expect.objectContaining({ title: 'Anfrage.msg', previousTitle: 'Anfrage' }),
      ]);
    });

    it('liefert eine Vollmacht mit neuer Bildfassung als Bild, nicht als PDF', async () => {
      const documentId = await upload('Vollmacht Muster.pdf', PDF, PDF_BYTES, contractType);
      const jpeg = Buffer.from('\xff\xd8\xff\xe0Testbild', 'latin1');
      await addVersion(documentId, 'image/jpeg', jpeg, 'Vollmacht unterschrieben.jpg');

      const response = await staffDownload(
        get(`/api/staff/documents/${documentId}/download`),
        params(documentId),
      );
      expect(response.headers.get('content-type')).toBe('image/jpeg');
      expect(fileNameOf(response)).toBe('Vollmacht Muster.jpg');
    });

    it('bietet der Subsumtion Dokumente nach dem Typ der neuesten Fassung an', async () => {
      const ctx = { tenantId: f.tenantId, actorId: f.adminId, actorType: 'STAFF' as const };
      const jetztLesbar = await upload('Belege.zip', 'application/zip', zipped('beleg.txt'));
      await addVersion(jetztLesbar, PDF, PDF_BYTES, 'Belege.pdf');
      const jetztBild = await upload('Notiz.pdf', PDF, PDF_BYTES);
      await addVersion(
        jetztBild,
        'image/jpeg',
        Buffer.from('\xff\xd8\xff\xe0Testbild', 'latin1'),
        'Notiz.jpg',
      );
      const unveraendert = await upload('Schreiben.docx', DOCX, DOCX_BYTES);

      const angeboten = new Map(
        (await listExtractableDocuments(ctx, f.clientId)).map((d) => [d.id, d.mimeType]),
      );
      expect([jetztLesbar, jetztBild, unveraendert].map((id) => angeboten.get(id))).toEqual([
        PDF,
        undefined,
        DOCX,
      ]);
    });

    it('fällt für Bestandsversionen ohne Typ auf das Dokument zurück', async () => {
      const documentId = (
        await owner.document.create({
          data: {
            tenantId: f.tenantId,
            clientId: f.clientId,
            title: 'Altbestand',
            classification: 'GENERAL',
            mimeType: 'application/pdf',
          },
        })
      ).id;
      const key = `tenants/${f.tenantId}/none/${documentId}`;
      putMemoryObject({ bucket: 'general', key }, PDF_BYTES);
      await owner.documentVersion.create({
        data: {
          documentId,
          versionNo: 1,
          storageBucket: 'general',
          storageKey: key,
          sha256: createHash('sha256').update(PDF_BYTES).digest(),
          sizeBytes: BigInt(PDF_BYTES.length),
          scanStatus: 'CLEAN',
          scanCompletedAt: new Date(),
          createdById: f.adminId,
        },
      });
      const response = await staffDownload(
        get(`/api/staff/documents/${documentId}/download`),
        params(documentId),
      );
      expect(response.headers.get('content-type')).toBe('application/pdf');
      expect(fileNameOf(response)).toBe('Altbestand.pdf');
    });
  });

  describe('Schutz des gespeicherten Typs', () => {
    const staffCtx = () => ({
      tenantId: f.tenantId,
      actorId: f.adminId,
      actorType: 'STAFF' as const,
    });

    it('lässt einen gesetzten Typ von niemandem ändern', async () => {
      const documentId = await upload('Beleg.pdf', 'application/pdf', PDF_BYTES);
      const [version] = await versions(documentId);
      const change = (mimeType: string | null) => ({
        where: { id: version!.id },
        data: { mimeType },
      });
      for (const mimeType of ['text/plain', null]) {
        await dbAbgewiesen(
          withTenantContext(staffCtx(), (tx) => tx.documentVersion.update(change(mimeType))),
          { sqlState: '23001', meldung: UNVERAENDERLICH },
        );
        await dbAbgewiesen(
          withSystemContext(f.tenantId, (tx) => tx.documentVersion.update(change(mimeType))),
          { sqlState: '23001', meldung: UNVERAENDERLICH },
        );
      }
    });

    it('lässt einen fehlenden Typ nur das System ergänzen, auch bei zugeordnetem GwG-Beleg', async () => {
      const { documentId } = await owner.gwgIdDocument.findFirstOrThrow({
        where: { check: { tenantId: f.tenantId }, documentId: { not: null } },
        select: { documentId: true },
      });
      const [version] = await versions(documentId!);
      expect(version!.mimeType).toBeNull();
      const stamp = { where: { id: version!.id }, data: { mimeType: 'application/pdf' } };

      await dbAbgewiesen(
        withTenantContext(staffCtx(), (tx) => tx.documentVersion.update(stamp)),
        { sqlState: '23001', meldung: 'nur der Systemnachtrag' },
      );
      // Mit dem Typ darf sich am Beweisinhalt nichts ändern.
      await dbAbgewiesen(
        withSystemContext(f.tenantId, (tx) =>
          tx.documentVersion.update({
            where: stamp.where,
            data: { ...stamp.data, sizeBytes: version!.sizeBytes + 1n },
          }),
        ),
        { sqlState: '23001', meldung: 'Zugeordneter GwG-Beweisinhalt ist unveraenderlich' },
      );
      await withSystemContext(f.tenantId, (tx) => tx.documentVersion.update(stamp));
      expect((await versions(documentId!))[0]).toEqual({
        ...version,
        mimeType: 'application/pdf',
      });
    });
  });
});
