// Fachkatalog: DOC-VERSION-IMMUTABILITY-001
//
// DATEV-Belegexport gegen PostgreSQL als taxtronik_app: Papierkorb, Kalendertage
// der Kanzlei und Beträge in index.csv. Ersetzt sind Sitzung, Rate-Limit und
// Object Store.
import { createHash, randomUUID } from 'node:crypto';
import { NextRequest } from 'next/server';
import { unzipSync } from 'fflate';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  assertLoopbackDatabase,
  createInboxDbFixture,
  staffSessionOf,
  type InboxDbFixture,
} from '@/server/inbox/__tests__/inbox-db-fixture';
import { putMemoryObject } from '@/server/documents/__tests__/memory-object-store';

const h = vi.hoisted(() => ({ staff: null as unknown }));

vi.mock('@/server/auth/staff', () => ({
  staffAuth: async () => h.staff,
  fibuAuditorAuth: async () => null,
}));
vi.mock('@/server/rate-limit', () => ({
  getClientIp: () => '127.0.0.1',
  checkStaffExportLimit: async () => ({ ok: true }),
}));
vi.mock('@taxtronik/storage', async (importOriginal) =>
  (await import('@/server/documents/__tests__/memory-object-store')).memoryStorageModule(
    await importOriginal(),
  ),
);

import { prisma, prismaOwner as owner } from '@taxtronik/db';
import { GET } from '../route';

const enabled = process.env.DATEV_EXPORT_DB_TEST === '1' || process.env.DB_TESTS === '1';
if (!enabled && process.env.CI === 'true') {
  throw new Error(
    'DATEV_EXPORT_DB_TEST=1 oder DB_TESTS=1 fehlt: in CI wird keine DB-Suite übersprungen.',
  );
}
if (enabled) assertLoopbackDatabase('DATEV_EXPORT_DB_TEST');

const BYTES = Buffer.from('%PDF-1.7\nBeleg');

(enabled ? describe : describe.skip)('DATEV-Belegexport gegen PostgreSQL', () => {
  let f: InboxDbFixture;

  beforeAll(async () => {
    const [role] = await prisma.$queryRaw<Array<{ name: string }>>`SELECT current_user AS name`;
    expect(role?.name).toBe('taxtronik_app');
  });
  beforeEach(async () => {
    f = await createInboxDbFixture(owner);
    h.staff = staffSessionOf(f.tenantId, f.adminId, 'ADMIN');
  });
  afterEach(() => {
    vi.useRealTimers();
  });
  afterAll(async () => {
    // Die synthetischen Tenants bleiben mit ihren unveränderlichen Versionen und
    // Audit-Zeilen in der Wegwerf-Datenbank.
    await Promise.all([owner.$disconnect(), prisma.$disconnect()]);
  });

  async function beleg(
    title: string,
    data: { createdAt?: Date; deletedAt?: Date; scanStatus?: 'CLEAN' | 'INFECTED' } = {},
  ): Promise<string> {
    const { id } = await owner.document.create({
      data: {
        tenantId: f.tenantId,
        clientId: f.clientId,
        title,
        classification: 'GOBD_INVOICE',
        mimeType: 'application/pdf',
        createdAt: data.createdAt ?? new Date(),
        deletedAt: data.deletedAt ?? null,
      },
      select: { id: true },
    });
    const ref = { bucket: 'gobd', key: `tenants/${f.tenantId}/gobd/${id}`, versionId: `v-${id}` };
    putMemoryObject(ref, BYTES);
    await owner.documentVersion.create({
      data: {
        documentId: id,
        versionNo: 1,
        storageBucket: ref.bucket,
        storageKey: ref.key,
        storageVersionId: ref.versionId,
        sha256: createHash('sha256').update(BYTES).digest(),
        sizeBytes: BigInt(BYTES.length),
        scanStatus: data.scanStatus ?? 'CLEAN',
        scanCompletedAt: new Date(),
        mimeType: 'application/pdf',
        createdById: f.adminId,
      },
    });
    return id;
  }

  async function exportieren(query = '') {
    const response = await GET(
      new NextRequest(
        `http://localhost:3000/api/staff/clients/${f.clientId}/datev-belege-export${query}`,
      ),
      { params: Promise.resolve({ id: f.clientId }) },
    );
    expect(response.status).toBe(200);
    const files = unzipSync(new Uint8Array(await response.arrayBuffer()));
    const text = (name: string) => Buffer.from(files[name]!).toString('utf8');
    return {
      zipName: /filename="(.*)"/.exec(response.headers.get('content-disposition') ?? '')?.[1],
      belege: Object.keys(files).filter((name) => name.startsWith('belege/')),
      rows: text('index.csv')
        .replace(/^\uFEFF/, '')
        .split('\r\n')
        .slice(1),
      manifest: text('manifest.txt'),
    };
  }

  it('lässt Belege im Papierkorb aus und nennt sie im Manifest', async () => {
    const kept = await beleg('Eingangsrechnung');
    await beleg('Falscher Mandant', { deletedAt: new Date() });
    await beleg('Zweiter\nIrrläufer', { deletedAt: new Date() });

    const result = await exportieren();

    expect(result.belege).toEqual(['belege/0001_Eingangsrechnung.pdf']);
    expect(result.rows).toHaveLength(1);
    expect(result.manifest).toContain('Anzahl Belege: 1 (von 1 insgesamt)');
    expect(result.manifest).toContain(
      'Nicht exportiert: Belege im Papierkorb (2)\r\n- Falscher Mandant\r\n- Zweiter Irrläufer\r\n',
    );
    const audit = await owner.auditLog.findFirstOrThrow({
      where: { tenantId: f.tenantId, action: 'client.belege.export' },
      orderBy: { id: 'desc' },
    });
    expect(audit.after).toMatchObject({
      documents: 1,
      documentIds: [kept],
      omittedInTrash: 2,
      omittedNotReady: 0,
    });
  });

  it('nennt auch Belege ohne bestandene Virenprüfung, sonst keinen Abschnitt', async () => {
    await beleg('Sauber');
    expect((await exportieren()).manifest).not.toContain('Nicht exportiert');
    await beleg('Abgewiesen', { scanStatus: 'INFECTED' });
    const { belege, manifest } = await exportieren();
    expect(belege).toEqual(['belege/0001_Sauber.pdf']);
    expect(manifest).toContain(
      'Nicht exportiert: Belege ohne bestandene Virenprüfung (1)\r\n- Abgewiesen\r\n',
    );
    expect(manifest).not.toContain('Papierkorb');
  });

  it('zieht die Zeitraumgrenzen und den Dateinamen nach Berliner Kalendertagen', async () => {
    // 31.12.2025 23:30 UTC ist in der Kanzlei bereits der 01.01.2026.
    await beleg('Silvester', { createdAt: new Date('2025-12-31T22:59:59.999Z') });
    await beleg('Neujahr', { createdAt: new Date('2025-12-31T23:30:00Z') });
    // Ende Dezember 2026: 23:30 UTC gehört schon zum Folgejahr.
    await beleg('Jahresende', { createdAt: new Date('2026-12-31T22:30:00Z') });
    await beleg('Folgejahr', { createdAt: new Date('2026-12-31T23:30:00Z') });
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-31T23:30:00Z') });

    const jahr = await exportieren('?from=2026-01-01&to=2026-12-31');

    expect(jahr.belege).toEqual(['belege/0001_Neujahr.pdf', 'belege/0002_Jahresende.pdf']);
    expect(jahr.rows.map((row) => row.split(';')[1])).toEqual(['1.1.2026', '31.12.2026']);
    expect(jahr.zipName).toMatch(/_2027-01-01\.zip$/);
    expect((await exportieren('?to=2025-12-31')).belege).toEqual(['belege/0001_Silvester.pdf']);
    expect((await exportieren('?from=2027-01-01')).belege).toEqual(['belege/0001_Folgejahr.pdf']);
  });

  it('schreibt Beträge mit zwei Nachkommastellen, auch bei Stornorechnungen als Zahl', async () => {
    const rechnung = async (
      documentId: string,
      number: string,
      totalAmount: number,
      stornoOfId: string | null = null,
    ) =>
      owner.invoice.create({
        data: {
          tenantId: f.tenantId,
          clientId: f.clientId,
          createdByStaff: f.adminId,
          number: `${number}-${randomUUID().slice(0, 8)}`,
          issueDate: new Date('2026-08-01'),
          dueDate: new Date('2026-08-31'),
          subject: 'Beratung',
          netAmount: totalAmount,
          vatAmount: 0,
          totalAmount,
          documentId,
          stornoOfId,
        },
        select: { id: true },
      });
    const { id } = await rechnung(
      await beleg('Rechnung', { createdAt: new Date('2026-08-01T10:00:00Z') }),
      'RE',
      1234.5,
    );
    await rechnung(
      await beleg('Storno', { createdAt: new Date('2026-08-02T10:00:00Z') }),
      'ST',
      -1234.5,
      id,
    );
    // Ohne verknüpfte Rechnung bleibt das Feld leer; Titel behalten den Formelschutz.
    await beleg('=SUMME(1)', { createdAt: new Date('2026-08-03T10:00:00Z') });

    const { rows, manifest } = await exportieren();

    expect(rows.map((row) => row.split(';')[5])).toEqual(['1234,50', '-1234,50', '']);
    expect(rows[2]!.split(';')[3]).toBe("'=SUMME(1)");
    expect(manifest).toContain('document.upload');
    expect(manifest).toContain('document.version.add');
    expect(manifest).not.toContain('document.commit');
  });
});
